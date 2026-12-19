// Supabase Edge Function (Deno): forwarded email in (FR12).
//
// The mail provider (Postmark inbound, see README "Email forwarding") posts
// each email to this function as JSON. It answers at once and reads the email
// afterwards: a calendar invitation directly, anything else with Claude
// (or Gemini, for testing: AI_PROVIDER=gemini).
// Every minute the scheduler also calls it with "?sweep=1" to read emails
// released by "Yes, that's mine" and any a stopped reader left behind.
//
// Secrets:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (provided by Supabase)
//   The webhook password (https://teamhome:<password>@…/inbound-email) and the
//   scheduler's password for the sweep are in Supabase Vault, see
//   20261214000000_secrets_in_vault.sql.
//   AI_PROVIDER        optional: "claude" (default) or "gemini" (testing with made-up emails only)
//   ANTHROPIC_API_KEY  Claude API key (use an organization with zero data retention)
//   GEMINI_API_KEY     Gemini API key from Google AI Studio, when AI_PROVIDER=gemini
//   AI_MODEL           optional Claude model, default claude-opus-5-5
//   GEMINI_MODEL       optional Gemini model, default gemini-3.6-flash
import Anthropic from 'npm:@anthropic-ai/sdk';
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  EVENTS_SCHEMA,
  gmailAutoForwarder,
  systemPrompt,
  userPrompt,
  type AiAnswer,
  type EmailContext,
  type ForwardedEmail,
} from '../_shared/extract.ts';
import { GEMINI_DEFAULT_MODEL, readWithGemini } from '../_shared/gemini.ts';
import { readWaiting, receiveEmail, type InboundDeps, type ReceivedEmail } from '../_shared/inbound.ts';
import { basicPassword, bearerToken, passwordOk } from '../_shared/secrets.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
let anthropic: Anthropic | null = null; // made on first use, so Gemini-only setups need no Claude key

async function readWithAi(email: ForwardedEmail, ctx: EmailContext): Promise<AiAnswer> {
  if ((Deno.env.get('AI_PROVIDER') ?? '').trim().toLowerCase() === 'gemini') {
    console.warn('inbound-email: reading with Gemini (AI_PROVIDER=gemini). Testing only: not for real family emails.');
    return readWithGemini(email, ctx, {
      apiKey: Deno.env.get('GEMINI_API_KEY') ?? '',
      model: Deno.env.get('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL,
    });
  }
  anthropic ??= new Anthropic(); // reads ANTHROPIC_API_KEY
  const response = await anthropic.messages.create({
    model: Deno.env.get('AI_MODEL') ?? 'claude-opus-5-5',
    max_tokens: 16000,
    system: systemPrompt(),
    messages: [{ role: 'user', content: userPrompt(email, ctx) }],
    output_config: { format: { type: 'json_schema', schema: EVENTS_SCHEMA } },
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (response.stop_reason === 'refusal') throw new Error('ai_refused');
  if (response.stop_reason === 'max_tokens') throw new Error('ai_cut_off');
  const text = response.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('ai_no_answer');
  return JSON.parse(text.text) as AiAnswer;
}

const deps: InboundDeps = {
  async rpc(fn, args) {
    const { data, error } = await supabase.rpc(fn, args ?? {});
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  },
  readWithAi,
  get aiModel() {
    return (Deno.env.get('AI_PROVIDER') ?? '').trim().toLowerCase() === 'gemini'
      ? Deno.env.get('GEMINI_MODEL') || GEMINI_DEFAULT_MODEL
      : (Deno.env.get('AI_MODEL') ?? 'claude-opus-5-5');
  },
  later: (p) => (typeof EdgeRuntime !== 'undefined' ? EdgeRuntime.waitUntil(p) : void p),
};

// ---------------------------------------------------------------------------
// Postmark inbound JSON -> ReceivedEmail

interface PostmarkInbound {
  FromFull?: { Email?: string };
  From?: string;
  ToFull?: { Email?: string }[];
  CcFull?: { Email?: string }[];
  BccFull?: { Email?: string }[];
  OriginalRecipient?: string;
  Subject?: string;
  TextBody?: string;
  HtmlBody?: string;
  Headers?: { Name: string; Value: string }[];
  Attachments?: { Name?: string; ContentType?: string; Content?: string; ContentLength?: number }[];
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function decodeBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** SPF or DKIM pass, as the provider recorded it. */
function authenticated(headers: { Name: string; Value: string }[]): boolean {
  const get = (n: string) => headers.filter((h) => h.Name.toLowerCase() === n).map((h) => h.Value.toLowerCase());
  if (get('received-spf').some((v) => v.startsWith('pass'))) return true;
  return get('authentication-results').some((v) => /\bdkim=pass\b/.test(v) || /\bspf=pass\b/.test(v));
}

function fromPostmark(body: PostmarkInbound, rawSize: number): ReceivedEmail {
  const attachments = body.Attachments ?? [];
  const calendars = attachments
    .filter((a) => /text\/calendar|application\/ics/i.test(a.ContentType ?? '') || /\.ics$/i.test(a.Name ?? ''))
    .map((a) => (a.Content ? decodeBase64(a.Content) : ''))
    .filter(Boolean);
  const to = [
    body.OriginalRecipient,
    ...(body.ToFull ?? []).map((t) => t.Email),
    ...(body.CcFull ?? []).map((t) => t.Email),
    ...(body.BccFull ?? []).map((t) => t.Email),
  ].filter((x): x is string => !!x);
  const text = body.TextBody?.trim() ? body.TextBody : htmlToText(body.HtmlBody ?? '');
  return {
    from: body.FromFull?.Email ?? body.From ?? '',
    to,
    subject: body.Subject ?? '',
    text,
    calendars,
    sizeBytes: rawSize + attachments.reduce((n, a) => n + (a.ContentLength ?? 0), 0),
    authenticated: authenticated(body.Headers ?? []),
    autoForwardedBy: gmailAutoForwarder(body.Headers ?? []),
  };
}

// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get('sweep')) {
    if (!(await passwordOk(deps.rpc, 'cron_secret_ok', bearerToken(req))))
      return new Response('unauthorized', { status: 401 });
    try {
      return Response.json({ read: await readWaiting(deps) });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 500 });
    }
  }
  if (!(await passwordOk(deps.rpc, 'inbound_secret_ok', basicPassword(req))))
    return new Response('unauthorized', { status: 401 });
  const raw = await req.text();
  try {
    const result = await receiveEmail(deps, fromPostmark(JSON.parse(raw) as PostmarkInbound, raw.length));
    // Always 200 once recorded, so the provider doesn't resend; TeamHome never replies by email.
    return Response.json({ result });
  } catch (e) {
    // Not recorded: let the provider try again later.
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
});

/**
 * Reading a forwarded email with Google Gemini instead of Claude (FR12).
 * For testing only: chosen with the AI_PROVIDER=gemini secret on the
 * inbound-email Edge Function. Claude stays the default.
 *
 * Privacy: on Gemini's free tier Google may use what is sent to improve its
 * products, and people may read it. Only send made-up test emails through it,
 * never a real family's mail, and the privacy policy names Anthropic only.
 * See README "Email forwarding without a domain".
 *
 * Plain fetch (no SDK) so the same code runs in the Edge Function (Deno) and
 * the tests (Node).
 */
import { EVENTS_SCHEMA, systemPrompt, userPrompt, type AiAnswer, type EmailContext, type ForwardedEmail } from './extract.ts';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.6-flash';

type Json = Record<string, unknown>;

/**
 * EVENTS_SCHEMA in the JSON Schema subset Gemini takes: "anyOf [X, null]"
 * becomes X with type [X, "null"], and a bare enum gets type "string".
 */
export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const s = schema as Json;
  if (Array.isArray(s.anyOf) && s.anyOf.length === 2) {
    const [a, b] = s.anyOf as Json[];
    const isNull = (x: Json) => x && x.type === 'null' && Object.keys(x).length === 1;
    const other = isNull(b) ? a : isNull(a) ? b : null;
    if (other && typeof other.type === 'string') {
      const { anyOf: _drop, ...rest } = s;
      return { ...rest, ...(toGeminiSchema(other) as Json), type: [other.type, 'null'] };
    }
  }
  const out: Json = {};
  for (const [k, v] of Object.entries(s)) out[k] = toGeminiSchema(v);
  if (Array.isArray(out.enum) && !out.type) out.type = 'string';
  return out;
}

interface GeminiResponse {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}

export async function readWithGemini(
  email: ForwardedEmail,
  ctx: EmailContext,
  opts: GeminiOptions,
): Promise<AiAnswer> {
  if (!opts.apiKey) throw new Error('ai_no_key');
  const model = opts.model || GEMINI_DEFAULT_MODEL;
  const res = await (opts.fetch ?? fetch)(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt() }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt(email, ctx) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: toGeminiSchema(EVENTS_SCHEMA),
          maxOutputTokens: 16000,
        },
      }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) throw new Error(`ai_error: ${res.status} ${body.error?.status ?? ''} ${body.error?.message ?? ''}`.trim());
  if (body.promptFeedback?.blockReason) throw new Error('ai_refused');
  const cand = body.candidates?.[0];
  if (!cand) throw new Error('ai_no_answer');
  if (cand.finishReason === 'MAX_TOKENS') throw new Error('ai_cut_off');
  if (cand.finishReason && cand.finishReason !== 'STOP') throw new Error('ai_refused');
  const text = (cand.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  if (!text.trim()) throw new Error('ai_no_answer');
  return JSON.parse(text) as AiAnswer;
}

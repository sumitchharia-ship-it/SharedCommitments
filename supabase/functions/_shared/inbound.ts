/**
 * Forwarded email in, commitments out (FR12). The inbound-email Edge Function
 * gives this a parsed email; the database decides who it is for and keeps
 * the rules (senders, limits, de-duplication, notices).
 */
import {
  gmailConfirmationCode,
  normalizeAiEvents,
  forwarderNote,
  forwardStart,
  ownerHint,
  parseIcs,
  tokenFromAddress,
  type AiAnswer,
  type EmailContext,
  type EmailEvent,
  type ForwardedEmail,
} from './extract.ts';

export const MAX_EMAIL_BYTES = 10 * 1024 * 1024;

export interface InboundDeps {
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
  /** Ask the AI to read the email. Throws if it can't (down, refused, cut off). */
  readWithAi(email: ForwardedEmail, ctx: EmailContext): Promise<AiAnswer>;
  /** Run work after the reply has gone back to the mail provider. */
  later?(work: Promise<unknown>): void;
}

export interface ReceivedEmail extends ForwardedEmail {
  sizeBytes: number;
  /** SPF or DKIM passed for the sender's domain. */
  authenticated: boolean;
  /** For mail a Gmail filter sent on: the Gmail account that forwarded it (see gmailAutoForwarder). */
  autoForwardedBy?: string | null;
}

interface Lookup {
  found: boolean;
  member_id: string;
  my_name: string;
  partner_name: string | null;
  timezone: string;
  today: string;
  now_time: string;
  sender_ok: boolean;
  over_daily_limit: boolean;
}

type ContextRow = Omit<Lookup, 'found' | 'sender_ok' | 'over_daily_limit'>;

export type ReceiveResult = 'unknown_address' | 'gmail_code' | 'rejected' | 'held_sender' | 'read' | 'reading';

const toContext = (r: ContextRow): EmailContext => ({
  myName: r.my_name,
  partnerName: r.partner_name,
  timezone: r.timezone,
  today: r.today,
  nowTime: r.now_time,
});

/** What is kept of the email while it waits (never attachments other than calendar invitations). */
const payloadOf = (e: ForwardedEmail): ForwardedEmail => ({
  from: e.from,
  to: e.to,
  subject: e.subject,
  text: e.text.slice(0, 100_000),
  calendars: e.calendars.map((c) => c.slice(0, 200_000)),
  ...(e.autoForwarded ? { autoForwarded: true } : {}),
});

export async function receiveEmail(deps: InboundDeps, email: ReceivedEmail): Promise<ReceiveResult> {
  const token = email.to.map(tokenFromAddress).find((t) => t);
  if (!token) return 'unknown_address';
  // A Gmail filter keeps the school in From: the person is the account that forwarded it.
  const autoForwarded = !!email.autoForwardedBy;
  const sender = email.autoForwardedBy || email.from;
  email = { ...email, autoForwarded };
  const who = await deps.rpc<Lookup>('inbound_lookup', { p_token: token, p_from: sender });
  if (!who?.found) return 'unknown_address';

  const record = (status: string, reason: string | null = null, payload: ForwardedEmail | null = null) =>
    deps.rpc<string>('inbound_record', {
      p_member: who.member_id,
      p_from: sender,
      p_subject: email.subject,
      p_status: status,
      p_reason: reason,
      p_payload: payload,
    });

  const code = gmailConfirmationCode(email);
  if (code) {
    await record('gmail_code', code);
    return 'gmail_code';
  }
  if (!email.authenticated) {
    await record('rejected', 'spf_dkim_fail');
    return 'rejected';
  }
  if (email.sizeBytes > MAX_EMAIL_BYTES) {
    await record('rejected', 'too_large');
    return 'rejected';
  }
  if (who.over_daily_limit) {
    await record('rejected', 'rate_limited');
    return 'rejected';
  }
  if (!who.sender_ok) {
    await record('held_sender', null, payloadOf(email));
    return 'held_sender';
  }
  const id = await record('received', null, payloadOf(email));
  const work = readEmail(deps, id, payloadOf(email), toContext(who));
  if (deps.later) {
    deps.later(work.catch(() => {}));
    return 'reading';
  }
  await work;
  return 'read';
}

/** Events from an email: calendar invitations as they are, otherwise the AI's reading. */
export async function eventsFrom(deps: InboundDeps, email: ForwardedEmail, ctx: EmailContext): Promise<EmailEvent[]> {
  // Forwarded by a mail rule: nobody typed an owner, so nothing in the email can pick one.
  const typedOwner = email.autoForwarded ? null : ownerHint(email.text, ctx);
  const fromIcs = email.calendars.flatMap((c) => parseIcs(c, ctx)).filter((e) => e.date >= ctx.today);
  if (fromIcs.length) return fromIcs.map((e) => ({ ...e, owner: typedOwner }));
  const answer = await deps.readWithAi(email, ctx);
  const events = normalizeAiEvents(answer, ctx);
  // Only the forwarder's own words can pick an owner. A forwarded email with no note above it gets none, so
  // nothing in the forwarded part can choose one. With no forwarding header at all, the person wrote the
  // whole email ("Daniel: Leo dentist Tue 3pm"), so the AI's reading of it stands.
  const forwarded = forwardStart(email.text) >= 0;
  if (email.autoForwarded || (forwarded && !forwarderNote(email.text))) return events.map((e) => ({ ...e, owner: null }));
  // A note that splits the jobs ("I'll drop off, Daniel pick up") gives each event its own owner.
  const split = new Set(events.map((e) => e.owner).filter(Boolean)).size > 1;
  return events.map((e) => ({ ...e, owner: split ? e.owner : (typedOwner ?? e.owner) }));
}

export async function readEmail(deps: InboundDeps, id: string, email: ForwardedEmail, ctx: EmailContext) {
  let events: EmailEvent[];
  try {
    events = await eventsFrom(deps, email, ctx);
  } catch (e) {
    await deps.rpc('inbound_failed', { p_inbound: id, p_reason: String((e as Error)?.message ?? e).slice(0, 200) });
    return { created: [] as string[], skipped: 0, failed: true };
  }
  const res = await deps.rpc<{ created: string[]; skipped: number }>('create_commitments_from_email', {
    p_inbound: id,
    p_events: events,
  });
  return { ...res, failed: false };
}

/** Read what is waiting: released by "Yes, that's mine", or left by a reader that stopped. */
export async function readWaiting(deps: InboundDeps): Promise<number> {
  const waiting =
    (await deps.rpc<{ id: string; payload: ForwardedEmail; context: ContextRow }[]>('inbound_take_released', {
      p_limit: 10,
    })) ?? [];
  for (const w of waiting) {
    await readEmail(deps, w.id, w.payload, toContext(w.context)).catch(() => {});
  }
  return waiting.length;
}

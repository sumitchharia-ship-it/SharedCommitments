/**
 * Your own calendar (FR13): the parts shared by the app (iPhone calendar) and
 * the Edge Functions (Google). Pure code, no network.
 */

/** What a calendar needs to know about a commitment. */
export interface CalCommitment {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD, couple's time zone
  startTime: string | null; // HH:MM
  endTime: string | null;
  location: string | null;
  note: string | null;
  ownerId: string | null;
  needsGotIt: boolean;
  gotItAt: string | null;
  handoffRequestedAt: string | null;
  doneAt: string | null;
  deletedAt: string | null;
  version: number;
}

export type CalendarScope = 'all' | 'got_it';

export interface CalLink {
  commitmentId: string;
  externalId: string;
  version: number;
  /** The commitment no longer exists (undone right after adding). */
  gone?: boolean;
}

export interface BusyBlock {
  start: string; // ISO instant
  end: string;
}

/** Items with no end are taken as an hour long, as in the clash rules. */
export const DEFAULT_MINUTES = 60;

// ---------------------------------------------------------------------------
// Time

function localParts(instant: Date, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** The instant a wall-clock time in a time zone refers to. */
export function zonedInstant(date: string, time: string, timezone: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const shown = localParts(guess, timezone);
  const offset = Date.parse(`${shown.date}T${shown.time}:00Z`) - guess.getTime();
  const first = new Date(guess.getTime() - offset);
  // Around a clock change the offset at the answer can differ; one more step settles it.
  const again = localParts(first, timezone);
  const off2 = Date.parse(`${again.date}T${again.time}:00Z`) - first.getTime();
  return off2 === offset ? first : new Date(guess.getTime() - off2);
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** When a timed commitment happens, as instants. All-day items have none: they never clash. */
export function windowOf(
  c: { date: string; startTime: string | null; endTime: string | null },
  timezone: string,
): { start: Date; end: Date } | null {
  if (!c.startTime) return null;
  const start = zonedInstant(c.date, c.startTime, timezone);
  const end = c.endTime
    ? zonedInstant(c.date, c.endTime, timezone)
    : new Date(start.getTime() + DEFAULT_MINUTES * 60_000);
  return { start, end };
}

/** The first busy block that overlaps, if any. */
export function firstOverlap(blocks: BusyBlock[], w: { start: Date; end: Date }): BusyBlock | null {
  let best: BusyBlock | null = null;
  for (const b of blocks) {
    const s = Date.parse(b.start);
    const e = Date.parse(b.end);
    if (s < w.end.getTime() && e > w.start.getTime() && (!best || s < Date.parse(best.start))) best = b;
  }
  return best;
}

/** "09:00–10:30" in the couple's time zone, for "busy then" messages. Never a title. */
export function busyText(b: BusyBlock, timezone: string): string {
  const s = localParts(new Date(b.start), timezone);
  const e = localParts(new Date(b.end), timezone);
  return s.date === e.date ? `${s.time}–${e.time}` : `from ${s.time}`;
}

// ---------------------------------------------------------------------------
// What goes in the TeamHome calendar

/** Everything shared in the space, or only what is yours once you've said Got it (or took it yourself). */
export function inScope(c: CalCommitment, scope: CalendarScope, me: string): boolean {
  if (c.deletedAt) return false;
  if (scope === 'all') return true;
  return c.ownerId === me && (!c.needsGotIt || !!c.gotItAt);
}

export interface EventText {
  title: string;
  notes: string;
}

/** "Dentist · Daniel", "School trip form · Not decided". */
export function eventText(c: CalCommitment, me: string, names: Record<string, string>): EventText {
  const who = c.ownerId === null ? 'Not decided' : c.ownerId === me ? 'You' : (names[c.ownerId] ?? 'Partner');
  const state = c.doneAt
    ? 'Done'
    : c.handoffRequestedAt
      ? 'Handoff asked'
      : c.needsGotIt && !c.gotItAt
        ? 'Waiting for Got it'
        : null;
  const lines = [`Who: ${who}${state ? ` (${state})` : ''}`];
  if (c.note) lines.push('', c.note);
  lines.push('', 'From TeamHome. Changes made here are not copied back.');
  return { title: `${c.title} · ${who}`, notes: lines.join('\n') };
}

/** Google Calendar event body. Timed items carry the couple's time zone; all-day items a date. */
export function googleEvent(c: CalCommitment, me: string, names: Record<string, string>, timezone: string) {
  const t = eventText(c, me, names);
  const base = {
    summary: t.title,
    description: t.notes,
    location: c.location ?? undefined,
    transparency: 'transparent', // TeamHome's own events never make you look busy to others
    extendedProperties: { private: { teamhome_id: c.id } },
  };
  if (!c.startTime) {
    return { ...base, start: { date: c.date }, end: { date: addDays(c.date, 1) } };
  }
  const end = c.endTime ?? minutesLater(c.startTime, DEFAULT_MINUTES);
  return {
    ...base,
    start: { dateTime: `${c.date}T${c.startTime}:00`, timeZone: timezone },
    end: { dateTime: `${end < c.startTime ? addDays(c.date, 1) : c.date}T${end}:00`, timeZone: timezone },
  };
}

function minutesLater(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export interface SyncPlan {
  create: CalCommitment[];
  update: { c: CalCommitment; externalId: string }[];
  remove: { commitmentId: string; externalId: string }[];
}

/**
 * What to write: new items in scope are created, changed ones updated, and
 * events whose item was deleted, moved out of scope or is long gone removed.
 */
export function syncPlan(commitments: CalCommitment[], links: CalLink[], scope: CalendarScope, me: string): SyncPlan {
  const byId = new Map(commitments.map((c) => [c.id, c]));
  const linked = new Map(links.map((l) => [l.commitmentId, l]));
  const plan: SyncPlan = { create: [], update: [], remove: [] };
  for (const c of commitments) {
    const l = linked.get(c.id);
    const want = inScope(c, scope, me);
    if (want && !l) plan.create.push(c);
    else if (want && l && l.version !== c.version) plan.update.push({ c, externalId: l.externalId });
    else if (!want && l) plan.remove.push({ commitmentId: c.id, externalId: l.externalId });
  }
  // Items gone from the database are removed; ones older than the sync window stay as history.
  for (const l of links) {
    if (!byId.has(l.commitmentId) && l.gone)
      plan.remove.push({ commitmentId: l.commitmentId, externalId: l.externalId });
  }
  return plan;
}

// ---------------------------------------------------------------------------
// Tokens at rest (AES-GCM, key from a secret). Works in Deno and Node 20+.

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function keyFrom(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealToken(token: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(secret);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function openToken(sealed: string, secret: string): Promise<string> {
  const [v, iv, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !ct) throw new Error('bad_token');
  const key = await keyFrom(secret);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
  return new TextDecoder().decode(pt);
}

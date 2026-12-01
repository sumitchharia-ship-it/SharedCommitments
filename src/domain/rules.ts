/**
 * Pure ownership rules (PRD v0.10, section 5, FR1-FR5).
 *
 * Used by the app to decide what to show, and by the demo backend to enforce
 * transitions. The Postgres functions in supabase/migrations enforce the same
 * rules on the server; tests/scenarios.ts runs one set of scenarios against both.
 */
import type { ClashInfo, Commitment, LocalDate, LocalTime, MemberId } from './types';

/** "Now" in the couple's time zone. */
export interface LocalNow {
  date: LocalDate;
  time: LocalTime;
}

export const DEFAULT_DURATION_MIN = 60;

export function localNow(timezone: string, at: Date = new Date()): LocalNow {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

export function minutes(t: LocalTime): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidTime(t: string): boolean {
  return TIME_RE.test(t);
}
export function isValidDate(d: string): boolean {
  if (!DATE_RE.test(d)) return false;
  const dt = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === d;
}

/** Interval in minutes from midnight; untimed items have none. */
function interval(c: Pick<Commitment, 'startTime' | 'endTime'>): [number, number] | null {
  if (!c.startTime) return null;
  const s = minutes(c.startTime);
  const e = c.endTime ? minutes(c.endTime) : Math.min(s + DEFAULT_DURATION_MIN, 24 * 60);
  return [s, e];
}

/** A commitment has passed once its date is over, or (when timed) its end (or start) time has passed today. */
export function isPast(c: Pick<Commitment, 'date' | 'startTime' | 'endTime'>, now: LocalNow): boolean {
  if (c.date < now.date) return true;
  if (c.date > now.date) return false;
  const t = c.endTime ?? c.startTime;
  return t !== null && t < now.time;
}

/** On the commitment's day (or later), Can't do it and withdraw close; only a handoff is open (FR3). */
export function isOnTheDay(c: Pick<Commitment, 'date'>, now: LocalNow): boolean {
  return c.date <= now.date;
}

export function isActive(c: Commitment): boolean {
  return c.deletedAt === null && c.doneAt === null;
}

/**
 * Clash check (FR2): the target owner already owns another timed, active,
 * not-past commitment on the same date whose time overlaps. All-day and
 * Not decided items never clash.
 */
export function findClash(
  all: Commitment[],
  ownerId: MemberId,
  candidate: Pick<Commitment, 'date' | 'startTime' | 'endTime'> & { id?: string },
  now: LocalNow,
): ClashInfo | null {
  const a = interval(candidate);
  if (!a) return null;
  const hits = all
    .filter(
      (o) =>
        o.id !== candidate.id &&
        o.ownerId === ownerId &&
        isActive(o) &&
        o.date === candidate.date &&
        !isPast(o, now),
    )
    .filter((o) => {
      const b = interval(o);
      return b !== null && a[0] < b[1] && b[0] < a[1];
    })
    .sort((x, y) => (x.startTime! < y.startTime! ? -1 : x.startTime! > y.startTime! ? 1 : x.id < y.id ? -1 : 1));
  const o = hits[0];
  return o ? { id: o.id, title: o.title, date: o.date, startTime: o.startTime! } : null;
}

// ---------------------------------------------------------------------------
// What a viewer sees

export type OwnershipState = 'not_decided' | 'assigned' | 'handoff_pending' | 'past' | 'done';

export function ownershipState(c: Commitment, now: LocalNow): OwnershipState {
  if (c.doneAt) return 'done';
  if (isPast(c, now)) return 'past';
  if (c.ownerId === null) return 'not_decided';
  if (c.handoffRequestedAt) return 'handoff_pending';
  return 'assigned';
}

export type GotItState = 'not_needed' | 'waiting' | 'got_it';

export function gotItState(c: Commitment): GotItState {
  if (c.ownerId === null || !c.needsGotIt) return 'not_needed';
  return c.gotItAt ? 'got_it' : 'waiting';
}

export type Action =
  | 'take' // I'll do it (Not decided)
  | 'give' // Give to partner (Not decided)
  | 'got_it'
  | 'cant_do_it'
  | 'request_handoff'
  | 'cancel_handoff'
  | 'accept_handoff'
  | 'decline_handoff'
  | 'take_back' // assigner takes it back from the partner (rule a)
  | 'withdraw' // assigner makes it Not decided again (rule a)
  | 'edit'
  | 'delete'
  | 'mark_done'
  | 'restore';

/** Every action the viewer may take right now. The server re-checks each one. */
export function availableActions(c: Commitment, viewer: MemberId, now: LocalNow): Action[] {
  if (c.deletedAt) return ['restore'];
  const state = ownershipState(c, now);
  if (state === 'done' || state === 'past') return ['edit', 'delete'];
  const onDay = isOnTheDay(c, now);
  const out: Action[] = [];
  if (c.ownerId === null) {
    out.push('take', 'give');
  } else if (c.ownerId === viewer) {
    if (gotItState(c) === 'waiting' && !c.handoffRequestedAt) out.push('got_it');
    if (c.handoffRequestedAt) out.push('cancel_handoff');
    else out.push('request_handoff');
    if (!onDay) out.push('cant_do_it');
  } else {
    if (c.handoffRequestedAt) out.push('accept_handoff', 'decline_handoff');
    else if (c.assignedBy === viewer) {
      out.push('take_back');
      if (!onDay) out.push('withdraw');
    }
  }
  out.push('edit', 'mark_done', 'delete');
  return out;
}

export type InboxReason = 'handoff_request' | 'new_for_you' | 'not_decided';

/**
 * Needs action (FR5): only Not decided items (both partners), new assignments
 * to me until I tap Got it, and handoff requests to me.
 */
export function inboxReason(c: Commitment, viewer: MemberId, now: LocalNow): InboxReason | null {
  if (!isActive(c) || isPast(c, now)) return null;
  if (c.ownerId === null) return 'not_decided';
  if (c.ownerId !== viewer && c.handoffRequestedAt) return 'handoff_request';
  if (c.ownerId === viewer && gotItState(c) === 'waiting' && !c.handoffRequestedAt) return 'new_for_you';
  return null;
}

const INBOX_ORDER: Record<InboxReason, number> = { handoff_request: 0, new_for_you: 1, not_decided: 2 };

export function compareByWhen(a: Commitment, b: Commitment): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  // All-day items first within a day.
  const at = a.startTime ?? '';
  const bt = b.startTime ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

export function inbox(all: Commitment[], viewer: MemberId, now: LocalNow) {
  return all
    .map((c) => ({ c, reason: inboxReason(c, viewer, now) }))
    .filter((x): x is { c: Commitment; reason: InboxReason } => x.reason !== null)
    .sort((x, y) => INBOX_ORDER[x.reason] - INBOX_ORDER[y.reason] || compareByWhen(x.c, y.c));
}

/** Upcoming list (FR1): active, not past, grouped by date, soonest first. */
export function upcomingByDate(all: Commitment[], now: LocalNow): { date: LocalDate; items: Commitment[] }[] {
  const items = all.filter((c) => isActive(c) && !isPast(c, now)).sort(compareByWhen);
  const groups: { date: LocalDate; items: Commitment[] }[] = [];
  for (const c of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === c.date) last.items.push(c);
    else groups.push({ date: c.date, items: [c] });
  }
  return groups;
}

/** Days between today and the commitment (0 = today). */
export function daysUntil(date: LocalDate, now: LocalNow): number {
  const a = Date.parse(`${now.date}T00:00:00Z`);
  const b = Date.parse(`${date}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Busy checks against people's own calendars (FR13, FR2, FR3, FR4). Read
 * fresh at the moment of the action; after 2 seconds the action goes ahead
 * with the TeamHome-only check and says so.
 */
import type { Backend, BusyAnswer, CalendarStatus } from '../data/backend';
import { busyText, firstOverlap, windowOf } from '../../supabase/functions/_shared/calendar';
import { phoneBusy, phoneCalendarSupported } from './apple';
import { track } from '../telemetry/track';

export const BUSY_TIMEOUT_MS = 2000;

export interface BusyCheck {
  status: 'not_connected' | 'free' | 'busy' | 'failed';
  /** "09:00–17:00", never a title; with ", as of 3 hours ago" when the times are old. */
  when?: string;
  /** iPhone calendars of the partner: when their phone last sent busy times. */
  asOf?: string | null;
}

/** Busy times older than this get "as of …" next to them. */
export const STALE_BUSY_MS = 30 * 60_000;
/** A "free" answer older than this gets a short note. */
export const STALE_FREE_MS = 12 * 3_600_000;

/** "5 minutes ago", "3 hours ago", "2 days ago". */
export function ago(iso: string, now = new Date()): string {
  const mins = Math.max(1, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return mins === 1 ? '1 minute ago' : `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/**
 * The note added to the action's confirmation: couldn't check, or the
 * partner's phone hasn't sent busy times for a while. Empty when all is well.
 */
export function calendarNote(b: BusyCheck, who: 'me' | string, now = new Date()): string {
  if (b.status === 'failed')
    return who === 'me' ? " Couldn't check your calendar." : ` Couldn't check ${who}'s calendar.`;
  if (b.status === 'free' && who !== 'me' && b.asOf && now.getTime() - new Date(b.asOf).getTime() > STALE_FREE_MS) {
    return ` ${who}'s calendar was last updated ${ago(b.asOf, now)}.`;
  }
  if (b.status === 'free' && who !== 'me' && b.asOf === null)
    return ` ${who}'s calendar hasn't been shared from their phone yet.`;
  return '';
}

function timeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });
}

export async function checkBusy(opts: {
  backend: Backend;
  memberId: string;
  me: string;
  myCalendar: CalendarStatus | null;
  item: { date: string; startTime: string | null; endTime: string | null };
  timezone: string;
  timeoutMs?: number;
  now?: Date;
}): Promise<BusyCheck> {
  const w = windowOf(opts.item, opts.timezone);
  if (!w) return { status: 'not_connected' }; // all-day: never clashes
  const ask = async (): Promise<BusyAnswer> => {
    // My own iPhone calendar is read right here on the phone.
    if (opts.memberId === opts.me && opts.myCalendar?.provider === 'apple' && phoneCalendarSupported) {
      const hit = firstOverlap(await phoneBusy(w.start, w.end), w);
      return hit ? { status: 'busy', from: hit.start, to: hit.end } : { status: 'free' };
    }
    if (opts.memberId === opts.me && !opts.myCalendar?.provider) return { status: 'not_connected' };
    return opts.backend.busyAt(opts.memberId, w.start.toISOString(), w.end.toISOString());
  };
  const started = Date.now();
  const a = await timeout(ask(), opts.timeoutMs ?? BUSY_TIMEOUT_MS, { status: 'failed' } as BusyAnswer);
  // FR13 targets: answers within 1 second in 95% of cases, under 1% fail. Times and result only.
  if (a.status !== 'not_connected') track('freebusy_check', { result: a.status, latency_ms: Date.now() - started });
  const asOf = 'asOf' in a ? a.asOf : undefined;
  const now = opts.now ?? new Date();
  if (a.status === 'busy') {
    let when = busyText({ start: a.from, end: a.to }, opts.timezone);
    if (asOf && now.getTime() - new Date(asOf).getTime() > STALE_BUSY_MS) when += `, as of ${ago(asOf, now)}`;
    return { status: 'busy', when, asOf };
  }
  if (a.status === 'free') return asOf === undefined ? { status: 'free' } : { status: 'free', asOf };
  return { status: a.status };
}

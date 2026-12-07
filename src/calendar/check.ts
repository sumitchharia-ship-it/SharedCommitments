/**
 * Busy checks against people's own calendars (FR13, FR2, FR3, FR4). Read
 * fresh at the moment of the action; after 2 seconds the action goes ahead
 * with the TeamHome-only check and says so.
 */
import type { Backend, BusyAnswer, CalendarStatus } from '../data/backend';
import { busyText, firstOverlap, windowOf } from '../../supabase/functions/_shared/calendar';
import { phoneBusy, phoneCalendarSupported } from './apple';

export const BUSY_TIMEOUT_MS = 2000;

export interface BusyCheck {
  status: 'not_connected' | 'free' | 'busy' | 'failed';
  /** "09:00–17:00", never a title. */
  when?: string;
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
  const a = await timeout(ask(), opts.timeoutMs ?? BUSY_TIMEOUT_MS, { status: 'failed' } as BusyAnswer);
  if (a.status === 'busy') return { status: 'busy', when: busyText({ start: a.from, end: a.to }, opts.timezone) };
  return { status: a.status };
}

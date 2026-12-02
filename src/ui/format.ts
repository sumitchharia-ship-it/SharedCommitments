import { daysUntil, type LocalNow } from '../domain/rules';
import type { Commitment, LocalDate } from '../domain/types';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(date: LocalDate) {
  const d = new Date(`${date}T12:00:00Z`);
  return { dow: DAYS[d.getUTCDay()], day: d.getUTCDate(), mon: MONTHS[d.getUTCMonth()] };
}

/** "Sat 14 Nov" */
export function shortDate(date: LocalDate): string {
  const p = parts(date);
  return `${p.dow} ${p.day} ${p.mon}`;
}

/** "Today", "Tomorrow", or "Sat" for this week, else "Sat 14 Nov". */
export function relativeDay(date: LocalDate, now: LocalNow): string {
  const n = daysUntil(date, now);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n > 1 && n < 7) return parts(date).dow;
  return shortDate(date);
}

/** List header: "TODAY · TUE 10 NOV" or "THU 12 NOV". */
export function dayHeader(date: LocalDate, now: LocalNow): string {
  const n = daysUntil(date, now);
  const base = shortDate(date).toUpperCase();
  if (n === 0) return `TODAY · ${base}`;
  if (n === 1) return `TOMORROW · ${base}`;
  return base;
}

export function timeRange(c: Pick<Commitment, 'startTime' | 'endTime'>): string {
  if (!c.startTime) return 'All day';
  return c.endTime ? `${c.startTime} – ${c.endTime}` : c.startTime;
}

/** "Sat 14 Nov · 10:00" */
export function whenLong(c: Pick<Commitment, 'date' | 'startTime' | 'endTime'>): string {
  return c.startTime ? `${shortDate(c.date)} · ${timeRange(c)}` : `${shortDate(c.date)} · All day`;
}

/** "Sat 10:00", "Today 17:30", "Thu" */
export function whenShort(c: Pick<Commitment, 'date' | 'startTime'>, now: LocalNow): string {
  const d = relativeDay(c.date, now);
  return c.startTime ? `${d} ${c.startTime}` : d;
}

/** "Mon 09:12" from an ISO timestamp, in the space's time zone. */
export function stamp(iso: string, timezone: string): string {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return f.format(d).replace(',', '');
}

export function addDays(date: LocalDate, n: number): LocalDate {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Sun 15 – Sat 21 Nov", or "Sun 29 Nov – Sat 5 Dec" across a month. */
export function weekRange(start: LocalDate, end: LocalDate): string {
  const a = parts(start);
  const b = parts(end);
  return a.mon === b.mon ? `${a.dow} ${a.day} – ${b.dow} ${b.day} ${b.mon}` : `${a.dow} ${a.day} ${a.mon} – ${b.dow} ${b.day} ${b.mon}`;
}

/** "Sunday 15 November", for screen readers. */
export function longDate(date: LocalDate): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${FULL_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${FULL_MONTHS[d.getUTCMonth()]}`;
}

/** "SUN" */
export function dayAbbrev(date: LocalDate): string {
  return parts(date).dow.toUpperCase();
}

/** Day of month as a number, "15". */
export function dayNumber(date: LocalDate): string {
  return String(parts(date).day);
}

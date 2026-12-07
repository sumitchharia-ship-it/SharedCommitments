/**
 * Reads the day, time and place out of text shared from another app, so the
 * Add sheet can fill them in (share-sheet capture, FR1). Plain pattern
 * matching on the phone: nothing is sent anywhere, and anything not found is
 * simply left for the person to fill in. Whatever is found is shown for the
 * person to check before saving.
 */
import type { LocalDate, LocalTime } from '../domain/types';

export interface ParsedDetails {
  date: LocalDate | null;
  startTime: LocalTime | null;
  endTime: LocalTime | null;
  location: string | null;
  /** The title with the found day and time taken out ("Dentist Sat 10:00" -> "Dentist"). */
  title: string;
}

export interface ParseContext {
  /** Today in the couple's time zone. */
  today: LocalDate;
  /** True where 03/04 means March 4 (US time zones). Otherwise 3 April. */
  monthFirst?: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const MONTH_RE =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_RE =
  '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const ORD = '(?:st|nd|rd|th)?';

function pad(n: number) {
  return String(n).padStart(2, '0');
}
function iso(y: number, m: number, d: number): LocalDate | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // 31 Feb
  return `${y}-${pad(m)}-${pad(d)}`;
}
function addDays(date: LocalDate, n: number): LocalDate {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function weekdayOf(date: LocalDate): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}
/** A day and month with no year: this year, or next year if that has passed. */
function nextYearly(today: LocalDate, m: number, d: number): LocalDate | null {
  const y = Number(today.slice(0, 4));
  const thisYear = iso(y, m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return iso(y + 1, m, d);
}

interface Hit {
  start: number;
  end: number;
}

function findDate(text: string, ctx: ParseContext): { date: LocalDate; hit: Hit } | null {
  const { today } = ctx;
  const tries: { re: RegExp; f: (m: RegExpExecArray) => LocalDate | null }[] = [
    // 2026-12-14
    { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, f: (m) => iso(+m[1], +m[2], +m[3]) },
    // Sat 14 Dec 2026, 14th December, 14 Dec
    {
      re: new RegExp(
        `\\b(?:${WEEKDAY_RE},?\\s+)?(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MONTH_RE}\\.?(?:,?\\s+(\\d{4}))?\\b`,
        'i',
      ),
      f: (m) => {
        const mo = MONTHS[m[3].slice(0, 3).toLowerCase() === 'sep' ? 'sep' : m[3].slice(0, 3).toLowerCase()];
        return m[4] ? iso(+m[4], mo, +m[2]) : nextYearly(today, mo, +m[2]);
      },
    },
    // Saturday, December 14th 2026, Dec 14
    {
      re: new RegExp(`\\b(?:${WEEKDAY_RE},?\\s+)?${MONTH_RE}\\.?\\s+(\\d{1,2})${ORD}(?:,?\\s+(\\d{4}))?\\b`, 'i'),
      f: (m) => {
        const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
        return m[4] ? iso(+m[4], mo, +m[3]) : nextYearly(today, mo, +m[3]);
      },
    },
    // 14/12, 14/12/2026, 14.12.26 (day first unless the space is in the US)
    {
      re: /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2}|\d{4}))?\b(?![:.]\d)/,
      f: (m) => {
        const [a, b] = [+m[1], +m[2]];
        const [d, mo] = ctx.monthFirst ? [b, a] : [a, b];
        if (!m[3]) return nextYearly(today, mo, d);
        const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
        return iso(y, mo, d);
      },
    },
    // today, tonight, tomorrow
    { re: /\b(today|tonight|this evening|this afternoon|this morning)\b/i, f: () => today },
    { re: /\b(tomorrow|tmrw|tmr)\b/i, f: () => addDays(today, 1) },
    // (next|this) Saturday
    {
      re: new RegExp(`\\b(next|this|on)?\\s*${WEEKDAY_RE}\\b`, 'i'),
      f: (m) => {
        const want = WEEKDAYS.indexOf(m[2].slice(0, 3).toLowerCase());
        let diff = (want - weekdayOf(today) + 7) % 7;
        if (m[1]?.toLowerCase() === 'next' && diff === 0) diff = 7;
        return addDays(today, diff);
      },
    },
  ];
  for (const t of tries) {
    const m = t.re.exec(text);
    if (!m) continue;
    const date = t.f(m);
    if (date) return { date, hit: { start: m.index, end: m.index + m[0].length } };
  }
  return null;
}

function to24(h: number, min: number, ampm: string | undefined): string | null {
  if (min > 59) return null;
  const ap = ampm?.toLowerCase().replace(/\./g, '');
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap.startsWith('p') && h !== 12) h += 12;
    if (ap.startsWith('a') && h === 12) h = 0;
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(min)}`;
}

const AMPM = '(a\\.?m\\.?|p\\.?m\\.?)';
const T = `(\\d{1,2})(?:[:.](\\d{2}))?[ \\t]*${AMPM}?`;

function findTimes(text: string): { start: LocalTime; end: LocalTime | null; hit: Hit } | null {
  // 10-11am, 10:00 – 11:30, 3pm to 4pm, from 6 until 7.30pm
  const range = new RegExp(`(?:\\bfrom\\s+)?\\b${T}\\s*(?:-|–|—|to|until|till)\\s*${T}(?![\\d/])`, 'i');
  const rm = range.exec(text);
  if (rm) {
    const endAp = rm[6];
    const startAp = rm[3] ?? endAp; // "10-11am": both am
    const hasMarker = rm[2] || rm[3] || rm[5] || rm[6];
    if (hasMarker) {
      let start = to24(+rm[1], +(rm[2] ?? 0), startAp);
      const end = to24(+rm[4], +(rm[5] ?? 0), endAp);
      // "11-1pm": start was the morning
      if (start && end && !rm[3] && endAp && start > end) start = to24(+rm[1], +(rm[2] ?? 0), 'am');
      if (start && end && end > start) return { start, end, hit: { start: rm.index, end: rm.index + rm[0].length } };
    }
  }
  const single: RegExp[] = [
    new RegExp(`\\b(\\d{1,2})[:.](\\d{2})[ \\t]*${AMPM}?(?![\\d/.])`, 'i'), // 10:00, 10.30, 3:30 pm
    new RegExp(`\\b(\\d{1,2})()\\s*${AMPM}`, 'i'), // 3pm
  ];
  for (const re of single) {
    const m = re.exec(text);
    if (!m) continue;
    const t = to24(+m[1], +(m[2] || 0), m[3]);
    if (t) return { start: t, end: null, hit: { start: m.index, end: m.index + m[0].length } };
  }
  const word = /\b(noon|midday)\b/i.exec(text);
  if (word) return { start: '12:00', end: null, hit: { start: word.index, end: word.index + word[0].length } };
  return null;
}

function findLocation(text: string): string | null {
  const labelled = /^(?:where|location|venue|address|place)\s*[:\-]\s*(.+)$/im.exec(text);
  if (labelled) return tidyPlace(labelled[1]);
  // "at Bright Smile Dental, 14 High St" (a capitalised name after "at")
  const at = /\b(?:at|@)\s+((?:the\s+)?[A-Z0-9][\w'&.-]*(?:[ ,]+(?:[A-Z0-9][\w'&.-]*|of|the|and|on|St|Rd))*)/.exec(
    text,
  );
  if (at) {
    const place = tidyPlace(at[1]);
    if (place && !/^\d{1,2}([:.]\d{2})?\s*(am|pm)?$/i.test(place) && !new RegExp(`^${WEEKDAY_RE}\\b`, 'i').test(place))
      return place;
  }
  return null;
}
function tidyPlace(s: string): string | null {
  const p = s
    .replace(/\s+/g, ' ')
    .replace(/[\s,.;:-]+$/, '')
    .trim();
  return p.length >= 2 && p.length <= 120 ? p : null;
}

function cutOut(title: string, parts: string[]): string {
  let t = title;
  for (const p of parts) if (p) t = t.replace(p, ' ');
  t = t
    .replace(/\s+/g, ' ')
    .replace(/\s*[,(\-–—:]\s*$/, '')
    .replace(/\s+\b(on|at|from|this|next)\s*$/i, '')
    .replace(/^\s*(on|at)\s+/i, '')
    .replace(/\(\s*\)/g, '')
    .trim();
  return t;
}

/** Finds the day, time and place in shared text. `title` is the line used as the title. */
export function parseDetails(text: string, title: string, ctx: ParseContext): ParsedDetails {
  const all = `${title}\n${text}`;
  const d = findDate(all, ctx);
  const date = d && d.date >= ctx.today ? d.date : null; // an old date is more likely a sent-on date
  // Blank out the date first so "14.12.26" isn't read as a time.
  const withoutDate = d ? all.slice(0, d.hit.start) + ' '.repeat(d.hit.end - d.hit.start) + all.slice(d.hit.end) : all;
  const t = findTimes(withoutDate);
  const location = findLocation(all);

  // Take the found day and time out of the title, when they came from it.
  const fromTitle: string[] = [];
  if (date && d && d.hit.start < title.length) fromTitle.push(all.slice(d.hit.start, d.hit.end));
  if (t && t.hit.start < title.length) fromTitle.push(withoutDate.slice(t.hit.start, t.hit.end).trim());
  if (location && title.includes(location)) fromTitle.push(location);
  let cleanTitle = fromTitle.length ? cutOut(title, fromTitle) : title;
  if (cleanTitle.length < 2) cleanTitle = title;

  return { date, startTime: t?.start ?? null, endTime: t?.end ?? null, location, title: cleanTitle };
}

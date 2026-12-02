/**
 * Week view of Upcoming (PRD v0.10, FR1 "One Upcoming tab with a List / Week
 * switch" and "Compact Week strip").
 *
 * Pure date maths and grouping, so the screen stays thin and the rules are
 * tested. Dates are the couple's local "YYYY-MM-DD" strings, as everywhere else.
 */
import { compareByWhen, isPast, type LocalNow } from './rules';
import type { Commitment, LocalDate, MemberId } from './types';

/** 0 = Sunday … 6 = Saturday, as Date#getUTCDay. */
export type FirstDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function toUtc(date: LocalDate): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function shiftDays(date: LocalDate, n: number): LocalDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dayOfWeek(date: LocalDate): FirstDay {
  return toUtc(date).getUTCDay() as FirstDay;
}

/** The first day of the week holding `date`, given the phone's first day of the week. */
export function weekStart(date: LocalDate, firstDay: FirstDay = 0): LocalDate {
  const back = (dayOfWeek(date) - firstDay + 7) % 7;
  return shiftDays(date, -back);
}

export function weekDates(start: LocalDate): LocalDate[] {
  return Array.from({ length: 7 }, (_, i) => shiftDays(start, i));
}

/**
 * One marker per item in the strip: whose it is, or Not decided (drawn as an
 * open, dashed circle so it is never told apart by colour alone).
 */
export type Marker = { kind: 'owner'; ownerId: MemberId } | { kind: 'not_decided' };

export interface WeekDay {
  date: LocalDate;
  items: Commitment[];
  markers: Marker[];
  notDecided: number;
}

export interface Week {
  start: LocalDate;
  end: LocalDate;
  days: WeekDay[];
  /** Not decided items in this week that have not happened yet: what the couple still has to settle. */
  openNotDecided: number;
  total: number;
}

/**
 * Everything in the week, including days that have already gone, so the
 * week reads as a whole. Deleted items are left out; done ones stay (shown
 * as done). Past Not decided items don't count as still open.
 */
export function buildWeek(all: Commitment[], start: LocalDate, now: LocalNow): Week {
  const dates = weekDates(start);
  const end = dates[6];
  const inWeek = all.filter((c) => c.deletedAt === null && c.date >= start && c.date <= end).sort(compareByWhen);
  const days: WeekDay[] = dates.map((date) => {
    const items = inWeek.filter((c) => c.date === date);
    const markers: Marker[] = items.map((c) =>
      c.ownerId === null ? { kind: 'not_decided' } : { kind: 'owner', ownerId: c.ownerId },
    );
    return { date, items, markers, notDecided: items.filter((c) => c.ownerId === null).length };
  });
  const openNotDecided = inWeek.filter((c) => c.ownerId === null && c.doneAt === null && !isPast(c, now)).length;
  return { start, end, days, openNotDecided, total: inWeek.length };
}

/** At most `max` markers fit under a day; the rest become "+n". */
export function visibleMarkers(markers: Marker[], max = 3): { shown: Marker[]; more: number } {
  if (markers.length <= max) return { shown: markers, more: 0 };
  return { shown: markers.slice(0, max - 1), more: markers.length - (max - 1) };
}

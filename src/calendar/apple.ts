/**
 * The phone's own calendar (FR13, iPhone): TeamHome keeps a calendar named
 * "TeamHome" on the phone and writes commitments into it, and reads when
 * the person is busy (times only) from their other calendars. Nothing here
 * runs on the web or in Expo Go.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Calendar from 'expo-calendar/legacy';
import { Platform } from 'react-native';
import {
  addDays,
  DEFAULT_MINUTES,
  eventText,
  syncPlan,
  type BusyBlock,
  type CalCommitment,
  type CalendarScope,
  type CalLink,
  zonedInstant,
} from '../../supabase/functions/_shared/calendar';

export const phoneCalendarSupported = Platform.OS === 'ios';

const CAL_KEY = 'th.phoneCalendarId';
const LINKS_KEY = 'th.phoneCalendarLinks';
/** How far ahead busy blocks are sent for the partner's checks. */
export const BUSY_DAYS = 60;

export async function askPermission(): Promise<boolean> {
  const r = await Calendar.requestCalendarPermissionsAsync();
  return r.granted;
}

async function permitted(): Promise<boolean> {
  if (!phoneCalendarSupported) return false;
  return (await Calendar.getCalendarPermissionsAsync()).granted;
}

/** The TeamHome calendar on this phone, made if missing. */
export async function teamHomeCalendarId(): Promise<string> {
  const saved = await AsyncStorage.getItem(CAL_KEY);
  const all = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  if (saved && all.some((c) => c.id === saved)) return saved;
  const found = all.find((c) => c.title === 'TeamHome' && c.allowsModifications);
  if (found) {
    await AsyncStorage.setItem(CAL_KEY, found.id);
    return found.id;
  }
  const def = await Calendar.getDefaultCalendarAsync();
  const id = await Calendar.createCalendarAsync({
    title: 'TeamHome',
    color: '#3E5C52',
    entityType: Calendar.EntityTypes.EVENT,
    sourceId: def.source.id,
    source: def.source,
    name: 'TeamHome',
    ownerAccount: 'personal',
    accessLevel: Calendar.CalendarAccessLevel.OWNER,
  });
  await AsyncStorage.setItem(CAL_KEY, id);
  await AsyncStorage.removeItem(LINKS_KEY);
  return id;
}

async function links(): Promise<CalLink[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(LINKS_KEY)) ?? '[]') as CalLink[];
  } catch {
    return [];
  }
}

function eventDetails(c: CalCommitment, me: string, names: Record<string, string>, timezone: string) {
  const t = eventText(c, me, names);
  const base = { title: t.title, notes: t.notes, location: c.location ?? '', availability: Calendar.Availability.FREE };
  if (!c.startTime) {
    return {
      ...base,
      allDay: true,
      startDate: new Date(`${c.date}T12:00:00Z`),
      endDate: new Date(`${c.date}T12:00:00Z`),
      timeZone: timezone,
    };
  }
  // Wall-clock times in the couple's zone.
  const start = zonedInstant(c.date, c.startTime, timezone);
  const end = c.endTime
    ? zonedInstant(c.date, c.endTime, timezone)
    : new Date(start.getTime() + DEFAULT_MINUTES * 60_000);
  return { ...base, allDay: false, startDate: start, endDate: end, timeZone: timezone };
}

/** Bring the TeamHome calendar on this phone in line with the space. */
export async function syncPhoneCalendar(
  commitments: CalCommitment[],
  scope: CalendarScope,
  me: string,
  names: Record<string, string>,
  timezone: string,
): Promise<void> {
  if (!(await permitted())) return;
  const calId = await teamHomeCalendarId();
  const current = await links();
  const known = new Set(commitments.map((c) => c.id));
  // Links to items no longer in the space are removed too.
  const plan = syncPlan(
    commitments,
    current.map((l) => ({ ...l, gone: !known.has(l.commitmentId) })),
    scope,
    me,
  );
  const next = new Map(current.map((l) => [l.commitmentId, l]));
  for (const c of plan.create) {
    const id = await Calendar.createEventAsync(calId, eventDetails(c, me, names, timezone));
    next.set(c.id, { commitmentId: c.id, externalId: id, version: c.version });
  }
  for (const { c, externalId } of plan.update) {
    try {
      await Calendar.updateEventAsync(externalId, eventDetails(c, me, names, timezone));
      next.set(c.id, { commitmentId: c.id, externalId, version: c.version });
    } catch {
      // Deleted on the phone: write it again.
      const id = await Calendar.createEventAsync(calId, eventDetails(c, me, names, timezone));
      next.set(c.id, { commitmentId: c.id, externalId: id, version: c.version });
    }
  }
  for (const r of plan.remove) {
    await Calendar.deleteEventAsync(r.externalId).catch(() => {});
    next.delete(r.commitmentId);
  }
  await AsyncStorage.setItem(LINKS_KEY, JSON.stringify([...next.values()]));
}

/** Busy blocks from the person's other calendars: start and end only. */
export async function phoneBusy(from: Date, to: Date): Promise<BusyBlock[]> {
  if (!(await permitted())) throw new Error('no_permission');
  const own = await AsyncStorage.getItem(CAL_KEY);
  const cals = (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)).filter((c) => c.id !== own);
  if (!cals.length) return [];
  const events = await Calendar.getEventsAsync(
    cals.map((c) => c.id),
    from,
    to,
  );
  return events
    .filter((e) => !e.allDay && e.availability !== Calendar.Availability.FREE)
    .map((e) => ({ start: new Date(e.startDate).toISOString(), end: new Date(e.endDate).toISOString() }))
    .filter((b) => b.end > b.start);
}

/** For the partner's checks: the next 60 days, sent when the app opens. */
export async function busyForUpload(now = new Date()) {
  const from = new Date(now.getTime() - 86_400_000);
  const to = new Date(`${addDays(now.toISOString().slice(0, 10), BUSY_DAYS)}T00:00:00Z`);
  return { from: from.toISOString(), to: to.toISOString(), blocks: await phoneBusy(from, to) };
}

/** Disconnect: remove the TeamHome calendar from this phone. */
export async function removePhoneCalendar(): Promise<void> {
  const id = await AsyncStorage.getItem(CAL_KEY);
  if (id && (await permitted())) await Calendar.deleteCalendarAsync(id).catch(() => {});
  await AsyncStorage.multiRemove([CAL_KEY, LINKS_KEY]);
}

import { getCalendars } from 'expo-localization';
import type { FirstDay } from '../domain/week';

/**
 * First day of the week from the phone's settings (Non-functional
 * requirements, "Language and formats"). TeamHome's default is Sunday (FR1),
 * used whenever the phone doesn't say.
 */
export function firstDayOfWeek(): FirstDay {
  try {
    const w = getCalendars()[0]?.firstWeekday; // 1 = Sunday … 7 = Saturday
    if (typeof w === 'number' && w >= 1 && w <= 7) return (w - 1) as FirstDay;
  } catch {
    // Fall through to the default.
  }
  return 0;
}

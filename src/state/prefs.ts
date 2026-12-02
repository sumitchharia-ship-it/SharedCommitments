import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Small per-person preferences kept on the device. Each read and write is
 * wrapped so a blocked or missing store never breaks the screen; the app
 * just falls back to its default.
 */
export type UpcomingView = 'list' | 'week';

const key = (memberId: string) => `teamhome.upcomingView.${memberId}`;

/** The List / Week switch remembers the last choice per user (FR1). */
export async function loadUpcomingView(memberId: string): Promise<UpcomingView | null> {
  try {
    const v = await AsyncStorage.getItem(key(memberId));
    return v === 'list' || v === 'week' ? v : null;
  } catch {
    return null;
  }
}

export async function saveUpcomingView(memberId: string, view: UpcomingView): Promise<void> {
  try {
    await AsyncStorage.setItem(key(memberId), view);
  } catch {
    // Not remembered this time; nothing else depends on it.
  }
}

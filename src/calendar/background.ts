/**
 * Background refresh for iPhone calendars (FR13). iOS freezes apps that are
 * not on screen, so the partner's phone can't answer a busy check live. This
 * asks iOS to wake TeamHome now and then (iOS picks when, usually every few
 * hours) to send fresh busy times, on top of the upload each time the app opens.
 *
 * The task must be defined when the app's JavaScript first loads, so this file
 * is imported at the top of the root layout.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { makeClient, supabaseConfig, SupabaseBackend } from '../data/supabaseBackend';
import { busyForUpload, phoneCalendarSupported } from './apple';

export const BUSY_TASK = 'teamhome-busy-upload';
/** iOS treats this as "no more often than"; real runs are usually further apart. */
const EVERY_MINUTES = 60;
const ON_KEY = 'th.calendar.background';

if (phoneCalendarSupported) {
  TaskManager.defineTask(BUSY_TASK, async () => {
    try {
      if ((await AsyncStorage.getItem(ON_KEY)) !== '1') return BackgroundTask.BackgroundTaskResult.Success;
      const cfg = supabaseConfig();
      if (!cfg) return BackgroundTask.BackgroundTaskResult.Success;
      const backend = new SupabaseBackend(makeClient(cfg.url, cfg.key));
      const status = await backend.calendarStatus();
      if (status.provider !== 'apple') {
        await AsyncStorage.removeItem(ON_KEY);
        return BackgroundTask.BackgroundTaskResult.Success;
      }
      const b = await busyForUpload();
      await backend.uploadBusy(b.from, b.to, b.blocks);
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Turn the background refresh on while this phone's calendar is connected, off otherwise. */
export async function setBackgroundBusyUpload(on: boolean): Promise<void> {
  if (!phoneCalendarSupported) return;
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(BUSY_TASK);
    if (on) {
      await AsyncStorage.setItem(ON_KEY, '1');
      if (!registered) await BackgroundTask.registerTaskAsync(BUSY_TASK, { minimumInterval: EVERY_MINUTES });
    } else {
      await AsyncStorage.removeItem(ON_KEY);
      if (registered) await BackgroundTask.unregisterTaskAsync(BUSY_TASK);
    }
  } catch {
    // Background refresh turned off in iOS Settings: the upload on app open still works.
  }
}

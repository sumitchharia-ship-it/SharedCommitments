/**
 * Push on the device (FR11): permission, the Expo push token, and the
 * notification buttons. Nothing here runs on web; the demo backend never
 * asks the OS for anything.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Backend } from '../data/backend';
import { DemoBackend } from '../data/demoBackend';
import { NOTIFICATION_ACTIONS as A } from './actions';

export const pushSupported = Platform.OS === 'ios' || Platform.OS === 'android';

let currentToken: string | null = null;

/** Show notifications that arrive while the app is open, quietly. */
export function configureForeground() {
  if (!pushSupported) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Buttons per notification type. Got it, Accept, Decline, I'll do it and Give
 * run without opening the app; Can't do it and Ask to hand off need a reason,
 * so they open it.
 */
export async function registerCategories(partnerName: string) {
  if (!pushSupported) return;
  const quick = { opensAppToForeground: false };
  const open = { opensAppToForeground: true };
  await Promise.all([
    Notifications.setNotificationCategoryAsync('assignment', [
      { identifier: A.gotIt, buttonTitle: 'Got it', options: quick },
      { identifier: A.cantDoIt, buttonTitle: "Can't do it", options: open },
    ]),
    Notifications.setNotificationCategoryAsync('assignment_today', [
      { identifier: A.gotIt, buttonTitle: 'Got it', options: quick },
      { identifier: A.askHandoff, buttonTitle: 'Ask to hand off', options: open },
    ]),
    Notifications.setNotificationCategoryAsync('handoff', [
      { identifier: A.accept, buttonTitle: 'Accept', options: quick },
      { identifier: A.decline, buttonTitle: 'Decline', options: quick },
    ]),
    Notifications.setNotificationCategoryAsync('time_changed', [
      { identifier: A.gotIt, buttonTitle: 'Got it', options: quick },
    ]),
    // FR12: an emailed assignment with an unsure field opens the check first.
    Notifications.setNotificationCategoryAsync('assignment_check', [
      { identifier: A.check, buttonTitle: 'Check it', options: open },
      { identifier: A.cantDoIt, buttonTitle: "Can't do it", options: open },
    ]),
    Notifications.setNotificationCategoryAsync('email_added', [
      { identifier: A.edit, buttonTitle: 'Edit', options: open },
      { identifier: A.delete, buttonTitle: 'Delete', options: { opensAppToForeground: false, isDestructive: true } },
    ]),
    Notifications.setNotificationCategoryAsync('not_decided', [
      { identifier: A.take, buttonTitle: "I'll do it", options: quick },
      { identifier: A.give, buttonTitle: `Give to ${partnerName}`, options: quick },
    ]),
  ]);
}

async function expoToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ||
    Constants.easConfig?.projectId;
  if (!projectId) return null;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'TeamHome',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  return data;
}

export type TurnOnResult = 'granted' | 'denied' | 'unavailable';

/**
 * Ask the OS for permission (after our own primer) and register this
 * device. Returns whether email updates were switched off as a result, so the
 * app can say so once.
 */
export async function turnOnPush(backend: Backend): Promise<{ result: TurnOnResult; explainEmailSwitch: boolean }> {
  if (backend instanceof DemoBackend || !pushSupported) {
    // Demo on a phone or simulator still asks the OS, so test notifications can show.
    if (pushSupported) await Notifications.requestPermissionsAsync().catch(() => null);
    await backend.recordPushPrompt('granted');
    const r = await backend.registerPushDevice('demo', 'ios');
    return { result: 'granted', explainEmailSwitch: r.explainEmailSwitch };
  }
  const existing = await Notifications.getPermissionsAsync();
  const status = existing.granted ? existing : await Notifications.requestPermissionsAsync();
  if (!status.granted) {
    await backend.recordPushPrompt('denied');
    return { result: 'denied', explainEmailSwitch: false };
  }
  await backend.recordPushPrompt('granted');
  return syncPushToken(backend);
}

/** On launch: if permission is already granted, make sure the server has this device. */
export async function syncPushToken(backend: Backend): Promise<{ result: TurnOnResult; explainEmailSwitch: boolean }> {
  if (backend instanceof DemoBackend || !pushSupported) return { result: 'unavailable', explainEmailSwitch: false };
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return { result: 'denied', explainEmailSwitch: false };
  const token = await expoToken().catch(() => null);
  if (!token) return { result: 'unavailable', explainEmailSwitch: false };
  currentToken = token;
  const r = await backend.registerPushDevice(token, Platform.OS === 'ios' ? 'ios' : 'android');
  return { result: 'granted', explainEmailSwitch: r.explainEmailSwitch };
}

/** Before signing out, so the next person on this phone doesn't get our notifications. */
export async function forgetThisDevice(backend: Backend) {
  if (currentToken) await backend.unregisterPushDevice(currentToken).catch(() => {});
  currentToken = null;
}

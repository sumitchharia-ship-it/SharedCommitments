/**
 * Starts and stops usage tracking with the signed-in person, records each
 * time the app comes to the front (with whether notifications are allowed,
 * for the disable-rate guardrail) and sends what's queued every 30 seconds
 * and when the app goes to the background.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { pushSupported } from '../notify/push';
import { useApp } from '../state/AppState';
import { configureTelemetry, flush, setSink, track } from './track';

configureTelemetry({
  storage: AsyncStorage,
  platform: Platform.OS,
  appVersion: String(Constants.expoConfig?.version ?? '0'),
});

async function pushState(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (!pushSupported) return 'unsupported';
  try {
    const p = await Notifications.getPermissionsAsync();
    return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export function TelemetryHost() {
  const { backend, me, usageSharing } = useApp();
  const on = backend.mode === 'supabase' && !!me && usageSharing === true;
  const off = backend.mode === 'demo' || usageSharing === false;

  useEffect(() => {
    if (off) setSink(null);
  }, [off]);

  useEffect(() => {
    if (!on) return;
    setSink((events) => backend.trackEvents(events));
    const opened = async (cold: boolean) => track('app_open', { push: await pushState(), cold });
    void opened(true);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void opened(false);
      else if (s === 'background' || s === 'inactive') void flush();
    });
    const timer = setInterval(() => void flush(), 30_000);
    return () => {
      sub.remove();
      clearInterval(timer);
      void flush();
    };
  }, [on, backend, me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

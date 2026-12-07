/**
 * Keeps this phone's TeamHome calendar up to date (FR13, iPhone): writes
 * changes a moment after they happen, and sends busy times (start and end
 * only) for the partner's checks each time the app comes to the front, and
 * lets iOS wake the app now and then to send them again (background.ts).
 */
import { useEffect, useRef } from 'react';
import { AppState as RNAppState } from 'react-native';
import { useApp } from '../state/AppState';
import { busyForUpload, phoneCalendarSupported, syncPhoneCalendar } from './apple';
import { setBackgroundBusyUpload } from './background';

export function PhoneCalendarHost() {
  const { calendar, snapshot, backend } = useApp();
  const on = phoneCalendarSupported && calendar?.provider === 'apple' && !!snapshot;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!on || !snapshot) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const names = Object.fromEntries(snapshot.members.map((m) => [m.id, m.displayName]));
      syncPhoneCalendar(snapshot.commitments, calendar!.scope, snapshot.me, names, snapshot.space.timezone).catch(
        () => {},
      );
    }, 1000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [on, snapshot, calendar]);

  useEffect(() => {
    if (!phoneCalendarSupported || !snapshot) return;
    setBackgroundBusyUpload(calendar?.provider === 'apple');
  }, [calendar?.provider, !!snapshot]);

  useEffect(() => {
    if (!on) return;
    const upload = () =>
      busyForUpload()
        .then((b) => backend.uploadBusy(b.from, b.to, b.blocks))
        .catch(() => {});
    upload();
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') upload();
    });
    return () => sub.remove();
  }, [on, backend]);

  return null;
}

/**
 * Everything notification-related that lives at the app root:
 * - handles taps on notifications and their buttons (FR11),
 * - keeps this device registered for push,
 * - shows our own primer before the OS permission prompt, at a moment when a
 *   notification is obviously useful (first assignment, or after sharing the
 *   invite), at most twice.
 */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/AppState';
import { Button } from '../ui/components';
import { color, font } from '../ui/theme';
import { track } from '../telemetry/track';
import { handleNotificationAction } from './actions';
import { configureForeground, pushSupported, registerCategories, syncPushToken, turnOnPush } from './push';

export const MAX_PUSH_PROMPTS = 2;
export const EMAIL_SWITCH_MESSAGE = "Notifications are on, so we've turned off email updates. Change this in You.";

type Listener = () => void;
const primerListeners = new Set<Listener>();
/** Ask for the primer now (e.g. right after the invite is shared). It decides whether to show. */
export function requestPushPrimer() {
  primerListeners.forEach((l) => l());
}

export function NotifyHost() {
  const { backend, snapshot, partner, me, refresh, showToast } = useApp();
  const [primer, setPrimer] = useState(false);
  const [busy, setBusy] = useState(false);
  const shownThisSession = useRef(false);
  const insets = useSafeAreaInsets();
  const p = partner?.displayName ?? 'your partner';

  // Device setup once we know who we are.
  useEffect(() => {
    if (!me) return;
    configureForeground();
    registerCategories(partner?.displayName ?? 'partner').catch(() => {});
    syncPushToken(backend)
      .then((r) => r.explainEmailSwitch && showToast(EMAIL_SWITCH_MESSAGE, undefined, 7000))
      .catch(() => {});
  }, [backend, me?.id, partner?.displayName]); // eslint-disable-line react-hooks/exhaustive-deps

  // Taps on notifications and their buttons, including the one that launched the app.
  useEffect(() => {
    if (!pushSupported || !me) return;
    const handle = async (r: Notifications.NotificationResponse | null) => {
      if (!r) return;
      const data = r.notification.request.content.data as { commitmentId?: string | null; kind?: string };
      // H11: how quickly a notification is acted on. Kind and button only.
      const shownAt = r.notification.date;
      track('notification_opened', {
        kind: data.kind ?? 'unknown',
        action: r.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER ? 'open' : r.actionIdentifier,
        ...(shownAt ? { latency_min: Math.max(0, (Date.now() - shownAt) / 60000) } : {}),
      });
      const result = await handleNotificationAction(backend, r.actionIdentifier, data);
      await Notifications.clearLastNotificationResponseAsync().catch(() => {});
      await refresh();
      if (result.kind === 'done') showToast(result.message);
      else {
        router.push(result.path as never);
        if (result.kind === 'changed') showToast(result.message);
      }
    };
    Notifications.getLastNotificationResponseAsync()
      .then(handle)
      .catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      handle(r).catch(() => {});
    });
    return () => sub.remove();
  }, [backend, me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const maybeShowPrimer = useCallback(async () => {
    if (shownThisSession.current) return;
    const s = await backend.notificationSettings().catch(() => null);
    if (!s || s.hasDevice || s.pushStatus === 'granted' || s.pushPromptCount >= MAX_PUSH_PROMPTS) return;
    shownThisSession.current = true;
    setPrimer(true);
  }, [backend]);

  useEffect(() => {
    primerListeners.add(maybeShowPrimer);
    return () => {
      primerListeners.delete(maybeShowPrimer);
    };
  }, [maybeShowPrimer]);

  // First assignment sent or received: that's when a notification obviously helps.
  const hasAssignment = !!snapshot?.commitments.some((c) => c.assignedBy && !c.deletedAt);
  useEffect(() => {
    if (hasAssignment) {
      const t = setTimeout(maybeShowPrimer, 1500); // let the "assigned" toast land first
      return () => clearTimeout(t);
    }
  }, [hasAssignment, maybeShowPrimer]);

  const turnOn = async () => {
    setBusy(true);
    try {
      const r = await turnOnPush(backend);
      setPrimer(false);
      if (r.result === 'granted') {
        showToast(
          r.explainEmailSwitch
            ? EMAIL_SWITCH_MESSAGE
            : "Notifications are on. We'll only buzz when something needs you.",
          undefined,
          7000,
        );
      } else if (r.result === 'denied') {
        showToast("Notifications stay off. We'll email you instead. You can turn them on in You.", undefined, 7000);
      }
    } finally {
      setBusy(false);
    }
  };

  const notNow = async () => {
    setPrimer(false);
    await backend.recordPushPrompt('denied').catch(() => {});
  };

  return (
    <Modal visible={primer} transparent animationType="slide" onRequestClose={notNow}>
      <Pressable style={st.scrim} onPress={notNow} accessibilityLabel="Not now" />
      <View style={[st.sheet, { paddingBottom: 20 + insets.bottom }]} accessibilityViewIsModal>
        <Text style={st.h} accessibilityRole="header">
          Know when something needs you
        </Text>
        <Text style={st.body}>We only notify you when something needs you:</Text>
        <View style={{ gap: 6 }}>
          <Text style={st.item}>• {p} assigns you something</Text>
          <Text style={st.item}>• {p} asks you to take something over</Text>
          <Text style={st.item}>• The time changes on something you've got</Text>
          <Text style={st.item}>• A reminder the day before</Text>
        </View>
        <Text style={st.meta}>
          Nothing buzzes between 22:00 and 07:00. Without notifications, we'll email you instead.
        </Text>
        <Button title="Turn on notifications" busy={busy} onPress={turnOn} />
        <Button title="Not now" kind="link" onPress={notNow} />
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(20,28,24,0.4)' },
  sheet: {
    backgroundColor: color.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 12,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  h: { fontFamily: font.serif, fontSize: 24, color: color.text },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.textSecondary },
  item: { fontFamily: font.medium, fontSize: 15, color: color.text },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 19, color: color.muted },
});

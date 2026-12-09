/**
 * You > Your calendar (FR13), and the one-time "Add to your calendar?" card
 * on Upcoming (asked at most once per person, on first use).
 */
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { DemoBackend } from '../data/demoBackend';
import { useApp } from '../state/AppState';
import { Button, Card, SectionLabel } from '../ui/components';
import { color, font } from '../ui/theme';
import { askPermission, removePhoneCalendar, phoneCalendarSupported } from './apple';
import { track } from '../telemetry/track';

const WHY =
  "TeamHome adds your shared items to its own calendar and reads only when you're busy, never what your events are.";

function useConnect() {
  const { backend, showToast, refreshCalendar, partner } = useApp();
  const [working, setWorking] = useState(false);
  const p = partner?.displayName ?? 'your partner';
  const done = async (msg: string) => {
    await refreshCalendar();
    showToast(msg);
  };
  return {
    working,
    google: async () => {
      setWorking(true);
      try {
        const r = await backend.connectGoogleCalendar();
        track('calendar_connect_result', { provider: 'google', result: r });
        if (r === 'connected')
          await done(
            `Connected. Your shared items now go into a "TeamHome" calendar, and ${p} won't give you something when you're busy.`,
          );
        else if (r === 'failed') showToast("Couldn't connect Google Calendar. Try again, and leave both boxes ticked.");
      } catch {
        track('calendar_connect_result', { provider: 'google', result: 'failed' });
        showToast("Couldn't connect Google Calendar. Check your connection and try again.");
      } finally {
        setWorking(false);
      }
    },
    phone: async () => {
      setWorking(true);
      try {
        const demo = backend instanceof DemoBackend;
        if (!demo && !(await askPermission())) {
          showToast('TeamHome needs calendar access for this. You can allow it in Settings > TeamHome.');
          return;
        }
        await backend.connectAppleCalendar();
        track('calendar_connect_result', { provider: 'apple', result: 'connected' });
        await done('Connected. Your shared items now go into a "TeamHome" calendar on this iPhone.');
      } catch {
        showToast("Couldn't connect the calendar. Try again.");
      } finally {
        setWorking(false);
      }
    },
  };
}

/** Which ways to connect make sense here: iPhone offers both; Android and web use Google. */
function ConnectButtons({ compact }: { compact?: boolean }) {
  const c = useConnect();
  const { backend } = useApp();
  const showPhone = phoneCalendarSupported || (backend instanceof DemoBackend && Platform.OS === 'web');
  return (
    <View style={{ flexDirection: compact ? 'row' : 'column', gap: 8 }}>
      {showPhone ? (
        <Button
          title="Use iPhone calendar"
          height={46}
          style={compact ? { flex: 1 } : undefined}
          busy={c.working}
          onPress={c.phone}
        />
      ) : null}
      <Button
        title="Connect Google Calendar"
        kind={showPhone ? 'secondary' : 'primary'}
        height={46}
        style={compact ? { flex: 1 } : undefined}
        busy={c.working}
        onPress={c.google}
      />
    </View>
  );
}

export function CalendarCard() {
  const { calendar, backend, refreshCalendar, showToast, partner } = useApp();
  if (!calendar) return null;
  const p = partner?.displayName ?? 'your partner';
  const name = calendar.provider === 'google' ? 'Google Calendar' : 'iPhone calendar';

  if (!calendar.provider) {
    return (
      <Card style={{ gap: 12 }}>
        <SectionLabel>YOUR CALENDAR</SectionLabel>
        <Text style={st.body}>
          See your shared items in the calendar you already use, and stop {p} giving you something when you're busy.
        </Text>
        <Text style={st.meta}>{WHY}</Text>
        <ConnectButtons />
      </Card>
    );
  }

  const setScope = async (scope: 'all' | 'got_it') => {
    await backend.setCalendarScope(scope);
    await refreshCalendar();
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionLabel>YOUR CALENDAR</SectionLabel>
      <Text style={st.body}>
        <Text style={st.bold}>Connected: {name}.</Text> Shared items go into a calendar called "TeamHome". Clash checks
        look at when you're busy, never at what your events are.
      </Text>
      {calendar.lastError ? (
        <Text style={[st.meta, { color: color.danger }]}>Last update didn't go through. TeamHome will try again.</Text>
      ) : null}
      <Text style={st.small}>WHAT GOES IN</Text>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup">
        <Choice on={calendar.scope === 'all'} label="Everything we share" onPress={() => setScope('all')} />
        <Choice
          on={calendar.scope === 'got_it'}
          label="Only what's mine, once I've said Got it"
          onPress={() => setScope('got_it')}
        />
      </View>
      <Button
        title="Disconnect"
        kind="link"
        onPress={async () => {
          try {
            await backend.disconnectCalendar();
            if (calendar.provider === 'apple' && phoneCalendarSupported) await removePhoneCalendar();
            await refreshCalendar();
            showToast('Disconnected. The TeamHome calendar was removed, and clash checks use TeamHome items only.');
          } catch {
            showToast("Couldn't disconnect. Check your connection and try again.");
          }
        }}
      />
    </Card>
  );
}

/** Upcoming: asked once per person, on first use. */
export function CalendarPrompt() {
  const { calendar, backend, refreshCalendar } = useApp();
  const [hidden, setHidden] = useState(false);
  if (!calendar || calendar.provider || calendar.prompted || hidden) return null;
  return (
    <Card style={{ gap: 10 }}>
      <Text style={st.title}>Add these to your calendar?</Text>
      <Text style={st.meta}>{WHY}</Text>
      <ConnectButtons compact />
      <Pressable
        accessibilityRole="button"
        onPress={async () => {
          setHidden(true);
          track('calendar_connect_result', { provider: 'none', result: 'not_now' });
          await backend.markCalendarPrompted().catch(() => {});
          refreshCalendar();
        }}
      >
        <Text style={st.link}>Not now (you can do it later in You)</Text>
      </Pressable>
    </Card>
  );
}

function Choice({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} style={st.choice}>
      <View style={[st.radio, on && st.radioOn]} />
      <Text style={st.choiceText}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  body: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.textSecondary },
  bold: { fontFamily: font.semibold, color: color.text },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 18, color: color.muted },
  small: { fontFamily: font.bold, fontSize: 12, letterSpacing: 0.4, color: color.muted },
  title: { fontFamily: font.semibold, fontSize: 16, color: color.text },
  link: { fontFamily: font.semibold, fontSize: 14, color: color.primaryDark, textDecorationLine: 'underline' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: color.muted },
  radioOn: { borderColor: color.primary, backgroundColor: color.primary },
  choiceText: { fontFamily: font.regular, fontSize: 14, color: color.text, flex: 1 },
});

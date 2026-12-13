import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { removePhoneCalendar, phoneCalendarSupported } from '../calendar/apple';
import { DemoBackend } from '../data/demoBackend';
import { SupabaseBackend } from '../data/supabaseBackend';
import { useApp } from '../state/AppState';
import { setSink } from '../telemetry/track';
import { Button, Card, SectionLabel } from '../ui/components';
import { color, font } from '../ui/theme';

/**
 * You > Delete account (App Store guideline 5.1.1(v)). Two steps: the link
 * opens a confirmation that says exactly what happens; the red button deletes.
 */
export function DeleteAccountCard() {
  const { backend, partner, snapshot, calendar, refresh, showToast } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!snapshot) return null;

  const partnerHere = !!partner?.joinedAt;
  const name = partner?.displayName ?? 'Your partner';
  const space = snapshot.space.name;

  if (!open) {
    return (
      <Button title="Delete account" kind="danger-link" onPress={() => setOpen(true)} accessibilityLabel="Delete account" />
    );
  }

  const confirm = async () => {
    if (backend instanceof DemoBackend) {
      showToast(`Demo mode: nothing was deleted. With a real account, this deletes it and tells ${name}.`, undefined, 6000);
      setOpen(false);
      return;
    }
    if (!(backend instanceof SupabaseBackend)) return;
    setBusy(true);
    try {
      await backend.deleteAccount();
      // This phone: stop usage tracking and forget anything queued, remove the iPhone calendar.
      setSink(null);
      if (calendar?.provider === 'apple' && phoneCalendarSupported) await removePhoneCalendar().catch(() => {});
      await refresh();
      showToast('Your account is deleted.', undefined, 6000);
    } catch (e) {
      setBusy(false);
      if ((e as Error).message === 'cancelled') {
        showToast('Not deleted. Confirm with Apple to delete your account.');
      } else {
        showToast("Couldn't delete your account. Check your connection and try again.");
      }
    }
  };

  return (
    <Card style={{ gap: 12, borderWidth: 1, borderColor: color.danger }}>
      <SectionLabel>DELETE ACCOUNT</SectionLabel>
      <Text style={st.title} accessibilityRole="header">
        Delete your TeamHome account?
      </Text>
      {partnerHere ? (
        <>
          <Text style={st.body}>
            You'll leave {space}, and we'll let {name} know you deleted your account.
          </Text>
          <Text style={st.body}>
            {name} keeps the shared list. Anything coming up that you had becomes Not decided, so {name} can take it.
          </Text>
        </>
      ) : (
        <Text style={st.body}>{space} and everything in it will be deleted, because nobody else has joined.</Text>
      )}
      <Text style={st.body}>
        We delete your sign-in, notification settings, forwarding address, forwarded emails, calendar connection and
        usage data. This can't be undone.
      </Text>
      <View style={{ gap: 8 }}>
        <Button
          title="Delete my account"
          busy={busy}
          onPress={confirm}
          style={{ backgroundColor: color.danger }}
          accessibilityLabel="Delete my account. This can't be undone."
        />
        <Button title="Keep my account" kind="secondary" disabled={busy} onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}

const st = StyleSheet.create({
  title: { fontFamily: font.bold, fontSize: 18, color: color.text },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.textSecondary },
});

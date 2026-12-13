import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import type { NotificationSettings } from '../data/backend';
import { DemoBackend } from '../data/demoBackend';
import { SupabaseBackend } from '../data/supabaseBackend';
import { CalendarCard } from '../calendar/CalendarCard';
import { DeleteAccountCard } from './DeleteAccount';
import { ForwardCard } from '../forwarding/ForwardCard';
import { formatInviteCode, shareMessage } from '../invite/link';
import { EMAIL_SWITCH_MESSAGE, requestPushPrimer } from '../notify/NotifyHost';
import { forgetThisDevice, turnOnPush } from '../notify/push';
import { useApp } from '../state/AppState';
import { Avatar, avatarColor, Button, Card, SectionLabel } from '../ui/components';
import { color, font } from '../ui/theme';
import { track } from '../telemetry/track';

/** You tab: who's in the space, inviting the partner, and (demo) switching phones. */
export function YouScreen() {
  const { snapshot, me, partner, backend, refresh, showToast } = useApp();
  const [invite, setInvite] = useState<string | null>(null);

  useEffect(() => {
    if (backend instanceof SupabaseBackend && partner && !partner.joinedAt) {
      backend.currentInvite().then((i) => setInvite(i?.code ?? null));
    }
  }, [backend, partner]);

  if (!snapshot || !me) return null;
  const members = snapshot.members;

  return (
    <ScrollView contentContainerStyle={st.content}>
      <Text style={st.h1} accessibilityRole="header">
        You
      </Text>
      <Card style={{ gap: 12 }}>
        <SectionLabel>{snapshot.space.name.toUpperCase()}</SectionLabel>
        {members.map((m) => (
          <View key={m.id} style={st.member}>
            <Avatar name={m.displayName} bg={avatarColor(members, m.id)} size={36} dashed={!m.joinedAt} />
            <View style={{ flex: 1 }}>
              <Text style={st.name}>
                {m.displayName}
                {m.id === me.id ? ' (you)' : ''}
              </Text>
              <Text style={st.meta}>
                {m.joinedAt ? 'In the space' : m.leftAt ? 'Deleted their account' : "Invited, hasn't joined yet"}
              </Text>
            </View>
          </View>
        ))}
        <Text style={st.meta}>Time zone: {snapshot.space.timezone}</Text>
      </Card>

      {backend instanceof SupabaseBackend && partner && !partner.joinedAt ? (
        <Card style={{ gap: 12 }}>
          <SectionLabel>INVITE {partner.displayName.toUpperCase()}</SectionLabel>
          {partner.leftAt ? (
            <Text style={st.body}>
              {partner.displayName} deleted their account. Anything they had that's still coming up is Not decided, in
              Needs action. To share the space again, send them (or someone new) a link.
            </Text>
          ) : (
            <Text style={st.body}>
              Send {partner.displayName} a link. Tapping it opens TeamHome and joins your space, no typing needed. It
              works once, for 7 days. The code below works too.
            </Text>
          )}
          {invite ? (
            <Text style={st.code} accessibilityLabel={`Invite code ${invite.split('').join(' ')}`}>
              {formatInviteCode(invite)}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title="Send invite link"
              height={46}
              style={{ flex: 1 }}
              onPress={async () => {
                let code = invite;
                if (!code) {
                  code = await backend.newInvite();
                  setInvite(code);
                }
                const r = await Share.share({ message: shareMessage(code, me.displayName) });
                if (r.action !== Share.dismissedAction) track('invite_shared', { channel: 'link' });
                requestPushPrimer();
              }}
            />
            <Button
              title="New code"
              kind="secondary"
              style={{ flex: 1 }}
              onPress={async () => {
                setInvite(await backend.newInvite());
                showToast('New code made. The old one no longer works.');
              }}
            />
          </View>
        </Card>
      ) : null}

      <CalendarCard />

      <ForwardCard />

      <NotificationsCard />

      {backend instanceof DemoBackend ? (
        <Card style={{ gap: 12 }}>
          <SectionLabel>DEMO MODE</SectionLabel>
          <Text style={st.body}>
            No backend is connected, so this runs on sample data. Switch phones to see what the other partner sees.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
            {members.map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: m.id === me.id }}
                onPress={() => {
                  backend.switchTo(m.id);
                  showToast(`Now viewing ${m.displayName}'s phone.`);
                }}
                style={[st.who, m.id === me.id && st.whoOn]}
              >
                <Avatar name={m.displayName} bg={avatarColor(members, m.id)} />
                <Text style={st.whoText}>{m.displayName}'s phone</Text>
              </Pressable>
            ))}
          </View>
        </Card>
      ) : null}

      {backend instanceof SupabaseBackend ? <UsageDataCard /> : null}

      {backend instanceof SupabaseBackend ? (
        <Button
          title="Sign out on this device"
          kind="link"
          onPress={async () => {
            await forgetThisDevice(backend);
            await backend.signOut();
            await refresh();
          }}
        />
      ) : null}

      <DeleteAccountCard />
    </ScrollView>
  );
}

/** Usage data (PRD section 8): one switch, on by default, off stops tracking from this phone. */
function UsageDataCard() {
  const { usageSharing, setUsageSharing, showToast } = useApp();
  return (
    <Card style={{ gap: 12 }}>
      <SectionLabel>PRIVACY</SectionLabel>
      <View style={st.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={st.name}>Share usage data</Text>
          <Text style={st.meta}>
            Which screens you open and which buttons you tap, so we can make TeamHome better. Never what you write:
            no titles, notes, places or emails.
          </Text>
        </View>
        <Switch
          value={usageSharing !== false}
          onValueChange={(v) =>
            setUsageSharing(v).catch(() => showToast("Couldn't change that. Check your connection and try again."))
          }
          trackColor={{ true: color.primary }}
          accessibilityLabel="Share usage data"
        />
      </View>
    </Card>
  );
}

const EMAIL_CHOICES: { value: NotificationSettings['emailUpdates']; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Email only while notifications are off' },
  { value: 'on', label: 'On', hint: 'Email as well as notifications' },
  { value: 'off', label: 'Off', hint: 'Never email' },
];

/** Notifications (FR11): status, hide titles, email updates, quiet hours, and a demo preview. */
function NotificationsCard() {
  const { backend, partner, me, showToast } = useApp();
  const [s, setS] = useState<NotificationSettings | null>(null);
  const load = useCallback(() => {
    backend
      .notificationSettings()
      .then(setS)
      .catch(() => {});
  }, [backend]);
  useEffect(() => {
    load();
    return backend.subscribe(load);
  }, [backend, load, me?.id]);
  if (!s) return null;

  const on = s.hasDevice;
  const preview = backend instanceof DemoBackend ? backend.previewNotifications(5) : [];
  const update = async (patch: Partial<Pick<NotificationSettings, 'hideTitles' | 'emailUpdates'>>) => {
    setS({ ...s, ...patch });
    setS(await backend.setNotificationSettings(patch));
  };

  return (
    <Card style={{ gap: 14 }}>
      <SectionLabel>NOTIFICATIONS</SectionLabel>
      <View style={st.row}>
        <View style={{ flex: 1 }}>
          <Text style={st.name}>{on ? 'On for this phone' : 'Off'}</Text>
          <Text style={st.meta}>
            {on
              ? 'Only when something needs you.'
              : s.emailUpdates === 'off'
                ? "You won't hear about changes until you open TeamHome."
                : "We'll email you when something needs you."}
          </Text>
        </View>
        {!on ? (
          <Button
            title="Turn on"
            kind="secondary"
            onPress={async () => {
              const r = await turnOnPush(backend);
              load();
              if (r.result === 'granted')
                showToast(r.explainEmailSwitch ? EMAIL_SWITCH_MESSAGE : 'Notifications are on.');
              else if (r.result === 'denied')
                showToast(
                  'Notifications are blocked for TeamHome. Turn them on in your phone settings.',
                  undefined,
                  7000,
                );
            }}
            style={{ paddingHorizontal: 16 }}
          />
        ) : null}
      </View>

      <View style={st.row}>
        <View style={{ flex: 1 }}>
          <Text style={st.name}>Hide titles on the lock screen</Text>
          <Text style={st.meta}>Shows "{partner?.displayName ?? 'Your partner'} assigned you something" instead.</Text>
        </View>
        <Switch
          value={s.hideTitles}
          onValueChange={(v) => update({ hideTitles: v })}
          trackColor={{ true: color.primary }}
          accessibilityLabel="Hide titles on the lock screen"
        />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={st.name}>Email updates</Text>
        <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
          {EMAIL_CHOICES.map((c) => (
            <Pressable
              key={c.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: s.emailUpdates === c.value }}
              accessibilityHint={c.hint}
              onPress={() => update({ emailUpdates: c.value })}
              style={[st.who, s.emailUpdates === c.value && st.whoOn]}
            >
              <Text style={st.whoText}>{c.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={st.meta}>{EMAIL_CHOICES.find((c) => c.value === s.emailUpdates)?.hint}.</Text>
      </View>

      <Text style={st.meta}>
        Quiet hours {s.quietStart}–{s.quietEnd}: nothing buzzes, unless it starts before morning. Reminders come the day
        before.
      </Text>

      {backend instanceof DemoBackend ? (
        <View style={{ gap: 8 }}>
          <Text style={st.name}>What {me?.displayName}'s phone would show</Text>
          {preview.length === 0 ? (
            <Text style={st.meta}>Nothing yet. Assign something from the other phone to see it here.</Text>
          ) : (
            preview.map((n) => (
              <View key={n.id} style={st.notice}>
                <Text style={st.noticeTitle}>{n.title}</Text>
                <Text style={st.meta}>{n.body}</Text>
              </View>
            ))
          )}
        </View>
      ) : null}
    </Card>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  notice: { borderRadius: 12, backgroundColor: '#F1EEE6', padding: 12, gap: 2 },
  noticeTitle: { fontFamily: font.semibold, fontSize: 14, color: color.text },
  content: { padding: 20, paddingTop: 24, gap: 14, width: '100%', maxWidth: 640, alignSelf: 'center' },
  h1: { fontFamily: font.serif, fontSize: 30, letterSpacing: -0.4, color: color.text },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: font.bold, fontSize: 16, color: color.text },
  meta: { fontFamily: font.regular, fontSize: 13, color: color.muted },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.textSecondary },
  code: { fontFamily: font.bold, fontSize: 30, letterSpacing: 4, color: color.text, textAlign: 'center' },
  who: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: color.inputBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  whoOn: { borderWidth: 2, borderColor: color.primary, backgroundColor: '#EEF4F0' },
  whoText: { fontFamily: font.semibold, fontSize: 14, color: color.text },
});

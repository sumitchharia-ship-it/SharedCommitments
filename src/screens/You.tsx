import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { DemoBackend } from '../data/demoBackend';
import { SupabaseBackend } from '../data/supabaseBackend';
import { useApp } from '../state/AppState';
import { Avatar, avatarColor, Button, Card, SectionLabel } from '../ui/components';
import { color, font } from '../ui/theme';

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
              <Text style={st.meta}>{m.joinedAt ? 'In the space' : "Invited, hasn't joined yet"}</Text>
            </View>
          </View>
        ))}
        <Text style={st.meta}>Time zone: {snapshot.space.timezone}</Text>
      </Card>

      {backend instanceof SupabaseBackend && partner && !partner.joinedAt ? (
        <Card style={{ gap: 12 }}>
          <SectionLabel>INVITE {partner.displayName.toUpperCase()}</SectionLabel>
          <Text style={st.body}>
            {partner.displayName} can type this code after installing TeamHome. It works once, for 7 days.
          </Text>
          {invite ? (
            <Text style={st.code} accessibilityLabel={`Invite code ${invite.split('').join(' ')}`}>
              {invite.slice(0, 3)} {invite.slice(3)}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title="Share invite"
              height={46}
              style={{ flex: 1 }}
              disabled={!invite}
              onPress={() =>
                Share.share({
                  message: `Join me on TeamHome so we both know who's got what. Your code: ${invite}`,
                })
              }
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

      {backend instanceof SupabaseBackend ? (
        <Button
          title="Sign out on this device"
          kind="link"
          onPress={async () => {
            await backend.signOut();
            await refresh();
          }}
        />
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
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

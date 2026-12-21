import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { inbox, isOnTheDay, type InboxReason } from '../domain/rules';
import type { Commitment } from '../domain/types';
import { useApp } from '../state/AppState';
import { usePullToRefresh } from '../ui/PullToRefresh';
import { Avatar, avatarColor, Button, Card, SectionLabel } from '../ui/components';
import { whenShort } from '../ui/format';
import { Check } from '../ui/icons';
import { color, font } from '../ui/theme';
import { useActions } from './actions';
import { track } from '../telemetry/track';

const HEADINGS: Record<InboxReason, string> = {
  handoff_request: 'HANDOFF REQUESTS',
  new_for_you: 'NEW FOR YOU',
  not_decided: 'NOT DECIDED YET',
};

/** Needs action (FR5): handoff requests to me, new assignments until Got it, Not decided items. */
export function InboxScreen() {
  const { snapshot, now } = useApp();
  const pull = usePullToRefresh();
  const items = useMemo(() => (snapshot ? inbox(snapshot.commitments, snapshot.me, now) : []), [snapshot, now]);
  if (!snapshot) return null;
  const covered = snapshot.commitments.filter((c) => c.ownerId && !c.deletedAt && !c.doneAt).length;
  const sections = (['handoff_request', 'new_for_you', 'not_decided'] as InboxReason[])
    .map((r) => ({ reason: r, items: items.filter((x) => x.reason === r).map((x) => x.c) }))
    .filter((x) => x.items.length > 0);

  return (
    <ScrollView contentContainerStyle={st.content} refreshControl={pull}>
      <Text style={st.h1} accessibilityRole="header">
        Needs action
      </Text>
      {items.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 32, marginTop: 12 }}>
          <View style={st.allClear}>
            <Check size={22} color={color.primary} />
          </View>
          <Text style={st.clearTitle}>Everything's covered</Text>
          <Text style={st.sub}>
            Nothing needs you right now.{covered ? ` ${covered} ${covered === 1 ? 'thing has' : 'things have'} an owner.` : ''}
          </Text>
        </Card>
      ) : (
        <Text style={st.sub}>
          {items.length === 1 ? '1 thing needs you.' : `${items.length} things need you.`} Everything else is covered.
        </Text>
      )}
      {sections.map((sec) => (
        <View key={sec.reason} style={{ gap: 10 }}>
          <SectionLabel style={{ marginTop: 14 }}>{HEADINGS[sec.reason]}</SectionLabel>
          {sec.items.map((c) => (
            <InboxCard key={c.id} c={c} reason={sec.reason} />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function InboxCard({ c, reason }: { c: Commitment; reason: InboxReason }) {
  const { snapshot, now, partner } = useApp();
  const a = useActions();
  const members = snapshot!.members;
  const p = partner?.displayName ?? 'Your partner';
  const onDay = isOnTheDay(c, now);
  const open = () => router.push(`/commitment/${c.id}`);

  if (reason === 'handoff_request') {
    return (
      <Card style={[st.card, { borderColor: color.handoffBorder, borderWidth: 1.5 }]}>
        <Pressable onPress={open} accessibilityRole="button" style={st.head}>
          <Avatar name={p} bg={avatarColor(members, partner?.id ?? null)} size={34} />
          <View style={{ flex: 1 }}>
            <Text style={st.title}>
              {p} asked you to take: {c.title}
            </Text>
            <Text style={st.meta}>
              {whenShort(c, now)}
              {c.handoffReason ? ` · "${c.handoffReason}"` : ''}
            </Text>
          </View>
        </Pressable>
        <View style={st.twoUp}>
          <Button title="Accept" kind="primary" height={46} style={{ flex: 1 }} onPress={() => a.accept(c)} />
          <Button title="Decline" kind="secondary" style={{ flex: 1 }} onPress={() => a.decline(c)} />
        </View>
        <Text style={st.foot}>{p} keeps it until you decide.</Text>
      </Card>
    );
  }

  if (reason === 'new_for_you') {
    return (
      <Card style={st.card}>
        <Pressable onPress={open} accessibilityRole="button" style={st.head}>
          <Avatar name={p} bg={avatarColor(members, partner?.id ?? null)} size={34} />
          <View style={{ flex: 1 }}>
            <Text style={st.title}>
              {c.assignedBy ? `${p} assigned you: ` : 'Time changed: '}
              {c.title}
            </Text>
            <Text style={st.meta}>{whenShort(c, now)} · It's yours. No reply needed.</Text>
          </View>
        </Pressable>
        <View style={st.twoUp}>
          <Button
            title="Got it"
            kind="primary"
            height={46}
            style={{ flex: 1 }}
            onPress={() => {
              track('got_it_tapped', { surface: 'inbox' });
              a.gotIt(c);
            }}
          />
          {onDay ? (
            <Button title="Ask to hand off" kind="secondary" style={{ flex: 1 }} onPress={() => router.push(`/cant-do/${c.id}`)} />
          ) : (
            <Button title="Can't do it" kind="secondary" style={{ flex: 1 }} onPress={() => router.push(`/cant-do/${c.id}`)} />
          )}
        </View>
        <Text style={st.foot}>Tap Got it so {p} knows you've seen it.</Text>
      </Card>
    );
  }

  return (
    <Card style={st.card} dashed>
      <Pressable onPress={open} accessibilityRole="button">
        <Text style={st.title}>{c.title}</Text>
        <Text style={st.meta}>{whenShort(c, now)} · Nobody has this yet</Text>
      </Pressable>
      <View style={st.twoUp}>
        <Button title="I'll do it" kind="primary" height={46} style={{ flex: 1 }} onPress={() => a.take(c)} />
        {partner ? (
          <Button title={`Give to ${p}`} kind="secondary" style={{ flex: 1 }} onPress={() => a.give(c)} />
        ) : null}
      </View>
    </Card>
  );
}

const st = StyleSheet.create({
  content: { padding: 20, paddingTop: 24, paddingBottom: 40, gap: 6, width: '100%', maxWidth: 640, alignSelf: 'center' },
  h1: { fontFamily: font.serif, fontSize: 30, letterSpacing: -0.4, color: color.text },
  sub: { fontFamily: font.regular, fontSize: 15, color: color.textSecondary, textAlign: 'left' },
  card: { gap: 12 },
  head: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  title: { fontFamily: font.bold, fontSize: 16, color: color.text, lineHeight: 21 },
  meta: { fontFamily: font.regular, fontSize: 14, color: color.textSecondary, marginTop: 2 },
  twoUp: { flexDirection: 'row', gap: 8 },
  foot: { fontFamily: font.regular, fontSize: 13, color: color.muted },
  allClear: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#E4EDE8', alignItems: 'center', justifyContent: 'center' },
  clearTitle: { fontFamily: font.serif, fontSize: 22, color: color.text },
});

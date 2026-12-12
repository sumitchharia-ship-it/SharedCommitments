import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { availableActions, gotItState, ownershipState } from '../../domain/rules';
import type { CommitmentEvent, EventKind } from '../../domain/types';
import { useActions } from '../../screens/actions';
import { useApp } from '../../state/AppState';
import { AiCheckCard } from '../../forwarding/AiCheck';
import {
  AiTag,
  Avatar,
  avatarColor,
  Button,
  Card,
  HandoffPill,
  NotDecidedPill,
  SectionLabel,
  Unsure,
} from '../../ui/components';
import { stamp, whenLong } from '../../ui/format';
import { Back, Check, Clock, Pin } from '../../ui/icons';
import { color, font } from '../../ui/theme';
import { track } from '../../telemetry/track';

/** Commitment detail (design 2.4) including the handoff states (design 3.3). */
export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshot, now, nameOf, partner, me, backend } = useApp();
  const a = useActions();
  const insets = useSafeAreaInsets();
  const [history, setHistory] = useState<CommitmentEvent[]>([]);
  const c = snapshot?.commitments.find((x) => x.id === id);

  useEffect(() => {
    if (id)
      backend
        .history(id)
        .then(setHistory)
        .catch(() => setHistory([]));
  }, [backend, id, c?.version]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!snapshot || !me) return null;
  if (!c || c.deletedAt) {
    return (
      <View style={[st.page, { paddingTop: insets.top + 16 }]}>
        <BackButton onPress={back} />
        <Text style={[st.h1, { marginTop: 16 }]}>This was deleted</Text>
      </View>
    );
  }

  const members = snapshot.members;
  const tz = snapshot.space.timezone;
  const p = partner?.displayName ?? 'Your partner';
  const actions = availableActions(c, me.id, now);
  const has = (x: (typeof actions)[number]) => actions.includes(x);
  const state = ownershipState(c, now);
  const ack = gotItState(c);
  const mine = c.ownerId === me.id;
  const unsure = Object.keys(c.aiFlags).length > 0;

  const openMaps = () => {
    if (!c.location) return;
    const q = encodeURIComponent(c.location);
    const url = Platform.OS === 'ios' ? `maps:0,0?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`;
    Linking.openURL(url).catch(() => {});
  };

  let ownership: React.ReactNode;
  if (state === 'not_decided') {
    ownership = (
      <Card style={[st.ownerCard, { borderStyle: 'dashed', borderWidth: 1.5, borderColor: color.notDecidedBorder }]}>
        <NotDecidedPill />
        <Text style={st.ownerTitle}>Nobody has this yet</Text>
        <Text style={st.ownerSub}>Either of you can take it. Once someone does, you both see who.</Text>
        <View style={st.twoUp}>
          <Button title="I'll do it" height={46} style={{ flex: 1 }} onPress={() => a.take(c)} />
          {partner ? (
            <Button title={`Give to ${p}`} kind="secondary" style={{ flex: 1 }} onPress={() => a.give(c)} />
          ) : null}
        </View>
      </Card>
    );
  } else if (state === 'handoff_pending') {
    const fromName = mine ? 'You' : p;
    const toName = mine ? p : 'You';
    ownership = (
      <Card style={[st.ownerCard, { borderColor: color.handoffBorder, borderWidth: 1.5 }]}>
        <HandoffPill label="Handoff pending" />
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
          accessible
          accessibilityLabel={`Ownership moves from ${fromName} to ${toName} once accepted`}
        >
          <View style={st.handoffEnd}>
            <Avatar
              name={nameOf(c.ownerId) === 'You' ? me.displayName : p}
              bg={avatarColor(members, c.ownerId)}
              size={44}
            />
            <Text style={st.handoffName}>{fromName}</Text>
            <Text style={st.handoffRole}>Owner now</Text>
          </View>
          <View style={{ flex: 1, borderTopWidth: 2, borderStyle: 'dashed', borderColor: color.handoffBorder }} />
          <View style={st.handoffEnd}>
            <Avatar
              name={mine ? p : me.displayName}
              bg={avatarColor(members, mine ? (partner?.id ?? null) : me.id)}
              size={44}
              dashed
            />
            <Text style={st.handoffName}>{toName}</Text>
            <Text style={st.handoffRole}>Once accepted</Text>
          </View>
        </View>
        <View style={st.calloutBox}>
          {c.handoffReason ? (
            <Text style={[st.callText, { fontFamily: font.semibold }]}>"{c.handoffReason}"</Text>
          ) : null}
          <Text style={st.callText}>
            {mine ? `You asked ${p}` : `${p} asked you`}
            {c.handoffRequestedAt ? ` ${stamp(c.handoffRequestedAt, tz)}` : ''}.{' '}
            {mine ? `It's still yours until ${p} accepts.` : `${p} keeps it until you decide.`}
          </Text>
        </View>
        <View style={st.twoUp}>
          {has('accept_handoff') ? (
            <Button title="Accept" height={46} style={{ flex: 1 }} onPress={() => a.accept(c)} />
          ) : null}
          {has('decline_handoff') ? (
            <Button title="Decline" kind="secondary" style={{ flex: 1 }} onPress={() => a.decline(c)} />
          ) : null}
          {has('cancel_handoff') ? (
            <Button title="Cancel request" kind="secondary" style={{ flex: 1 }} onPress={() => a.cancelHandoff(c)} />
          ) : null}
          {has('cant_do_it') ? (
            <Button
              title="Hand it back"
              kind="secondary"
              style={{ flex: 1 }}
              onPress={() => router.push(`/cant-do/${c.id}?mode=back`)}
            />
          ) : null}
        </View>
      </Card>
    );
  } else if (state === 'assigned') {
    const ownerDisplay = mine ? me.displayName : p;
    const how = c.assignedBy
      ? c.assignedBy === me.id
        ? `You assigned it${c.assignedAt ? ` ${stamp(c.assignedAt, tz)}` : ''}`
        : `${p} assigned it${c.assignedAt ? ` ${stamp(c.assignedAt, tz)}` : ''}`
      : mine
        ? `You took it${c.assignedAt ? ` ${stamp(c.assignedAt, tz)}` : ''}`
        : `${p} took it${c.assignedAt ? ` ${stamp(c.assignedAt, tz)}` : ''}`;
    ownership = (
      <Card style={st.ownerCard}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar name={ownerDisplay} bg={avatarColor(members, c.ownerId)} size={44} />
          <View style={{ flex: 1 }}>
            <Text style={st.ownerTitle}>{mine ? 'You have this' : `${p} has this`}</Text>
            <Text style={st.ownerSub}>{how}</Text>
          </View>
        </View>
        {ack === 'waiting' && !mine ? (
          <View style={st.callRow}>
            <Clock size={18} color={color.textSecondary} />
            <Text style={st.callText}>
              <Text style={{ fontFamily: font.bold }}>Waiting for Got it.</Text> It's {p}'s already. If it's still
              waiting the day before, we'll send {p} one reminder.
            </Text>
          </View>
        ) : null}
        {ack === 'got_it' && !mine ? (
          <View style={st.callRow}>
            <Check size={18} color={color.primaryDark} />
            <Text style={st.callText}>
              <Text style={{ fontFamily: font.bold }}>Got it</Text>
              {c.gotItAt ? ` · ${stamp(c.gotItAt, tz)}` : ''}
            </Text>
          </View>
        ) : null}
        {has('got_it') && unsure ? (
          <Text style={st.ownerSub}>
            It's yours. The email wasn't clear on one detail: check it below, then tap Got it.
          </Text>
        ) : has('got_it') ? (
          <>
            <Button
              title="Got it"
              onPress={() => {
                track('got_it_tapped', { surface: 'detail' });
                a.gotIt(c);
              }}
            />
            <Text style={st.ownerSub}>It's yours. Tap Got it so {p} knows you've seen it.</Text>
          </>
        ) : null}
        <View style={st.twoUp}>
          {has('request_handoff') ? (
            <Button
              title={`Ask ${p} to take over`}
              kind="secondary"
              style={{ flex: 1 }}
              onPress={() => router.push(`/cant-do/${c.id}?mode=ask`)}
            />
          ) : null}
          {has('cant_do_it') ? (
            <Button
              title="Can't do it"
              kind="secondary"
              style={{ flex: 1 }}
              onPress={() => router.push(`/cant-do/${c.id}`)}
            />
          ) : null}
          {has('take_back') ? (
            <Button title="I'll take it" kind="secondary" style={{ flex: 1 }} onPress={() => a.takeBack(c)} />
          ) : null}
          {has('withdraw') ? (
            <Button title="Make it Not decided" kind="secondary" style={{ flex: 1 }} onPress={() => a.withdraw(c)} />
          ) : null}
        </View>
      </Card>
    );
  } else {
    ownership = (
      <Card style={st.ownerCard}>
        <Text style={st.ownerTitle}>{state === 'done' ? 'Done' : 'This has happened'}</Text>
        {c.ownerId ? (
          <Text style={st.ownerSub}>{nameOf(c.ownerId) === 'You' ? 'You had it' : `${p} had it`}</Text>
        ) : null}
      </Card>
    );
  }

  return (
    <View style={[st.page, { paddingTop: insets.top + 12 }]}>
      <View style={st.topBar}>
        <BackButton onPress={back} />
        {has('edit') ? (
          <Pressable accessibilityRole="button" onPress={() => router.push(`/add?id=${c.id}`)} style={st.editBtn}>
            <Text style={st.editText}>Edit</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView contentContainerStyle={[st.content, { paddingBottom: insets.bottom + 24 }]}>
        <View style={{ gap: 6 }}>
          <Text style={st.h1} accessibilityRole="header">
            {c.title}
          </Text>
          {c.aiFlags.date || c.aiFlags.start_time || c.aiFlags.end_time ? (
            <Unsure style={st.when}>{whenLong(c)}</Unsure>
          ) : (
            <Text style={st.when}>{whenLong(c)}</Text>
          )}
          {c.aiCreated ? <AiTag long /> : null}
          {c.location ? (
            <Pressable onPress={openMaps} accessibilityRole="link" style={st.place}>
              <Pin size={16} color={color.primaryDark} />
              <Text style={st.placeText}>{c.location}</Text>
            </Pressable>
          ) : null}
        </View>

        {ownership}

        <AiCheckCard c={c} ownerMustCheck={has('got_it')} />

        {c.note ? (
          <Card style={{ gap: 8 }}>
            <SectionLabel>NOTE</SectionLabel>
            <Text style={st.body}>{c.note}</Text>
          </Card>
        ) : null}

        {history.length ? (
          <View style={{ gap: 10, paddingHorizontal: 4 }}>
            <SectionLabel>HISTORY</SectionLabel>
            {[...history].reverse().map((e) => (
              <View key={e.id} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                <View style={st.dot} />
                <Text style={st.historyText}>
                  {describe(e.kind, e.actorId === me.id ? 'You' : p, e.actorId === me.id ? p : 'you')}
                  {e.reason ? ` · "${e.reason}"` : ''} · {stamp(e.createdAt, tz)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
          {has('mark_done') ? <Button title="Mark done" kind="link" onPress={() => a.markDone(c, true)} /> : <View />}
          {has('delete') ? (
            <Button
              title="Delete"
              kind="danger-link"
              onPress={async () => {
                if (await a.remove(c)) back();
              }}
            />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function describe(kind: EventKind, who: string, other: string): string {
  const map: Record<EventKind, string> = {
    created: `${who} added it`,
    volunteered: `${who} took it`,
    assigned: `${who} gave it to ${other}`,
    taken_back: `${who} took it back`,
    withdrawn: `${who} made it Not decided`,
    got_it: `${who} tapped Got it`,
    cant_do_it: `${who} can't do this one`,
    handoff_requested: `${who} asked ${other} to take over`,
    handoff_cancelled: `${who} cancelled the handoff request`,
    handoff_accepted: `${who} took over`,
    handoff_declined: `${who} said no to the handoff`,
    edited: `${who} edited it`,
    time_changed: `${who} changed the time`,
    deleted: `${who} deleted it`,
    restored: `${who} restored it`,
    done: `${who} marked it done`,
    undone: `${who} marked it not done`,
    ai_checked: `${who} checked what the AI wasn't sure of`,
    account_deleted: `${who} deleted their account`,
  };
  return map[kind] ?? kind;
}

function BackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onPress} style={st.round}>
      <Back />
    </Pressable>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bg, paddingHorizontal: 20 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  content: { gap: 16, paddingTop: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.cardBorder,
    justifyContent: 'center',
  },
  editText: { fontFamily: font.semibold, fontSize: 14, color: color.text },
  h1: { fontFamily: font.serif, fontSize: 28, lineHeight: 32, letterSpacing: -0.3, color: color.text },
  when: { fontFamily: font.semibold, fontSize: 16, color: color.text },
  place: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  placeText: { fontFamily: font.semibold, fontSize: 14, color: color.primaryDark, textDecorationLine: 'underline' },
  ownerCard: { gap: 14, borderRadius: 18, padding: 16 },
  ownerTitle: { fontFamily: font.bold, fontSize: 17, color: color.text },
  ownerSub: { fontFamily: font.regular, fontSize: 13, color: color.muted },
  callRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: color.bg,
    borderRadius: 10,
    padding: 10,
  },
  callText: { flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.text },
  calloutBox: { backgroundColor: color.bg, borderRadius: 10, padding: 10, gap: 4 },
  twoUp: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  handoffEnd: { width: 84, alignItems: 'center', gap: 4 },
  handoffName: { fontFamily: font.bold, fontSize: 13, color: color.text },
  handoffRole: { fontFamily: font.regular, fontSize: 12, color: color.textSecondary },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.text },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.primary, marginTop: 6 },
  historyText: { flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.text },
});

import { CalendarPrompt } from '../calendar/CalendarCard';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { inbox, upcomingByDate } from '../domain/rules';
import { SupabaseBackend } from '../data/supabaseBackend';
import { useSendInvite } from '../invite/useSendInvite';
import { loadUpcomingView, saveUpcomingView, type UpcomingView } from '../state/prefs';
import { useApp } from '../state/AppState';
import { usePullToRefresh } from '../ui/PullToRefresh';
import { track } from '../telemetry/track';
import { Avatar, avatarColor, Button, Card, CommitmentRow, HandoffPill, NotDecidedPill, OwnerPill, SectionLabel } from '../ui/components';
import { dayHeader } from '../ui/format';
import { Chevron } from '../ui/icons';
import { firstDayOfWeek } from '../ui/locale';
import { color, font } from '../ui/theme';
import { WeekView } from './Week';

/**
 * Upcoming (FR1): one tab with a List / Week switch. List is date-grouped and
 * every row shows owner and state; Week is the compact strip and agenda. The
 * switch remembers the last choice per person.
 */
export function UpcomingScreen({ onOpenInbox }: { onOpenInbox: () => void }) {
  const { snapshot, now, nameOf, me, partner, highlightId, backend } = useApp();
  const invite = useSendInvite();
  const pull = usePullToRefresh();
  const groups = useMemo(() => (snapshot ? upcomingByDate(snapshot.commitments, now) : []), [snapshot, now]);
  const waiting = useMemo(() => (snapshot ? inbox(snapshot.commitments, snapshot.me, now).length : 0), [snapshot, now]);
  const [view, setView] = useState<UpcomingView>('list');
  const firstDay = useMemo(firstDayOfWeek, []);
  const scroller = useRef<ScrollViewInstance>(null);
  const weekTop = useRef(0);
  const meId = me?.id;
  useEffect(() => {
    if (!meId) return;
    let live = true;
    loadUpcomingView(meId).then((v) => {
      if (live && v) setView(v);
    });
    return () => {
      live = false;
    };
  }, [meId]);
  if (!snapshot || !me) return null;
  const members = snapshot.members;
  const choose = (v: UpcomingView) => {
    setView(v);
    saveUpcomingView(me.id, v);
    track('upcoming_view_switched', { view: v });
  };

  return (
    <ScrollView ref={scroller} contentContainerStyle={st.content} refreshControl={pull}>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Text style={st.spaceName}>{snapshot.space.name}</Text>
          <Text style={st.h1} accessibilityRole="header">
            Upcoming
          </Text>
        </View>
        <View
          style={{ flexDirection: 'row' }}
          accessible
          accessibilityLabel={`${members.map((m) => m.displayName).join(' and ')} share this space`}
        >
          {members.map((m, i) => (
            <View key={m.id} style={i > 0 ? st.overlap : null}>
              <Avatar name={m.displayName} bg={avatarColor(members, m.id)} size={34} dashed={!m.joinedAt} />
            </View>
          ))}
        </View>
      </View>

      {partner && !partner.joinedAt ? (
        <Card style={st.bannerCard}>
          <View style={st.banner}>
            <Avatar name={partner.displayName} bg={avatarColor(members, partner.id)} size={34} dashed />
            <View style={{ flex: 1 }}>
              <Text style={st.bannerTitle}>{partner.displayName} hasn't joined yet</Text>
              <Text style={st.bannerSub}>
                Send them a link to join. Anything you give them is waiting for when they join.
              </Text>
            </View>
          </View>
          {backend instanceof SupabaseBackend ? (
            <Button
              title={`Invite ${partner.displayName}`}
              height={44}
              busy={invite.busy}
              onPress={() => invite.send()}
            />
          ) : null}
        </Card>
      ) : null}

      <ViewSwitch value={view} onChange={choose} />

      {view === 'week' ? (
        <View
          onLayout={(e) => {
            weekTop.current = e.nativeEvent.layout.y;
          }}
        >
          <WeekView
            commitments={snapshot.commitments}
            members={members}
            me={me.id}
            now={now}
            firstDay={firstDay}
            highlightId={highlightId}
            onOpenInbox={onOpenInbox}
            scrollTo={(y) => scroller.current?.scrollTo({ y: Math.max(0, weekTop.current + y - 8), animated: true })}
          />
        </View>
      ) : null}

      {view === 'list' && waiting > 0 ? (
        <Pressable
          onPress={onOpenInbox}
          accessibilityRole="button"
          style={({ pressed }) => [st.strip, pressed && { opacity: 0.9 }]}
        >
          <View style={st.stripCount}>
            <Text style={st.stripCountText}>{waiting}</Text>
          </View>
          <Text style={st.stripText}>{waiting === 1 ? '1 needs you' : `${waiting} need you`}</Text>
          <Chevron />
        </Pressable>
      ) : null}

      {view === 'list' && groups.length > 0 ? <CalendarPrompt /> : null}

      {view === 'week' ? null : groups.length === 0 ? (
        <Card style={{ gap: 14, marginTop: 8 }}>
          <Text style={st.emptyTitle}>Nothing coming up yet</Text>
          <Text style={st.emptyBody}>Add the first thing either of you needs to remember. Every item shows one of three states:</Text>
          <View style={st.legendRow}>
            <NotDecidedPill />
            <Text style={st.legendText}>Nobody has it yet. Either of you can take it.</Text>
          </View>
          <View style={st.legendRow}>
            <OwnerPill label={partner?.displayName ?? 'Partner'} name={partner?.displayName ?? 'P'} bg={avatarColor(members, partner?.id ?? null)} />
            <Text style={st.legendText}>It has an owner, and you both can see who.</Text>
          </View>
          <View style={st.legendRow}>
            <HandoffPill />
            <Text style={st.legendText}>The owner asked to swap. Still theirs until the other says yes.</Text>
          </View>
        </Card>
      ) : (
        groups.map((g) => (
          <View key={g.date} style={{ gap: 6 }}>
            <SectionLabel style={{ marginTop: 12, marginBottom: 4 }}>{dayHeader(g.date, now)}</SectionLabel>
            {g.items.map((c) => (
              <CommitmentRow
                key={c.id}
                c={c}
                viewer={me.id}
                members={members}
                now={now}
                nameOf={nameOf}
                highlight={c.id === highlightId}
                onPress={() => router.push(`/commitment/${c.id}`)}
              />
            ))}
          </View>
        ))
      )}
    </ScrollView>
  );
}

function ViewSwitch({ value, onChange }: { value: UpcomingView; onChange: (v: UpcomingView) => void }) {
  return (
    <View style={st.switch} accessibilityRole="tablist" accessibilityLabel="Upcoming view">
      {(['list', 'week'] as const).map((v) => {
        const on = value === v;
        return (
          <Pressable
            key={v}
            onPress={() => onChange(v)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            aria-selected={on}
            style={[st.switchBtn, on && st.switchOn]}
          >
            <Text style={[st.switchText, on && { color: color.text }]}>{v === 'list' ? 'List' : 'Week'}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  switch: { flexDirection: 'row', gap: 4, backgroundColor: color.pill, borderRadius: 12, padding: 4, marginBottom: 6 },
  switchBtn: { flex: 1, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  switchOn: {
    backgroundColor: color.white,
    shadowColor: '#3E5C52',
    shadowOpacity: 0.14,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  switchText: { fontFamily: font.semibold, fontSize: 14, color: color.textSecondary },
  content: { padding: 20, paddingTop: 24, paddingBottom: 40, gap: 6, width: '100%', maxWidth: 640, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  spaceName: { fontFamily: font.semibold, fontSize: 13, color: color.muted },
  h1: { fontFamily: font.serif, fontSize: 30, letterSpacing: -0.4, color: color.text, marginTop: 2 },
  overlap: { marginLeft: -10, borderWidth: 2, borderColor: color.bg, borderRadius: 20 },
  bannerCard: { gap: 12, marginBottom: 6 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bannerTitle: { fontFamily: font.bold, fontSize: 15, color: color.text },
  bannerSub: { fontFamily: font.regular, fontSize: 13, color: color.muted },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: color.primary,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 4,
  },
  stripCount: { width: 28, height: 28, borderRadius: 8, backgroundColor: color.white, alignItems: 'center', justifyContent: 'center' },
  stripCountText: { fontFamily: font.bold, fontSize: 14, color: color.text },
  stripText: { flex: 1, fontFamily: font.semibold, fontSize: 15, color: color.white },
  emptyTitle: { fontFamily: font.serif, fontSize: 22, color: color.text },
  emptyBody: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.textSecondary },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  legendText: { flex: 1, fontFamily: font.regular, fontSize: 14, color: color.text },
});

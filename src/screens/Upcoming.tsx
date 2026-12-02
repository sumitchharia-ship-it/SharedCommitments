import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { inbox, upcomingByDate } from '../domain/rules';
import { useApp } from '../state/AppState';
import { Avatar, avatarColor, Card, CommitmentRow, HandoffPill, NotDecidedPill, OwnerPill, SectionLabel } from '../ui/components';
import { dayHeader } from '../ui/format';
import { Chevron } from '../ui/icons';
import { color, font } from '../ui/theme';

/** Upcoming, List view (FR1): date-grouped, every row shows owner and state. */
export function UpcomingScreen({ onOpenInbox }: { onOpenInbox: () => void }) {
  const { snapshot, now, nameOf, me, partner, highlightId } = useApp();
  const groups = useMemo(() => (snapshot ? upcomingByDate(snapshot.commitments, now) : []), [snapshot, now]);
  const waiting = useMemo(() => (snapshot ? inbox(snapshot.commitments, snapshot.me, now).length : 0), [snapshot, now]);
  if (!snapshot || !me) return null;
  const members = snapshot.members;

  return (
    <ScrollView contentContainerStyle={st.content}>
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
        <Card style={st.banner}>
          <Avatar name={partner.displayName} bg={avatarColor(members, partner.id)} size={34} dashed />
          <View style={{ flex: 1 }}>
            <Text style={st.bannerTitle}>{partner.displayName} hasn't joined yet</Text>
            <Text style={st.bannerSub}>Anything you give them is waiting for when they join.</Text>
          </View>
        </Card>
      ) : null}

      {waiting > 0 ? (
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

      {groups.length === 0 ? (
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

const st = StyleSheet.create({
  content: { padding: 20, paddingTop: 24, paddingBottom: 40, gap: 6, width: '100%', maxWidth: 640, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  spaceName: { fontFamily: font.semibold, fontSize: 13, color: color.muted },
  h1: { fontFamily: font.serif, fontSize: 30, letterSpacing: -0.4, color: color.text, marginTop: 2 },
  overlap: { marginLeft: -10, borderWidth: 2, borderColor: color.bg, borderRadius: 20 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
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

import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gotItState, isPast, ownershipState, type LocalNow } from '../domain/rules';
import type { Commitment, Member, MemberId } from '../domain/types';
import { buildWeek, shiftDays, visibleMarkers, weekStart, type FirstDay, type Marker, type WeekDay } from '../domain/week';
import { avatarColor } from '../ui/components';
import { dayAbbrev, dayNumber, longDate, timeRange, weekRange } from '../ui/format';
import { Back, Check, Chevron, OpenCircle, Swap } from '../ui/icons';
import { color, font, radius } from '../ui/theme';

/**
 * Upcoming, Week view (FR1): a compact strip (week arrows, date range and
 * legend on one row above one row of days, with owner markers per day) and
 * a compact agenda of the whole week below it, so most of the screen stays
 * free for the agenda. Tapping a day in the strip jumps to it.
 */
export function WeekView({
  commitments,
  members,
  me,
  now,
  firstDay,
  highlightId,
  onOpenInbox,
  scrollTo,
}: {
  commitments: Commitment[];
  members: Member[];
  me: MemberId;
  now: LocalNow;
  firstDay: FirstDay;
  highlightId: string | null;
  onOpenInbox: () => void;
  /** Scrolls the surrounding Upcoming screen to a y offset within this view. */
  scrollTo: (y: number) => void;
}) {
  const thisWeek = weekStart(now.date, firstDay);
  const [start, setStart] = useState(thisWeek);
  const week = useMemo(() => buildWeek(commitments, start, now), [commitments, start, now]);
  const onThisWeek = start === thisWeek;

  // Offsets for "tap a day, jump to it": the agenda card's top plus each day's top inside it.
  const agendaTop = useRef(0);
  const dayTops = useRef<Record<string, number>>({});
  const [picked, setPicked] = useState<string | null>(null);

  const jumpTo = (date: string) => {
    setPicked(date);
    scrollTo(agendaTop.current + (dayTops.current[date] ?? 0));
    setTimeout(() => setPicked((cur) => (cur === date ? null : cur)), 1500);
  };

  const nameOf = (id: MemberId) => (id === me ? 'You' : (members.find((m) => m.id === id)?.displayName ?? 'Your partner'));
  const initialOf = (id: MemberId) => (members.find((m) => m.id === id)?.displayName.trim()[0] ?? '?').toUpperCase();

  return (
    <View style={{ gap: 8 }}>
      <View style={st.navRow}>
        <RoundButton label="Previous week" onPress={() => setStart(shiftDays(start, -7))}>
          <Back size={16} />
        </RoundButton>
        <Text style={st.range} accessibilityRole="header" numberOfLines={1}>
          {weekRange(week.start, week.end)}
        </Text>
        <RoundButton label="Next week" onPress={() => setStart(shiftDays(start, 7))}>
          <Chevron size={16} color={color.text} />
        </RoundButton>
        <View style={{ flex: 1 }} />
        <View style={st.legend} accessible accessibilityLabel="An open, dashed circle means not decided">
          <NotDecidedMarker />
          <Text style={st.legendText}>Not decided</Text>
        </View>
      </View>

      {!onThisWeek ? (
        <Pressable onPress={() => setStart(thisWeek)} accessibilityRole="button" style={st.backToday} hitSlop={8}>
          <Text style={st.backTodayText}>Back to this week</Text>
        </Pressable>
      ) : null}

      <View style={st.strip}>
        {week.days.map((d) => (
          <DayCell
            key={d.date}
            day={d}
            today={d.date === now.date}
            onPress={() => jumpTo(d.date)}
            members={members}
            nameOf={nameOf}
            initialOf={initialOf}
          />
        ))}
      </View>

      {week.openNotDecided > 0 ? (
        <Pressable
          onPress={onOpenInbox}
          accessibilityRole="button"
          accessibilityHint="Opens Needs action"
          style={({ pressed }) => [st.openBanner, pressed && { opacity: 0.9 }]}
        >
          <OpenCircle size={18} />
          <Text style={st.openBannerText}>
            {week.openNotDecided === 1 ? '1 still needs an owner' : `${week.openNotDecided} still need an owner`}
          </Text>
          <Chevron color={color.notDecidedText} />
        </Pressable>
      ) : null}

      <View
        style={st.agenda}
        onLayout={(e) => {
          agendaTop.current = e.nativeEvent.layout.y;
        }}
      >
        {week.days.map((d, i) => (
          <View
            key={d.date}
            onLayout={(e) => {
              dayTops.current[d.date] = e.nativeEvent.layout.y;
            }}
            style={[st.dayRow, i < 6 && st.dayDivider, picked === d.date && st.dayPicked]}
          >
            <View style={st.dayLabel} accessible accessibilityRole="header" accessibilityLabel={longDate(d.date)}>
              <Text style={[st.dayLabelDow, d.date === now.date && { color: color.primary }]}>
                {dayAbbrev(d.date)} <Text style={st.dayLabelNum}>{dayNumber(d.date)}</Text>
              </Text>
              {d.date === now.date ? <Text style={st.todayTag}>Today</Text> : null}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              {d.items.length === 0 ? (
                <Text style={st.free}>Nothing planned</Text>
              ) : (
                d.items.map((c) => (
                  <AgendaRow
                    key={c.id}
                    c={c}
                    me={me}
                    now={now}
                    members={members}
                    nameOf={nameOf}
                    initialOf={initialOf}
                    highlight={c.id === highlightId}
                  />
                ))
              )}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function RoundButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [st.round, pressed && { opacity: 0.8 }]}
    >
      {children}
    </Pressable>
  );
}

function NotDecidedMarker({ size = 14 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderStyle: 'dashed',
        borderColor: color.notDecidedBorder,
        backgroundColor: color.notDecidedBg,
      }}
    />
  );
}

/** An owner marker carries the owner's initial, so it is never colour alone. */
function OwnerMarker({ letter, bg, size = 16 }: { letter: string; bg: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: color.white, fontFamily: font.bold, fontSize: Math.round(size * 0.56), lineHeight: size }}>{letter}</Text>
    </View>
  );
}

function MarkerDot({ m, members, initialOf }: { m: Marker; members: Member[]; initialOf: (id: MemberId) => string }) {
  if (m.kind === 'not_decided') return <NotDecidedMarker />;
  return <OwnerMarker letter={initialOf(m.ownerId)} bg={avatarColor(members, m.ownerId)} size={14} />;
}

function dayA11y(d: WeekDay, nameOf: (id: MemberId) => string): string {
  if (d.items.length === 0) return `${longDate(d.date)}, nothing planned`;
  const counts = new Map<string, number>();
  for (const m of d.markers) {
    const k = m.kind === 'not_decided' ? 'not decided' : `${nameOf(m.ownerId) === 'You' ? 'you have' : `${nameOf(m.ownerId)} has`}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const bits = [...counts].map(([k, n]) => (k === 'not decided' ? `${n} not decided` : `${k} ${n}`));
  return `${longDate(d.date)}, ${d.items.length} ${d.items.length === 1 ? 'item' : 'items'}: ${bits.join(', ')}`;
}

function DayCell({
  day,
  today,
  onPress,
  members,
  nameOf,
  initialOf,
}: {
  day: WeekDay;
  today: boolean;
  onPress: () => void;
  members: Member[];
  nameOf: (id: MemberId) => string;
  initialOf: (id: MemberId) => string;
}) {
  const { shown, more } = visibleMarkers(day.markers);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={dayA11y(day, nameOf)}
      accessibilityHint="Jumps to this day"
      style={({ pressed }) => [st.cell, pressed && { backgroundColor: color.pill }]}
    >
      <Text style={st.cellDow}>{dayAbbrev(day.date)[0]}</Text>
      <View style={[st.cellNumWrap, today && { backgroundColor: color.primary }]}>
        <Text style={[st.cellNum, today && { color: color.white }]}>{dayNumber(day.date)}</Text>
      </View>
      <View style={st.markers}>
        {shown.map((m, i) => (
          <MarkerDot key={i} m={m} members={members} initialOf={initialOf} />
        ))}
        {more > 0 ? <Text style={st.more}>+{more}</Text> : null}
      </View>
    </Pressable>
  );
}

function AgendaRow({
  c,
  me,
  now,
  members,
  nameOf,
  initialOf,
  highlight,
}: {
  c: Commitment;
  me: MemberId;
  now: LocalNow;
  members: Member[];
  nameOf: (id: MemberId) => string;
  initialOf: (id: MemberId) => string;
  highlight: boolean;
}) {
  const state = ownershipState(c, now);
  const gone = state === 'done' || isPast(c, now);
  const waiting = state === 'assigned' && gotItState(c) === 'waiting';

  let tag: React.ReactNode = null;
  let a11yState = '';
  if (state === 'done') {
    tag = (
      <View style={st.inline}>
        <Check size={12} color={color.muted} />
        <Text style={st.tagMuted}>Done</Text>
      </View>
    );
    a11yState = 'done';
  } else if (c.ownerId === null) {
    tag = gone ? (
      <Text style={st.tagMuted}>Nobody had it</Text>
    ) : (
      <View style={st.inline}>
        <OpenCircle size={10} />
        <Text style={st.tagNotDecided}>Not decided</Text>
      </View>
    );
    a11yState = 'not decided';
  } else if (state === 'handoff_pending') {
    tag = (
      <View style={st.inline}>
        <Swap size={11} color={color.handoffText} />
        <Text style={st.tagHandoff}>{c.ownerId === me ? 'You asked' : 'Take over?'}</Text>
      </View>
    );
    a11yState =
      c.ownerId === me ? 'you asked your partner to take over' : `${nameOf(c.ownerId)} asked you to take over`;
  } else if (waiting) {
    tag = (
      <Text style={c.ownerId === me ? st.tagNew : st.tagMuted}>{c.ownerId === me ? 'New · Got it?' : 'Waiting'}</Text>
    );
    a11yState = c.ownerId === me ? 'new for you, tap Got it' : `waiting for ${nameOf(c.ownerId)} to tap Got it`;
  }

  const owner = c.ownerId ? (
    <OwnerMarker letter={initialOf(c.ownerId)} bg={avatarColor(members, c.ownerId)} size={22} />
  ) : null;
  const ownerText = c.ownerId ? `${nameOf(c.ownerId) === 'You' ? 'you have it' : `${nameOf(c.ownerId)} has it`}` : '';

  return (
    <Pressable
      onPress={() => router.push(`/commitment/${c.id}`)}
      accessibilityRole="button"
      accessibilityLabel={[c.title, timeRange(c), ownerText, a11yState, gone && state !== 'done' ? 'already happened' : '']
        .filter(Boolean)
        .join(', ')}
      style={({ pressed }) => [st.item, highlight && st.itemHighlight, pressed && { opacity: 0.7 }]}
    >
      <Text style={[st.itemTime, gone && st.dim]}>{c.startTime ?? 'All day'}</Text>
      <Text style={[st.itemTitle, gone && st.dim, state === 'done' && st.strike]} numberOfLines={1}>
        {c.title}
      </Text>
      {tag}
      {owner ? <View style={gone ? st.dim : null}>{owner}</View> : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  round: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: color.secondaryBtnBorder,
    backgroundColor: color.secondaryBtn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  range: { fontFamily: font.bold, fontSize: 15, color: color.text, flexShrink: 1 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontFamily: font.semibold, fontSize: 11, color: color.muted },
  backToday: { alignSelf: 'flex-start' },
  backTodayText: { fontFamily: font.semibold, fontSize: 13, color: color.primaryDark, textDecorationLine: 'underline' },
  strip: {
    flexDirection: 'row',
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.cardBorder,
    borderRadius: radius.card,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  cell: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 2, borderRadius: 10, minHeight: 64 },
  cellDow: { fontFamily: font.semibold, fontSize: 11, color: color.muted },
  cellNumWrap: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cellNum: { fontFamily: font.bold, fontSize: 15, color: color.text },
  markers: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 14 },
  more: { fontFamily: font.bold, fontSize: 10, color: color.muted },
  openBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: color.notDecidedBg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: color.notDecidedBorder,
    borderRadius: radius.button,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  openBannerText: { flex: 1, fontFamily: font.bold, fontSize: 14, color: color.notDecidedText },
  agenda: {
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.cardBorder,
    borderRadius: radius.card,
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  dayRow: { flexDirection: 'row', gap: 10, paddingVertical: 4, borderRadius: 8 },
  dayDivider: { borderBottomWidth: 1, borderBottomColor: color.divider },
  dayPicked: { backgroundColor: '#EEF4F0' },
  dayLabel: { width: 54, paddingTop: 9 },
  dayLabelDow: { fontFamily: font.bold, fontSize: 12, letterSpacing: 0.3, color: color.textSecondary },
  dayLabelNum: { fontFamily: font.bold, fontSize: 13, color: color.text, letterSpacing: 0 },
  todayTag: { fontFamily: font.bold, fontSize: 11, color: color.primary, marginTop: 1 },
  free: { fontFamily: font.regular, fontSize: 13, color: color.muted, paddingVertical: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, borderRadius: 8 },
  itemHighlight: { backgroundColor: '#EEF4F0' },
  itemTime: { width: 48, fontFamily: font.medium, fontSize: 13, color: color.muted },
  itemTitle: { flex: 1, minWidth: 0, fontFamily: font.semibold, fontSize: 14, color: color.text },
  dim: { opacity: 0.55 },
  strike: { textDecorationLine: 'line-through' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  tagMuted: { fontFamily: font.medium, fontSize: 11, color: color.muted },
  tagNotDecided: { fontFamily: font.bold, fontSize: 11, color: color.notDecidedText },
  tagHandoff: { fontFamily: font.bold, fontSize: 11, color: color.handoffText },
  tagNew: { fontFamily: font.bold, fontSize: 11, color: color.primaryDark },
});

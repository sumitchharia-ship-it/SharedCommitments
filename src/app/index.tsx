import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { inbox } from '../domain/rules';
import { InboxScreen } from '../screens/Inbox';
import { UpcomingScreen } from '../screens/Upcoming';
import { YouScreen } from '../screens/You';
import { useApp } from '../state/AppState';
import { track } from '../telemetry/track';
import { InboxIcon, ListIcon, PersonIcon, Plus } from '../ui/icons';
import { color, font } from '../ui/theme';

type Tab = 'upcoming' | 'inbox' | 'you';

/**
 * Bottom bar with four tabs (FR1 navigation): Upcoming, Needs action (badge),
 * Add and You. Add is an action, not a place: it opens the sheet over the
 * current tab and is never shown as selected.
 */
export default function Home() {
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'upcoming');
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);
  const { snapshot, now } = useApp();
  const insets = useSafeAreaInsets();
  const badge = useMemo(
    () => (snapshot ? inbox(snapshot.commitments, snapshot.me, now).length : 0),
    [snapshot, now],
  );
  // H1 (both partners consult the view) and H5 (Needs action): which tab was looked at.
  useEffect(() => {
    if (tab === 'inbox') track('screen_viewed', { screen: 'needs_action', item_count: badge });
    else track('screen_viewed', { screen: tab });
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <View style={{ flex: 1 }}>
        {tab === 'upcoming' && <UpcomingScreen onOpenInbox={() => setTab('inbox')} />}
        {tab === 'inbox' && <InboxScreen />}
        {tab === 'you' && <YouScreen />}
      </View>
      <View style={[st.bar, { paddingBottom: Math.max(insets.bottom, 12) }]} accessibilityRole="tablist">
        <TabButton label="Upcoming" active={tab === 'upcoming'} onPress={() => setTab('upcoming')}>
          <ListIcon color={tab === 'upcoming' ? color.text : color.muted} />
        </TabButton>
        <TabButton label="Needs action" active={tab === 'inbox'} onPress={() => setTab('inbox')} badge={badge}>
          <InboxIcon color={tab === 'inbox' ? color.text : color.muted} />
        </TabButton>
        <TabButton label="Add" active={false} onPress={() => router.push('/add')} role="button">
          <View style={st.addPill}>
            <Plus />
          </View>
        </TabButton>
        <TabButton label="You" active={tab === 'you'} onPress={() => setTab('you')}>
          <PersonIcon color={tab === 'you' ? color.text : color.muted} />
        </TabButton>
      </View>
    </View>
  );
}

function TabButton({
  label,
  active,
  onPress,
  badge,
  children,
  role = 'tab',
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  badge?: number;
  children: React.ReactNode;
  role?: 'tab' | 'button';
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityState={role === 'tab' ? { selected: active } : undefined}
      accessibilityLabel={badge ? `${label}, ${badge} waiting` : label}
      style={st.tab}
    >
      <View>
        {children}
        {badge ? (
          <View style={st.badge}>
            <Text style={st.badgeText}>{badge}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[st.tabLabel, active && { color: color.text, fontFamily: font.bold }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: color.white,
    borderTopWidth: 1,
    borderTopColor: color.cardBorder,
    paddingTop: 8,
    paddingHorizontal: 8,
  },
  tab: { flex: 1, alignItems: 'center', gap: 4, minHeight: 48 },
  tabLabel: { fontSize: 11, fontFamily: font.semibold, color: color.muted },
  addPill: { width: 32, height: 24, borderRadius: 12, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: -4,
    left: 14,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#97472E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: color.white, fontSize: 11, fontFamily: font.bold },
});

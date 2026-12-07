import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { gotItState, ownershipState, type LocalNow } from '../domain/rules';
import type { Commitment, Member, MemberId } from '../domain/types';
import { initial, timeRange } from './format';
import { Check, Clock, OpenCircle, Pin, Swap } from './icons';
import { avatarColors, color, font, radius } from './theme';

export function avatarColor(members: Member[], id: MemberId | null): string {
  const i = members.findIndex((m) => m.id === id);
  return avatarColors[i < 0 ? 0 : i % avatarColors.length];
}

export function Avatar({
  name,
  bg,
  size = 22,
  dashed = false,
}: {
  name: string;
  bg: string;
  size?: number;
  dashed?: boolean;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: dashed ? color.white : bg,
        borderWidth: dashed ? 2 : 0,
        borderStyle: dashed ? 'dashed' : 'solid',
        borderColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Text style={{ color: dashed ? bg : color.white, fontFamily: font.bold, fontSize: Math.round(size * 0.42) }}>
        {initial(name)}
      </Text>
    </View>
  );
}

export function OwnerPill({ label, name, bg }: { label: string; name: string; bg: string }) {
  return (
    <View style={s.ownerPill} accessibilityLabel={`Owner: ${label}`}>
      <Avatar name={name} bg={bg} />
      <Text style={s.ownerPillText}>{label}</Text>
    </View>
  );
}

export function NotDecidedPill() {
  return (
    <View style={s.notDecidedPill} accessibilityLabel="Not decided">
      <OpenCircle />
      <Text style={s.notDecidedText}>Not decided</Text>
    </View>
  );
}

export function HandoffPill({ label = 'Handoff' }: { label?: string }) {
  return (
    <View style={s.handoffPill} accessibilityLabel={label}>
      <Swap color={color.handoffText} />
      <Text style={s.handoffText}>{label}</Text>
    </View>
  );
}

export function SectionLabel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={style}>
      <Text style={s.sectionLabel} accessibilityRole="header">
        {children}
      </Text>
    </View>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'link' | 'danger-link' | 'on-dark';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  style,
  height,
  accessibilityLabel,
}: {
  title: string;
  onPress?: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  height?: number;
  accessibilityLabel?: string;
}) {
  const k = buttonStyles[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!disabled || !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        k.box,
        height ? { height } : null,
        (disabled || busy) && kind === 'primary' ? { backgroundColor: '#A9B5AF' } : null,
        pressed ? { opacity: 0.8 } : null,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'primary' ? color.white : color.text} />
      ) : (
        <Text style={[s.buttonText, k.text]}>{title}</Text>
      )}
    </Pressable>
  );
}

const buttonStyles: Record<ButtonKind, { box: ViewStyle; text: object }> = {
  primary: { box: { backgroundColor: color.primary, height: 54 }, text: { color: color.white, fontSize: 16 } },
  secondary: {
    box: { backgroundColor: color.secondaryBtn, borderWidth: 1, borderColor: color.secondaryBtnBorder, height: 46 },
    text: { color: color.text, fontSize: 14 },
  },
  link: {
    box: { backgroundColor: 'transparent', height: 44 },
    text: { color: color.text, textDecorationLine: 'underline' },
  },
  'danger-link': {
    box: { backgroundColor: 'transparent', height: 44 },
    text: { color: color.danger, textDecorationLine: 'underline' },
  },
  'on-dark': {
    box: { backgroundColor: 'rgba(255,255,255,0.16)', height: 32, paddingHorizontal: 12, borderRadius: 10 },
    text: { color: color.white, fontSize: 14 },
  },
};

export function Card({
  children,
  style,
  dashed,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  dashed?: boolean;
}) {
  return <View style={[s.card, dashed ? s.cardDashed : null, style]}>{children}</View>;
}

/** FR12: shown on commitments the AI added from a forwarded email, until either partner edits it. */
export function AiTag({ long }: { long?: boolean }) {
  return (
    <View style={s.aiTag} accessibilityLabel="Added by AI from email">
      <Text style={s.aiTagText}>{long ? '✦ Added by AI from email' : '✦ AI'}</Text>
    </View>
  );
}

/** "08:30?" with a dashed underline: a value the AI was unsure of. */
export function Unsure({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return (
    <Text style={[style, s.unsure]} accessibilityLabel={`${String(children)}, not sure, check it`}>
      {children}?
    </Text>
  );
}

/** One row in Upcoming: time, title + status line, owner on the right. State is never colour alone. */
export function CommitmentRow({
  c,
  viewer,
  members,
  now,
  nameOf,
  onPress,
  highlight,
}: {
  c: Commitment;
  viewer: MemberId;
  members: Member[];
  now: LocalNow;
  nameOf: (id: MemberId | null) => string;
  onPress: () => void;
  highlight?: boolean;
}) {
  const state = ownershipState(c, now);
  const partnerName = members.find((m) => m.id !== viewer)?.displayName ?? 'Your partner';
  const ownerName = members.find((m) => m.id === c.ownerId)?.displayName ?? '';
  const ack = gotItState(c);

  let status: ReactNode = null;
  if (state === 'handoff_pending') {
    status = (
      <Text style={[s.rowSub, { color: color.handoffText, fontFamily: font.semibold }]}>
        {c.ownerId === viewer ? `You asked ${partnerName} to take over` : `${partnerName} asked you to take over`}
      </Text>
    );
  } else if (state === 'assigned' && ack === 'waiting') {
    status =
      c.ownerId === viewer ? (
        <Text style={[s.rowSub, { color: color.primaryDark, fontFamily: font.semibold }]}>
          {Object.keys(c.aiFlags).length ? 'New for you · check it, then Got it' : 'New for you · tap Got it'}
        </Text>
      ) : (
        <View style={s.inline}>
          <Clock />
          <Text style={s.rowSub}>Waiting for Got it</Text>
        </View>
      );
  } else if (state === 'assigned' && ack === 'got_it' && c.assignedBy === viewer) {
    status = (
      <View style={s.inline}>
        <Check size={14} color={color.primaryDark} />
        <Text style={[s.rowSub, { color: color.primaryDark, fontFamily: font.semibold }]}>Got it</Text>
        <Text style={s.rowSub}> · you assigned</Text>
      </View>
    );
  } else if (c.location) {
    status = (
      <View style={s.inline}>
        <Pin />
        <Text style={s.rowSub} numberOfLines={1}>
          {c.location}
        </Text>
      </View>
    );
  } else if (c.note) {
    status = (
      <Text style={s.rowSub} numberOfLines={1}>
        {c.note}
      </Text>
    );
  }

  if (c.aiCreated) {
    status = (
      <View style={[s.inline, { gap: 6 }]}>
        <AiTag />
        <View style={{ flexShrink: 1 }}>{status}</View>
      </View>
    );
  }

  const right =
    state === 'not_decided' ? (
      <NotDecidedPill />
    ) : state === 'handoff_pending' ? (
      <HandoffPill />
    ) : (
      <OwnerPill label={nameOf(c.ownerId)} name={ownerName} bg={avatarColor(members, c.ownerId)} />
    );

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${c.title}, ${timeRange(c)}, ${state === 'not_decided' ? 'Not decided' : state === 'handoff_pending' ? 'Handoff pending' : `${nameOf(c.ownerId)} has it`}`}
      style={({ pressed }) => [
        s.card,
        s.row,
        state === 'not_decided' ? s.cardDashed : null,
        state === 'handoff_pending' ? { borderColor: color.handoffBorder, borderWidth: 1.5 } : null,
        highlight ? { backgroundColor: '#EEF4F0', borderColor: color.primary } : null,
        pressed ? { opacity: 0.85 } : null,
      ]}
    >
      {c.startTime && c.aiFlags.start_time ? (
        <Unsure style={[s.rowTime, { width: 54 }]}>{c.startTime}</Unsure>
      ) : (
        <Text style={[s.rowTime, !c.startTime && s.rowAllDay]}>{c.startTime ?? 'All day'}</Text>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={s.rowTitle} numberOfLines={2}>
          {c.title}
        </Text>
        {status}
      </View>
      {right}
    </Pressable>
  );
}

export const s = StyleSheet.create({
  ownerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingLeft: 3,
    paddingRight: 10,
    borderRadius: 14,
    backgroundColor: color.pill,
  },
  ownerPillText: { fontFamily: font.semibold, fontSize: 13, color: color.text },
  notDecidedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: color.notDecidedBg,
  },
  notDecidedText: { fontFamily: font.bold, fontSize: 12, color: color.notDecidedText },
  handoffPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: color.handoffBg,
    borderWidth: 1.5,
    borderColor: color.handoffBorder,
  },
  handoffText: { fontFamily: font.bold, fontSize: 12, color: color.handoffText },
  sectionLabel: { fontFamily: font.bold, fontSize: 13, letterSpacing: 0.4, color: color.textSecondary },
  button: { borderRadius: radius.small, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  buttonText: { fontFamily: font.semibold, fontSize: 15 },
  card: {
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.cardBorder,
    borderRadius: radius.card,
    padding: 14,
  },
  cardDashed: { borderStyle: 'dashed', borderWidth: 1.5, borderColor: color.notDecidedBorder },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowTime: { width: 46, fontFamily: font.bold, fontSize: 14, color: color.text },
  rowAllDay: { fontFamily: font.semibold, fontSize: 13, color: color.muted },
  rowTitle: { fontFamily: font.semibold, fontSize: 15, color: color.text },
  rowSub: { fontFamily: font.regular, fontSize: 13, color: color.muted },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  aiTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: color.aiBg,
  },
  aiTagText: { fontFamily: font.bold, fontSize: 11, color: color.aiText },
  unsure: {
    textDecorationLine: 'underline',
    textDecorationStyle: 'dashed',
    textDecorationColor: color.notDecidedBorder,
  },
});

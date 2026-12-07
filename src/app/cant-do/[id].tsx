import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { daysUntil, isOnTheDay } from '../../domain/rules';
import type { ClashInfo } from '../../domain/types';
import { useActions } from '../../screens/actions';
import { calendarNote } from '../../calendar/check';
import { useApp } from '../../state/AppState';
import { Button } from '../../ui/components';
import { relativeDay, shortDate } from '../../ui/format';
import { color, font } from '../../ui/theme';

const REASONS = ['Work clash', 'Away that day', 'Need a hand'];

/**
 * Can't do it (design 3.2, FR3/FR4). Offers a handoff first when there is
 * time, so a "no" keeps it covered; handing back is one tap. On the day itself
 * only the handoff is offered. The reason is optional and never blames.
 */
export default function CantDoSheet() {
  const { id, mode } = useLocalSearchParams<{ id: string; mode?: 'ask' | 'back' }>();
  const { snapshot, now, partner, backend, run, showToast } = useApp();
  const insets = useSafeAreaInsets();
  const c = snapshot?.commitments.find((x) => x.id === id);
  const onDay = c ? isOnTheDay(c, now) : false;
  const days = c ? daysUntil(c.date, now) : 0;
  const [how, setHow] = useState<'ask' | 'back'>(onDay ? 'ask' : (mode ?? (days > 1 ? 'ask' : 'back')));
  const [reason, setReason] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [clash, setClash] = useState<ClashInfo | null>(null);
  // FR13: the partner's own calendar shows them busy then (times only).
  const [calBusy, setCalBusy] = useState<string | null>(null);
  const { busyCheck } = useActions();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  if (!c || !snapshot) return null;
  const p = partner?.displayName ?? 'your partner';
  const finalReason = writing ? text.trim() || null : reason;
  const alreadyAsked = !!c.handoffRequestedAt;

  const send = async (override = false) => {
    setBusy(true);
    if (how === 'ask') {
      let note = '';
      if (!override && partner) {
        const b = await busyCheck(partner.id, c);
        if (b.status === 'busy') {
          setCalBusy(b.when ?? '');
          setBusy(false);
          return;
        }
        note = calendarNote(b, p);
      }
      const r = await run(() => backend.requestHandoff(c.id, c.version, finalReason, override));
      setBusy(false);
      if (r.ok) {
        close();
        showToast(`Asked ${p}. It's still yours until ${p} answers.${note}`);
      } else if (r.error.code === 'clash') setClash(r.error.clash ?? null);
      else close();
    } else {
      const r = await run(() => backend.cantDoIt(c.id, c.version, finalReason));
      setBusy(false);
      close();
      if (r.ok) showToast(`Handed back. ${p}'s been told.`);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.scrim}>
      <Pressable style={{ flex: 1 }} onPress={close} accessibilityLabel="Close" />
      <View style={[st.sheet, { paddingBottom: insets.bottom + 16 }]} accessibilityViewIsModal>
        <View style={st.grabber} />
        <View style={{ gap: 6 }}>
          <Text style={st.h1} accessibilityRole="header">
            {how === 'ask' && mode === 'ask' ? `Ask ${p} to take over?` : `Can't do ${c.title} ${relativeDay(c.date, now) === 'Today' ? 'today' : `on ${shortDate(c.date).split(' ')[0]}`}?`}
          </Text>
          <Text style={st.sub}>{onDay ? `It's today, so ask ${p} to take over. It stays yours until they say yes.` : "That's fine. Choose how to pass it on."}</Text>
        </View>

        <View style={{ gap: 10 }} accessibilityRole="radiogroup">
          {!alreadyAsked ? (
            <Option
              selected={how === 'ask'}
              onPress={() => setHow('ask')}
              title={`Ask ${p} to take over`}
              body={`It stays yours until ${p} says yes, so it's never left uncovered.`}
              tag={days > 1 ? `Best when there's time · ${days} days to go` : undefined}
            />
          ) : null}
          {!onDay ? (
            <Option
              selected={how === 'back'}
              onPress={() => setHow('back')}
              title="Hand it back now"
              body={`It goes back to Not decided and ${p} is told straight away.`}
            />
          ) : null}
        </View>

        <View style={{ gap: 8 }}>
          <Text style={st.legend}>Add a reason? (optional, {p} will see it)</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {REASONS.map((r) => (
              <Pressable
                key={r}
                accessibilityRole="button"
                accessibilityState={{ selected: !writing && reason === r }}
                onPress={() => {
                  setWriting(false);
                  setReason(reason === r ? null : r);
                }}
                style={[st.chip, !writing && reason === r && st.chipOn]}
              >
                <Text style={[st.chipText, !writing && reason === r && { color: color.white }]}>{r}</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: writing }}
              onPress={() => setWriting(!writing)}
              style={[st.chip, writing && st.chipOn]}
            >
              <Text style={[st.chipText, writing && { color: color.white }]}>Write a note</Text>
            </Pressable>
          </View>
          {writing ? (
            <TextInput
              accessibilityLabel="Note for your partner"
              value={text}
              onChangeText={setText}
              autoFocus
              maxLength={280}
              placeholder={`A short note for ${p}`}
              placeholderTextColor="#8A938E"
              style={st.input}
            />
          ) : null}
        </View>

        {calBusy !== null && !clash && how === 'ask' ? (
          <View style={st.clash} accessibilityRole="alert">
            <Text style={st.clashText}>{p}'s calendar shows busy then ({calBusy}).</Text>
            <Button title="Ask anyway" kind="secondary" onPress={() => send(true)} />
          </View>
        ) : null}

        {clash ? (
          <View style={st.clash} accessibilityRole="alert">
            <Text style={st.clashText}>
              {p} already has <Text style={{ fontFamily: font.bold }}>{clash.title}</Text> at {clash.startTime}. Both can't
              happen at once.
            </Text>
            <Button title="Ask anyway" kind="secondary" onPress={() => send(true)} />
          </View>
        ) : null}

        <Button title={how === 'ask' ? `Send request to ${p}` : 'Hand it back'} busy={busy} onPress={() => send(false)} />
        <Button title="Keep it" kind="link" onPress={close} />
      </View>
    </KeyboardAvoidingView>
  );
}

function Option({
  selected,
  onPress,
  title,
  body,
  tag,
}: {
  selected: boolean;
  onPress: () => void;
  title: string;
  body: string;
  tag?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={[st.option, selected && st.optionOn]}
    >
      <View style={[st.radio, selected && st.radioOn]}>{selected ? <View style={st.radioDot} /> : null}</View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={st.optTitle}>{title}</Text>
        <Text style={st.optBody}>{body}</Text>
        {tag ? <Text style={st.optTag}>{tag}</Text> : null}
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: color.scrim },
  sheet: {
    backgroundColor: color.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 16,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.inputBorder },
  h1: { fontFamily: font.serif, fontSize: 24, lineHeight: 29, color: color.text },
  sub: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: color.textSecondary },
  option: { flexDirection: 'row', gap: 12, borderWidth: 1, borderColor: color.inputBorder, borderRadius: 16, padding: 15 },
  optionOn: { borderWidth: 2, borderColor: color.primary, padding: 14 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#8A938E', marginTop: 2, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: color.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.primary },
  optTitle: { fontFamily: font.bold, fontSize: 16, color: color.text },
  optBody: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.textSecondary },
  optTag: { fontFamily: font.bold, fontSize: 12, color: color.primaryDark },
  legend: { fontFamily: font.semibold, fontSize: 13, color: color.textSecondary },
  chip: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: color.secondaryBtnBorder,
    backgroundColor: color.secondaryBtn,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: color.primary, borderColor: color.primary },
  chipText: { fontFamily: font.semibold, fontSize: 14, color: color.text },
  input: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.inputBorder,
    backgroundColor: color.bg,
    paddingHorizontal: 14,
    fontFamily: font.medium,
    fontSize: 15,
    color: color.text,
  },
  clash: { backgroundColor: color.notDecidedBg, borderRadius: 14, borderWidth: 1.5, borderColor: color.notDecidedBorder, padding: 14, gap: 10 },
  clashText: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.notDecidedText },
});

import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isValidTime } from '../domain/rules';
import { useActions } from '../screens/actions';
import { calendarNote } from '../calendar/check';
import { takePendingCapture } from '../share/capture';
import type { ClashInfo, Who } from '../domain/types';
import { useApp } from '../state/AppState';
import { track } from '../telemetry/track';
import { Avatar, avatarColor, Button } from '../ui/components';
import { addDays, relativeDay, shortDate } from '../ui/format';
import { Close } from '../ui/icons';
import { color, font } from '../ui/theme';

/**
 * Add + assign in one sheet (FR1, FR2), and Edit when opened with ?id=.
 * Nothing is preselected for "Who's handling it?": Save stays disabled until
 * someone is chosen, so leaving it Not decided is a deliberate choice.
 */
export default function AddSheet() {
  const { id, shared } = useLocalSearchParams<{ id?: string; shared?: string }>();
  const { snapshot, now, partner, me, backend, run, showToast, flash } = useApp();
  const existing = id ? snapshot?.commitments.find((c) => c.id === id) : undefined;
  const insets = useSafeAreaInsets();

  // From the share sheet: title and note filled in, the day left for the person to pick.
  const [capture] = useState(() => (shared && !id ? takePendingCapture() : null));
  const [dateChosen, setDateChosen] = useState(!capture || !!capture.date);
  const [title, setTitle] = useState(existing?.title ?? capture?.title ?? '');
  const [date, setDate] = useState(existing?.date ?? capture?.date ?? now.date);
  const [showTime, setShowTime] = useState(!!(existing?.startTime ?? capture?.startTime));
  const [start, setStart] = useState(existing?.startTime ?? capture?.startTime ?? '');
  const [end, setEnd] = useState(existing?.endTime ?? capture?.endTime ?? '');
  const [location, setLocation] = useState(existing?.location ?? capture?.location ?? '');
  const [note, setNote] = useState(existing?.note ?? capture?.note ?? '');
  const [who, setWho] = useState<Who | null>(null);
  const [clash, setClash] = useState<ClashInfo | null>(null);
  // FR13: the person's own calendar says they're busy then (times only).
  const [calBusy, setCalBusy] = useState<{ who: 'me' | 'partner'; when: string } | null>(null);
  const { busyCheck } = useActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Say what was read from the share, so the person checks it before saving.
  const foundSummary = useMemo(() => {
    if (!capture) return null;
    const bits = [
      capture.date ? shortDate(capture.date) : null,
      capture.startTime ? (capture.endTime ? `${capture.startTime}–${capture.endTime}` : capture.startTime) : null,
      capture.location,
    ].filter(Boolean);
    return bits.length ? `Found in what you shared: ${bits.join(', ')}. Check it's right.` : null;
  }, [capture]);
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => addDays(now.date, i)), [now.date]);
  const p = partner?.displayName ?? 'your partner';
  const timeOk =
    !showTime ||
    ((start === '' || isValidTime(start)) && (end === '' || (isValidTime(end) && start !== '' && end > start)));
  const canSave = title.trim().length > 0 && dateChosen && timeOk && (existing ? true : who !== null);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // A different time means a fresh calendar check.
  useEffect(() => setCalBusy(null), [date, start, end, showTime, who]);

  // Clash warnings (FR2, FR13): shown, and what the person chose.
  const conflict = clash
    ? ({ source: existing ? 'timechange' : 'assign', against: 'synced' } as const)
    : calBusy
      ? ({
          source: existing ? 'timechange' : calBusy.who === 'me' ? 'add_keep' : 'assign',
          against: calBusy.who === 'me' ? 'own_calendar' : 'calendar_busy',
        } as const)
      : null;
  const conflictKey = conflict ? `${conflict.source}:${conflict.against}` : null;
  useEffect(() => {
    if (conflict) track('conflict_shown', conflict);
  }, [conflictKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const chose = (choice: 'othertime' | 'self' | 'assign_anyway' | 'keep') => {
    if (conflict) track('conflict_resolved', { ...conflict, choice });
  };

  const save = async (opts: { override?: boolean; whoOverride?: Who; calendarOk?: boolean } = {}) => {
    const chosen = opts.whoOverride ?? who;
    setBusy(true);
    setError(null);
    const startTime = showTime && start ? start : null;
    const endTime = showTime && start && end ? end : null;
    // FR13: check the calendar of whoever will have it. Moving the partner's item is
    // blocked by their busy time (FR3); assigning or keeping it is a warning (FR2).
    let calNote = '';
    const timeChanged =
      !!existing && (date !== existing.date || startTime !== existing.startTime || endTime !== existing.endTime);
    const target: 'me' | 'partner' | null = existing
      ? timeChanged && existing.ownerId && existing.ownerId !== me?.id
        ? 'partner'
        : null
      : chosen === 'partner' || chosen === 'me'
        ? chosen
        : null;
    if (target && startTime && !opts.calendarOk && !opts.override) {
      const targetId = target === 'me' ? me?.id : partner?.id;
      const b = targetId ? await busyCheck(targetId, { date, startTime, endTime }) : { status: 'not_connected' as const };
      if (b.status === 'busy') {
        setCalBusy({ who: target, when: b.when ?? '' });
        setBusy(false);
        return;
      }
      calNote = calendarNote(b, target === 'me' ? 'me' : p);
    }
    if (existing) {
      const r = await run(() =>
        backend.update(existing.id, existing.version, { title, date, startTime, endTime, location, note }),
      );
      setBusy(false);
      if (r.ok) {
        close();
        showToast(`Saved.${calNote}`);
      } else if (r.error.code === 'clash') setClash(r.error.clash ?? null);
      else if (r.error.code === 'past') setError('That time has already passed.');
      return;
    }
    if (!chosen) return;
    const r = await run(() =>
      backend.create({ title, date, startTime, endTime, location, note, who: chosen, overrideClash: opts.override }),
    );
    setBusy(false);
    if (!r.ok) {
      if (r.error.code === 'clash') setClash(r.error.clash ?? null);
      else if (r.error.code === 'past') setError('That time has already passed. Pick a later time or day.');
      return;
    }
    const c = r.value;
    track('commitment_added', {
      entry_point: capture ? 'share_sheet' : 'add_tab',
      who: chosen,
      has_time: !!startTime,
      has_location: !!location.trim(),
      has_note: !!note.trim(),
      ...(capture ? { found_date: !!capture.date, found_time: !!capture.startTime, found_place: !!capture.location } : {}),
    });
    close();
    flash(c.id);
    const msg =
      (chosen === 'partner' ? `Added · ${p} has it` : chosen === 'me' ? 'Added · You have it' : 'Added · Not decided') +
      (calNote ? ` ·${calNote}` : '');
    showToast(msg, [
      {
        label: 'View',
        onPress: () => {
          track('add_view_opened');
          router.push(`/commitment/${c.id}`);
        },
      },
      {
        label: 'Undo',
        onPress: () => {
          track('add_undo_used');
          return run(() => backend.undoCreate(c.id));
        },
      },
    ]);
  };

  const saveLabel = existing
    ? 'Save changes'
    : !dateChosen
      ? 'Pick the day'
      : who === null
        ? "Choose who's handling it"
        : who === 'partner'
          ? clash
            ? `Add and give to ${p} anyway`
            : `Add and give to ${p}`
          : who === 'me'
            ? "Add, I'll do it"
            : 'Add as Not decided';

  if (!snapshot || !me) return null;
  const members = snapshot.members;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.scrim}>
      <Pressable style={{ flex: 1, minHeight: 40 }} onPress={close} accessibilityLabel="Close" />
      <View style={[st.sheet, { paddingBottom: insets.bottom + 16 }]} accessibilityViewIsModal>
        <View style={st.sheetHead}>
          <Text style={st.h1} accessibilityRole="header">
            {existing ? 'Edit commitment' : capture ? 'Add what you shared' : 'New commitment'}
          </Text>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" style={st.closeBtn}>
            <Close />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ gap: 18, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 6 }}>
            <Text style={st.label} nativeID="titleLabel">
              What needs doing?
            </Text>
            <TextInput
              accessibilityLabelledBy="titleLabel"
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Dentist check-up (Maya)"
              placeholderTextColor="#8A938E"
              style={st.input}
              autoFocus={!existing && !capture?.title}
              maxLength={200}
            />
          </View>

          <View style={{ gap: 8 }}>
            <Text style={st.label}>When?</Text>
            {!dateChosen ? <Text style={st.hint}>Pick the day it happens.</Text> : null}
            {foundSummary ? <Text style={st.hint}>{foundSummary}</Text> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {(days.includes(date) ? days : [date, ...days]).map((d) => (
                <Chip
                  key={d}
                  label={d === now.date || d === addDays(now.date, 1) ? relativeDay(d, now) : shortDate(d)}
                  selected={dateChosen && d === date}
                  onPress={() => {
                    setDate(d);
                    setDateChosen(true);
                    setClash(null);
                  }}
                />
              ))}
            </ScrollView>
            {showTime ? (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TextInput
                  ref={startRef}
                  accessibilityLabel="Start time, 24-hour, like 18:00"
                  value={start}
                  onChangeText={(t) => {
                    setStart(t);
                    setClash(null);
                  }}
                  placeholder="18:00"
                  placeholderTextColor="#8A938E"
                  style={[st.input, st.timeInput, start !== '' && !isValidTime(start) && st.inputBad]}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                />
                <Text style={st.meta}>to</Text>
                <TextInput
                  accessibilityLabel="End time, optional"
                  value={end}
                  onChangeText={(t) => {
                    setEnd(t);
                    setClash(null);
                  }}
                  placeholder="optional"
                  placeholderTextColor="#8A938E"
                  style={[st.input, st.timeInput, end !== '' && !(isValidTime(end) && end > start) && st.inputBad]}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setShowTime(false);
                    setStart('');
                    setEnd('');
                    setClash(null);
                  }}
                  style={{ minHeight: 44, justifyContent: 'center' }}
                >
                  <Text style={st.linkText}>All day</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable accessibilityRole="button" onPress={() => setShowTime(true)} style={st.addTime}>
                <Text style={st.addTimeText}>+ Add a time (optional)</Text>
              </Pressable>
            )}
          </View>

          <View style={{ gap: 6 }}>
            <Text style={st.label} nativeID="whereLabel">
              Where? (optional)
            </Text>
            <TextInput
              accessibilityLabelledBy="whereLabel"
              value={location}
              onChangeText={setLocation}
              placeholder="A place or address"
              placeholderTextColor="#8A938E"
              style={st.input}
              maxLength={300}
            />
          </View>

          {!existing ? (
            <View style={{ gap: 8 }}>
              <Text style={st.label}>Who's handling it?</Text>
              <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
                <WhoOption
                  label="Decide later"
                  selected={who === 'later'}
                  onPress={() => {
                    setWho('later');
                    setClash(null);
                  }}
                />
                <WhoOption
                  label="I'll do it"
                  selected={who === 'me'}
                  onPress={() => {
                    setWho('me');
                    setClash(null);
                  }}
                  avatar={<Avatar name={me.displayName} bg={avatarColor(members, me.id)} />}
                />
                {partner ? (
                  <WhoOption
                    label={partner.displayName}
                    selected={who === 'partner'}
                    onPress={() => setWho('partner')}
                    avatar={<Avatar name={partner.displayName} bg={avatarColor(members, partner.id)} />}
                  />
                ) : null}
              </View>
              {who === 'partner' && !clash ? (
                <Text style={st.hint}>
                  {p} is told straight away that it's now theirs. No reply needed, and Can't do it is always one tap
                  away.
                </Text>
              ) : null}
            </View>
          ) : null}

          {calBusy && !clash ? (
            <View style={st.clash} accessibilityRole="alert">
              <Text style={st.clashText}>
                {calBusy.who === 'me'
                  ? `You're busy then in your calendar (${calBusy.when}).`
                  : `${p}'s calendar shows busy then (${calBusy.when}).`}
                {existing ? ' Pick another time so it stays covered.' : ''}
              </Text>
              {!existing ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Chip
                    label="Pick another time"
                    onPress={() => {
                      chose('othertime');
                      setShowTime(true);
                      setCalBusy(null);
                      setTimeout(() => startRef.current?.focus(), 50);
                    }}
                  />
                  {calBusy.who === 'partner' ? (
                    <Chip
                      label="I'll do it instead"
                      onPress={() => {
                        chose('self');
                        setWho('me');
                        save({ whoOverride: 'me' });
                      }}
                    />
                  ) : null}
                  <Chip
                    label={calBusy.who === 'partner' ? 'Assign anyway' : 'Keep it anyway'}
                    onPress={() => {
                      chose(calBusy.who === 'partner' ? 'assign_anyway' : 'keep');
                      save({ calendarOk: true });
                    }}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {clash ? (
            <View style={st.clash} accessibilityRole="alert">
              <Text style={st.clashText}>
                {existing ? `${p} already has ` : `${p} already has `}
                <Text style={{ fontFamily: font.bold }}>{clash.title}</Text> at {clash.startTime} on{' '}
                {shortDate(clash.date).split(' ')[0]}. Both can't happen at once.
                {existing ? ' Pick another time so it stays covered.' : ''}
              </Text>
              {!existing ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Chip
                    label="Pick another time"
                    onPress={() => {
                      chose('othertime');
                      setShowTime(true);
                      setClash(null);
                      setTimeout(() => startRef.current?.focus(), 50);
                    }}
                  />
                  <Chip
                    label="I'll do it instead"
                    onPress={() => {
                      chose('self');
                      setWho('me');
                      setClash(null);
                      save({ whoOverride: 'me' });
                    }}
                  />
                  <Chip
                    label="Assign anyway"
                    onPress={() => {
                      chose('assign_anyway');
                      save({ override: true });
                    }}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={st.label} nativeID="noteLabel">
              Note for whoever does it (optional)
            </Text>
            <TextInput
              accessibilityLabelledBy="noteLabel"
              value={note}
              onChangeText={setNote}
              placeholder="What to bring, forms to sign..."
              placeholderTextColor="#8A938E"
              style={[st.input, { height: 76, paddingTop: 12, textAlignVertical: 'top' }]}
              multiline
              maxLength={2000}
            />
          </View>
          {error ? (
            <Text style={[st.hint, { color: color.danger }]} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
        </ScrollView>
        <Button
          title={saveLabel}
          disabled={!canSave || ((!!clash || !!calBusy) && !!existing)}
          busy={busy}
          onPress={() => {
            if (clash && who === 'partner') chose('assign_anyway');
            save({ override: !!clash && who === 'partner' });
          }}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={[st.chip, selected && st.chipOn]}
    >
      <Text style={[st.chipText, selected && { color: color.white }]}>{label}</Text>
    </Pressable>
  );
}

function WhoOption({
  label,
  selected,
  onPress,
  avatar,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  avatar?: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={[st.who, selected && st.whoOn]}
    >
      {avatar}
      <Text style={st.whoText} numberOfLines={1}>
        {label}
      </Text>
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
    paddingTop: 16,
    gap: 12,
    maxHeight: '92%',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  h1: { fontFamily: font.serif, fontSize: 26, color: color.text },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: color.secondaryBtn,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontFamily: font.semibold, fontSize: 14, color: color.textSecondary },
  input: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.inputBorder,
    backgroundColor: color.bg,
    paddingHorizontal: 14,
    fontFamily: font.medium,
    fontSize: 16,
    color: color.text,
  },
  inputBad: { borderColor: color.danger },
  timeInput: { width: 96, textAlign: 'center' },
  meta: { fontFamily: font.regular, fontSize: 14, color: color.muted },
  linkText: { fontFamily: font.semibold, fontSize: 14, color: color.text, textDecorationLine: 'underline' },
  addTime: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  addTimeText: { fontFamily: font.semibold, fontSize: 14, color: color.primaryDark },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: color.secondaryBtnBorder,
    backgroundColor: color.secondaryBtn,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: color.primary, borderColor: color.primary },
  chipText: { fontFamily: font.semibold, fontSize: 14, color: color.text },
  who: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: color.inputBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  whoOn: { borderWidth: 2, borderColor: color.primary, backgroundColor: '#EEF4F0' },
  whoText: { fontFamily: font.semibold, fontSize: 14, color: color.text, flexShrink: 1 },
  hint: { fontFamily: font.regular, fontSize: 13, lineHeight: 19, color: color.textSecondary },
  clash: {
    backgroundColor: color.notDecidedBg,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: color.notDecidedBorder,
    padding: 14,
    gap: 10,
  },
  clashText: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.notDecidedText },
});

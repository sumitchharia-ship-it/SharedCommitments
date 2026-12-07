/**
 * FR12 "Check": for each field the AI was unsure of, the sentence it came
 * from and the other values as one-tap choices, plus Looks right. Either
 * partner can answer; the owner's Got it waits for it.
 */
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import type { AiField, Commitment } from '../domain/types';
import { useActions } from '../screens/actions';
import { Button, Card, SectionLabel } from '../ui/components';
import { shortDate } from '../ui/format';
import { color, font } from '../ui/theme';
import { FIELD_LABEL } from './info';

const ORDER: AiField[] = ['date', 'start_time', 'end_time', 'location', 'title'];

function valueOf(c: Commitment, f: AiField): string | null {
  switch (f) {
    case 'title':
      return c.title;
    case 'date':
      return c.date;
    case 'start_time':
      return c.startTime;
    case 'end_time':
      return c.endTime;
    case 'location':
      return c.location;
  }
}

const show = (f: AiField, v: string) => (f === 'date' ? shortDate(v) : v);

export function AiCheckCard({ c, ownerMustCheck }: { c: Commitment; ownerMustCheck: boolean }) {
  const a = useActions();
  const fields = ORDER.filter((f) => c.aiFlags[f]);
  if (!fields.length) return null;
  return (
    <Card style={st.card}>
      <SectionLabel>CHECK WHAT THE EMAIL SAID</SectionLabel>
      {ownerMustCheck ? <Text style={st.lead}>Check this first, then tap Got it.</Text> : null}
      {fields.map((f) => {
        const flag = c.aiFlags[f]!;
        const current = valueOf(c, f);
        return (
          <View key={f} style={{ gap: 8 }} accessibilityLabel={`Check ${FIELD_LABEL[f]}`}>
            <Text style={st.q}>
              Is the {FIELD_LABEL[f]} {current ? show(f, current) : 'right'}?
              {flag.reason ? <Text style={st.reason}> {flag.reason}.</Text> : null}
            </Text>
            {flag.sentence ? <Text style={st.quote}>“{flag.sentence}”</Text> : null}
            <View style={st.choices}>
              <Button
                title={current ? `Looks right (${show(f, current)})` : 'Looks right'}
                height={42}
                onPress={() => a.checkAiField(c, f, null)}
              />
              {flag.alternatives
                .filter((alt) => alt !== current)
                .map((alt) => (
                  <Button
                    key={alt}
                    title={show(f, alt)}
                    kind="secondary"
                    height={42}
                    onPress={() => a.checkAiField(c, f, alt)}
                  />
                ))}
              <Button title="Edit" kind="link" onPress={() => router.push(`/add?id=${c.id}`)} />
            </View>
          </View>
        );
      })}
    </Card>
  );
}

const st = StyleSheet.create({
  card: { gap: 12, borderColor: color.notDecidedBorder, borderStyle: 'dashed', borderWidth: 1.5 },
  lead: { fontFamily: font.semibold, fontSize: 14, color: color.text },
  q: { fontFamily: font.semibold, fontSize: 15, color: color.text },
  reason: { fontFamily: font.regular, color: color.muted },
  quote: {
    fontFamily: font.regular,
    fontSize: 14,
    color: color.textSecondary,
    backgroundColor: color.bg,
    borderLeftWidth: 3,
    borderLeftColor: color.notDecidedBorder,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});

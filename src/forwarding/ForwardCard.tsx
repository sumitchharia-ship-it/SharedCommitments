/**
 * You > Forward emails (FR12): the personal address to forward school,
 * clinic and booking emails to, with "Is this your address?" for mail from
 * an address we don't know yet, and what happened to the last few emails.
 */
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import type { ForwardingInfo } from '../data/backend';
import { useApp } from '../state/AppState';
import { Button, Card, SectionLabel } from '../ui/components';
import { color, font } from '../ui/theme';
import { recentLine } from './info';
import { track } from '../telemetry/track';

export function ForwardCard() {
  const { backend, partner, showToast, snapshot } = useApp();
  const [info, setInfo] = useState<ForwardingInfo | null>(null);
  const [showHow, setShowHow] = useState(false);
  const p = partner?.displayName ?? 'your partner';

  const load = useCallback(() => {
    backend
      .forwarding()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [backend]);
  // Reload when anything changes (a released email adds commitments).
  useEffect(load, [load, snapshot]);

  if (!info) return null;

  const copy = async () => {
    track('forwarding_address_copied', { surface: 'you' });
    try {
      await Clipboard.setStringAsync(info.address);
      showToast('Address copied. Forward any school, clinic or booking email to it.');
    } catch {
      await Share.share({ message: info.address });
    }
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionLabel>FORWARD EMAILS</SectionLabel>
      <Text style={st.body}>
        Forward a school, clinic or booking email here and TeamHome adds what's in it, for both of you. Type "{p}" or
        "me" above the forwarded email to say who has it.
      </Text>
      <Text style={st.address} selectable accessibilityLabel={`Your forwarding address: ${info.address}`}>
        {info.address}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Copy address" height={46} style={{ flex: 1 }} onPress={copy} />
        <Button
          title="Add to contacts"
          kind="secondary"
          style={{ flex: 1 }}
          onPress={() => {
            track('forwarding_address_copied', { surface: 'contacts' });
            Share.share({ message: `TeamHome: ${info.address}` });
          }}
        />
      </View>

      {info.pendingSenders.length ? (
        <View style={st.ask}>
          {dedupe(info.pendingSenders).map((h) => (
            <View key={h.id} style={{ gap: 8 }}>
              <Text style={st.askTitle}>Is {h.from} your address?</Text>
              <Text style={st.body}>
                An email{h.subject ? ` ("${h.subject}")` : ''} came from it. Say yes and it's read now, and next time
                straight away.
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  title="Yes, it's mine"
                  height={42}
                  style={{ flex: 1 }}
                  onPress={async () => {
                    setInfo(await backend.answerSenderCheck(h.id, true));
                    showToast('Added. Reading that email now.');
                  }}
                />
                <Button
                  title="No"
                  kind="secondary"
                  height={42}
                  style={{ flex: 1 }}
                  onPress={async () => {
                    setInfo(await backend.answerSenderCheck(h.id, false));
                    showToast("OK. Emails from it won't be read.");
                  }}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {info.gmailCode ? (
        <View style={st.ask}>
          <Text style={st.askTitle}>Gmail confirmation code: {info.gmailCode}</Text>
          <Text style={st.body}>Paste it in Gmail's forwarding settings to finish setting up the rule.</Text>
          <Button
            title="Copy code"
            kind="secondary"
            height={42}
            onPress={() => Clipboard.setStringAsync(info.gmailCode!)}
          />
        </View>
      ) : null}

      {info.recent.length ? (
        <View style={{ gap: 4 }}>
          <Text style={st.small}>RECENT</Text>
          {info.recent.map((r, i) => (
            <Text key={i} style={st.meta}>
              {recentLine(r)}
            </Text>
          ))}
        </View>
      ) : null}

      <Text style={st.meta}>
        Accepted from: {[info.accountEmail, ...info.senders].filter(Boolean).join(', ') || 'your sign-in email'}. Mail
        from anywhere else waits for you to say it's yours.
      </Text>
      {info.senders.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {info.senders.map((s) => (
            <Button
              key={s}
              title={`Remove ${s}`}
              kind="link"
              onPress={async () => {
                setInfo(await backend.removeSender(s));
              }}
            />
          ))}
        </View>
      ) : null}

      <Button
        title={showHow ? 'Hide automatic forwarding' : 'Forward automatically'}
        kind="link"
        onPress={() => setShowHow(!showHow)}
      />
      {showHow ? (
        <View style={{ gap: 6 }}>
          <Text style={st.body}>
            <Text style={st.bold}>Gmail:</Text> Settings, See all settings, Forwarding and POP/IMAP, Add a forwarding
            address, paste the address above. Gmail sends a code; it shows up here. Then make a filter (for example
            everything from your school's address) and choose "Forward it to" this address. Emails Gmail forwards for you
            count as coming from your Gmail address, and stay Not decided until one of you picks who has them.
          </Text>
          <Text style={st.body}>
            <Text style={st.bold}>Outlook:</Text> Settings, Mail, Rules, Add new rule. Pick the sender, then "Forward
            to" this address.
          </Text>
        </View>
      ) : null}
      <Text style={st.meta}>
        Only you can use this address. The email is deleted once it's read (and after 7 days at most); the AI that reads
        it keeps nothing. TeamHome never replies to or sends from it.
      </Text>
      <Button
        title="Get a new address"
        kind="link"
        onPress={async () => {
          setInfo(await backend.regenerateForwardingAddress());
          showToast('New address made. The old one no longer works.');
        }}
      />
    </Card>
  );
}

function dedupe(list: ForwardingInfo['pendingSenders']) {
  return list.filter((h, i) => list.findIndex((x) => x.from === h.from) === i);
}

const st = StyleSheet.create({
  body: { fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: color.textSecondary },
  bold: { fontFamily: font.semibold, color: color.text },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 18, color: color.muted },
  small: { fontFamily: font.bold, fontSize: 12, letterSpacing: 0.4, color: color.muted },
  address: {
    fontFamily: font.semibold,
    fontSize: 16,
    color: color.primaryDark,
    backgroundColor: color.bg,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  ask: { gap: 10, backgroundColor: color.notDecidedBg, borderRadius: 12, padding: 12 },
  askTitle: { fontFamily: font.semibold, fontSize: 15, color: color.text },
});

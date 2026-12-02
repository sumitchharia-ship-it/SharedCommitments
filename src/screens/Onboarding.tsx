import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SupabaseBackend } from '../data/supabaseBackend';
import { DomainError } from '../domain/types';
import { useApp } from '../state/AppState';
import { Button, Card } from '../ui/components';
import { Logo } from '../ui/icons';
import { color, font } from '../ui/theme';

type Step = 'email' | 'code' | 'space';

function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Minimal sign-in and space setup for the Supabase build: email + 6-digit code
 * (FR8), then create a space with the partner's name or join with a code
 * (FR9). Apple / Google sign-in and deep-link invites come next.
 */
export function Onboarding({ backend }: { backend: SupabaseBackend }) {
  const { refresh } = useApp();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [myName, setMyName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    backend.signedIn().then((yes) => yes && setStep('space'));
  }, [backend]);

  const attempt = async (f: () => Promise<void>, messages: Record<string, string> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      const k = e instanceof DomainError ? e.code : 'generic';
      setError(messages[k] ?? (e as Error).message ?? 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: color.bg }}>
      <ScrollView contentContainerStyle={[st.content, { paddingTop: insets.top + 40 }]} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Logo />
          <Text style={st.brand}>TeamHome</Text>
        </View>
        <Text style={st.h1}>Not another calendar. Know who's got it.</Text>

        {step === 'email' ? (
          <Card style={st.card}>
            <Text style={st.label}>Your email</Text>
            <TextInput
              accessibilityLabel="Your email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              placeholder="you@example.com"
              placeholderTextColor="#8A938E"
              style={st.input}
            />
            <Button
              title="Send me a code"
              busy={busy}
              disabled={!/.+@.+\..+/.test(email)}
              onPress={() => attempt(async () => {
                await backend.sendCode(email.trim());
                setStep('code');
              })}
            />
            <Text style={st.meta}>No password. We email you a 6-digit code.</Text>
          </Card>
        ) : null}

        {step === 'code' ? (
          <Card style={st.card}>
            <Text style={st.label}>Check your email</Text>
            <Text style={st.meta}>Enter the 6-digit code we sent to {email}. It works once, for 15 minutes.</Text>
            <TextInput
              accessibilityLabel="Six digit code"
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              placeholder="123456"
              placeholderTextColor="#8A938E"
              style={[st.input, { letterSpacing: 6, fontSize: 22, textAlign: 'center' }]}
            />
            <Button
              title="Sign in"
              busy={busy}
              disabled={code.length !== 6}
              onPress={() => attempt(async () => {
                await backend.verifyCode(email.trim(), code);
                await refresh();
                setStep('space');
              })}
            />
            <Button title="Use a different email" kind="link" onPress={() => setStep('email')} />
          </Card>
        ) : null}

        {step === 'space' ? (
          <>
            <Card style={st.card}>
              <Text style={st.label}>Start your shared space</Text>
              <TextInput
                accessibilityLabel="Your first name"
                value={myName}
                onChangeText={setMyName}
                placeholder="Your first name"
                placeholderTextColor="#8A938E"
                style={st.input}
              />
              <TextInput
                accessibilityLabel="Your partner's first name"
                value={partnerName}
                onChangeText={setPartnerName}
                placeholder="Your partner's first name"
                placeholderTextColor="#8A938E"
                style={st.input}
              />
              <Text style={st.meta}>Time zone: {deviceTimezone()}</Text>
              <Button
                title="Create our space"
                busy={busy}
                disabled={!myName.trim() || !partnerName.trim()}
                onPress={() => attempt(async () => {
                  await backend.createSpace(`${myName.trim()} & ${partnerName.trim()}'s Home`, deviceTimezone(), myName.trim(), partnerName.trim());
                  await refresh();
                }, { in_other_space: "You're already in a space." })}
              />
            </Card>
            <Card style={st.card}>
              <Text style={st.label}>Got an invite code?</Text>
              <TextInput
                accessibilityLabel="Invite code"
                value={inviteCode}
                onChangeText={(t) => setInviteCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                autoCapitalize="characters"
                placeholder="K7Q2MF"
                placeholderTextColor="#8A938E"
                style={[st.input, { letterSpacing: 4, textAlign: 'center' }]}
              />
              <Button
                title="Join"
                kind="secondary"
                busy={busy}
                disabled={inviteCode.length !== 6}
                onPress={() => attempt(async () => {
                  await backend.joinSpace(inviteCode, myName.trim() || null);
                  await refresh();
                }, {
                  invite_invalid: 'That code has expired or was already used. Ask for a new one.',
                  space_full: 'This space is full.',
                  in_other_space: "You're already in another space.",
                })}
              />
            </Card>
          </>
        ) : null}

        {error ? (
          <Text style={[st.meta, { color: color.danger }]} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <Text style={[st.meta, { textAlign: 'center' }]}>By continuing you accept the Terms and Privacy Policy.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  content: { padding: 24, gap: 20, width: '100%', maxWidth: 520, alignSelf: 'center' },
  brand: { fontFamily: font.serif, fontSize: 26, color: color.text },
  h1: { fontFamily: font.serif, fontSize: 34, lineHeight: 38, letterSpacing: -0.6, color: color.text },
  card: { gap: 12 },
  label: { fontFamily: font.bold, fontSize: 16, color: color.text },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 19, color: color.muted },
  input: {
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.inputBorder,
    backgroundColor: color.bg,
    paddingHorizontal: 14,
    fontFamily: font.medium,
    fontSize: 16,
    color: color.text,
  },
});

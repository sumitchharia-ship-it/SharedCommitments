import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { InvitePreview, SupabaseBackend } from '../data/supabaseBackend';
import { DomainError } from '../domain/types';
import { cleanInviteCode, isWholeInviteCode, savePendingInvite } from '../invite/link';
import { useApp } from '../state/AppState';
import { Button, Card } from '../ui/components';
import { Logo } from '../ui/icons';
import { color, font } from '../ui/theme';

type Step = 'start' | 'email' | 'code' | 'space' | 'join';

function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const JOIN_ERRORS = {
  invite_invalid: 'That invite has expired or was already used. Ask for a new one.',
  space_full: 'This space already has two people.',
  in_other_space: "You're already in another space.",
  too_many_tries: 'Too many codes that didn’t work. Wait a few minutes, or tap the invite link instead.',
};

/**
 * Sign-in and space setup for the Supabase build (FR8, FR9).
 * Sign in with Apple (iPhone) or Google first, email code as the fallback.
 * Arriving from an invite link, the partner sees who invited them, signs in
 * and joins with one tap: no code to type, name already filled in.
 */
export function Onboarding({
  backend,
  invite,
  onInviteHandled,
}: {
  backend: SupabaseBackend;
  invite: string | null;
  onInviteHandled: () => void;
}) {
  const { refresh } = useApp();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('start');
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [myName, setMyName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [inviteDead, setInviteDead] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // A simulator build made with TEAMHOME_SIMULATOR=1 has no Sign in with Apple (app.config.js).
    const appleBuiltIn = (Constants.expoConfig?.extra as { appleSignIn?: boolean } | undefined)?.appleSignIn !== false;
    if (Platform.OS === 'ios' && appleBuiltIn)
      AppleAuthentication.isAvailableAsync()
        .then(setAppleAvailable)
        .catch(() => {});
  }, []);

  // Who sent the invite, so the first screen can say so.
  useEffect(() => {
    setPreview(null);
    setInviteDead(false);
    if (!invite) return;
    backend
      .invitePreview(invite)
      .then((p) => {
        setPreview(p);
        setInviteDead(!p);
        if (p) setMyName((n) => n || p.inviteeName);
      })
      .catch(() => {});
  }, [backend, invite]);

  // Already signed in (or just back from Google on web): go to the next step.
  useEffect(() => {
    backend.signedIn().then((yes) => {
      if (yes) afterSignIn();
    });
  }, [backend]); // eslint-disable-line react-hooks/exhaustive-deps

  const joining = !!invite && !!preview;
  const afterSignIn = async (providerName?: string | null) => {
    setSignedIn(true);
    const name = providerName ?? (await backend.providerFirstName().catch(() => null));
    if (name) setMyName((n) => n || name);
    setStep(invite && !inviteDead ? 'join' : 'space');
  };
  useEffect(() => {
    if (signedIn) setStep(invite && !inviteDead ? 'join' : 'space');
  }, [signedIn, invite, inviteDead]);

  const attempt = async (key: string, f: () => Promise<void>, messages: Record<string, string> = {}) => {
    setBusy(key);
    setError(null);
    try {
      await f();
    } catch (e) {
      const k = e instanceof DomainError ? e.code : ((e as { code?: string })?.code ?? 'generic');
      if (k === 'ERR_REQUEST_CANCELED' || k === 'ERR_CANCELED') return; // closed the Apple sheet
      setError(messages[k] ?? (e as Error).message ?? 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const join = (c: string, name: string | null) =>
    attempt(
      'join',
      async () => {
        await backend.joinSpace(c, name);
        await savePendingInvite(null);
        onInviteHandled();
        await refresh();
      },
      JOIN_ERRORS,
    );

  const headline = joining
    ? `${preview!.inviterName} invited you to share ${preview!.spaceName}.`
    : "Not another calendar. Know who's got it.";

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: color.bg }}
    >
      <ScrollView
        contentContainerStyle={[st.content, { paddingTop: insets.top + 40 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Logo />
          <Text style={st.brand}>TeamHome</Text>
        </View>
        <Text style={st.h1} accessibilityRole="header">
          {headline}
        </Text>
        {joining && (step === 'start' || step === 'email' || step === 'code') ? (
          <Text style={st.body}>
            See who's got what, and say Got it in one tap. Sign in to join {preview!.inviterName}.
          </Text>
        ) : null}
        {inviteDead ? (
          <Text style={[st.body, { color: color.danger }]} accessibilityRole="alert">
            That invite link has expired or was already used. Ask for a new one, or start your own space below.
          </Text>
        ) : null}

        {step === 'start' ? (
          <Card style={st.card}>
            {appleAvailable ? (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={14}
                style={{ height: 54, width: '100%' }}
                onPress={() => attempt('apple', async () => afterSignIn(await backend.signInWithApple()))}
              />
            ) : null}
            <Button
              title="Continue with Google"
              kind={appleAvailable ? 'secondary' : 'primary'}
              height={54}
              busy={busy === 'google'}
              onPress={() =>
                attempt('google', async () => {
                  if (await backend.signInWithGoogle()) await afterSignIn();
                })
              }
            />
            <Button title="Use my email instead" kind="link" onPress={() => setStep('email')} />
          </Card>
        ) : null}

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
              busy={busy === 'send'}
              disabled={!/.+@.+\..+/.test(email)}
              onPress={() =>
                attempt('send', async () => {
                  await backend.sendCode(email.trim());
                  setStep('code');
                })
              }
            />
            <Text style={st.meta}>No password. We email you a 6-digit code.</Text>
            <Button title="Back" kind="link" onPress={() => setStep('start')} />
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
              busy={busy === 'verify'}
              disabled={code.length !== 6}
              onPress={() =>
                attempt('verify', async () => {
                  await backend.verifyCode(email.trim(), code);
                  await afterSignIn();
                })
              }
            />
            <Button title="Use a different email" kind="link" onPress={() => setStep('email')} />
          </Card>
        ) : null}

        {step === 'join' && preview && invite ? (
          <Card style={st.card}>
            <Text style={st.label}>Your first name</Text>
            <TextInput
              accessibilityLabel="Your first name"
              value={myName}
              onChangeText={setMyName}
              placeholder="Your first name"
              placeholderTextColor="#8A938E"
              style={st.input}
            />
            <Text style={st.meta}>This is what {preview.inviterName} sees. You can change it.</Text>
            <Button
              title={`Join ${preview.inviterName}`}
              busy={busy === 'join'}
              disabled={!myName.trim()}
              onPress={() => join(invite, myName.trim())}
            />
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
                busy={busy === 'create'}
                disabled={!myName.trim() || !partnerName.trim()}
                onPress={() =>
                  attempt(
                    'create',
                    async () => {
                      await backend.createSpace(
                        `${myName.trim()} & ${partnerName.trim()}'s Home`,
                        deviceTimezone(),
                        myName.trim(),
                        partnerName.trim(),
                      );
                      await savePendingInvite(null);
                      onInviteHandled();
                      await refresh();
                    },
                    { in_other_space: "You're already in a space." },
                  )
                }
              />
            </Card>
            <Card style={st.card}>
              <Text style={st.label}>Got an invite code?</Text>
              <Text style={st.meta}>Tapping the invite link fills this in for you.</Text>
              <TextInput
                accessibilityLabel="Invite code"
                value={inviteCode}
                onChangeText={(t) => setInviteCode(cleanInviteCode(t))}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="K7Q2MF9X"
                placeholderTextColor="#8A938E"
                style={[st.input, { letterSpacing: 4, textAlign: 'center' }]}
              />
              <Button
                title="Join"
                kind="secondary"
                busy={busy === 'join'}
                disabled={!isWholeInviteCode(inviteCode)}
                onPress={() => join(inviteCode, myName.trim() || null)}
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
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 23, color: color.textSecondary },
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

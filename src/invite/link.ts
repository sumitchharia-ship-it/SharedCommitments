/**
 * Invite links (FR9). The partner taps a link instead of typing a code.
 *
 * With EXPO_PUBLIC_INVITE_BASE_URL set (e.g. https://teamhome.app) links are
 * https://teamhome.app/join/K7Q2MF9X, which open the app when universal / app
 * links are set up and the web app otherwise. Without it they use the app's
 * own scheme (teamhome://join/K7Q2MF9X), or exp://… while developing.
 *
 * Codes are 8 characters (6 before Dec 2026; those still work until they expire).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';

const CODE = /^(?:[A-HJ-NP-Z2-9]{6}|[A-HJ-NP-Z2-9]{8})$/;
const KEY = 'th.pendingInvite';

export function inviteUrl(code: string, base = process.env.EXPO_PUBLIC_INVITE_BASE_URL): string {
  if (base) return `${base.replace(/\/+$/, '')}/join/${code}`;
  return Linking.createURL(`join/${code}`);
}

/** The invite code in a link, or null. Accepts …/join/CODE and ?invite=CODE. */
export function parseInviteCode(url: string | null | undefined): string | null {
  if (!url) return null;
  const m =
    url.match(/\/join\/([A-Za-z0-9]{6}|[A-Za-z0-9]{8})(?:[/?#]|$)/) ??
    url.match(/[?&]invite=([A-Za-z0-9]{6}|[A-Za-z0-9]{8})(?:&|#|$)/);
  if (!m) return null;
  const code = m[1].toUpperCase();
  return CODE.test(code) ? code : null;
}

/** Letters and digits only, upper case: what people type ("k7q2 mf9x") becomes K7Q2MF9X. */
export function cleanInviteCode(typed: string): string {
  return typed
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

/** Could this be a whole code yet? (Join stays off until it could.) */
export function isWholeInviteCode(code: string): boolean {
  return CODE.test(code);
}

/** For reading out and typing: "K7Q2 MF9X" (old codes "K7Q 2MF"). */
export function formatInviteCode(code: string): string {
  const half = code.length === 8 ? 4 : 3;
  return `${code.slice(0, half)} ${code.slice(half)}`;
}

export function shareMessage(code: string, inviterName?: string): string {
  const who = inviterName ? `${inviterName} invited you to TeamHome` : 'Join me on TeamHome';
  return `${who}, so we both know who's got what. Tap to join: ${inviteUrl(code)}\n\nOr type this code in the app: ${formatInviteCode(code)}`;
}

/** Kept across sign-in (which may leave the app for a browser). */
export async function savePendingInvite(code: string | null) {
  try {
    if (code) await AsyncStorage.setItem(KEY, code);
    else await AsyncStorage.removeItem(KEY);
  } catch {
    // Storage unavailable (private browsing): the code stays in memory only.
  }
}

export async function loadPendingInvite(): Promise<string | null> {
  try {
    return parseInviteCode(`/join/${(await AsyncStorage.getItem(KEY)) ?? ''}`);
  } catch {
    return null;
  }
}

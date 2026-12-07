/**
 * Invite links (FR9). The partner taps a link instead of typing a code.
 *
 * With EXPO_PUBLIC_INVITE_BASE_URL set (e.g. https://teamhome.app) links are
 * https://teamhome.app/join/K7Q2MF, which open the app when universal / app
 * links are set up and the web app otherwise. Without it they use the app's
 * own scheme (teamhome://join/K7Q2MF), or exp://… while developing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';

const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const KEY = 'th.pendingInvite';

export function inviteUrl(code: string, base = process.env.EXPO_PUBLIC_INVITE_BASE_URL): string {
  if (base) return `${base.replace(/\/+$/, '')}/join/${code}`;
  return Linking.createURL(`join/${code}`);
}

/** The invite code in a link, or null. Accepts …/join/CODE and ?invite=CODE. */
export function parseInviteCode(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/\/join\/([A-Za-z0-9]{6})(?:[/?#]|$)/) ?? url.match(/[?&]invite=([A-Za-z0-9]{6})(?:&|#|$)/);
  if (!m) return null;
  const code = m[1].toUpperCase();
  return CODE.test(code) ? code : null;
}

export function shareMessage(code: string, inviterName?: string): string {
  const who = inviterName ? `${inviterName} invited you to TeamHome` : 'Join me on TeamHome';
  return `${who}, so we both know who's got what. Tap to join: ${inviteUrl(code)}\n\nOr type this code in the app: ${code}`;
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import type { OwnerChange } from '../domain/engine';
import type { AiField, Commitment, CommitmentPatch, Member, NewCommitment } from '../domain/types';
import { toForwarding } from '../forwarding/info';
import type { QueuedEvent } from '../telemetry/track';
import type { Backend, BusyAnswer, CalendarStatus, NotificationSettings, Snapshot } from './backend';

function toSettings(j: Record<string, unknown>): NotificationSettings {
  return {
    hideTitles: !!j.hide_titles,
    emailUpdates: (j.email_updates as NotificationSettings['emailUpdates']) ?? 'auto',
    quietStart: String(j.quiet_start ?? '22:00'),
    quietEnd: String(j.quiet_end ?? '07:00'),
    pushPromptCount: Number(j.push_prompt_count ?? 0),
    pushStatus: (j.push_status as NotificationSettings['pushStatus']) ?? null,
    hasDevice: !!j.has_device,
    emailSwitchExplained: !!j.email_switch_explained,
  };
}
import { rowToCommitment, rowToEvent, toDomainError, type CommitmentRow, type EventRow } from './mapping';

export function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? { url, key } : null;
}

export function makeClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      storage: Platform.OS === 'web' ? undefined : AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
      // PKCE so Google sign-in can come back to the app with a one-time code.
      flowType: 'pkce',
    },
  });
}

export interface InvitePreview {
  inviterName: string;
  inviteeName: string;
  spaceName: string;
}

/** Every change is a server transition (supabase/migrations); reads go through RLS. */
export class SupabaseBackend implements Backend {
  readonly mode = 'supabase' as const;
  private spaceId: string | null = null;

  constructor(readonly client: SupabaseClient) {}

  private async call(fn: string, args: Record<string, unknown>): Promise<Commitment> {
    const { data, error } = await this.client.rpc(fn, args);
    if (error) throw toDomainError(error);
    return rowToCommitment(data as CommitmentRow);
  }

  async load(): Promise<Snapshot | null> {
    // Read the saved session (no network). A failed network call below must
    // throw, not return null, or a wifi blip would send the person to sign-in.
    // RLS still checks the token on every query.
    const { data: auth, error: authError } = await this.client.auth.getSession();
    if (authError) throw toDomainError(authError);
    const user = auth.session?.user;
    if (!user) return null;
    const meRow = await this.client.from('space_members').select('*').eq('user_id', user.id).maybeSingle();
    if (meRow.error) throw toDomainError(meRow.error);
    if (!meRow.data) return null;
    const spaceId = meRow.data.space_id as string;
    this.spaceId = spaceId;
    const [space, members, commitments] = await Promise.all([
      this.client.from('spaces').select('*').eq('id', spaceId).single(),
      this.client.from('space_members').select('*').eq('space_id', spaceId).order('created_at'),
      this.client.from('commitments').select('*').eq('space_id', spaceId),
    ]);
    for (const r of [space, members, commitments]) if (r.error) throw toDomainError(r.error);
    return {
      space: {
        id: space.data.id,
        name: space.data.name,
        timezone: space.data.timezone,
        firstGotItAt: space.data.first_got_it_at,
      },
      members: (members.data ?? []).map(
        (m): Member => ({
          id: m.id,
          spaceId: m.space_id,
          displayName: m.display_name,
          joinedAt: m.joined_at,
          leftAt: m.left_at ?? null,
        }),
      ),
      me: meRow.data.id,
      commitments: (commitments.data as CommitmentRow[]).map(rowToCommitment),
    };
  }

  subscribe(onChange: () => void) {
    // Live updates. If the channel fails or times out, rebuild it after a
    // short wait; each time it (re)connects, reload once to catch anything
    // that changed while it was down. AppState also polls as a fallback.
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let channel: RealtimeChannel | null = null;
    let seq = 0;
    const open = () => {
      const me = ++seq;
      channel = this.client
        .channel(`space-live-${me}-${Date.now()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'commitments' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'space_members' }, onChange)
        .subscribe((status, err) => {
          if (closed || me !== seq) return;
          if (status === 'SUBSCRIBED') {
            onChange();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.warn(`[TeamHome] live updates ${status}`, err?.message ?? '');
            if (retry) return;
            retry = setTimeout(() => {
              retry = null;
              if (closed) return;
              if (channel) this.client.removeChannel(channel);
              open();
            }, 5_000);
          }
        });
    };
    open();
    const auth = this.client.auth.onAuthStateChange(() => onChange());
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (channel) this.client.removeChannel(channel);
      auth.data.subscription.unsubscribe();
    };
  }

  async history(id: string) {
    const { data, error } = await this.client.from('commitment_events').select('*').eq('commitment_id', id).order('id');
    if (error) throw toDomainError(error);
    return (data as EventRow[]).map(rowToEvent);
  }

  create = (i: NewCommitment) =>
    this.call('create_commitment', {
      p_space: this.spaceId,
      p_title: i.title,
      p_date: i.date,
      p_start: i.startTime ?? null,
      p_end: i.endTime ?? null,
      p_location: i.location ?? null,
      p_note: i.note ?? null,
      p_who: i.who,
      p_override_clash: i.overrideClash ?? false,
    });
  undoCreate = async (id: string) => {
    const { error } = await this.client.rpc('undo_create_commitment', { p_id: id });
    if (error) throw toDomainError(error);
  };
  setOwner = (id: string, v: number, who: OwnerChange, o = false) =>
    this.call('set_owner', { p_id: id, p_version: v, p_who: who, p_override_clash: o });
  gotIt = (id: string, v: number) => this.call('got_it', { p_id: id, p_version: v });
  cantDoIt = (id: string, v: number, r: string | null = null) =>
    this.call('cant_do_it', { p_id: id, p_version: v, p_reason: r });
  requestHandoff = (id: string, v: number, r: string | null = null, o = false) =>
    this.call('request_handoff', { p_id: id, p_version: v, p_reason: r, p_override_clash: o });
  cancelHandoff = (id: string, v: number) => this.call('cancel_handoff', { p_id: id, p_version: v });
  acceptHandoff = (id: string, v: number) => this.call('accept_handoff', { p_id: id, p_version: v });
  declineHandoff = (id: string, v: number) => this.call('decline_handoff', { p_id: id, p_version: v });
  update = async (id: string, v: number, p: CommitmentPatch) => {
    const { data, error } = await this.client.from('commitments').select('*').eq('id', id).single();
    if (error) throw toDomainError(error);
    const cur = rowToCommitment(data as CommitmentRow);
    const pick = <K extends keyof CommitmentPatch>(k: K) => (p[k] !== undefined ? p[k] : cur[k]);
    return this.call('update_commitment', {
      p_id: id,
      p_version: v,
      p_title: pick('title'),
      p_date: pick('date'),
      p_start: pick('startTime'),
      p_end: pick('endTime'),
      p_location: pick('location'),
      p_note: pick('note'),
    });
  };
  remove = (id: string, v: number) => this.call('delete_commitment', { p_id: id, p_version: v });
  restore = (id: string) => this.call('restore_commitment', { p_id: id });
  setDone = (id: string, v: number, d: boolean) => this.call('set_done', { p_id: id, p_version: v, p_done: d });

  checkAiField = (id: string, v: number, field: AiField, value: string | null = null) =>
    this.call('check_ai_field', { p_id: id, p_version: v, p_field: field, p_value: value });

  // --- Email forwarding (FR12) ---

  forwarding = async () => toForwarding(await this.json('my_forwarding'));
  regenerateForwardingAddress = async () => {
    await this.json('regenerate_forwarding_address');
    return this.forwarding();
  };
  removeSender = async (email: string) => {
    await this.json('remove_sender', { p_email: email });
    return this.forwarding();
  };
  answerSenderCheck = async (inboundId: string, mine: boolean) => {
    await this.json('answer_sender_check', { p_inbound: inboundId, p_mine: mine });
    return this.forwarding();
  };

  // --- Your own calendar (FR13) ---

  calendarStatus = async (): Promise<CalendarStatus> => {
    const j = await this.json('my_calendar');
    return {
      provider: (j.provider as CalendarStatus['provider']) ?? null,
      scope: (j.scope as CalendarStatus['scope']) ?? 'all',
      accountLabel: (j.account_label as string) ?? null,
      lastError: (j.last_error as string) ?? null,
      prompted: !!j.prompted,
      partnerProvider: (j.partner_provider as CalendarStatus['provider']) ?? null,
    };
  };
  connectGoogleCalendar = async () => {
    const { data: state, error } = await this.client.rpc('start_google_calendar');
    if (error) throw toDomainError(error);
    const base = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const returnUrl = Linking.createURL('calendar');
    const res = await WebBrowser.openAuthSessionAsync(`${base}/functions/v1/calendar-google/start?state=${state}`, returnUrl);
    if (res.type !== 'success') return 'cancelled' as const;
    const q = new URL(res.url).searchParams;
    return q.get('connected') ? ('connected' as const) : q.get('error') === 'cancelled' ? ('cancelled' as const) : ('failed' as const);
  };
  connectAppleCalendar = async () => {
    await this.json('connect_apple_calendar');
  };
  disconnectCalendar = async () => {
    const s = await this.calendarStatus();
    if (s.provider === 'google') {
      const { error } = await this.client.functions.invoke('calendar-google/disconnect', { method: 'POST' });
      if (error) throw toDomainError({ message: 'offline' });
    } else await this.json('disconnect_apple_calendar');
  };
  setCalendarScope = async (scope: 'all' | 'got_it') => {
    await this.json('set_calendar_scope', { p_scope: scope });
  };
  markCalendarPrompted = async () => {
    await this.json('mark_calendar_prompted');
  };
  uploadBusy = async (from: string, to: string, blocks: { start: string; end: string }[]) => {
    await this.json('upload_calendar_busy', { p_from: from, p_to: to, p_blocks: blocks });
  };
  busyAt = async (memberId: string, from: string, to: string): Promise<BusyAnswer> => {
    const { data, error } = await this.client.functions.invoke('calendar-busy', {
      body: { member_id: memberId, from, to },
    });
    if (error || !data) return { status: 'failed' };
    return data as BusyAnswer;
  };

  // --- Notifications (FR11) ---

  private async json(fn: string, args: Record<string, unknown> = {}) {
    const { data, error } = await this.client.rpc(fn, args);
    if (error) throw toDomainError(error);
    return data as Record<string, unknown>;
  }
  notificationSettings = async () => toSettings(await this.json('my_notification_settings'));
  setNotificationSettings = async (p: Partial<Pick<NotificationSettings, 'hideTitles' | 'emailUpdates'>>) =>
    toSettings(
      await this.json('set_notification_settings', {
        p_hide_titles: p.hideTitles ?? null,
        p_email_updates: p.emailUpdates ?? null,
      }),
    );
  recordPushPrompt = async (result: 'granted' | 'denied') =>
    toSettings(await this.json('record_push_prompt', { p_result: result }));
  registerPushDevice = async (token: string, platform: 'ios' | 'android') => {
    const j = await this.json('register_push_device', { p_token: token, p_platform: platform });
    return { explainEmailSwitch: !!j.explain_email_switch };
  };
  unregisterPushDevice = async (token: string) => {
    await this.client.rpc('unregister_push_device', { p_token: token });
  };

  // --- Usage tracking (PRD section 8) ---

  trackEvents = async (events: QueuedEvent[]) => {
    const { error } = await this.client.rpc('track_events', { p_events: events });
    if (error) throw toDomainError(error);
  };
  usageSharing = async () => {
    const { data, error } = await this.client.rpc('usage_sharing');
    if (error) throw toDomainError(error);
    return data !== false;
  };
  setUsageSharing = async (on: boolean) => {
    const { data, error } = await this.client.rpc('set_usage_sharing', { p_on: on });
    if (error) throw toDomainError(error);
    return data !== false;
  };

  // --- Sign-in and space setup (FR8 email code, FR9 create / join) ---

  /** Who invited this code's holder, shown before sign-in. Null when the code no longer works. */
  async invitePreview(code: string): Promise<InvitePreview | null> {
    const { data, error } = await this.client.rpc('invite_preview', { p_code: code });
    if (error) throw toDomainError(error);
    const j = data as Record<string, unknown>;
    // Too many wrong codes from here lately: say nothing either way (joining still works).
    if (j?.limited) throw toDomainError({ message: 'too_many_tries' });
    if (!j?.valid) return null;
    return {
      inviterName: String(j.inviter_name ?? ''),
      inviteeName: String(j.invitee_name ?? ''),
      spaceName: String(j.space_name ?? ''),
    };
  }

  /** Sign in with Apple (iPhone). Returns the first name Apple shares the first time, if any. */
  async signInWithApple(): Promise<string | null> {
    const rawNonce = Crypto.randomUUID();
    const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
    const cred = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashed,
    });
    if (!cred.identityToken) throw new Error('Apple did not return a sign-in token. Try again.');
    const { error } = await this.client.auth.signInWithIdToken({
      provider: 'apple',
      token: cred.identityToken,
      nonce: rawNonce,
    });
    if (error) throw error;
    const given = cred.fullName?.givenName ?? null;
    if (given) await this.client.auth.updateUser({ data: { given_name: given } }).catch(() => {});
    return given;
  }

  /**
   * Sign in with Google in the system browser sheet. On web the page itself
   * goes to Google and comes back; the session is picked up from the URL.
   * Returns false when the person closed the sheet.
   */
  async signInWithGoogle(): Promise<boolean> {
    if (Platform.OS === 'web') {
      const { error } = await this.client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
      if (error) throw error;
      return true;
    }
    const redirectTo = Linking.createURL('auth-callback');
    const { data, error } = await this.client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error) throw error;
    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type !== 'success') return false;
    const { queryParams } = Linking.parse(result.url);
    const code = typeof queryParams?.code === 'string' ? queryParams.code : null;
    if (!code) throw new Error(String(queryParams?.error_description ?? 'Google sign-in did not finish. Try again.'));
    const ex = await this.client.auth.exchangeCodeForSession(code);
    if (ex.error) throw ex.error;
    return true;
  }

  /** First name from the sign-in provider, to prefill "Your first name". */
  async providerFirstName(): Promise<string | null> {
    const { data } = await this.client.auth.getUser();
    const m = (data.user?.user_metadata ?? {}) as Record<string, unknown>;
    const given = m.given_name ?? m.first_name;
    if (typeof given === 'string' && given.trim()) return given.trim();
    const full = m.full_name ?? m.name;
    return typeof full === 'string' && full.trim() ? full.trim().split(/\s+/)[0] : null;
  }

  async sendCode(email: string) {
    const { error } = await this.client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) throw error;
  }
  async verifyCode(email: string, token: string) {
    const { error } = await this.client.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw error;
  }
  async createSpace(name: string, timezone: string, myName: string, partnerName: string) {
    const { data, error } = await this.client.rpc('create_space', {
      p_name: name,
      p_timezone: timezone,
      p_my_name: myName,
      p_partner_name: partnerName,
    });
    if (error) throw toDomainError(error);
    return data as { invite_code: string };
  }
  async joinSpace(code: string, displayName: string | null) {
    const { data, error } = await this.client.rpc('join_space', { p_code: code, p_display_name: displayName });
    if (error) throw toDomainError(error);
    // A code that doesn't work is answered, not raised, so the server can count it.
    const failed = (data as { error?: string } | null)?.error;
    if (failed) throw toDomainError({ message: failed });
  }
  async newInvite(): Promise<string> {
    const { data, error } = await this.client.rpc('create_invite', { p_space: this.spaceId });
    if (error) throw toDomainError(error);
    return data as string;
  }
  async currentInvite(): Promise<{ code: string; expiresAt: string } | null> {
    const { data } = await this.client
      .from('invites')
      .select('code, expires_at')
      .is('used_at', null)
      .is('revoked_at', null)
      // An expired code would only reach the partner as "invite invalid"; make a new one instead.
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data ? { code: data.code, expiresAt: data.expires_at } : null;
  }
  async signedIn() {
    const { data } = await this.client.auth.getSession();
    return data.session !== null;
  }
  async signOut() {
    await this.client.auth.signOut();
  }

  /** Signed in with Apple? Then deleting asks Apple once more, so TeamHome can revoke that sign-in. */
  async usesAppleSignIn(): Promise<boolean> {
    const { data } = await this.client.auth.getUser();
    const u = data.user;
    if (!u) return false;
    const providers = (u.app_metadata?.providers as string[] | undefined) ?? [];
    return providers.includes('apple') || (u.identities ?? []).some((i) => i.provider === 'apple');
  }

  /**
   * You > Delete account. Deletes the account and everything personal, tells
   * the partner, and signs out on this phone. Throws 'cancelled' when the
   * person closes the Apple sheet, 'offline' when the server can't be reached.
   */
  async deleteAccount(): Promise<{ spaceDeleted: boolean; itemsReleased: number }> {
    let appleAuthorizationCode: string | null = null;
    if (Platform.OS === 'ios' && (await this.usesAppleSignIn())) {
      try {
        const cred = await AppleAuthentication.signInAsync({ requestedScopes: [] });
        appleAuthorizationCode = cred.authorizationCode ?? null;
      } catch (e) {
        const k = (e as { code?: string }).code;
        if (k === 'ERR_REQUEST_CANCELED' || k === 'ERR_CANCELED') throw new Error('cancelled');
        // Apple unavailable: delete anyway; the server notes the sign-in wasn't revoked.
      }
    }
    const { data, error } = await this.client.functions.invoke('delete-account', {
      method: 'POST',
      body: { appleAuthorizationCode },
    });
    if (error || !data?.ok) throw new Error('offline');
    // The account is gone on the server, so only this phone's session is left to clear.
    await this.client.auth.signOut({ scope: 'local' }).catch(() => {});
    this.spaceId = null;
    return { spaceDeleted: !!data.spaceDeleted, itemsReleased: Number(data.itemsReleased ?? 0) };
  }
}

// Supabase Edge Function (Deno): connect and disconnect Google Calendar (FR13).
//
//   GET  /calendar-google/start?state=…   -> Google's consent screen
//   GET  /calendar-google/callback        <- Google sends the person back here; makes the
//                                            "TeamHome" calendar, stores the encrypted token,
//                                            then returns to the app (teamhome://calendar)
//   POST /calendar-google/disconnect      (signed in) revoke access, delete the TeamHome calendar
//
// Secrets:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY  (provided by Supabase)
//   GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET    (Google Cloud OAuth "Web application" client)
//   CALENDAR_TOKEN_KEY   long random string; encrypts Google tokens at rest
//   APP_RETURN_URL       optional, default teamhome://calendar
import { createClient } from 'npm:@supabase/supabase-js@2';
import { openToken, sealToken } from '../_shared/calendar.ts';
import {
  accessToken,
  consentUrl,
  createTeamHomeCalendar,
  deleteCalendar,
  exchangeCode,
  revoke,
  type GoogleClient,
} from '../_shared/google.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const google: GoogleClient = {
  clientId: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
  clientSecret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
  redirectUri: `${url}/functions/v1/calendar-google/callback`,
  fetch: (u, i) => fetch(u, i),
};
const key = Deno.env.get('CALENDAR_TOKEN_KEY') ?? '';
const back = (q: Record<string, string>) =>
  Response.redirect(`${Deno.env.get('APP_RETURN_URL') ?? 'teamhome://calendar'}?${new URLSearchParams(q)}`, 302);

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await service.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const path = u.pathname.split('/').pop();

  if (path === 'start') {
    const state = u.searchParams.get('state') ?? '';
    if (!/^[a-f0-9]{32,80}$/.test(state)) return new Response('bad request', { status: 400 });
    return Response.redirect(consentUrl(google, state), 302);
  }

  if (path === 'callback') {
    const state = u.searchParams.get('state') ?? '';
    const code = u.searchParams.get('code');
    const member = await rpc<string | null>('calendar_oauth_take', { p_state: state }).catch(() => null);
    if (!member) return back({ error: 'expired' });
    if (!code) return back({ error: u.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed' });
    try {
      const t = await exchangeCode(google, code);
      const { data: tz } = await service
        .from('space_members')
        .select('spaces(timezone)')
        .eq('id', member)
        .single<{ spaces: { timezone: string } }>();
      const calendarId = await createTeamHomeCalendar(google, t.accessToken, tz?.spaces.timezone ?? 'UTC');
      await rpc('google_calendar_save', {
        p_member: member,
        p_token: await sealToken(t.refreshToken, key),
        p_calendar_id: calendarId,
        p_label: 'Google Calendar',
      });
      return back({ connected: 'google' });
    } catch (e) {
      const m = (e as Error).message;
      return back({ error: m === 'scopes_missing' ? 'scopes' : 'failed' });
    }
  }

  if (path === 'disconnect' && req.method === 'POST') {
    // Who is asking: their own session.
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      auth: { persistSession: false },
      global: { headers: { authorization: req.headers.get('authorization') ?? '' } },
    });
    const { data: user } = await asUser.auth.getUser();
    if (!user.user) return new Response('unauthorized', { status: 401 });
    const { data: member } = await service.from('space_members').select('id').eq('user_id', user.user.id).maybeSingle();
    if (!member) return new Response('unauthorized', { status: 401 });
    const t = await rpc<{ token: string; calendar_id: string } | null>('google_calendar_token', {
      p_member: member.id,
    });
    if (t?.token) {
      try {
        const refresh = await openToken(t.token, key);
        const access = await accessToken(google, refresh);
        // Removes the TeamHome calendar where Google allows it (FR13 Disconnect).
        await deleteCalendar(google, access, t.calendar_id).catch(() => {});
        await revoke(google, refresh);
      } catch {
        // Already revoked in Google: nothing more to undo there.
      }
    }
    await rpc('google_calendar_remove', { p_member: member.id });
    return Response.json({ ok: true });
  }

  return new Response('not found', { status: 404 });
});

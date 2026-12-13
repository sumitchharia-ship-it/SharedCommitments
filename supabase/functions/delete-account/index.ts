// Supabase Edge Function (Deno): delete the signed-in person's account.
//
//   POST /delete-account   body: { appleAuthorizationCode?: string }
//
// Called by You > Delete account after the person confirms. See
// _shared/account.ts for the order of steps and the
// 20261212000000_delete_account.sql migration for what happens to the space.
//
// Secrets:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY   (provided by Supabase)
//   GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET, CALENDAR_TOKEN_KEY   (already set for calendar-google)
//   APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY   Sign in with Apple key (.p8), to revoke it
//   APPLE_CLIENT_ID      optional, default app.teamhome
import { createClient } from 'npm:@supabase/supabase-js@2';
import { deleteAccount, revokeAppleSignIn } from '../_shared/account.ts';
import { openToken } from '../_shared/calendar.ts';
import { accessToken, deleteCalendar, revoke, type GoogleClient } from '../_shared/google.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const google: GoogleClient = {
  clientId: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
  clientSecret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
  redirectUri: `${url}/functions/v1/calendar-google/callback`,
  fetch: (u, i) => fetch(u, i),
};

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await service.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('not found', { status: 404 });

  // Who is asking: their own session.
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { authorization: req.headers.get('authorization') ?? '' } },
  });
  const { data: who } = await asUser.auth.getUser();
  const user = who.user;
  if (!user) return new Response('unauthorized', { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { appleAuthorizationCode?: unknown };
  const code = typeof body.appleAuthorizationCode === 'string' ? body.appleAuthorizationCode.slice(0, 2000) : null;
  const { data: member } = await service.from('space_members').select('id').eq('user_id', user.id).maybeSingle();
  const providers = new Set<string>([
    ...((user.app_metadata?.providers as string[] | undefined) ?? []),
    ...(user.identities ?? []).map((i) => i.provider),
  ]);

  try {
    const result = await deleteAccount(
      {
        async removeGoogleCalendar(memberId) {
          const t = await rpc<{ token: string; calendar_id: string } | null>('google_calendar_token', {
            p_member: memberId,
          });
          if (!t?.token) return;
          const refresh = await openToken(t.token, Deno.env.get('CALENDAR_TOKEN_KEY') ?? '');
          const access = await accessToken(google, refresh).catch(() => null);
          if (access) await deleteCalendar(google, access, t.calendar_id).catch(() => {});
          await revoke(google, refresh);
        },
        revokeApple: (c) =>
          revokeAppleSignIn(
            {
              teamId: Deno.env.get('APPLE_TEAM_ID') ?? '',
              keyId: Deno.env.get('APPLE_KEY_ID') ?? '',
              clientId: Deno.env.get('APPLE_CLIENT_ID') ?? 'app.teamhome',
              privateKey: (Deno.env.get('APPLE_PRIVATE_KEY') ?? '').replace(/\\n/g, '\n'),
            },
            c,
            (u, i) => fetch(u, i),
          ),
        deleteData: (id) => rpc('delete_account_data', { p_user: id }),
        async deleteAuthUser(id) {
          const { error } = await service.auth.admin.deleteUser(id);
          if (error) throw new Error(`delete user: ${error.message}`);
        },
        log: (m) => console.warn(m),
      },
      { userId: user.id, memberId: member?.id ?? null, usesApple: providers.has('apple'), appleAuthorizationCode: code },
    );
    return Response.json(result);
  } catch (e) {
    console.error((e as Error).message);
    return Response.json({ error: 'failed' }, { status: 500 });
  }
});

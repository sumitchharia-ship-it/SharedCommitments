// Supabase Edge Function (Deno): is this person busy then? (FR13)
// POST { member_id, from, to } with the signed-in person's token. Answers with
// free | busy (and the busy block's times, never a title) | failed | not_connected.
// The app gives up after 2 seconds and goes ahead with the TeamHome-only check.
//
// Secrets: as calendar-google (SUPABASE_*, GOOGLE_CALENDAR_CLIENT_*, CALENDAR_TOKEN_KEY).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { busyAt, type GoogleClient } from '../_shared/google.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const google: GoogleClient = {
  clientId: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
  clientSecret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
  redirectUri: `${url}/functions/v1/calendar-google/callback`,
  fetch: (u, i) => fetch(u, i),
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { authorization: req.headers.get('authorization') ?? '' } },
  });
  try {
    const body = (await req.json()) as { member_id: string; from: string; to: string };
    const from = new Date(body.from);
    const to = new Date(body.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      return Response.json({ status: 'failed' }, { status: 400, headers: cors });
    }
    const answer = await busyAt(
      {
        async lookup(member, f, t) {
          const { data, error } = await asUser.rpc('calendar_busy_lookup', {
            p_member: member,
            p_from: f.toISOString(),
            p_to: t.toISOString(),
          });
          if (error) throw new Error(error.message);
          return data;
        },
        async token(member) {
          const { data } = await service.rpc('google_calendar_token', { p_member: member });
          return data;
        },
        google,
        tokenKey: Deno.env.get('CALENDAR_TOKEN_KEY') ?? '',
      },
      body.member_id,
      from,
      to,
    );
    return Response.json(answer, { headers: cors });
  } catch {
    return Response.json({ status: 'failed', provider: null }, { headers: cors });
  }
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
};

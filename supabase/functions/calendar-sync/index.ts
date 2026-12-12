// Supabase Edge Function (Deno): writes changed commitments into each
// connected Google "TeamHome" calendar (FR13). Scheduled every minute.
// iPhone calendars are written by the app on the phone instead.
//
// Secrets: as calendar-google. The scheduler's password is in Supabase Vault (20261214000000_secrets_in_vault.sql).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runGoogleSync } from '../_shared/google.ts';
import { bearerToken, passwordOk } from '../_shared/secrets.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const check = async (fn: string, args: Record<string, unknown>) => (await service.rpc(fn, args)).data;
  if (!(await passwordOk(check, 'cron_secret_ok', bearerToken(req))))
    return new Response('unauthorized', { status: 401 });
  try {
    const summary = await runGoogleSync({
      async rpc(fn, args) {
        const { data, error } = await service.rpc(fn, args ?? {});
        if (error) throw new Error(`${fn}: ${error.message}`);
        return data;
      },
      google: {
        clientId: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
        clientSecret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
        redirectUri: `${url}/functions/v1/calendar-google/callback`,
        fetch: (u, i) => fetch(u, i),
      },
      tokenKey: Deno.env.get('CALENDAR_TOKEN_KEY') ?? '',
      now: () => new Date(),
    });
    return Response.json(summary);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
});

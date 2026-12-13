// Supabase Edge Function (Deno): runs one delivery pass.
// Scheduled every minute by pg_cron (see README, "Notifications").
//
// Secrets:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (provided by Supabase)
//   (The scheduler's password is in Supabase Vault, see 20261214000000_secrets_in_vault.sql.)
//   RESEND_API_KEY       email fallback (https://resend.com); without it emails are skipped
//   EMAIL_FROM           e.g. "TeamHome <hello@teamhome.app>"
//   EXPO_ACCESS_TOKEN    optional, if push security is enabled on the Expo project
import { createClient } from 'npm:@supabase/supabase-js@2';
import { bearerToken, passwordOk } from '../_shared/secrets.ts';
import { runDelivery, type EmailMessage, type ExpoMessage, type ExpoTicket } from '../_shared/worker.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function sendPush(messages: ExpoMessage[]): Promise<ExpoTicket[]> {
  const tickets: ExpoTicket[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const token = Deno.env.get('EXPO_ACCESS_TOKEN');
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new Error(`Expo push ${res.status}`);
    const json = await res.json();
    tickets.push(...(json.data as ExpoTicket[]));
  }
  return tickets;
}

async function sendEmail(m: EmailMessage): Promise<void> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) throw new Error('email not configured');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      from: Deno.env.get('EMAIL_FROM') ?? 'TeamHome <notifications@teamhome.app>',
      to: [m.to],
      subject: m.subject,
      text: m.text,
      html: m.html,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
}

Deno.serve(async (req) => {
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
  if (!(await passwordOk(rpc, 'cron_secret_ok', bearerToken(req)))) {
    return new Response('unauthorized', { status: 401 });
  }
  try {
    const summary = await runDelivery({
      async rpc(fn, args) {
        const { data, error } = await supabase.rpc(fn, args ?? {});
        if (error) throw new Error(`${fn}: ${error.message}`);
        return data;
      },
      sendPush,
      sendEmail,
      appLink: (id) => (id ? `teamhome://commitment/${id}` : 'teamhome://?tab=inbox'),
    });
    return Response.json(summary);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
});

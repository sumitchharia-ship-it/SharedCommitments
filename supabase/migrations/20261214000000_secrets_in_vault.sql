-- Secrets out of plain view (CTO review item 8).
--
-- Before: the scheduler's password (CRON_SECRET) was pasted into each
-- cron.schedule(...) command, where it sat in plain text in cron.job, and the
-- Postmark webhook password (INBOUND_SECRET) was made up by hand and typed on
-- the command line.
--
-- Now both are made here at random and kept only in Supabase Vault, which
-- stores them encrypted. Nobody types them:
-- * The scheduled jobs look the password up in Vault each time they run, so
--   the jobs themselves (cron.job) never contain it.
-- * The Edge Functions ask the database whether the password they were sent
--   is right (cron_secret_ok, inbound_secret_ok); they no longer keep a copy.
-- * The Postmark webhook address, which has to carry its password, comes
--   from postmark_webhook_url() once, to paste into Postmark.
--
-- One-time setup in the SQL Editor, after the migrations:
--   select public.setup_teamhome_schedules('https://<project-ref>.supabase.co');
-- It makes the passwords if they don't exist yet and (re)creates the three
-- every-minute jobs. Running it again is safe.
--
-- Needs the pg_cron and pg_net extensions (Database > Extensions) and Vault,
-- which every Supabase project has. Bodies are plpgsql so this file also
-- loads where those don't exist (the tests).

create function th_private.vault_secret(p_name text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select ds.decrypted_secret into v from vault.decrypted_secrets ds where ds.name = p_name;
  return v;
end $$;

-- Makes a random 64-character secret in Vault unless it is there already.
create function th_private.ensure_vault_secret(p_name text, p_description text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if th_private.vault_secret(p_name) is null then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), -- strong random, 244 bits
      p_name, p_description);
  end if;
end $$;

create function th_private.secret_matches(p_name text, p_given text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v text := th_private.vault_secret(p_name);
begin
  return v is not null and p_given is not null and length(p_given) <= 200 and p_given = v;
end $$;

-- Edge Functions (service role): is this the scheduler's / Postmark's password?
create function public.cron_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select th_private.secret_matches('teamhome_cron_secret', p_secret)
$$;

create function public.inbound_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select th_private.secret_matches('teamhome_inbound_secret', p_secret)
$$;

-- SQL Editor, once: the three every-minute jobs. The job text only says
-- where to find the password, never the password itself.
create function public.setup_teamhome_schedules(p_project_url text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  base text := rtrim(btrim(p_project_url), '/');
  job record;
  made text[] := '{}';
begin
  if base !~ '^https://[a-z0-9-]+\.supabase\.co$' then
    perform th_private.raise('invalid', 'Use your project URL, like https://abcdefgh.supabase.co');
  end if;
  perform th_private.ensure_vault_secret('teamhome_cron_secret', 'TeamHome: scheduler password for the Edge Functions');
  perform th_private.ensure_vault_secret('teamhome_inbound_secret', 'TeamHome: Postmark inbound webhook password');
  for job in
    select * from (values
      ('deliver-notifications', '/functions/v1/deliver-notifications'),
      ('inbound-email-sweep', '/functions/v1/inbound-email?sweep=1'),
      ('calendar-sync', '/functions/v1/calendar-sync')) as j(name, path)
  loop
    perform cron.schedule(job.name, '* * * * *', format(
      $job$select net.http_post(url := %L, headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'teamhome_cron_secret')))$job$,
      base || job.path));
    made := made || job.name;
  end loop;
  return json_build_object('scheduled', made);
end $$;

-- SQL Editor, once, when setting up Postmark: the webhook address to paste
-- there. It has to carry the password (Postmark only does passwords in the
-- address), so this is the one time it is shown.
create function public.postmark_webhook_url(p_project_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare base text := rtrim(btrim(p_project_url), '/'); host text;
begin
  if base !~ '^https://[a-z0-9-]+\.supabase\.co$' then
    perform th_private.raise('invalid', 'Use your project URL, like https://abcdefgh.supabase.co');
  end if;
  perform th_private.ensure_vault_secret('teamhome_inbound_secret', 'TeamHome: Postmark inbound webhook password');
  host := substr(base, 9);
  return 'https://teamhome:' || th_private.vault_secret('teamhome_inbound_secret') || '@' || host || '/functions/v1/inbound-email';
end $$;

-- ---------------------------------------------------------------------------
-- Grants: the passwords can't be read by the app or by anyone signed out.

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function th_private.vault_secret(text), th_private.ensure_vault_secret(text, text),
      th_private.secret_matches(text, text) from public, anon, authenticated;
    foreach fn in array array['cron_secret_ok(text)', 'inbound_secret_ok(text)'] loop
      execute format('revoke all on function public.%s from public, anon, authenticated', fn);
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute format('grant execute on function public.%s to service_role', fn);
      end if;
    end loop;
    -- SQL Editor only (it runs as postgres).
    foreach fn in array array['setup_teamhome_schedules(text)', 'postmark_webhook_url(text)'] loop
      execute format('revoke all on function public.%s from public, anon, authenticated', fn);
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute format('revoke all on function public.%s from service_role', fn);
      end if;
    end loop;
  end if;
end $$;

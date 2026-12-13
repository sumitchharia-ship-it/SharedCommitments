-- Harder-to-guess invite codes (CTO review item 6).
--
-- * New codes are 8 characters (was 6) from a secure random source:
--   gen_random_uuid() draws on the operating system's strong random
--   generator, unlike random(). 32^8 is about a trillion codes (was a billion).
--   Codes still made before this change keep working until they expire
--   (7 days at most).
-- * Guessing is limited. Every code that doesn't work counts as a miss:
--   - invite_preview (no sign-in needed): 20 misses per 10 minutes from one
--     address, and 500 a 10 minutes from everyone together. Past that it
--     answers {"valid": false, "limited": true} and the app shows its plain
--     sign-in screen; joining still works.
--   - join_space: 10 misses an hour per account and 20 per 10 minutes from
--     one address, then 'too_many_tries'.
--   A miss has to be kept even though the call fails, so join_space now
--   answers {"error": "invite_invalid"} instead of raising for a bad code
--   (raising would undo the record of the miss).
-- * Codes can be typed with spaces or dashes ("K7Q2 MF9X").

alter table public.invites drop constraint invites_code_check;
alter table public.invites add constraint invites_code_check
  check (code ~ '^[A-Z0-9]{6}$' or code ~ '^[A-HJ-NP-Z2-9]{8}$');

create or replace function th_private.new_invite_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 letters: no 0/O/1/I
  -- Bytes of a random UUID that are fully random (6 and 8 carry its version and variant).
  pick constant int[] := array[0, 1, 2, 3, 4, 5, 9, 10];
  b bytea; v_code text; i int;
begin
  loop
    b := uuid_send(gen_random_uuid());
    v_code := '';
    foreach i in array pick loop
      v_code := v_code || substr(alphabet, 1 + get_byte(b, i) % 32, 1); -- 256 / 32: no bias
    end loop;
    exit when not exists (select 1 from public.invites x where x.code = v_code);
  end loop;
  return v_code;
end $$;

-- "k7q2-mf9x " -> "K7Q2MF9X"
create function th_private.invite_code_of(p text) returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- Misses

create table th_private.invite_misses (
  key text not null, -- 'ip:<address>' or 'user:<id>'
  at timestamptz not null default now()
);
create index on th_private.invite_misses (key, at);
create index on th_private.invite_misses (at);
alter table th_private.invite_misses enable row level security;

-- The caller's address, as the Supabase gateway passes it on.
create function th_private.client_key() returns text
language sql stable as $$
  select 'ip:' || coalesce(
    nullif(btrim(h ->> 'cf-connecting-ip'), ''),
    nullif(btrim(h ->> 'x-real-ip'), ''),
    nullif(btrim(split_part(h ->> 'x-forwarded-for', ',', 1)), ''),
    'unknown')
  from (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json as h) x
$$;

-- p_key null: everyone together.
create function th_private.too_many_misses(p_key text, p_max integer, p_window interval) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) >= p_max from th_private.invite_misses m
   where (p_key is null or m.key = p_key) and m.at > th_private.now() - p_window
$$;

create function th_private.invite_miss(p_keys text[]) returns void
language sql security definer set search_path = '' as $$
  delete from th_private.invite_misses where at < th_private.now() - interval '1 day';
  insert into th_private.invite_misses (key, at) select k, th_private.now() from unnest(p_keys) k;
$$;

-- ---------------------------------------------------------------------------
-- Preview and join, now limited

create or replace function public.invite_preview(p_code text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare inv public.invites; inviter text; invitee text; sname text; v_ip text := th_private.client_key();
begin
  if th_private.too_many_misses(v_ip, 20, interval '10 minutes')
     or th_private.too_many_misses(null, 500, interval '10 minutes') then
    return json_build_object('valid', false, 'limited', true);
  end if;
  select * into inv from public.invites where code = th_private.invite_code_of(p_code);
  if not found or inv.used_at is not null or inv.revoked_at is not null or inv.expires_at < th_private.now() then
    perform th_private.invite_miss(array[v_ip]);
    return json_build_object('valid', false);
  end if;
  select display_name into inviter from public.space_members where id = inv.created_by;
  select display_name into invitee from public.space_members where id = inv.member_id and user_id is null;
  if invitee is null then return json_build_object('valid', false); end if;
  select name into sname from public.spaces where id = inv.space_id;
  return json_build_object('valid', true, 'inviter_name', inviter, 'invitee_name', invitee, 'space_name', sname);
end $$;

create or replace function public.join_space(p_code text, p_display_name text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare inv public.invites; slot public.space_members; v_ip text := th_private.client_key(); v_user text;
begin
  if auth.uid() is null then perform th_private.raise('not_allowed'); end if;
  v_user := 'user:' || auth.uid()::text;
  if th_private.too_many_misses(v_user, 10, interval '1 hour')
     or th_private.too_many_misses(v_ip, 20, interval '10 minutes') then
    perform th_private.raise('too_many_tries');
  end if;
  select * into inv from public.invites where code = th_private.invite_code_of(p_code) for update;
  if not found or inv.used_at is not null or inv.revoked_at is not null or inv.expires_at < th_private.now() then
    -- Answered, not raised, so the miss is kept.
    perform th_private.invite_miss(array[v_user, v_ip]);
    return json_build_object('error', 'invite_invalid');
  end if;
  if exists (select 1 from public.space_members where user_id = auth.uid()) then
    perform th_private.raise('in_other_space');
  end if;
  select * into slot from public.space_members where id = inv.member_id for update;
  if slot.user_id is not null then perform th_private.raise('space_full'); end if;
  update public.space_members
     set user_id = auth.uid(), joined_at = th_private.now(),
         display_name = coalesce(nullif(btrim(p_display_name), ''), display_name)
   where id = slot.id;
  update public.invites set used_at = th_private.now() where code = inv.code;
  perform th_private.notify(inv.space_id, inv.created_by, slot.id, null, 'partner_joined');
  return json_build_object('space_id', inv.space_id, 'member_id', slot.id);
end $$;

-- ---------------------------------------------------------------------------
-- Grants (create or replace keeps those of invite_preview, join_space and new_invite_code)

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on th_private.invite_misses from public, anon, authenticated;
    revoke all on function th_private.invite_code_of(text), th_private.client_key(),
      th_private.too_many_misses(text, integer, interval), th_private.invite_miss(text[])
      from public, anon, authenticated;
  end if;
end $$;

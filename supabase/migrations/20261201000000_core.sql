-- TeamHome Phase 1 core: spaces, members, invites, commitments and the
-- server-enforced ownership state machine (PRD v0.10, section 5, FR1-FR5, FR9).
--
-- Clients can read their own space through RLS but can never write tables
-- directly: every change goes through the security-definer functions below,
-- which check membership, the commitment's version (stale writes are
-- rejected) and the ownership rules, then append to commitment_events and
-- queue partner notifications in notification_outbox.
--
-- The same rules live in src/domain/engine.ts (demo mode); tests/scenarios.ts
-- runs one set of scenarios against both. Change them together.

create schema if not exists th_private;

-- ---------------------------------------------------------------------------
-- Tables

create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  timezone text not null default 'UTC',
  first_got_it_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.space_members (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  -- null until the invited partner signs in and joins; one space per user (MVP).
  user_id uuid unique references auth.users (id) on delete set null,
  display_name text not null check (length(btrim(display_name)) between 1 and 40),
  joined_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.space_members (space_id);

create table public.invites (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  space_id uuid not null references public.spaces (id) on delete cascade,
  member_id uuid not null references public.space_members (id) on delete cascade,
  created_by uuid not null references public.space_members (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz
);

create table public.commitments (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  date date not null,
  start_time time,
  end_time time,
  location text check (length(location) <= 300),
  note text check (length(note) <= 2000),
  owner_id uuid references public.space_members (id),
  assigned_by uuid references public.space_members (id),
  assigned_at timestamptz,
  needs_got_it boolean not null default false,
  got_it_at timestamptz,
  handoff_requested_at timestamptz,
  handoff_reason text check (length(handoff_reason) <= 280),
  done_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.space_members (id),
  created_by uuid not null references public.space_members (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint end_after_start check (end_time is null or (start_time is not null and end_time > start_time)),
  constraint handoff_needs_owner check (handoff_requested_at is null or owner_id is not null)
);
create index on public.commitments (space_id, date);

-- Append-only transition log: commitment history, audit trail and analytics source.
create table public.commitment_events (
  id bigint generated always as identity primary key,
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  actor_id uuid not null references public.space_members (id),
  kind text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index on public.commitment_events (commitment_id, id);

-- FR11 outbox. A delivery worker (push / email, batching, quiet hours, daily
-- cap) reads rows whose deliver_after has passed; it is not part of this migration.
create table public.notification_outbox (
  id bigint generated always as identity primary key,
  space_id uuid not null references public.spaces (id) on delete cascade,
  recipient_id uuid not null references public.space_members (id) on delete cascade,
  commitment_id uuid references public.commitments (id) on delete cascade,
  actor_id uuid not null references public.space_members (id),
  kind text not null,
  reason text,
  deliver_after timestamptz not null default now(),
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notification_outbox (recipient_id, deliver_after) where delivered_at is null;

-- ---------------------------------------------------------------------------
-- Helpers (not callable by clients)

-- Clock. Tests may pin it with: set th.now = '2026-11-10T09:00:00Z'.
create function th_private.now() returns timestamptz
language sql stable as $$
  select coalesce(nullif(current_setting('th.now', true), '')::timestamptz, now())
$$;

create function th_private.raise(code text, detail text default null) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = code, detail = coalesce(detail, '');
end $$;

-- Space ids the signed-in user belongs to (used by RLS without recursion).
create function th_private.my_space_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select space_id from public.space_members where user_id = auth.uid()
$$;

create function th_private.member_in(p_space uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.space_members where space_id = p_space and user_id = auth.uid()
$$;

create function th_private.partner_of(p_space uuid, p_me uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.space_members where space_id = p_space and id <> p_me order by created_at limit 1
$$;

-- Local wall-clock "now" in the space's time zone.
create function th_private.local_now(p_space uuid) returns timestamp
language sql stable security definer set search_path = '' as $$
  select th_private.now() at time zone s.timezone from public.spaces s where s.id = p_space
$$;

create function th_private.is_past(p_date date, p_start time, p_end time, p_now timestamp) returns boolean
language sql immutable as $$
  select p_date < p_now::date
      or (p_date = p_now::date and coalesce(p_end, p_start) is not null
          and to_char(coalesce(p_end, p_start), 'HH24:MI') < to_char(p_now, 'HH24:MI'))
$$;

create function th_private.minutes(t time) returns integer
language sql immutable as $$ select extract(hour from t)::int * 60 + extract(minute from t)::int $$;

-- FR2 clash: the owner's other timed, active, not-past commitments that overlap.
-- Untimed candidates never clash. Default duration 60 minutes.
create function th_private.find_clash(
  p_space uuid, p_owner uuid, p_date date, p_start time, p_end time, p_exclude uuid
) returns public.commitments
language plpgsql stable security definer set search_path = '' as $$
declare
  a_s int; a_e int; hit public.commitments;
begin
  if p_start is null then return null; end if;
  a_s := th_private.minutes(p_start);
  a_e := coalesce(th_private.minutes(p_end), least(a_s + 60, 1440));
  select c.* into hit
    from public.commitments c
   where c.space_id = p_space
     and c.owner_id = p_owner
     and c.id is distinct from p_exclude
     and c.deleted_at is null and c.done_at is null
     and c.date = p_date
     and c.start_time is not null
     and not th_private.is_past(c.date, c.start_time, c.end_time, th_private.local_now(p_space))
     and a_s < coalesce(th_private.minutes(c.end_time), least(th_private.minutes(c.start_time) + 60, 1440))
     and th_private.minutes(c.start_time) < a_e
   order by c.start_time, c.id::text
   limit 1;
  return hit;
end $$;

create function th_private.clash_check(
  p_space uuid, p_owner uuid, p_date date, p_start time, p_end time, p_exclude uuid
) returns void
language plpgsql stable security definer set search_path = '' as $$
declare hit public.commitments;
begin
  hit := th_private.find_clash(p_space, p_owner, p_date, p_start, p_end, p_exclude);
  if hit.id is not null then
    perform th_private.raise('clash', json_build_object(
      'id', hit.id, 'title', hit.title, 'date', hit.date, 'start_time', to_char(hit.start_time, 'HH24:MI'))::text);
  end if;
end $$;

create function th_private.log(c public.commitments, p_actor uuid, p_kind text, p_reason text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.commitment_events (commitment_id, space_id, actor_id, kind, reason, created_at)
  values (c.id, c.space_id, p_actor, p_kind, p_reason, th_private.now())
$$;

create function th_private.notify(
  p_space uuid, p_recipient uuid, p_actor uuid, p_commitment uuid, p_kind text,
  p_reason text default null, p_delay interval default '0'
) returns void
language sql security definer set search_path = '' as $$
  insert into public.notification_outbox (space_id, recipient_id, commitment_id, actor_id, kind, reason, deliver_after, created_at)
  select p_space, p_recipient, p_commitment, p_actor, p_kind, p_reason, th_private.now() + p_delay, th_private.now()
  where p_recipient is not null and p_recipient <> p_actor
$$;

create function th_private.clean(p text, p_max int) returns text
language plpgsql immutable as $$
declare t text := nullif(btrim(p), '');
begin
  if t is not null and length(t) > p_max then perform th_private.raise('invalid'); end if;
  return t;
end $$;

-- Lock a commitment for a transition: must exist, not deleted, be in the
-- caller's space and match the version the caller saw.
create function th_private.lock(p_id uuid, p_version integer, out c public.commitments, out me uuid, out partner uuid)
language plpgsql security definer set search_path = '' as $$
begin
  select * into c from public.commitments where id = p_id for update;
  if not found or c.deleted_at is not null then perform th_private.raise('not_found'); end if;
  me := th_private.member_in(c.space_id);
  if me is null then perform th_private.raise('not_found'); end if;
  if p_version is not null and c.version <> p_version then perform th_private.raise('stale'); end if;
  partner := th_private.partner_of(c.space_id, me);
end $$;

create function th_private.not_past(c public.commitments) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if c.done_at is not null or th_private.is_past(c.date, c.start_time, c.end_time, th_private.local_now(c.space_id)) then
    perform th_private.raise('past');
  end if;
end $$;

create function th_private.on_the_day(c public.commitments) returns boolean
language sql stable security definer set search_path = '' as $$
  select c.date <= th_private.local_now(c.space_id)::date
$$;

-- ---------------------------------------------------------------------------
-- Spaces, members, invites (FR9, minimal)

create function th_private.new_invite_code() returns text
language plpgsql volatile as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  v_code text;
begin
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.invites i where i.code = v_code);
  end loop;
  return v_code;
end $$;

-- Creates the couple's space with the caller and a slot for the partner,
-- so commitments can be assigned before the partner joins (FR1).
create function public.create_space(p_name text, p_timezone text, p_my_name text, p_partner_name text)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  s public.spaces; me public.space_members; partner public.space_members; v_code text;
begin
  if auth.uid() is null then perform th_private.raise('not_allowed'); end if;
  if exists (select 1 from public.space_members where user_id = auth.uid()) then
    perform th_private.raise('in_other_space');
  end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then perform th_private.raise('invalid'); end if;
  insert into public.spaces (name, timezone, created_at) values (btrim(p_name), p_timezone, th_private.now()) returning * into s;
  insert into public.space_members (space_id, user_id, display_name, joined_at, created_at)
    values (s.id, auth.uid(), btrim(p_my_name), th_private.now(), th_private.now()) returning * into me;
  insert into public.space_members (space_id, display_name, created_at)
    values (s.id, btrim(p_partner_name), th_private.now() + interval '1 microsecond') returning * into partner;
  v_code := th_private.new_invite_code();
  insert into public.invites (code, space_id, member_id, created_by, created_at, expires_at)
    values (v_code, s.id, partner.id, me.id, th_private.now(), th_private.now() + interval '7 days');
  return json_build_object('space_id', s.id, 'member_id', me.id, 'partner_id', partner.id, 'invite_code', v_code);
end $$;

-- New single-use code for the partner slot; revokes earlier ones (resend).
create function public.create_invite(p_space uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid; slot uuid; v_code text;
begin
  me := th_private.member_in(p_space);
  if me is null then perform th_private.raise('not_found'); end if;
  select id into slot from public.space_members where space_id = p_space and user_id is null;
  if slot is null then perform th_private.raise('space_full'); end if;
  update public.invites set revoked_at = th_private.now() where space_id = p_space and used_at is null and revoked_at is null;
  v_code := th_private.new_invite_code();
  insert into public.invites (code, space_id, member_id, created_by, created_at, expires_at)
    values (v_code, p_space, slot, me, th_private.now(), th_private.now() + interval '7 days');
  return v_code;
end $$;

create function public.join_space(p_code text, p_display_name text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare inv public.invites; slot public.space_members;
begin
  if auth.uid() is null then perform th_private.raise('not_allowed'); end if;
  select * into inv from public.invites where code = upper(btrim(p_code)) for update;
  if not found or inv.used_at is not null or inv.revoked_at is not null or inv.expires_at < th_private.now() then
    perform th_private.raise('invite_invalid');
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
-- Commitment transitions (FR1-FR4). Each returns the updated row.

create function public.create_commitment(
  p_space uuid, p_title text, p_date date, p_start time, p_end time,
  p_location text, p_note text, p_who text, p_override_clash boolean default false
) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare me uuid; partner uuid; c public.commitments; v_title text;
begin
  me := th_private.member_in(p_space);
  if me is null then perform th_private.raise('not_found'); end if;
  partner := th_private.partner_of(p_space, me);
  v_title := th_private.clean(p_title, 200);
  if v_title is null or p_date is null or p_who is null or p_who not in ('me', 'partner', 'later')
     or (p_end is not null and (p_start is null or p_end <= p_start)) then
    perform th_private.raise('invalid');
  end if;
  if p_who = 'partner' and partner is null then perform th_private.raise('not_allowed'); end if;
  if th_private.is_past(p_date, p_start, p_end, th_private.local_now(p_space)) then perform th_private.raise('past'); end if;
  if p_who = 'partner' and not coalesce(p_override_clash, false) then
    perform th_private.clash_check(p_space, partner, p_date, p_start, p_end, null);
  end if;
  insert into public.commitments (
    space_id, title, date, start_time, end_time, location, note,
    owner_id, assigned_by, assigned_at, needs_got_it, created_by, created_at, updated_at)
  values (
    p_space, v_title, p_date, p_start, p_end, th_private.clean(p_location, 300), th_private.clean(p_note, 2000),
    case p_who when 'me' then me when 'partner' then partner end,
    case when p_who = 'partner' then me end,
    case when p_who <> 'later' then th_private.now() end,
    p_who = 'partner', me, th_private.now(), th_private.now())
  returning * into c;
  perform th_private.log(c, me, 'created');
  if p_who = 'me' then perform th_private.log(c, me, 'volunteered'); end if;
  if p_who = 'partner' then
    perform th_private.log(c, me, 'assigned');
    -- Held for the Undo window after saving (FR1): Undo means the partner is never told.
    perform th_private.notify(p_space, partner, me, c.id, 'assigned', null, interval '6 seconds');
  end if;
  return c;
end $$;

-- Undo right after adding: removes it entirely, and any notice not yet due.
create function public.undo_create_commitment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from th_private.lock(p_id, null);
  if (r.c).created_by <> r.me or (r.c).created_at < th_private.now() - interval '10 seconds' then
    perform th_private.raise('not_allowed');
  end if;
  delete from public.notification_outbox where commitment_id = p_id and deliver_after > th_private.now();
  if exists (select 1 from public.notification_outbox where commitment_id = p_id) then
    perform th_private.raise('not_allowed');
  end if;
  delete from public.commitments where id = p_id;
end $$;

-- p_who: 'me' (volunteer, or take back what I assigned), 'partner' (assign a
-- Not decided item), 'nobody' (withdraw an assignment I made; not on the day).
create function public.set_owner(p_id uuid, p_version integer, p_who text, p_override_clash boolean default false)
returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments; prev uuid; taking_back boolean;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  perform th_private.not_past(c);
  if c.handoff_requested_at is not null then perform th_private.raise('not_allowed'); end if;
  prev := c.owner_id;
  if p_who = 'me' then
    taking_back := coalesce(r.partner is not null and c.owner_id = r.partner and c.assigned_by = r.me, false);
    if c.owner_id is not null and not taking_back then perform th_private.raise('not_allowed'); end if;
    update public.commitments
       set owner_id = r.me, assigned_by = null, assigned_at = th_private.now(), needs_got_it = false, got_it_at = null,
           version = version + 1, updated_at = th_private.now()
     where id = p_id returning * into c;
    perform th_private.log(c, r.me, case when taking_back then 'taken_back' else 'volunteered' end);
    if taking_back then perform th_private.notify(c.space_id, prev, r.me, c.id, 'withdrawn'); end if;
  elsif p_who = 'partner' then
    if c.owner_id is not null or r.partner is null then perform th_private.raise('not_allowed'); end if;
    if not coalesce(p_override_clash, false) then
      perform th_private.clash_check(c.space_id, r.partner, c.date, c.start_time, c.end_time, c.id);
    end if;
    update public.commitments
       set owner_id = r.partner, assigned_by = r.me, assigned_at = th_private.now(), needs_got_it = true, got_it_at = null,
           version = version + 1, updated_at = th_private.now()
     where id = p_id returning * into c;
    perform th_private.log(c, r.me, 'assigned');
    perform th_private.notify(c.space_id, r.partner, r.me, c.id, 'assigned');
  elsif p_who = 'nobody' then
    if c.owner_id is null or c.owner_id = r.me or c.assigned_by is distinct from r.me then
      perform th_private.raise('not_allowed');
    end if;
    if th_private.on_the_day(c) then perform th_private.raise('on_the_day'); end if;
    update public.commitments
       set owner_id = null, assigned_by = null, assigned_at = null, needs_got_it = false, got_it_at = null,
           version = version + 1, updated_at = th_private.now()
     where id = p_id returning * into c;
    perform th_private.log(c, r.me, 'withdrawn');
    perform th_private.notify(c.space_id, prev, r.me, c.id, 'withdrawn');
  else
    perform th_private.raise('invalid');
  end if;
  return c;
end $$;

create function public.got_it(p_id uuid, p_version integer) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  perform th_private.not_past(c);
  if c.owner_id is distinct from r.me or not c.needs_got_it or c.got_it_at is not null
     or c.handoff_requested_at is not null then
    perform th_private.raise('not_allowed');
  end if;
  update public.commitments set got_it_at = th_private.now(), version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  update public.spaces set first_got_it_at = th_private.now() where id = c.space_id and first_got_it_at is null;
  perform th_private.log(c, r.me, 'got_it');
  return c;
end $$;

create function public.cant_do_it(p_id uuid, p_version integer, p_reason text default null) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments; v_reason text;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  perform th_private.not_past(c);
  if c.owner_id is distinct from r.me then perform th_private.raise('not_allowed'); end if;
  if th_private.on_the_day(c) then perform th_private.raise('on_the_day'); end if;
  v_reason := th_private.clean(p_reason, 280);
  update public.commitments
     set owner_id = null, assigned_by = null, assigned_at = null, needs_got_it = false, got_it_at = null,
         handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'cant_do_it', v_reason);
  perform th_private.notify(c.space_id, r.partner, r.me, c.id, 'declined', v_reason);
  return c;
end $$;

create function public.request_handoff(p_id uuid, p_version integer, p_reason text default null, p_override_clash boolean default false)
returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments; v_reason text;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  perform th_private.not_past(c);
  if c.owner_id is distinct from r.me or c.handoff_requested_at is not null or r.partner is null then
    perform th_private.raise('not_allowed');
  end if;
  if not coalesce(p_override_clash, false) then
    perform th_private.clash_check(c.space_id, r.partner, c.date, c.start_time, c.end_time, c.id);
  end if;
  v_reason := th_private.clean(p_reason, 280);
  update public.commitments
     set handoff_requested_at = th_private.now(), handoff_reason = v_reason, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'handoff_requested', v_reason);
  perform th_private.notify(c.space_id, r.partner, r.me, c.id, 'handoff_requested', v_reason);
  return c;
end $$;

create function public.cancel_handoff(p_id uuid, p_version integer) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  if c.owner_id is distinct from r.me or c.handoff_requested_at is null then perform th_private.raise('not_allowed'); end if;
  update public.commitments
     set handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'handoff_cancelled');
  perform th_private.notify(c.space_id, r.partner, r.me, c.id, 'handoff_cancelled');
  return c;
end $$;

create function public.accept_handoff(p_id uuid, p_version integer) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments; prev uuid;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  perform th_private.not_past(c);
  if c.owner_id is null or c.owner_id = r.me or c.handoff_requested_at is null then perform th_private.raise('not_allowed'); end if;
  prev := c.owner_id;
  update public.commitments
     set owner_id = r.me, assigned_by = null, assigned_at = th_private.now(), needs_got_it = false, got_it_at = null,
         handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'handoff_accepted');
  perform th_private.notify(c.space_id, prev, r.me, c.id, 'handoff_accepted');
  return c;
end $$;

create function public.decline_handoff(p_id uuid, p_version integer) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  if c.owner_id is null or c.owner_id = r.me or c.handoff_requested_at is null then perform th_private.raise('not_allowed'); end if;
  update public.commitments
     set handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'handoff_declined');
  perform th_private.notify(c.space_id, c.owner_id, r.me, c.id, 'handoff_declined');
  return c;
end $$;

-- Edit content and/or time. A time change on the partner's commitment is
-- blocked by a clash (FR3) and needs a new Got it from them.
create function public.update_commitment(
  p_id uuid, p_version integer, p_title text, p_date date, p_start time, p_end time, p_location text, p_note text
) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare
  r record; c public.commitments; v_title text; v_end time; time_changed boolean; partners boolean;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  v_title := th_private.clean(p_title, 200);
  v_end := case when p_start is null then null else p_end end;
  if v_title is null or p_date is null or (v_end is not null and v_end <= p_start) then
    perform th_private.raise('invalid');
  end if;
  time_changed := p_date <> c.date or p_start is distinct from c.start_time or v_end is distinct from c.end_time;
  partners := c.owner_id is not null and c.owner_id <> r.me;
  if time_changed and th_private.is_past(p_date, p_start, v_end, th_private.local_now(c.space_id)) then
    perform th_private.raise('past');
  end if;
  if time_changed and partners then
    perform th_private.clash_check(c.space_id, c.owner_id, p_date, p_start, v_end, c.id);
  end if;
  update public.commitments
     set title = v_title, date = p_date, start_time = p_start, end_time = v_end,
         location = th_private.clean(p_location, 300), note = th_private.clean(p_note, 2000),
         needs_got_it = case when time_changed and partners then true else needs_got_it end,
         got_it_at = case when time_changed and partners then null else got_it_at end,
         version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, case when time_changed then 'time_changed' else 'edited' end);
  if partners then
    perform th_private.notify(c.space_id, c.owner_id, r.me, c.id, case when time_changed then 'time_changed' else 'edited' end);
  end if;
  return c;
end $$;

create function public.delete_commitment(p_id uuid, p_version integer) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  update public.commitments
     set deleted_at = th_private.now(), deleted_by = r.me, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, 'deleted');
  if c.owner_id is not null and c.owner_id <> r.me then
    perform th_private.notify(c.space_id, c.owner_id, r.me, c.id, 'deleted');
  end if;
  return c;
end $$;

create function public.restore_commitment(p_id uuid) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare c public.commitments; me uuid;
begin
  select * into c from public.commitments where id = p_id for update;
  if not found or c.deleted_at is null then perform th_private.raise('not_found'); end if;
  me := th_private.member_in(c.space_id);
  if me is null then perform th_private.raise('not_found'); end if;
  if c.deleted_at < th_private.now() - interval '7 days' then perform th_private.raise('not_allowed'); end if;
  update public.commitments
     set deleted_at = null, deleted_by = null, version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, me, 'restored');
  return c;
end $$;

create function public.set_done(p_id uuid, p_version integer, p_done boolean) returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  if p_done = (c.done_at is not null) then perform th_private.raise('not_allowed'); end if;
  update public.commitments
     set done_at = case when p_done then th_private.now() end, handoff_requested_at = null, handoff_reason = null,
         version = version + 1, updated_at = th_private.now()
   where id = p_id returning * into c;
  perform th_private.log(c, r.me, case when p_done then 'done' else 'undone' end);
  return c;
end $$;

-- ---------------------------------------------------------------------------
-- Row level security: members read their own space; nobody writes directly.

alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
alter table public.invites enable row level security;
alter table public.commitments enable row level security;
alter table public.commitment_events enable row level security;
alter table public.notification_outbox enable row level security;

create policy "members read their space" on public.spaces
  for select using (id in (select th_private.my_space_ids()));
create policy "members read their space's members" on public.space_members
  for select using (space_id in (select th_private.my_space_ids()));
create policy "members read their space's invites" on public.invites
  for select using (space_id in (select th_private.my_space_ids()));
create policy "members read their commitments" on public.commitments
  for select using (space_id in (select th_private.my_space_ids()));
create policy "members read commitment history" on public.commitment_events
  for select using (space_id in (select th_private.my_space_ids()));
create policy "recipients read their notifications" on public.notification_outbox
  for select using (recipient_id in (select id from public.space_members where user_id = auth.uid()));

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from anon, authenticated;
    grant select on all tables in schema public to authenticated;
    revoke all on all functions in schema th_private from public, anon, authenticated;
    grant usage on schema th_private to authenticated;
    -- RLS policies run as the caller and need this one helper.
    grant execute on function th_private.my_space_ids() to authenticated;
    foreach fn in array array[
      'create_space(text,text,text,text)', 'create_invite(uuid)', 'join_space(text,text)',
      'create_commitment(uuid,text,date,time,time,text,text,text,boolean)', 'undo_create_commitment(uuid)',
      'set_owner(uuid,integer,text,boolean)', 'got_it(uuid,integer)', 'cant_do_it(uuid,integer,text)',
      'request_handoff(uuid,integer,text,boolean)', 'cancel_handoff(uuid,integer)', 'accept_handoff(uuid,integer)',
      'decline_handoff(uuid,integer)', 'update_commitment(uuid,integer,text,date,time,time,text,text)',
      'delete_commitment(uuid,integer)', 'restore_commitment(uuid)', 'set_done(uuid,integer,boolean)'
    ] loop
      execute format('revoke all on function public.%s from public, anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
    end loop;
  end if;
end $$;

-- Real-time sync so the partner sees changes within seconds (FR1).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.commitments, public.commitment_events, public.space_members;
  end if;
end $$;

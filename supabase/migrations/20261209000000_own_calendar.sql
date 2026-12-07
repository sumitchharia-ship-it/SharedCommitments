-- Your own calendar (PRD v0.10 FR13, P0).
--
-- One tap connects the person's own Google or iPhone calendar:
-- * Write, one way: TeamHome keeps its own calendar named "TeamHome" there
--   and writes commitments into it (everything in the space, or only what is
--   theirs). Google is written by the calendar-sync Edge Function; the iPhone
--   calendar by the app on the phone.
-- * Read, free/busy only, never titles, at the moment someone assigns, taps
--   Got it, accepts a handoff or changes a time. Google is asked live by the
--   calendar-busy Edge Function. An iPhone calendar can only be read on that
--   phone, so the app uploads busy blocks (start and end, nothing else) for
--   the next 60 days each time it opens; the partner's checks use those.
--
-- Google tokens are encrypted by the Edge Function before they are stored and
-- are only readable with the service role.

create table public.calendar_connections (
  member_id uuid primary key references public.space_members (id) on delete cascade,
  provider text not null check (provider in ('google', 'apple')),
  -- all: everything shared in the space. got_it: only what is yours, once you've said Got it.
  scope text not null default 'all' check (scope in ('all', 'got_it')),
  account_label text,               -- e.g. the Google account's address, shown in You
  google_token text,                -- encrypted refresh token
  google_calendar_id text,          -- the "TeamHome" calendar TeamHome created
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  last_error text,
  busy_uploaded_at timestamptz      -- apple: when the phone last sent busy blocks
);

-- iPhone calendars: busy blocks sent by the phone. Times only.
create table public.calendar_busy (
  member_id uuid not null references public.space_members (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at)
);
create index on public.calendar_busy (member_id, starts_at);

-- Google: which event in the TeamHome calendar mirrors which commitment.
create table public.calendar_links (
  member_id uuid not null references public.space_members (id) on delete cascade,
  commitment_id uuid not null,       -- no foreign key: an item undone right after adding still has its event removed
  external_id text not null,
  synced_version integer not null,
  primary key (member_id, commitment_id)
);

-- One-time states for the Google consent screen (10 minutes).
create table public.calendar_oauth_states (
  state text primary key,
  member_id uuid not null references public.space_members (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Asked at most once per person, on first use (FR9).
alter table public.member_settings add column calendar_prompted_at timestamptz;

alter table public.calendar_connections enable row level security;
alter table public.calendar_busy enable row level security;
alter table public.calendar_links enable row level security;
alter table public.calendar_oauth_states enable row level security;
-- No policies: reached only through the functions below.

-- ---------------------------------------------------------------------------
-- App

create function public.my_calendar() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid; c public.calendar_connections; partner uuid; pc public.calendar_connections; st public.member_settings;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  select * into c from public.calendar_connections where member_id = me;
  select p.id into partner from public.space_members p, public.space_members m
   where m.id = me and p.space_id = m.space_id and p.id <> me limit 1;
  select * into pc from public.calendar_connections where member_id = partner;
  st := th_private.ensure_settings(me);
  return json_build_object(
    'provider', c.provider,
    'scope', coalesce(c.scope, 'all'),
    'account_label', c.account_label,
    'connected_at', c.connected_at,
    'last_error', c.last_error,
    'prompted', st.calendar_prompted_at is not null,
    'partner_provider', pc.provider
  );
end $$;

create function public.mark_calendar_prompted() returns void
language sql security definer set search_path = '' as $$
  update public.member_settings set calendar_prompted_at = coalesce(calendar_prompted_at, th_private.now())
   where member_id = th_private.my_member_id()
$$;

-- Start connecting Google: a one-time state for the consent screen.
create function public.start_google_calendar() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid; v text;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  if exists (select 1 from public.calendar_connections where member_id = me and provider = 'apple') then
    perform th_private.raise('not_allowed');
  end if;
  delete from public.calendar_oauth_states where member_id = me or created_at < th_private.now() - interval '1 day';
  v := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.calendar_oauth_states (state, member_id, created_at) values (v, me, th_private.now());
  return v;
end $$;

-- The phone's own calendar (iPhone). Writing and reading happen on the phone.
create function public.connect_apple_calendar() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  if exists (select 1 from public.calendar_connections where member_id = me and provider = 'google') then
    perform th_private.raise('not_allowed');
  end if;
  insert into public.calendar_connections (member_id, provider, connected_at)
  values (me, 'apple', th_private.now())
  on conflict (member_id) do update set last_error = null;
  perform th_private.ensure_settings(me);
  update public.member_settings set calendar_prompted_at = coalesce(calendar_prompted_at, th_private.now()) where member_id = me;
end $$;

-- Google is disconnected by the calendar-google function (it also revokes access).
create function public.disconnect_apple_calendar() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := th_private.my_member_id();
begin
  delete from public.calendar_busy where member_id = me;
  delete from public.calendar_connections where member_id = me and provider = 'apple';
end $$;

create function public.set_calendar_scope(p_scope text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_scope not in ('all', 'got_it') then perform th_private.raise('invalid'); end if;
  update public.calendar_connections set scope = p_scope where member_id = th_private.my_member_id();
  if not found then perform th_private.raise('not_found'); end if;
end $$;

-- iPhone: the next 60 days of busy blocks, replacing the last upload.
-- p_blocks: [{"start": "2026-12-08T09:00:00Z", "end": "2026-12-08T10:00:00Z"}]
create function public.upload_calendar_busy(p_from timestamptz, p_to timestamptz, p_blocks json) returns integer
language plpgsql security definer set search_path = '' as $$
declare me uuid := th_private.my_member_id(); n integer;
begin
  if not exists (select 1 from public.calendar_connections where member_id = me and provider = 'apple') then
    perform th_private.raise('not_allowed');
  end if;
  delete from public.calendar_busy where member_id = me and starts_at < p_to and ends_at > p_from;
  insert into public.calendar_busy (member_id, starts_at, ends_at)
  select me, (b->>'start')::timestamptz, (b->>'end')::timestamptz
    from json_array_elements(coalesce(p_blocks, '[]'::json)) b
   where (b->>'end')::timestamptz > (b->>'start')::timestamptz
   limit 2000;
  get diagnostics n = row_count;
  delete from public.calendar_busy where member_id = me and ends_at < th_private.now() - interval '1 day';
  update public.calendar_connections set busy_uploaded_at = th_private.now(), last_error = null where member_id = me;
  return n;
end $$;

-- Is this person busy then? Called by the calendar-busy function as the
-- signed-in user, so only someone in the same space can ask. Never returns
-- titles: for an iPhone calendar the stored block's times, for Google only
-- that it has to be asked live.
create function public.calendar_busy_lookup(p_member uuid, p_from timestamptz, p_to timestamptz) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := th_private.my_member_id(); c public.calendar_connections; b public.calendar_busy;
begin
  if me is null or not exists (
    select 1 from public.space_members a, public.space_members t
     where a.id = me and t.id = p_member and t.space_id = a.space_id) then
    perform th_private.raise('not_found');
  end if;
  select * into c from public.calendar_connections where member_id = p_member;
  if not found then return json_build_object('provider', null); end if;
  if c.provider = 'google' then return json_build_object('provider', 'google'); end if;
  select * into b from public.calendar_busy
   where member_id = p_member and starts_at < p_to and ends_at > p_from order by starts_at limit 1;
  return json_build_object(
    'provider', 'apple',
    'busy', b.member_id is not null,
    'busy_from', b.starts_at,
    'busy_to', b.ends_at,
    'as_of', c.busy_uploaded_at);
end $$;

-- ---------------------------------------------------------------------------
-- Service role (Edge Functions)

-- The consent screen came back: whose was it? One use, 10 minutes.
create function public.calendar_oauth_take(p_state text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.calendar_oauth_states
   where state = p_state and created_at > th_private.now() - interval '10 minutes'
  returning member_id into v;
  return v;
end $$;

create function public.google_calendar_save(p_member uuid, p_token text, p_calendar_id text, p_label text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.calendar_connections (member_id, provider, google_token, google_calendar_id, account_label, connected_at)
  values (p_member, 'google', p_token, p_calendar_id, left(p_label, 200), th_private.now())
  on conflict (member_id) do update
    set provider = 'google', google_token = excluded.google_token, google_calendar_id = excluded.google_calendar_id,
        account_label = excluded.account_label, connected_at = excluded.connected_at, last_error = null,
        last_synced_at = null;
  delete from public.calendar_links where member_id = p_member;
  delete from public.calendar_busy where member_id = p_member;
  perform th_private.ensure_settings(p_member);
  update public.member_settings set calendar_prompted_at = coalesce(calendar_prompted_at, th_private.now())
   where member_id = p_member;
end $$;

create function public.google_calendar_token(p_member uuid) returns json
language sql security definer set search_path = '' as $$
  select json_build_object('token', google_token, 'calendar_id', google_calendar_id)
    from public.calendar_connections where member_id = p_member and provider = 'google'
$$;

-- Disconnected (by the person, or Google said access was revoked).
create function public.google_calendar_remove(p_member uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.calendar_links where member_id = p_member;
  delete from public.calendar_connections where member_id = p_member and provider = 'google';
$$;

create function public.calendar_error(p_member uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.calendar_connections set last_error = left(p_error, 200) where member_id = p_member
$$;

-- Google calendars with something to write: each with its commitments (from
-- a week ago on) and the events already written.
create function public.google_sync_batch(p_limit integer default 20) returns json
language sql security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object(
    'member_id', cc.member_id,
    'token', cc.google_token,
    'calendar_id', cc.google_calendar_id,
    'scope', cc.scope,
    'timezone', s.timezone,
    'names', (select json_object_agg(m2.id, m2.display_name) from public.space_members m2 where m2.space_id = m.space_id),
    'commitments', coalesce((
      select json_agg(json_build_object(
        'id', c.id, 'title', c.title, 'date', to_char(c.date, 'YYYY-MM-DD'),
        'startTime', to_char(c.start_time, 'HH24:MI'), 'endTime', to_char(c.end_time, 'HH24:MI'),
        'location', c.location, 'note', c.note, 'ownerId', c.owner_id, 'needsGotIt', c.needs_got_it,
        'gotItAt', c.got_it_at, 'handoffRequestedAt', c.handoff_requested_at, 'doneAt', c.done_at,
        'deletedAt', c.deleted_at, 'version', c.version))
        from public.commitments c
       where c.space_id = m.space_id and c.date >= (th_private.local_now(s.id))::date - 7), '[]'::json),
    'links', coalesce((
      select json_agg(json_build_object('commitmentId', l.commitment_id, 'externalId', l.external_id,
                                        'version', l.synced_version,
                                        'gone', not exists (select 1 from public.commitments g where g.id = l.commitment_id)))
        from public.calendar_links l where l.member_id = cc.member_id), '[]'::json)
  )), '[]'::json)
  from (select * from public.calendar_connections cc0
         where cc0.provider = 'google' and cc0.google_token is not null
           and (cc0.last_synced_at is null or exists (
                 select 1 from public.commitments c0, public.space_members m0
                  where m0.id = cc0.member_id and c0.space_id = m0.space_id and c0.updated_at >= cc0.last_synced_at)
                or exists (select 1 from public.calendar_links l0 where l0.member_id = cc0.member_id
                             and not exists (select 1 from public.commitments c1 where c1.id = l0.commitment_id)))
         order by cc0.last_synced_at nulls first limit p_limit) cc
  join public.space_members m on m.id = cc.member_id
  join public.spaces s on s.id = m.space_id
$$;

-- What was written. p_written: [{commitmentId, externalId, version}]; p_removed: commitment ids.
create function public.google_sync_record(p_member uuid, p_started timestamptz, p_written json, p_removed json, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.calendar_links (member_id, commitment_id, external_id, synced_version)
  select p_member, (w->>'commitmentId')::uuid, w->>'externalId', (w->>'version')::int
    from json_array_elements(coalesce(p_written, '[]'::json)) w
  on conflict (member_id, commitment_id) do update
    set external_id = excluded.external_id, synced_version = excluded.synced_version;
  delete from public.calendar_links
   where member_id = p_member
     and commitment_id in (select (x #>> '{}')::uuid from json_array_elements(coalesce(p_removed, '[]'::json)) x);
  update public.calendar_connections
     set last_synced_at = case when p_error is null then p_started else last_synced_at end,
         last_error = p_error
   where member_id = p_member;
end $$;

-- ---------------------------------------------------------------------------
-- Grants

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.calendar_connections, public.calendar_busy, public.calendar_links, public.calendar_oauth_states
      from anon, authenticated;
    foreach fn in array array[
      'my_calendar()', 'mark_calendar_prompted()', 'start_google_calendar()', 'connect_apple_calendar()',
      'disconnect_apple_calendar()', 'set_calendar_scope(text)', 'upload_calendar_busy(timestamptz,timestamptz,json)',
      'calendar_busy_lookup(uuid,timestamptz,timestamptz)'
    ] loop
      execute format('revoke all on function public.%s from public, anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
    end loop;
    foreach fn in array array[
      'calendar_oauth_take(text)', 'google_calendar_save(uuid,text,text,text)', 'google_calendar_token(uuid)',
      'google_calendar_remove(uuid)', 'calendar_error(uuid,text)', 'google_sync_batch(integer)',
      'google_sync_record(uuid,timestamptz,json,json,text)'
    ] loop
      execute format('revoke all on function public.%s from public, anon, authenticated', fn);
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute format('grant execute on function public.%s to service_role', fn);
      end if;
    end loop;
  end if;
end $$;

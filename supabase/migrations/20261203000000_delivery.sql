-- TeamHome push and email delivery (PRD v0.10 FR11, FR5 reminders).
--
-- Adds per-person notification settings, registered phones, a delivery log
-- and the functions the delivery worker (supabase/functions/deliver-notifications)
-- calls with the service role:
--   enqueue_due_reminders()  one reminder 24h before for Got it / handoffs still
--                            waiting, and one "Still not decided" 48h before.
--   claim_deliveries()       due notices grouped by recipient, with everything
--                            the rules in _shared/plan.ts need; leases them.
--   record_deliveries()      outcomes and what was sent.
-- The rules themselves (quiet hours, batching, daily cap, urgent, channel)
-- live in supabase/functions/_shared/plan.ts.

-- ---------------------------------------------------------------------------
-- Outbox: delivery state. Reminders have no actor.

alter table public.notification_outbox alter column actor_id drop not null;
alter table public.notification_outbox
  add column status text not null default 'pending'
    check (status in ('pending', 'sent', 'capped', 'skipped', 'failed')),
  add column attempts integer not null default 0,
  add column last_error text;
create index on public.notification_outbox (deliver_after) where status = 'pending';

alter table public.commitments
  add column reminder_sent_at timestamptz,
  add column not_decided_nudged_at timestamptz;

-- ---------------------------------------------------------------------------
-- Settings and phones

create table public.member_settings (
  member_id uuid primary key references public.space_members (id) on delete cascade,
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  hide_titles boolean not null default false,
  -- auto: email only while push is off (decided Nov 12). on: always. off: never.
  email_updates text not null default 'auto' check (email_updates in ('auto', 'on', 'off')),
  push_prompt_count integer not null default 0,
  push_status text check (push_status in ('granted', 'denied')),
  email_switch_explained_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.push_devices (
  token text primary key check (length(token) between 10 and 300),
  member_id uuid not null references public.space_members (id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index on public.push_devices (member_id);

-- What actually went out (one row per push or email), for the daily cap,
-- the batching window and analytics (notification_sent).
create table public.delivery_log (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references public.space_members (id) on delete cascade,
  channel text not null check (channel in ('push', 'email')),
  kind text not null,
  title text not null,
  silent boolean not null default false,
  counts_toward_cap boolean not null default false,
  is_cap_summary boolean not null default false,
  notice_ids bigint[] not null default '{}',
  error text,
  sent_at timestamptz not null default now()
);
create index on public.delivery_log (recipient_id, sent_at);

alter table public.member_settings enable row level security;
alter table public.push_devices enable row level security;
alter table public.delivery_log enable row level security;
create policy "own settings" on public.member_settings
  for select using (member_id in (select id from public.space_members where user_id = auth.uid()));
create policy "own devices" on public.push_devices
  for select using (member_id in (select id from public.space_members where user_id = auth.uid()));
-- delivery_log: service role only.

create function th_private.my_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.space_members where user_id = auth.uid()
$$;

create function th_private.ensure_settings(p_member uuid) returns public.member_settings
language plpgsql security definer set search_path = '' as $$
declare s public.member_settings;
begin
  insert into public.member_settings (member_id) values (p_member) on conflict (member_id) do nothing;
  select * into s from public.member_settings where member_id = p_member;
  return s;
end $$;

-- ---------------------------------------------------------------------------
-- App-facing functions

create function public.my_notification_settings() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid; s public.member_settings;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  s := th_private.ensure_settings(me);
  return json_build_object(
    'hide_titles', s.hide_titles, 'email_updates', s.email_updates,
    'quiet_start', to_char(s.quiet_start, 'HH24:MI'), 'quiet_end', to_char(s.quiet_end, 'HH24:MI'),
    'push_prompt_count', s.push_prompt_count, 'push_status', s.push_status,
    'has_device', exists (select 1 from public.push_devices where member_id = me),
    'email_switch_explained', s.email_switch_explained_at is not null);
end $$;

create function public.set_notification_settings(
  p_hide_titles boolean default null, p_email_updates text default null,
  p_quiet_start time default null, p_quiet_end time default null
) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  if p_email_updates is not null and p_email_updates not in ('auto', 'on', 'off') then perform th_private.raise('invalid'); end if;
  perform th_private.ensure_settings(me);
  update public.member_settings
     set hide_titles = coalesce(p_hide_titles, hide_titles),
         email_updates = coalesce(p_email_updates, email_updates),
         quiet_start = coalesce(p_quiet_start, quiet_start),
         quiet_end = coalesce(p_quiet_end, quiet_end),
         updated_at = th_private.now()
   where member_id = me;
  return public.my_notification_settings();
end $$;

-- Called after the OS permission prompt (FR11 timing). p_result: granted | denied.
create function public.record_push_prompt(p_result text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  if p_result not in ('granted', 'denied') then perform th_private.raise('invalid'); end if;
  perform th_private.ensure_settings(me);
  update public.member_settings
     set push_prompt_count = push_prompt_count + 1, push_status = p_result, updated_at = th_private.now()
   where member_id = me;
  return public.my_notification_settings();
end $$;

-- Registers this phone. Returns explain_email_switch = true the first time
-- push takes over from email, so the app can say so once (FR11).
create function public.register_push_device(p_token text, p_platform text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid; s public.member_settings; explain boolean;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  if p_platform not in ('ios', 'android') or p_token is null or length(p_token) not between 10 and 300 then
    perform th_private.raise('invalid');
  end if;
  s := th_private.ensure_settings(me);
  insert into public.push_devices (token, member_id, platform, created_at, last_seen_at)
  values (p_token, me, p_platform, th_private.now(), th_private.now())
  on conflict (token) do update set member_id = excluded.member_id, platform = excluded.platform, last_seen_at = th_private.now();
  explain := s.email_updates = 'auto' and s.email_switch_explained_at is null;
  update public.member_settings
     set push_status = 'granted',
         email_switch_explained_at = case when explain then th_private.now() else email_switch_explained_at end,
         updated_at = th_private.now()
   where member_id = me;
  return json_build_object('explain_email_switch', explain);
end $$;

-- Sign out on this device, or push turned off: email takes over again.
create function public.unregister_push_device(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_devices where token = p_token and member_id = th_private.my_member_id()
$$;

-- ---------------------------------------------------------------------------
-- Worker-facing functions (service role only)

create function public.enqueue_due_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
  r record;
  m record;
  t_now timestamptz := th_private.now();
begin
  -- One reminder 24h before when still waiting for Got it, or a handoff is unanswered (FR5, FR11).
  -- Skipped when the assignment or request is under 2 hours old: the person was just told.
  for r in
    select c.id, c.space_id, c.owner_id, c.handoff_requested_at
      from public.commitments c join public.spaces s on s.id = c.space_id
     where c.deleted_at is null and c.done_at is null and c.owner_id is not null and c.reminder_sent_at is null
       and ((c.needs_got_it and c.got_it_at is null and c.handoff_requested_at is null
             and coalesce(c.assigned_at, c.updated_at) < t_now - interval '2 hours')
            or (c.handoff_requested_at is not null and c.handoff_requested_at < t_now - interval '2 hours'))
       and ((c.date + coalesce(c.start_time, time '09:00')) at time zone s.timezone)
           between t_now and t_now + interval '24 hours'
       for update of c skip locked
  loop
    for m in
      select sm.id from public.space_members sm
       where sm.space_id = r.space_id and (sm.id = r.owner_id or r.handoff_requested_at is not null)
    loop
      insert into public.notification_outbox (space_id, recipient_id, commitment_id, actor_id, kind, deliver_after, created_at)
      values (r.space_id, m.id, r.id, null, 'reminder', t_now, t_now);
      n := n + 1;
    end loop;
    update public.commitments set reminder_sent_at = t_now where id = r.id;
  end loop;

  -- One "Still not decided" about 48h before, to both, never to whoever just added it (FR5).
  for r in
    select c.id, c.space_id, c.created_by, c.created_at
      from public.commitments c join public.spaces s on s.id = c.space_id
     where c.deleted_at is null and c.done_at is null and c.owner_id is null and c.not_decided_nudged_at is null
       and ((c.date + coalesce(c.start_time, time '09:00')) at time zone s.timezone)
           between t_now and t_now + interval '48 hours'
       for update of c skip locked
  loop
    for m in
      select sm.id from public.space_members sm
       where sm.space_id = r.space_id and not (sm.id = r.created_by and r.created_at > t_now - interval '1 hour')
    loop
      insert into public.notification_outbox (space_id, recipient_id, commitment_id, actor_id, kind, deliver_after, created_at)
      values (r.space_id, m.id, r.id, null, 'not_decided', t_now, t_now);
      n := n + 1;
    end loop;
    update public.commitments set not_decided_nudged_at = t_now where id = r.id;
  end loop;
  return n;
end $$;

-- Due notices grouped by recipient, with the context plan.ts needs. Leases
-- them for 2 minutes so two worker runs never send the same notice.
create function public.claim_deliveries(p_limit integer default 500) returns json
language plpgsql security definer set search_path = '' as $$
declare
  t_now timestamptz := th_private.now();
  ids bigint[];
  out json;
begin
  select coalesce(array_agg(id), '{}') into ids from (
    select o.id from public.notification_outbox o
     where o.status = 'pending' and o.deliver_after <= t_now
     order by o.deliver_after, o.id
     limit p_limit
     for update skip locked) q;
  update public.notification_outbox
     set attempts = attempts + 1, deliver_after = t_now + interval '2 minutes'
   where id = any (ids);

  select coalesce(json_agg(rec), '[]') into out from (
    select json_build_object(
      'context', json_build_object(
        'memberId', rm.id,
        'partnerName', coalesce((select p.display_name from public.space_members p
                                  where p.space_id = rm.space_id and p.id <> rm.id order by p.created_at limit 1), 'Your partner'),
        'spaceName', sp.name,
        'now', json_build_object('date', to_char(t_now at time zone sp.timezone, 'YYYY-MM-DD'),
                                 'time', to_char(t_now at time zone sp.timezone, 'HH24:MI')),
        'nowIso', to_char(t_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'quietStart', to_char(st.quiet_start, 'HH24:MI'),
        'quietEnd', to_char(st.quiet_end, 'HH24:MI'),
        'hideTitles', st.hide_titles,
        'hasPushDevice', exists (select 1 from public.push_devices d where d.member_id = rm.id),
        'pushTokens', coalesce((select json_agg(d.token) from public.push_devices d where d.member_id = rm.id), '[]'),
        'emailUpdates', st.email_updates,
        'email', (select u.email from auth.users u where u.id = rm.user_id),
        'joined', rm.joined_at is not null and rm.user_id is not null,
        'sentTodayCount', (select count(*) from public.delivery_log l
                            where l.recipient_id = rm.id and l.counts_toward_cap and l.error is null
                              and (l.sent_at at time zone sp.timezone)::date = (t_now at time zone sp.timezone)::date),
        'capSummarySentToday', exists (select 1 from public.delivery_log l
                            where l.recipient_id = rm.id and l.is_cap_summary
                              and (l.sent_at at time zone sp.timezone)::date = (t_now at time zone sp.timezone)::date),
        'lastAssignmentSentAt', (select to_char(max(l.sent_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                            from public.delivery_log l
                            where l.recipient_id = rm.id and l.kind in ('assigned', 'batch') and l.error is null)
      ),
      'notices', (select json_agg(json_build_object(
          'id', o.id::text,
          'kind', o.kind,
          'actorName', a.display_name,
          'reason', o.reason,
          'createdAt', to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'commitment', case when c.id is null then null else json_build_object(
            'id', c.id, 'title', c.title, 'date', to_char(c.date, 'YYYY-MM-DD'),
            'startTime', to_char(c.start_time, 'HH24:MI'), 'ownerId', c.owner_id,
            'handoffPending', c.handoff_requested_at is not null, 'needsGotIt', c.needs_got_it,
            'gotIt', c.got_it_at is not null, 'deleted', c.deleted_at is not null) end
        ) order by o.created_at, o.id)
        from public.notification_outbox o
        left join public.space_members a on a.id = o.actor_id
        left join public.commitments c on c.id = o.commitment_id
        where o.id = any (ids) and o.recipient_id = rm.id)
    ) as rec
    from public.space_members rm
    join public.spaces sp on sp.id = rm.space_id
    cross join lateral th_private.ensure_settings(rm.id) st
    where rm.id in (select recipient_id from public.notification_outbox where id = any (ids))
  ) q;
  return out;
end $$;

-- p_outcomes: [{id, status: sent|held|capped|skipped|failed, retryAfter?, error?}]
-- p_sent:     [{recipientId, channel, kind, title, silent, countsTowardCap, isCapSummary, noticeIds, error?}]
create function public.record_deliveries(p_outcomes json, p_sent json) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t_now timestamptz := th_private.now();
  o json;
  s json;
begin
  for o in select * from json_array_elements(coalesce(p_outcomes, '[]')) loop
    if o->>'status' = 'held' then
      update public.notification_outbox
         set deliver_after = coalesce((o->>'retryAfter')::timestamptz, t_now + interval '5 minutes')
       where id = (o->>'id')::bigint and status = 'pending';
    elsif o->>'status' = 'failed' then
      -- Retry with backoff; give up after 5 attempts.
      update public.notification_outbox
         set status = case when attempts >= 5 then 'failed' else 'pending' end,
             deliver_after = t_now + (attempts * interval '1 minute'),
             last_error = o->>'error'
       where id = (o->>'id')::bigint and status = 'pending';
    else
      update public.notification_outbox
         set status = o->>'status', delivered_at = t_now
       where id = (o->>'id')::bigint and status = 'pending';
    end if;
  end loop;
  for s in select * from json_array_elements(coalesce(p_sent, '[]')) loop
    insert into public.delivery_log (recipient_id, channel, kind, title, silent, counts_toward_cap, is_cap_summary, notice_ids, error, sent_at)
    values ((s->>'recipientId')::uuid, s->>'channel', s->>'kind', s->>'title', coalesce((s->>'silent')::boolean, false),
            coalesce((s->>'countsTowardCap')::boolean, false), coalesce((s->>'isCapSummary')::boolean, false),
            coalesce((select array_agg(x::bigint) from json_array_elements_text(s->'noticeIds') x), '{}'),
            s->>'error', t_now);
  end loop;
end $$;

-- Expo says a token is no longer valid (DeviceNotRegistered).
create function public.forget_push_token(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_devices where token = p_token
$$;

-- ---------------------------------------------------------------------------
-- Grants

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.member_settings, public.push_devices, public.delivery_log from anon, authenticated;
    grant select on public.member_settings, public.push_devices to authenticated;
    revoke all on function th_private.my_member_id(), th_private.ensure_settings(uuid) from public, anon, authenticated;
    foreach fn in array array[
      'my_notification_settings()', 'set_notification_settings(boolean,text,time,time)',
      'record_push_prompt(text)', 'register_push_device(text,text)', 'unregister_push_device(text)'
    ] loop
      execute format('revoke all on function public.%s from public, anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
    end loop;
    foreach fn in array array[
      'enqueue_due_reminders()', 'claim_deliveries(integer)', 'record_deliveries(json,json)', 'forget_push_token(text)'
    ] loop
      execute format('revoke all on function public.%s from public, anon, authenticated', fn);
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute format('grant execute on function public.%s to service_role', fn);
      end if;
    end loop;
  end if;
end $$;

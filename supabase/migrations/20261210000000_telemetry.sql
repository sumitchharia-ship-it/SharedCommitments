-- Telemetry: measuring the closed beta against PRD v0.10's hypotheses
-- (H1-H12), success metrics, guardrails and North Star (section 8).
--
-- Two sources, one rule: IDs and metadata only, never content.
--
-- 1. What the server already knows. Every ownership change is a server
--    transition that appends to commitment_events, so ownership coverage,
--    Got it times, handoffs, Needs action resolution, coordination balance,
--    invites, notifications sent, forwarding and AI extraction are all
--    computed from the product's own tables. This migration only adds three
--    columns to that log so each row also records the state it left behind:
--    the owner, whether the owner is known to both (PRD: volunteered, or
--    assigned and acknowledged with Got it) and, for edits, which fields
--    changed (names only, never values).
--
-- 2. What only the phone knows (opening the app, which tab, the List / Week
--    switch, a tapped notification, a clash warning and what was chosen).
--    Events start once the person is in a space; sign-in drop-off is read
--    from auth.users (signed in, never made or joined a space). The app sends small batches to track_events(). The
--    server keeps an event only if its name is in analytics.event_catalog
--    and every property is on that event's allowlist and is a boolean, a
--    number or a short lowercase token (^[a-z0-9_]{1,32}$). Titles, notes,
--    places, names, reasons and email addresses can't pass that check, so
--    they can never be stored here, even by a bug in the app.
--    A person can turn this off in You > Usage data; the server then drops
--    their events too.
--
-- Everything lives in the "analytics" schema, which the app can't read.
-- Read it in Supabase > SQL Editor:  select * from analytics.scorecard;
-- All targets are the PRD's placeholders, to be reset after Phase 0.

create schema if not exists analytics;

-- ---------------------------------------------------------------------------
-- 1. The transition log records the state it leaves behind

alter table public.commitment_events
  add column owner_id uuid,
  add column covered boolean,
  add column fields text[];

-- Which fields an edit changed, set by the trigger below and read by log()
-- in the same transaction. Names only.
create function th_private.note_changed_fields() returns trigger
language plpgsql as $$
declare changed text[] := '{}';
begin
  if new.title is distinct from old.title then changed := array_append(changed, 'title'); end if;
  if new.date is distinct from old.date then changed := array_append(changed, 'date'); end if;
  if new.start_time is distinct from old.start_time then changed := array_append(changed, 'start_time'); end if;
  if new.end_time is distinct from old.end_time then changed := array_append(changed, 'end_time'); end if;
  if new.location is distinct from old.location then changed := array_append(changed, 'location'); end if;
  if new.note is distinct from old.note then changed := array_append(changed, 'note'); end if;
  perform set_config('th.changed_fields', array_to_string(changed, ','), true);
  return new;
end $$;

create trigger commitments_note_changed_fields before update on public.commitments
  for each row execute function th_private.note_changed_fields();

create or replace function th_private.log(c public.commitments, p_actor uuid, p_kind text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_fields text[];
begin
  if p_kind in ('edited', 'time_changed') then
    v_fields := string_to_array(nullif(current_setting('th.changed_fields', true), ''), ',');
  end if;
  insert into public.commitment_events (commitment_id, space_id, actor_id, kind, reason, created_at, owner_id, covered, fields)
  values (c.id, c.space_id, p_actor, p_kind, p_reason, th_private.now(), c.owner_id,
          c.owner_id is not null and (not c.needs_got_it or c.got_it_at is not null), v_fields);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Events from the app

create table analytics.event_catalog (
  name text primary key,
  props text[] not null default '{}',
  about text not null
);

insert into analytics.event_catalog (name, props, about) values
  ('app_open', '{push,cold}', 'App came to the foreground. push = notification permission now (granted|denied|undetermined|unsupported). H1, WAC, activation, retention, North Star, notification disable rate'),
  ('screen_viewed', '{screen,view,item_count}', 'A tab or screen was shown. screen = upcoming|needs_action|you|detail; view = list|week; item_count for needs_action. H1, H5'),
  ('upcoming_view_switched', '{view}', 'List / Week switch on Upcoming (FR1)'),
  ('commitment_added', '{entry_point,who,has_time,has_location,has_note,found_date,found_time,found_place,repeat}', 'Saved from the Add sheet. entry_point = add_tab|share_sheet; found_* = what the share sheet read (FR1)'),
  ('add_undo_used', '{}', 'Undo on "Added" (FR1)'),
  ('add_view_opened', '{}', 'View on "Added" (FR1)'),
  ('conflict_shown', '{source,against}', 'Clash warning shown (FR2, FR13). source = assign|timechange|handoff|got_it|accept|take|add_keep; against = synced|calendar_busy|own_calendar'),
  ('conflict_resolved', '{source,against,choice}', 'What the person chose on a clash warning. choice = othertime|self|assign_anyway|keep'),
  ('got_it_tapped', '{surface}', 'Got it. surface = inbox|detail|lock_screen (FR3)'),
  ('notification_opened', '{kind,action,latency_min}', 'A notification or one of its buttons was tapped (FR11). action = open|got_it|cant_do|take|give|accept|decline'),
  ('notification_action_failed', '{reason}', 'A notification button could not complete (stale|offline|clash|needs_check)'),
  ('invite_shared', '{channel}', 'Invite link or code shared (FR9). channel = link|code'),
  ('forwarding_address_copied', '{surface}', 'Forwarding address copied or shared (FR12)'),
  ('freebusy_check', '{moment,result,latency_ms}', 'Free/busy check (FR13). moment = assign|got_it|accept|time_change|take|add; result = free|busy|failed|not_connected'),
  ('calendar_connect_result', '{provider,result,surface}', 'Own calendar connect (FR13). result = connected|cancelled|failed|not_now');

create table analytics.app_events (
  id bigint generated always as identity primary key,
  space_id uuid references public.spaces (id) on delete cascade,
  member_id uuid not null references public.space_members (id) on delete cascade,
  name text not null references analytics.event_catalog (name),
  props jsonb not null default '{}'::jsonb,
  session_id text,
  platform text,
  app_version text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index on analytics.app_events (member_id, occurred_at);
create index on analytics.app_events (name, occurred_at);

-- Spaces to leave out of every number: your own test accounts, the team's phones.
create table analytics.excluded_spaces (
  space_id uuid primary key references public.spaces (id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);

-- Usage data switch (You > Usage data). On by default; the beta consent covers it.
alter table public.member_settings add column share_usage boolean not null default true;

create function public.usage_sharing() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select st.share_usage from public.member_settings st where st.member_id = th_private.my_member_id()), true)
$$;

create function public.set_usage_sharing(p_on boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := th_private.my_member_id();
begin
  if me is null or p_on is null then perform th_private.raise('not_found'); end if;
  perform th_private.ensure_settings(me);
  update public.member_settings set share_usage = p_on, updated_at = th_private.now() where member_id = me;
  return p_on;
end $$;

-- A property value is kept only if it is a boolean, a finite number or a short token.
create function th_private.safe_prop(v jsonb) returns boolean
language sql immutable as $$
  select case jsonb_typeof(v)
    when 'boolean' then true
    when 'number' then abs(v::text::numeric) < 1000000000
    when 'string' then (v #>> '{}') ~ '^[a-z0-9_]{1,32}$'
    else false end
$$;

-- p_events: [{"name": "app_open", "props": {...}, "at": "2026-12-08T09:00:00Z", "session": "k2f9", "platform": "ios", "app_version": "0.1.0"}]
-- Returns how many were kept. Unknown names and unsafe properties are dropped, never stored.
create function public.track_events(p_events json) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := th_private.my_member_id(); v_space uuid; ev json; cat analytics.event_catalog;
  clean jsonb; k text; v jsonb; at timestamptz; kept integer := 0;
begin
  if me is null or json_typeof(p_events) is distinct from 'array' then return 0; end if;
  if not public.usage_sharing() then return 0; end if;
  select space_id into v_space from public.space_members where id = me;
  for ev in select * from json_array_elements(p_events) limit 100 loop
    continue when json_typeof(ev) is distinct from 'object';
    select * into cat from analytics.event_catalog where name = ev->>'name';
    continue when not found;
    clean := '{}'::jsonb;
    if json_typeof(ev->'props') = 'object' then
      for k, v in select * from jsonb_each((ev->'props')::jsonb) loop
        if k = any (cat.props) and th_private.safe_prop(v) then clean := clean || jsonb_build_object(k, v); end if;
      end loop;
    end if;
    -- Phones keep events while offline; accept up to 7 days back, never the future.
    begin
      at := (ev->>'at')::timestamptz;
    exception when others then
      at := null;
    end;
    if at is null or at > th_private.now() + interval '5 minutes' or at < th_private.now() - interval '7 days' then
      at := th_private.now();
    end if;
    insert into analytics.app_events (space_id, member_id, name, props, session_id, platform, app_version, occurred_at, received_at)
    values (v_space, me, cat.name, clean,
            case when (ev->>'session') ~ '^[A-Za-z0-9_-]{1,40}$' then ev->>'session' end,
            case when ev->>'platform' in ('ios', 'android', 'web') then ev->>'platform' end,
            case when (ev->>'app_version') ~ '^[0-9A-Za-z.+-]{1,20}$' then ev->>'app_version' end,
            at, th_private.now());
    kept := kept + 1;
  end loop;
  return kept;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Building blocks (views). "now" is th_private.now(), so tests can pin it.

create function analytics.local_ts(p_date date, p_time time, p_tz text) returns timestamptz
language sql immutable as $$
  select (p_date + coalesce(p_time, time '00:00')) at time zone p_tz
$$;

-- Beta couples: real spaces, with both members' ids.
create view analytics.couples as
select s.id as space_id, s.timezone, s.created_at,
       a.id as first_member, b.id as second_member, b.joined_at as partner_joined_at
from public.spaces s
join lateral (select id from public.space_members where space_id = s.id order by created_at, id limit 1) a on true
left join lateral (select id, joined_at from public.space_members where space_id = s.id order by created_at, id offset 1 limit 1) b on true
where s.id not in (select space_id from analytics.excluded_spaces);

-- One row per person per local day they used TeamHome (opened it, or changed something).
create view analytics.active_days as
select distinct c.space_id, x.member_id, (x.at at time zone c.timezone)::date as day
from analytics.couples c
join (
  select space_id, member_id, occurred_at as at from analytics.app_events
  union all
  select space_id, actor_id, created_at from public.commitment_events
) x on x.space_id = c.space_id;

-- Days on which each person looked at Upcoming (H1: "open the view").
create view analytics.view_days as
select distinct c.space_id, e.member_id, (e.occurred_at at time zone c.timezone)::date as day
from analytics.couples c
join analytics.app_events e on e.space_id = c.space_id
where e.name = 'app_open' or (e.name = 'screen_viewed' and e.props->>'screen' = 'upcoming');

-- Each couple's beta week (week 1 = the first 7 days after the space was made).
create view analytics.couple_weeks as
select c.space_id, d.member_id, d.day,
       ((d.day - (c.created_at at time zone c.timezone)::date) / 7) + 1 as beta_week
from analytics.couples c
join analytics.active_days d on d.space_id = c.space_id;

-- Activated couples (PRD: both partners active within 7 days of the space being made).
create view analytics.activation as
select c.space_id, c.created_at,
       c.partner_joined_at is not null as partner_joined,
       (select count(distinct w.member_id) from analytics.couple_weeks w
         where w.space_id = c.space_id and w.beta_week = 1) = 2 as activated_7d,
       (select max(w.day) from analytics.couple_weeks w where w.space_id = c.space_id) as last_active_day
from analytics.couples c;

-- Every commitment whose time has passed, with what was true at that moment.
-- "Before their time" = the start time, or the start of the day for all-day items.
create view analytics.commitment_outcomes as
select cm.id as commitment_id, cm.space_id, cm.source, cm.created_by,
       analytics.local_ts(cm.date, cm.start_time, c.timezone) as due_at,
       cm.start_time is null as all_day,
       last_ev.owner_id as owner_at_due,
       coalesce(last_ev.covered, false) as covered_at_due,
       -- Assigned to the partner and still waiting for their Got it at its time (guardrail).
       (last_ev.owner_id is not null and not coalesce(last_ev.covered, false)) as no_got_it_at_due,
       exists (select 1 from public.commitment_events e where e.commitment_id = cm.id and e.kind = 'assigned') as ever_assigned,
       exists (select 1 from public.commitment_events e where e.commitment_id = cm.id and e.kind = 'cant_do_it') as ever_declined
from public.commitments cm
join analytics.couples c on c.space_id = cm.space_id
left join lateral (
  select e.owner_id, e.covered from public.commitment_events e
   where e.commitment_id = cm.id and e.covered is not null
     and e.created_at <= analytics.local_ts(cm.date, cm.start_time, c.timezone)
   order by e.created_at desc, e.id desc limit 1
) last_ev on true
where cm.deleted_at is null
  and analytics.local_ts(cm.date, cm.start_time, c.timezone) <= th_private.now();

-- Assignment -> Got it (H11, FR3). One row per assignment.
create view analytics.assignments as
select a.id as event_id, a.commitment_id, a.space_id, a.actor_id as assigner, a.owner_id as assignee, a.created_at as assigned_at,
       nx.kind as outcome, nx.created_at as outcome_at,
       case when nx.kind = 'got_it' then extract(epoch from nx.created_at - a.created_at) / 3600 end as hours_to_got_it
from public.commitment_events a
join analytics.couples c on c.space_id = a.space_id
left join lateral (
  select e.kind, e.created_at from public.commitment_events e
   where e.commitment_id = a.commitment_id and e.id > a.id
     and e.kind in ('got_it', 'cant_do_it', 'withdrawn', 'taken_back', 'handoff_accepted', 'deleted')
   order by e.id limit 1
) nx on true
where a.kind = 'assigned';

-- Handoffs (H4, FR4).
create view analytics.handoffs as
select h.id as event_id, h.commitment_id, h.space_id, h.created_at as requested_at,
       nx.kind as outcome, nx.created_at as resolved_at,
       analytics.local_ts(cm.date, cm.start_time, c.timezone) as due_at,
       (nx.created_at is not null and nx.created_at <= analytics.local_ts(cm.date, cm.start_time, c.timezone)) as resolved_before_due
from public.commitment_events h
join public.commitments cm on cm.id = h.commitment_id
join analytics.couples c on c.space_id = h.space_id
left join lateral (
  select e.kind, e.created_at from public.commitment_events e
   where e.commitment_id = h.commitment_id and e.id > h.id
     and e.kind in ('handoff_accepted', 'handoff_declined', 'handoff_cancelled', 'deleted', 'done')
   order by e.id limit 1
) nx on true
where h.kind = 'handoff_requested';

-- Needs action items and how long each took to clear (H5, FR5):
-- an item nobody owns until someone takes it, an assignment until Got it, a handoff until answered.
create view analytics.needs_action_items as
select 'not_decided' as item_type, e.commitment_id, e.space_id, e.created_at as opened_at,
       (select min(x.created_at) from public.commitment_events x
         where x.commitment_id = e.commitment_id and x.id > e.id and (x.owner_id is not null or x.kind in ('deleted', 'done'))) as resolved_at
from public.commitment_events e join analytics.couples c on c.space_id = e.space_id
where e.kind in ('created', 'cant_do_it', 'withdrawn') and e.owner_id is null
union all
select 'assignment', commitment_id, space_id, assigned_at, outcome_at from analytics.assignments
union all
select 'handoff', commitment_id, space_id, requested_at, resolved_at from analytics.handoffs;

-- Commitments read from forwarded emails, and what people changed (FR12, AI metrics).
create view analytics.ai_commitments as
select cm.id as commitment_id, cm.space_id, cm.created_at, cm.created_by,
       (case when cm.start_time is not null then 1 else 0 end + case when cm.end_time is not null then 1 else 0 end
        + case when cm.location is not null then 1 else 0 end + 2) as drafted_fields, -- title and date always
       coalesce((select count(distinct f) from public.commitment_events e, unnest(e.fields) f
                  where e.commitment_id = cm.id and e.kind in ('edited', 'time_changed') and f <> 'note'), 0) as edited_fields,
       exists (select 1 from public.commitment_events e
                where e.commitment_id = cm.id and e.kind in ('edited', 'time_changed') and 'date' = any (e.fields)) as date_corrected,
       exists (select 1 from public.commitment_events e
                where e.commitment_id = cm.id and e.kind in ('edited', 'time_changed')
                  and e.fields && array['date', 'start_time', 'end_time']) as date_or_time_corrected,
       exists (select 1 from public.commitment_events e
                where e.commitment_id = cm.id and e.kind = 'edited' and e.actor_id <> cm.created_by) as edited_by_partner,
       cm.deleted_at is not null as deleted,
       extract(epoch from cm.deleted_at - cm.created_at) / 3600 as hours_to_delete,
       not cm.ai_created as ai_label_cleared
from public.commitments cm
join analytics.couples c on c.space_id = cm.space_id
where cm.source = 'email_forward';

-- ---------------------------------------------------------------------------
-- 4. Weekly numbers

-- North Star, per calendar week (Monday start, couple's time zone): weekly covered couples.
create view analytics.weekly_covered_couples as
with wk as (
  select c.space_id, date_trunc('week', o.due_at at time zone c.timezone)::date as week_start,
         count(*) as commitments, count(*) filter (where o.covered_at_due) as covered
  from analytics.commitment_outcomes o join analytics.couples c on c.space_id = o.space_id
  group by 1, 2
), act as (
  select space_id, date_trunc('week', day)::date as week_start, count(distinct member_id) as active_members
  from analytics.active_days group by 1, 2
)
select wk.space_id, wk.week_start, wk.commitments, wk.covered,
       round(wk.covered::numeric / wk.commitments, 3) as covered_share,
       coalesce(act.active_members, 0) = 2 as both_active,
       (coalesce(act.active_members, 0) = 2 and wk.commitments >= 3 and wk.covered::numeric / wk.commitments >= 0.8) as covered_couple
from wk left join act using (space_id, week_start);

create view analytics.north_star as
select week_start, count(*) filter (where covered_couple) as weekly_covered_couples,
       count(*) filter (where both_active) as couples_both_active, count(*) as couples_with_commitments
from analytics.weekly_covered_couples
group by week_start order by week_start;

-- ---------------------------------------------------------------------------
-- 5. The scorecard: one row per PRD metric. "n" is how many couples or items it rests on.

create view analytics.scorecard as
with
act as (select * from analytics.activation),
activated as (select space_id, created_at from act where activated_7d),
h1 as ( -- both partners open the view on 3+ days in their week 4
  select c.space_id,
         (select count(*) from (
            select v.member_id from analytics.view_days v
             where v.space_id = c.space_id
               and v.day >= (c.created_at at time zone c.timezone)::date + 21
               and v.day <  (c.created_at at time zone c.timezone)::date + 28
             group by v.member_id having count(*) >= 3) q) = 2 as pass
  from analytics.couples c where c.created_at <= th_private.now() - interval '28 days'
),
wac as ( -- both partners open the app in week 4, among activated couples
  select a.space_id, (select count(distinct w.member_id) from analytics.couple_weeks w
                       where w.space_id = a.space_id and w.beta_week = 4) = 2 as pass
  from activated a where a.created_at <= th_private.now() - interval '28 days'
),
ret as ( -- both partners active in week 8
  select a.space_id, (select count(distinct w.member_id) from analytics.couple_weeks w
                       where w.space_id = a.space_id and w.beta_week = 8) = 2 as pass
  from activated a where a.created_at <= th_private.now() - interval '56 days'
),
bal as ( -- H8: the less-active partner's share of created, assigned and volunteered in the first 4 weeks
  select c.space_id, least(sum((e.actor_id = c.first_member)::int), sum((e.actor_id = c.second_member)::int))::numeric
                     / nullif(count(*), 0) as low_share
  from analytics.couples c
  join public.commitment_events e on e.space_id = c.space_id
  where e.kind in ('created', 'assigned', 'volunteered') and e.created_at < c.created_at + interval '28 days'
    and c.created_at <= th_private.now() - interval '28 days' and c.second_member is not null
  group by c.space_id
),
inv as (
  select i.*, i.used_at is not null and i.used_at <= i.created_at + interval '72 hours' as in_72h
  from public.invites i join analytics.couples c on c.space_id = i.space_id
  where i.created_at <= th_private.now() - interval '72 hours'
),
fwd as (
  select a.space_id, exists (
    select 1 from public.inbound_emails m join public.space_members sm on sm.id = m.member_id
     where sm.space_id = a.space_id and m.status = 'done' and m.received_at < a.created_at + interval '28 days') as pass
  from activated a where a.created_at <= th_private.now() - interval '28 days'
),
pushes as (
  select count(*) as sent from public.delivery_log d
  join public.space_members sm on sm.id = d.recipient_id join analytics.couples c on c.space_id = sm.space_id
  where d.channel = 'push' and d.error is null and d.kind = 'assigned' and d.sent_at <= th_private.now() - interval '24 hours'
),
opened as (
  select count(*) as n from analytics.app_events e join analytics.couples c on c.space_id = e.space_id
  where e.name = 'notification_opened' and e.props->>'kind' = 'assigned'
    and coalesce((e.props->>'latency_min')::numeric, 0) <= 1440
),
push_state as ( -- latest permission per person who ever granted it
  select distinct on (e.member_id) e.member_id, e.props->>'push' as state
  from analytics.app_events e join analytics.couples c on c.space_id = e.space_id
  where e.name = 'app_open' and e.props ? 'push'
    and exists (select 1 from analytics.app_events g where g.member_id = e.member_id and g.name = 'app_open' and g.props->>'push' = 'granted')
  order by e.member_id, e.occurred_at desc
),
ai as (select * from analytics.ai_commitments),
rows (sort, code, hypothesis, metric, value, target, n) as (
  select 10, 'north_star', 'North Star', 'Weekly covered couples, last full week',
         (select weekly_covered_couples::numeric from analytics.north_star
           where week_start = date_trunc('week', th_private.now())::date - 7), null::numeric,
         (select couples_with_commitments from analytics.north_star
           where week_start = date_trunc('week', th_private.now())::date - 7)
  union all select 20, 'partner_activation', 'H9', 'Both partners active within 7 days',
         avg(activated_7d::int) filter (where created_at <= th_private.now() - interval '7 days'), 0.70,
         count(*) filter (where created_at <= th_private.now() - interval '7 days') from act
  union all select 21, 'invite_acceptance', 'H9', 'Invites accepted within 72h', avg(in_72h::int), 0.60, count(*) from inv
  union all select 30, 'h1_both_view_3_days', 'H1', 'Both open the view 3+ days in week 4', avg(pass::int), 0.60, count(*) from h1
  union all select 31, 'weekly_active_couples', 'WAC', 'Activated couples with both active in week 4', avg(pass::int), 0.50, count(*) from wac
  union all select 32, 'retention_week_8', 'Retention', 'Activated couples with both active in week 8', avg(pass::int), 0.40, count(*) from ret
  union all select 40, 'ownership_coverage', 'H3', 'Commitments with a known owner before their time',
         avg(covered_at_due::int), 0.80, count(*) from analytics.commitment_outcomes
  union all select 41, 'no_got_it_at_due', 'H3 guardrail', 'Assigned items still without Got it at their time (lower is better)',
         avg(no_got_it_at_due::int) filter (where ever_assigned), 0.05, count(*) filter (where ever_assigned) from analytics.commitment_outcomes
  union all select 42, 'median_hours_to_got_it', 'H11', 'Median hours from assignment to Got it (lower is better)',
         percentile_cont(0.5) within group (order by hours_to_got_it)::numeric, 4, count(hours_to_got_it) from analytics.assignments
  union all select 43, 'decline_rate', 'H8 (internal)', 'Assignments answered with Can''t do it',
         avg((outcome = 'cant_do_it')::int) filter (where outcome is not null), null, count(outcome) from analytics.assignments
  union all select 50, 'handoff_resolution', 'H4', 'Handoffs resolved before their time',
         avg(resolved_before_due::int) filter (where due_at <= th_private.now() or resolved_at is not null), 0.90,
         count(*) filter (where due_at <= th_private.now() or resolved_at is not null) from analytics.handoffs
  union all select 60, 'needs_action_median_hours', 'H5', 'Median hours to clear a Needs action item (lower is better)',
         (percentile_cont(0.5) within group (order by extract(epoch from resolved_at - opened_at) / 3600))::numeric, 24,
         count(resolved_at) from analytics.needs_action_items
  union all select 70, 'coordination_balance', 'H8 (internal)', 'Couples whose less-active partner did 30%+ in weeks 1-4',
         avg((low_share >= 0.30)::int), 0.60, count(*) from bal
  union all select 80, 'notification_to_action', 'H11', 'Assignment pushes opened within 24h',
         (select n from opened)::numeric / nullif((select sent from pushes), 0), 0.70, (select sent from pushes)
  union all select 81, 'notification_disable_rate', 'H11 guardrail', 'People who turned notifications off after allowing them (lower is better)',
         avg((state = 'denied')::int), 0.10, count(*) from push_state
  union all select 90, 'forwarding_adoption', 'H12', 'Activated couples forwarding an email within 4 weeks', avg(pass::int), 0.20, count(*) from fwd
  union all select 91, 'ai_fields_kept', 'FR12 AI', 'AI-read fields kept without edits',
         1 - sum(edited_fields)::numeric / nullif(sum(drafted_fields), 0), 0.85, count(*) from ai
  union all select 92, 'ai_wrong_date', 'FR12 AI', 'AI-created items whose date was corrected (lower is better)',
         avg(date_corrected::int), 0.05, count(*) from ai
  union all select 93, 'ai_deleted', 'FR12 AI', 'AI-created items deleted (lower is better)', avg(deleted::int), 0.10, count(*) from ai
  union all select 100, 'calendar_connected', 'FR13', 'People with their own calendar connected',
         (select count(*) from public.calendar_connections cc join public.space_members sm on sm.id = cc.member_id
           join analytics.couples c on c.space_id = sm.space_id)::numeric
         / nullif((select count(*) from public.space_members sm join analytics.couples c on c.space_id = sm.space_id where sm.joined_at is not null), 0),
         0.40, (select count(*) from public.space_members sm join analytics.couples c on c.space_id = sm.space_id where sm.joined_at is not null)
)
select code, hypothesis, metric, round(value, 3) as value, target, n,
       case
         when value is null or coalesce(n, 0) < 5 then 'not enough data yet'
         when target is null then 'tracked'
         when code in ('no_got_it_at_due', 'median_hours_to_got_it', 'needs_action_median_hours',
                       'notification_disable_rate', 'ai_wrong_date', 'ai_deleted')
           then case when value <= target then 'meets placeholder target' else 'below placeholder target' end
         else case when value >= target then 'meets placeholder target' else 'below placeholder target' end
       end as status
from rows order by sort;

comment on view analytics.scorecard is
  'PRD v0.10 hypotheses and metrics. Targets are placeholders until the Phase 0 reset. Read: select * from analytics.scorecard;';

-- ---------------------------------------------------------------------------
-- 6. Who is doing what: one row per household, and Sumit's questions as plain answers.

-- One row per household. "Partner A" made the space; "partner B" was invited.
create view analytics.households as
with load as (
  select c.space_id,
         count(*) filter (where e.kind in ('created', 'assigned', 'volunteered') and e.actor_id = c.first_member) as a_actions,
         count(*) filter (where e.kind in ('created', 'assigned', 'volunteered') and e.actor_id = c.second_member) as b_actions,
         count(*) filter (where e.kind = 'assigned' and e.actor_id = c.first_member) as a_assigned,
         count(*) filter (where e.kind = 'assigned' and e.actor_id = c.second_member) as b_assigned
  from analytics.couples c join public.commitment_events e on e.space_id = c.space_id
  group by c.space_id
), owned as (
  select c.space_id,
         count(*) filter (where cm.owner_id = c.first_member) as a_owns,
         count(*) filter (where cm.owner_id = c.second_member) as b_owns,
         count(*) filter (where cm.owner_id is null) as nobody_owns
  from analytics.couples c join public.commitments cm on cm.space_id = c.space_id
  where cm.deleted_at is null
  group by c.space_id
), days as (
  select d.space_id,
         count(*) filter (where d.member_id = c.first_member and d.day > (th_private.now() at time zone c.timezone)::date - 28) as a_days_28,
         count(*) filter (where d.member_id = c.second_member and d.day > (th_private.now() at time zone c.timezone)::date - 28) as b_days_28,
         max(d.day) filter (where d.member_id = c.first_member) as a_last_day,
         max(d.day) filter (where d.member_id = c.second_member) as b_last_day
  from analytics.active_days d join analytics.couples c on c.space_id = d.space_id
  group by d.space_id
)
select c.space_id, c.created_at,
       case
         when c.partner_joined_at is null and exists (select 1 from analytics.app_events e
                where e.space_id = c.space_id and e.name = 'invite_shared') then '2. invite sent, partner not joined'
         when c.partner_joined_at is null then '1. space made, invite not sent'
         else '3. both joined'
       end as setup_stage,
       coalesce(dy.a_days_28, 0) as partner_a_days_active_last_28,
       coalesce(dy.b_days_28, 0) as partner_b_days_active_last_28,
       case
         when c.partner_joined_at is null then 'one person (partner not joined)'
         when coalesce(dy.b_days_28, 0) = 0 and coalesce(dy.a_days_28, 0) > 0
           or coalesce(dy.a_days_28, 0) = 0 and coalesce(dy.b_days_28, 0) > 0 then 'one person (partner inactive 28 days)'
         when coalesce(dy.a_days_28, 0) + coalesce(dy.b_days_28, 0) = 0 then 'inactive 28 days'
         else 'both partners'
       end as who_uses_it,
       coalesce(l.a_assigned, 0) + coalesce(l.b_assigned, 0) as assignments_made,
       -- Share of the load: who adds, assigns and volunteers (the planning)...
       round(l.a_actions::numeric / nullif(l.a_actions + l.b_actions, 0), 2) as partner_a_share_of_planning,
       round(l.b_actions::numeric / nullif(l.a_actions + l.b_actions, 0), 2) as partner_b_share_of_planning,
       -- ...and who owns the commitments (the doing).
       round(o.a_owns::numeric / nullif(o.a_owns + o.b_owns, 0), 2) as partner_a_share_of_owned,
       round(o.b_owns::numeric / nullif(o.a_owns + o.b_owns, 0), 2) as partner_b_share_of_owned,
       coalesce(o.nobody_owns, 0) as not_decided_now,
       (select count(*) from public.inbound_emails m join public.space_members sm on sm.id = m.member_id
         where sm.space_id = c.space_id and m.status = 'done') as emails_forwarded,
       (select string_agg(cc.provider, ', ' order by cc.provider) from public.calendar_connections cc
          join public.space_members sm on sm.id = cc.member_id where sm.space_id = c.space_id) as calendars_connected,
       dy.a_last_day as partner_a_last_active, dy.b_last_day as partner_b_last_active
from analytics.couples c
left join load l on l.space_id = c.space_id
left join owned o on o.space_id = c.space_id
left join days dy on dy.space_id = c.space_id;

comment on view analytics.households is 'One row per household: setup stage, who uses it, share of the load, forwarding, calendars.';

-- Plain answers to "who is doing what", for the SQL Editor:  select * from analytics.summary;
create view analytics.summary as
with h as (select * from analytics.households),
signed_in_no_space as (
  select count(*) as n from auth.users u where not exists (select 1 from public.space_members sm where sm.user_id = u.id)
),
people as (
  select sm.id from public.space_members sm join analytics.couples c on c.space_id = sm.space_id where sm.joined_at is not null
),
freq as (
  select d.space_id, d.member_id, count(*) as days
  from analytics.active_days d join analytics.couples c on c.space_id = d.space_id
  where d.day > (th_private.now() at time zone c.timezone)::date - 28
  group by 1, 2
),
both_rows as (select * from h where who_uses_it = 'both partners'),
rows (sort, question, answer, detail) as (
  select 10, '1. Setup: signed in but never made or joined a space', (select n from signed_in_no_space)::text, 'people'
  union all select 11, '1. Setup: space made, invite not sent', count(*)::text, 'households' from h where setup_stage like '1.%'
  union all select 12, '1. Setup: invite sent, partner never joined', count(*)::text, 'households' from h where setup_stage like '2.%'
  union all select 13, '1. Setup: both partners joined', count(*)::text, 'households' from h where setup_stage like '3.%'
  union all select 20, '2. Email forwarding: households that forwarded at least one email',
         count(*) filter (where emails_forwarded > 0)::text, 'of ' || count(*) || ' households' from h
  union all select 21, '2. Email forwarding: people forwarding in the last 28 days',
         (select count(distinct m.member_id) from public.inbound_emails m join people p on p.id = m.member_id
           where m.status = 'done' and m.received_at > th_private.now() - interval '28 days')::text,
         'of ' || (select count(*) from people) || ' people'
  union all select 30, '3. Calendar: people with their own calendar connected',
         (select count(*) from public.calendar_connections cc join people p on p.id = cc.member_id)::text,
         'of ' || (select count(*) from people) || ' people'
  union all select 31, '3. Calendar: by provider',
         coalesce((select string_agg(provider || ' ' || n, ', ') from (
           select cc.provider, count(*) as n from public.calendar_connections cc join people p on p.id = cc.member_id group by 1) q), 'none'),
         'people'
  union all select 40, '4. How often: average days a week each person uses TeamHome (last 4 weeks)',
         coalesce(round(avg(days) / 4.0, 1)::text, '0'), 'days per week, people active at least once' from freq
  union all select 41, '4. How often: households where both used it this week',
         (select count(*) from (select d.space_id from analytics.active_days d join analytics.couples c on c.space_id = d.space_id
            where d.day >= date_trunc('week', th_private.now() at time zone c.timezone)::date
            group by d.space_id having count(distinct d.member_id) = 2) q)::text, 'households'
  union all select 50, '5. One person using it (partner not joined)', count(*)::text,
         count(*) filter (where assignments_made > 0) || ' of them assigned to the partner anyway' from h
         where who_uses_it = 'one person (partner not joined)'
  union all select 51, '5. One person using it (partner inactive 28 days)', count(*)::text,
         count(*) filter (where assignments_made > 0) || ' of them still assigning to the partner' from h
         where who_uses_it = 'one person (partner inactive 28 days)'
  union all select 52, '5. Both partners using it (last 28 days)', count(*)::text, 'households' from h where who_uses_it = 'both partners'
  union all select 60, '6. Load: average share of planning done by the partner who plans more',
         coalesce(round(avg(greatest(partner_a_share_of_planning, partner_b_share_of_planning)) * 100)::text || '%', 'n/a'),
         '50% = even. Adding, assigning, volunteering. Couples where both use it' from both_rows
  union all select 61, '6. Load: average share of commitments owned by the partner who owns more',
         coalesce(round(avg(greatest(partner_a_share_of_owned, partner_b_share_of_owned)) * 100)::text || '%', 'n/a'),
         '50% = even. Couples where both use it' from both_rows
  union all select 62, '6. Load: couples where one partner does 70%+ of the planning',
         count(*) filter (where greatest(partner_a_share_of_planning, partner_b_share_of_planning) >= 0.7)::text,
         'of ' || count(*) || ' couples where both use it' from both_rows
)
select question, answer, detail from rows order by sort;

comment on view analytics.summary is 'Who is doing what, in plain answers. Per household: select * from analytics.households;';

-- ---------------------------------------------------------------------------
-- Grants: the app may only send events and read or flip its own switch.

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on schema analytics from public, anon, authenticated;
    revoke all on all tables in schema analytics from public, anon, authenticated;
    revoke all on function th_private.note_changed_fields(), th_private.safe_prop(jsonb) from public, anon, authenticated;
    foreach fn in array array['usage_sharing()', 'set_usage_sharing(boolean)', 'track_events(json)'] loop
      execute format('revoke all on function public.%s from public, anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
    end loop;
  end if;
end $$;

-- Screen-level usage: who uses which screens, and for how long.
--
-- The app (src/telemetry/screens.ts) records screen_time each time someone
-- leaves a screen: the screen's name and the seconds spent, nothing that was
-- on it. A stretch is capped at 10 minutes (capped = true), so a phone left
-- open doesn't count as hours. When the app goes to the background and comes
-- back, the rest of that stay is marked resumed, so it adds time but not a visit.
--
-- Read it in Supabase > SQL Editor:
--   select * from analytics.screen_summary;   -- each screen, everyone together
--   select * from analytics.screen_usage;     -- each person and screen

insert into analytics.event_catalog (name, props, about) values
  ('screen_time', '{screen,seconds,capped,resumed}',
   'Time on a screen, recorded when leaving it. screen = upcoming|needs_action|you|detail|add|edit|cant_do; seconds capped at 600');

update analytics.event_catalog
   set about = 'A screen was shown. screen = upcoming|needs_action|you|detail|add|edit|cant_do; view = list|week; item_count for needs_action. H1, H5'
 where name = 'screen_viewed';

-- Plain names for the screens, in the order they appear in the app.
create view analytics.screen_names (screen, screen_name, sort) as
values ('upcoming', 'Upcoming', 1), ('needs_action', 'Needs action', 2), ('you', 'You', 3),
       ('detail', 'Item details', 4), ('add', 'Add sheet', 5), ('edit', 'Edit sheet', 6), ('cant_do', 'Can''t do it sheet', 7);

create view analytics.screen_stays as
select e.space_id, e.member_id, e.props->>'screen' as screen,
       (e.props->>'seconds')::numeric as seconds,
       coalesce((e.props->>'resumed')::boolean, false) as resumed,
       coalesce((e.props->>'capped')::boolean, false) as capped,
       e.occurred_at
from analytics.app_events e
join analytics.couples c on c.space_id = e.space_id
where e.name = 'screen_time' and e.props ? 'screen' and e.props ? 'seconds';

-- One row per person and screen. Partner A made the space; partner B was invited.
create view analytics.screen_usage as
select s.space_id,
       case when s.member_id = c.first_member then 'A (made the space)' else 'B (invited)' end as partner,
       coalesce(n.screen_name, s.screen) as screen,
       count(*) filter (where not s.resumed) as visits,
       round(sum(s.seconds) / 60, 1) as total_minutes,
       round((percentile_cont(0.5) within group (order by s.seconds))::numeric, 1) as typical_seconds,
       round(sum(s.seconds) filter (where s.occurred_at > th_private.now() - interval '7 days') / 60, 1) as minutes_last_7_days,
       max(s.occurred_at) as last_visit
from analytics.screen_stays s
join analytics.couples c on c.space_id = s.space_id
left join analytics.screen_names n on n.screen = s.screen
group by s.space_id, partner, coalesce(n.screen_name, s.screen), coalesce(n.sort, 99)
order by s.space_id, partner, coalesce(n.sort, 99);

comment on view analytics.screen_usage is 'Visits and time per person and screen. typical_seconds is the median stay.';

-- One row per screen, everyone together.
create view analytics.screen_summary as
select coalesce(n.screen_name, s.screen) as screen,
       count(distinct s.member_id) as people,
       count(*) filter (where not s.resumed) as visits,
       round(sum(s.seconds) / 60, 1) as total_minutes,
       round((percentile_cont(0.5) within group (order by s.seconds))::numeric, 1) as typical_seconds,
       round(count(*) filter (where s.capped)::numeric / count(*), 3) as share_capped,
       round(sum(s.seconds) filter (where s.occurred_at > th_private.now() - interval '7 days') / 60, 1) as minutes_last_7_days
from analytics.screen_stays s
left join analytics.screen_names n on n.screen = s.screen
group by coalesce(n.screen_name, s.screen), coalesce(n.sort, 99)
order by coalesce(n.sort, 99);

comment on view analytics.screen_summary is 'Visits and time per screen across all beta couples. typical_seconds is the median stay.';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema analytics from public, anon, authenticated;
  end if;
end $$;

-- Learning from corrections to AI-created commitments (FR12a, Sumit, Dec 19 2026).
--
-- When either partner changes a field of a commitment the AI read from a
-- forwarded email, or deletes it, we keep one row per field in
-- ai_corrections: what the AI said, what it became, and the kind of mistake
-- ("date off by one week", "am/pm swapped", "place missing"...). The views
-- analytics.ai_correction_* turn these into the list of prompt fixes.
--
-- Privacy (Sumit's choice, Dec 19 2026: "keep everything"): the AI's value,
-- the corrected value and the email sentence are kept until the commitment
-- or the household is deleted (they are not part of the 30-day email purge).
-- Nothing is recorded for a person who turned off "Share usage data".

alter table public.commitments add column ai_original jsonb;
comment on column public.commitments.ai_original is
  'What the email reader first wrote (title, date, times, place), which fields it was unsure of, the reader/prompt version and the email sentence it came from.';

create table public.ai_corrections (
  id bigint generated always as identity primary key,
  commitment_id uuid not null references public.commitments (id) on delete cascade,
  space_id uuid not null references public.spaces (id) on delete cascade,
  field text not null check (field in ('title', 'date', 'start_time', 'end_time', 'location', 'deleted')),
  kind text not null,
  was_flagged boolean not null default false,
  by_forwarder boolean,
  reader text,
  prompt_version text,
  ai_value text,
  new_value text,
  sentence text,
  created_at timestamptz not null default th_private.now(),
  updated_at timestamptz not null default th_private.now(),
  unique (commitment_id, field)
);
create index on public.ai_corrections (created_at);
alter table public.ai_corrections enable row level security; -- no policies: the app never reads it

-- The kind of mistake, from the AI's value and the person's.
create function th_private.correction_kind(p_field text, p_ai text, p_new text) returns text
language plpgsql immutable as $$
declare a date; b date; d integer; m integer;
begin
  if p_field = 'title' then return 'title_changed'; end if;
  if p_field = 'location' then
    return case when p_ai is null then 'place_missing' when p_new is null then 'place_removed' else 'place_changed' end;
  end if;
  if p_field = 'date' then
    a := p_ai::date; b := p_new::date; d := abs(b - a);
    if d = 1 then return 'date_off_by_1_day'; end if;
    if d = 7 then return 'date_off_by_1_week'; end if;
    if extract(month from a) = extract(month from b) and extract(day from a) = extract(day from b) then return 'date_wrong_year'; end if;
    if extract(month from a) = extract(day from b) and extract(day from a) = extract(month from b) then return 'date_day_month_swapped'; end if;
    if extract(day from a) = extract(day from b) then return 'date_wrong_month'; end if;
    return 'date_other';
  end if;
  -- start_time / end_time
  if p_ai is null then return 'time_missing'; end if;
  if p_new is null then return 'time_removed'; end if;
  m := abs(extract(epoch from (p_new::time - p_ai::time))::integer / 60);
  if m = 720 then return 'time_am_pm'; end if;
  if m % 60 = 0 and m <= 660 then return 'time_off_by_whole_hours'; end if;
  if m <= 30 then return 'time_off_by_up_to_30_min'; end if;
  return 'time_other';
end $$;

create function th_private.record_ai_correction() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f text; a text; b text; o jsonb := old.ai_original; me uuid;
begin
  if coalesce(current_setting('th.ai_write', true), '') = 'on' then return new; end if;
  if not public.usage_sharing() then return new; end if;
  me := th_private.my_member_id();
  foreach f in array array['title', 'date', 'start_time', 'end_time', 'location'] loop
    a := o->>f;
    b := case f when 'title' then new.title when 'date' then new.date::text when 'start_time' then new.start_time::text
                when 'end_time' then new.end_time::text else new.location end;
    if b is not distinct from (case f when 'title' then old.title when 'date' then old.date::text
         when 'start_time' then old.start_time::text when 'end_time' then old.end_time::text else old.location end) then
      continue; -- this field didn't change in this update
    end if;
    if b is not distinct from a then
      delete from public.ai_corrections where commitment_id = new.id and field = f; -- put back as the AI had it
    else
      insert into public.ai_corrections as x (commitment_id, space_id, field, kind, was_flagged, by_forwarder, reader,
                                             prompt_version, ai_value, new_value, sentence)
      values (new.id, new.space_id, f, th_private.correction_kind(f, a, b), coalesce(o->'flagged' ? f, false),
              me = new.created_by, o->>'reader', o->>'prompt_version', a, b, o->>'source')
      on conflict (commitment_id, field) do update
        set kind = excluded.kind, new_value = excluded.new_value, updated_at = th_private.now();
    end if;
  end loop;
  if old.deleted_at is null and new.deleted_at is not null then
    insert into public.ai_corrections (commitment_id, space_id, field, kind, by_forwarder, reader, prompt_version, ai_value, sentence)
    values (new.id, new.space_id, 'deleted', 'deleted', me = new.created_by, o->>'reader', o->>'prompt_version', o->>'title', o->>'source')
    on conflict (commitment_id, field) do nothing;
  elsif old.deleted_at is not null and new.deleted_at is null then
    delete from public.ai_corrections where commitment_id = new.id and field = 'deleted';
  end if;
  return new;
end $$;

create trigger commitments_ai_corrections after update on public.commitments
  for each row when (old.ai_original is not null)
  execute function th_private.record_ai_correction();

-- Remember the reader's first answer for every new commitment from an email.
create or replace function public.create_commitments_from_email(p_inbound uuid, p_events json) returns json
language plpgsql security definer set search_path = '' as $$
declare
  e public.inbound_emails; m public.space_members; ev json; c public.commitments; who text;
  made uuid[] := '{}'; skipped integer := 0; flags jsonb; f text; first_flagged text;
begin
  select * into e from public.inbound_emails where id = p_inbound for update;
  if not found or e.status not in ('received') then perform th_private.raise('not_found'); end if;
  select * into m from public.space_members where id = e.member_id;
  -- Act as the forwarder for the rest of this transaction.
  perform set_config('request.jwt.claim.sub', m.user_id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', m.user_id)::text, true);

  for ev in select * from json_array_elements(coalesce(p_events, '[]'::json)) loop
    begin
      -- Same thing already in the space (same calendar UID, or same title on the same day).
      if exists (select 1 from public.commitments x
                  where x.space_id = m.space_id and x.deleted_at is null
                    and ((ev->>'uid' is not null and x.source_uid = ev->>'uid')
                         or (lower(x.title) = lower(btrim(ev->>'title')) and x.date = (ev->>'date')::date))) then
        skipped := skipped + 1;
        continue;
      end if;
      who := case ev->>'owner' when 'me' then 'me' when 'partner' then 'partner' else 'later' end;
      if who = 'partner' and th_private.partner_of(m.space_id, m.id) is null then who := 'later'; end if;
      c := public.create_commitment(
        m.space_id, left(btrim(ev->>'title'), 200), (ev->>'date')::date,
        nullif(ev->>'start_time', '')::time, nullif(ev->>'end_time', '')::time,
        left(nullif(btrim(ev->>'location'), ''), 300), left(nullif(btrim(ev->>'note'), ''), 2000),
        who, true);
      flags := '{}'::jsonb;
      if json_typeof(ev->'flags') = 'object' then
        for f in select * from json_object_keys(ev->'flags') loop
          if f in ('title', 'date', 'start_time', 'end_time', 'location') then
            flags := flags || jsonb_build_object(f, jsonb_build_object(
              'reason', left(ev->'flags'->f->>'reason', 60),
              'sentence', left(ev->'flags'->f->>'sentence', 400),
              'alternatives', coalesce((ev->'flags'->f->'alternatives')::jsonb, '[]'::jsonb),
              'expires_at', th_private.now() + interval '7 days'));
          end if;
        end loop;
      end if;
      perform set_config('th.ai_write', 'on', true);
      update public.commitments
         set source = 'email_forward', ai_created = true, ai_flags = flags, source_uid = ev->>'uid',
             ai_original = jsonb_build_object(
               'title', c.title, 'date', c.date, 'start_time', c.start_time, 'end_time', c.end_time,
               'location', c.location, 'flagged', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(flags) k),
               'reader', coalesce(left(ev->>'reader', 60), 'ai'), 'prompt_version', left(ev->>'prompt_version', 40),
               'source', left(nullif(btrim(ev->>'source'), ''), 400))
       where id = c.id;
      perform set_config('th.ai_write', '', true);
      -- The partner's notice says it came from a forwarded email.
      update public.notification_outbox set reason = 'from_email'
       where commitment_id = c.id and kind = 'assigned' and status = 'pending';
      if first_flagged is null and flags <> '{}'::jsonb then
        first_flagged := (select k from jsonb_object_keys(flags) k limit 1);
      end if;
      made := made || c.id;
    exception when others then
      -- past, invalid: skip this event, keep the rest
      skipped := skipped + 1;
    end;
  end loop;

  update public.inbound_emails
     set status = case when cardinality(made) > 0 then 'done' else 'no_event' end,
         events_created = cardinality(made), payload = null, handled_at = th_private.now()
   where id = e.id;
  if cardinality(made) > 0 then
    perform th_private.notify_self(m.id, made[1], 'email_added',
      cardinality(made)::text || coalesce(':' || first_flagged, ''));
  elsif skipped = 0 then
    perform th_private.notify_self(m.id, null, 'email_no_event', coalesce(e.subject, '(no subject)'));
  end if;
  return json_build_object('created', to_json(made), 'skipped', skipped);
end $$;

-- ---------------------------------------------------------------------------
-- Analysis (Supabase SQL Editor). Start with:
--   select * from analytics.ai_correction_summary;     what goes wrong most
--   select * from analytics.ai_prompt_versions;        did a prompt change help?
--   select * from analytics.ai_correction_examples;    each correction, newest first

create view analytics.ai_correction_summary as
with made as (
  select coalesce(c.ai_original->>'reader', 'ai') as reader, c.ai_original->>'prompt_version' as prompt_version, count(*) as items
  from public.commitments c join analytics.couples k on k.space_id = c.space_id
  where c.ai_original is not null group by 1, 2
)
select x.field, x.kind, coalesce(x.reader, 'ai') as reader, x.prompt_version,
       count(*) as corrections,
       count(*) filter (where x.was_flagged) as were_marked_check_it,
       count(*) filter (where not x.was_flagged) as silent_mistakes,
       round(100.0 * count(*) / nullif(max(m.items), 0), 1) as pct_of_items
from public.ai_corrections x
join analytics.couples k on k.space_id = x.space_id
left join made m on m.reader = coalesce(x.reader, 'ai') and m.prompt_version is not distinct from x.prompt_version
group by 1, 2, 3, 4
order by corrections desc;
comment on view analytics.ai_correction_summary is 'Corrections to AI-created commitments by kind of mistake (FR12a). Biggest first.';

create view analytics.ai_prompt_versions as
select coalesce(c.ai_original->>'reader', 'ai') as reader, c.ai_original->>'prompt_version' as prompt_version,
       min(c.created_at)::date as first_used, count(*) as items,
       round(100.0 * count(*) filter (where exists (select 1 from public.ai_corrections x where x.commitment_id = c.id)) / count(*), 1) as pct_items_corrected,
       round(100.0 * count(*) filter (where exists (select 1 from public.ai_corrections x where x.commitment_id = c.id and x.field = 'date')) / count(*), 1) as pct_wrong_date,
       round(100.0 * count(*) filter (where exists (select 1 from public.ai_corrections x where x.commitment_id = c.id and x.field = 'deleted')) / count(*), 1) as pct_deleted,
       round(100.0 * (select count(*) from public.ai_corrections x join public.commitments y on y.id = x.commitment_id
                       where x.field <> 'deleted' and y.ai_original->>'prompt_version' is not distinct from c.ai_original->>'prompt_version'
                         and coalesce(y.ai_original->>'reader', 'ai') = coalesce(c.ai_original->>'reader', 'ai'))
             / (5.0 * count(*)), 1) as pct_fields_corrected
from public.commitments c join analytics.couples k on k.space_id = c.space_id
where c.ai_original is not null
group by 1, 2
order by first_used desc;
comment on view analytics.ai_prompt_versions is 'AI-created commitments per reader and prompt version, and how often people fixed them (FR12a).';

create view analytics.ai_correction_examples as
select x.created_at::date as day, x.field, x.kind, x.was_flagged, x.ai_value, x.new_value, x.sentence,
       x.reader, x.prompt_version
from public.ai_corrections x join analytics.couples k on k.space_id = x.space_id
order by x.created_at desc;
comment on view analytics.ai_correction_examples is
  'Every correction with its values and the email sentence (FR12a). Family data: rewrite with made-up details before using in evals or prompts.';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.ai_corrections from public, anon, authenticated;
    revoke all on all tables in schema analytics from public, anon, authenticated;
    revoke all on function th_private.record_ai_correction(), th_private.correction_kind(text, text, text) from public, anon, authenticated;
  end if;
end $$;

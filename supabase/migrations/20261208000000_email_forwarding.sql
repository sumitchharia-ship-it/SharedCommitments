-- Email forwarding with AI extraction (PRD v0.10 FR12, P0).
--
-- Each person gets a private forwarding address. Mail to it from one of their
-- own addresses is read (calendar invite first, AI otherwise) by the
-- inbound-email Edge Function, which calls create_commitments_from_email().
-- Commitments it creates carry an "Added by AI from email" label until either
-- partner edits them, and fields the AI was unsure of must be checked before
-- Got it goes through.
--
-- Senders: the account's own email is always accepted. Mail from another
-- address is held, and the person is asked in the app whether that address is
-- theirs; yes adds it and processes the held email. (The PRD asks for a link
-- sent to the new address; asking in the app needs no outgoing mail and the
-- owner of the forwarding address is the only one who can answer.)
--
-- Privacy: the raw email is kept only while it is waiting (held for a sender
-- check or being read) and is deleted once handled, and after 7 days at the
-- latest. Of an unsure field only the source sentence is kept, until it is
-- checked and for 7 days at most.

-- ---------------------------------------------------------------------------
-- Tables

create table public.forwarding_addresses (
  token text primary key,               -- the random part of priya-7k2fq9@in.teamhome.app
  member_id uuid not null references public.space_members (id) on delete cascade,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create unique index forwarding_one_active on public.forwarding_addresses (member_id) where disabled_at is null;

create table public.member_senders (
  member_id uuid not null references public.space_members (id) on delete cascade,
  email text not null check (email = lower(email)),
  verified_at timestamptz not null default now(),
  primary key (member_id, email)
);

create table public.inbound_emails (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.space_members (id) on delete cascade,
  from_email text not null,
  subject text,
  status text not null check (status in ('received', 'held_sender', 'done', 'no_event', 'rejected', 'failed', 'gmail_code')),
  reason text,
  events_created integer not null default 0,
  -- The email itself, only while it waits (held_sender, received). Cleared when handled.
  payload jsonb,
  received_at timestamptz not null default now(),
  handled_at timestamptz,
  -- Being read until then (the reader died if it passes); a few tries at most.
  claimed_until timestamptz,
  attempts integer not null default 0
);
create index on public.inbound_emails (member_id, received_at);

alter table public.commitments
  add column source text not null default 'app' check (source in ('app', 'share_sheet', 'email_forward')),
  add column ai_created boolean not null default false,
  -- {"start_time": {"reason": "...", "sentence": "...", "alternatives": ["08:30"], "expires_at": "..."}}
  add column ai_flags jsonb not null default '{}'::jsonb,
  add column source_uid text; -- iCalendar UID, for de-duplication

-- New notice kinds for the forwarder.
--   email_added         reason = number of commitments, commitment_id = the first one
--   email_no_event      reason = the email's subject
--   email_sender_check  reason = the unknown sender's address
--   email_rejected      reason = why (too_large | rate_limited)

-- ---------------------------------------------------------------------------
-- Helpers

create function th_private.new_forwarding_token() returns text
language plpgsql volatile as $$
declare alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789'; v text;
begin
  loop
    v := '';
    for i in 1..8 loop
      v := v || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.forwarding_addresses where token = v);
  end loop;
  return v;
end $$;

-- A notice to the forwarder about their own email (no actor).
create function th_private.notify_self(p_member uuid, p_commitment uuid, p_kind text, p_reason text)
returns void language sql security definer set search_path = '' as $$
  insert into public.notification_outbox (space_id, recipient_id, commitment_id, actor_id, kind, reason, deliver_after, created_at)
  select m.space_id, m.id, p_commitment, null, p_kind, left(p_reason, 280), th_private.now(), th_private.now()
    from public.space_members m where m.id = p_member
$$;

-- Editing an AI-created commitment (by either partner) clears its label, and
-- changing an unsure field clears that field's flag. Got it waits for the
-- unsure fields to be checked. Writes by the email reader set th.ai_write.
create function th_private.ai_guard() returns trigger
language plpgsql as $$
declare f text; changed text[] := '{}';
begin
  if coalesce(current_setting('th.ai_write', true), '') = 'on' then return new; end if;
  if new.title is distinct from old.title then changed := array_append(changed, 'title'); end if;
  if new.date is distinct from old.date then changed := array_append(changed, 'date'); end if;
  if new.start_time is distinct from old.start_time then changed := array_append(changed, 'start_time'); end if;
  if new.end_time is distinct from old.end_time then changed := array_append(changed, 'end_time'); end if;
  if new.location is distinct from old.location then changed := array_append(changed, 'location'); end if;
  if new.note is distinct from old.note then changed := array_append(changed, 'note'); end if;
  if cardinality(changed) > 0 then
    new.ai_created := false;
    foreach f in array changed loop
      new.ai_flags := new.ai_flags - f;
    end loop;
  end if;
  if old.got_it_at is null and new.got_it_at is not null and new.ai_flags <> '{}'::jsonb then
    perform th_private.raise('needs_check', (select string_agg(k, ',') from jsonb_object_keys(new.ai_flags) k));
  end if;
  return new;
end $$;

create trigger commitments_ai_guard before update on public.commitments
  for each row when (old.ai_created or old.ai_flags <> '{}'::jsonb)
  execute function th_private.ai_guard();

-- ---------------------------------------------------------------------------
-- App: the person's forwarding address and senders

create function public.my_forwarding() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid; tok text; acct text;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  select token into tok from public.forwarding_addresses where member_id = me and disabled_at is null;
  if tok is null then
    tok := th_private.new_forwarding_token();
    insert into public.forwarding_addresses (token, member_id, created_at) values (tok, me, th_private.now());
  end if;
  select lower(email) into acct from auth.users where id = auth.uid();
  return json_build_object(
    'token', tok,
    'name', (select lower(regexp_replace(display_name, '[^A-Za-z0-9]+', '', 'g')) from public.space_members where id = me),
    'account_email', acct,
    'senders', coalesce((select json_agg(s.email order by s.verified_at) from public.member_senders s where s.member_id = me), '[]'::json),
    'pending_senders', coalesce((
      select json_agg(json_build_object('id', e.id, 'from', e.from_email, 'subject', e.subject, 'received_at', e.received_at)
                      order by e.received_at)
        from public.inbound_emails e where e.member_id = me and e.status = 'held_sender'), '[]'::json),
    -- Gmail's "confirm forwarding" code, shown on the setup screen for a day.
    'gmail_code', (select e.reason from public.inbound_emails e
                    where e.member_id = me and e.status = 'gmail_code' and e.received_at > th_private.now() - interval '1 day'
                    order by e.received_at desc limit 1),
    -- The last few emails and what happened to them (in-app only; TeamHome never replies by email).
    'recent', coalesce((select json_agg(json_build_object('subject', r.subject, 'status', r.status, 'reason', r.reason,
                                                          'events', r.events_created, 'received_at', r.received_at)
                                        order by r.received_at desc)
                          from (select * from public.inbound_emails e where e.member_id = me
                                   and e.status in ('done', 'no_event', 'rejected', 'failed')
                                 order by e.received_at desc limit 5) r), '[]'::json)
  );
end $$;

-- A new address; the old one stops working at once.
create function public.regenerate_forwarding_address() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid; tok text;
begin
  me := th_private.my_member_id();
  if me is null then perform th_private.raise('not_found'); end if;
  update public.forwarding_addresses set disabled_at = th_private.now() where member_id = me and disabled_at is null;
  tok := th_private.new_forwarding_token();
  insert into public.forwarding_addresses (token, member_id, created_at) values (tok, me, th_private.now());
  return tok;
end $$;

create function public.remove_sender(p_email text) returns void
language sql security definer set search_path = '' as $$
  delete from public.member_senders where member_id = th_private.my_member_id() and email = lower(btrim(p_email))
$$;

-- "Is this your address?" Yes: the address is added and its held emails are
-- released for reading (status back to received). No: they are deleted.
create function public.answer_sender_check(p_inbound uuid, p_mine boolean) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid; e public.inbound_emails; released json;
begin
  me := th_private.my_member_id();
  select * into e from public.inbound_emails where id = p_inbound and member_id = me and status = 'held_sender';
  if not found then perform th_private.raise('not_found'); end if;
  if p_mine then
    insert into public.member_senders (member_id, email, verified_at) values (me, e.from_email, th_private.now())
      on conflict do nothing;
    with r as (
      update public.inbound_emails set status = 'received', reason = null, claimed_until = null
       where member_id = me and from_email = e.from_email and status = 'held_sender'
       returning id)
    select coalesce(json_agg(id), '[]'::json) into released from r;
  else
    update public.inbound_emails set status = 'rejected', reason = 'not_my_address', payload = null, handled_at = th_private.now()
     where member_id = me and from_email = e.from_email and status = 'held_sender';
    released := '[]'::json;
  end if;
  update public.notification_outbox set status = 'skipped'
   where recipient_id = me and kind = 'email_sender_check' and reason = e.from_email and status = 'pending';
  return json_build_object('released', released);
end $$;

-- "Looks right" (p_value null) or a corrected / alternative value for an
-- unsure field. Clears the flag; a new value also clears the AI label.
create function public.check_ai_field(p_id uuid, p_version integer, p_field text, p_value text default null)
returns public.commitments
language plpgsql security definer set search_path = '' as $$
declare r record; c public.commitments;
begin
  select * into r from th_private.lock(p_id, p_version);
  c := r.c;
  if not (c.ai_flags ? p_field) then perform th_private.raise('not_allowed'); end if;
  if p_value is null then
    perform set_config('th.ai_write', 'on', true);
    update public.commitments set ai_flags = ai_flags - p_field, version = version + 1, updated_at = th_private.now()
     where id = p_id returning * into c;
    perform set_config('th.ai_write', '', true);
    perform th_private.log(c, r.me, 'ai_checked');
    return c;
  end if;
  -- A different value goes through the normal edit, with its clash, past and notice rules.
  return public.update_commitment(
    p_id, p_version,
    case when p_field = 'title' then p_value else c.title end,
    case when p_field = 'date' then p_value::date else c.date end,
    case when p_field = 'start_time' then p_value::time else c.start_time end,
    case when p_field = 'end_time' then nullif(p_value, '')::time else c.end_time end,
    case when p_field = 'location' then p_value else c.location end,
    c.note);
end $$;

-- ---------------------------------------------------------------------------
-- Service role: called by the inbound-email Edge Function

-- What the reader needs to know about the forwarder.
create function th_private.inbound_context(p_member uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'member_id', m.id,
    'space_id', s.id,
    'my_name', m.display_name,
    'partner_name', (select p.display_name from public.space_members p where p.space_id = m.space_id and p.id <> m.id limit 1),
    'timezone', s.timezone,
    'today', to_char(th_private.local_now(s.id), 'YYYY-MM-DD'),
    'now_time', to_char(th_private.local_now(s.id), 'HH24:MI'))
  from public.space_members m join public.spaces s on s.id = m.space_id
  where m.id = p_member
$$;

-- Who an email to <name>-<token>@… is for, and whether to read it now.
create function public.inbound_lookup(p_token text, p_from text) returns json
language plpgsql security definer set search_path = '' as $$
declare a public.forwarding_addresses; m public.space_members; acct text;
        v_from text := lower(btrim(p_from)); today_count integer;
begin
  select * into a from public.forwarding_addresses where token = lower(btrim(p_token)) and disabled_at is null;
  if not found then return json_build_object('found', false); end if;
  select * into m from public.space_members where id = a.member_id;
  select lower(email) into acct from auth.users where id = m.user_id;
  select count(*) into today_count from public.inbound_emails
   where member_id = m.id and received_at > th_private.now() - interval '1 day';
  return (th_private.inbound_context(m.id) || jsonb_build_object(
    'found', true,
    'sender_ok', v_from = acct or exists (select 1 from public.member_senders where member_id = m.id and email = v_from),
    'over_daily_limit', today_count >= 50))::json;
end $$;

-- Record an email. status: received (read it now), held_sender, rejected,
-- gmail_code (reason = Gmail's forwarding confirmation code).
create function public.inbound_record(
  p_member uuid, p_from text, p_subject text, p_status text, p_reason text default null, p_payload jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.inbound_emails (member_id, from_email, subject, status, reason, payload, received_at, handled_at,
                                     claimed_until, attempts)
  values (p_member, lower(btrim(p_from)), left(p_subject, 300), p_status, p_reason,
          case when p_status in ('received', 'held_sender') then p_payload end,
          th_private.now(), case when p_status in ('rejected', 'gmail_code') then th_private.now() end,
          -- read straight away by the caller
          case when p_status = 'received' then th_private.now() + interval '5 minutes' end,
          case when p_status = 'received' then 1 else 0 end)
  returning id into v_id;
  if p_status = 'held_sender'
     and not exists (select 1 from public.notification_outbox
                      where recipient_id = p_member and kind = 'email_sender_check' and reason = lower(btrim(p_from))
                        and status = 'pending') then
    perform th_private.notify_self(p_member, null, 'email_sender_check', lower(btrim(p_from)));
  elsif p_status = 'rejected' and p_reason in ('too_large', 'rate_limited') then
    perform th_private.notify_self(p_member, null, 'email_rejected', p_reason);
  end if;
  return v_id;
end $$;

-- Emails waiting to be read: released by a "Yes, that's me", or left over
-- when a reader stopped part way. Claimed for 5 minutes; 3 tries at most.
create function public.inbound_take_released(p_limit integer default 20) returns json
language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; out json;
begin
  update public.inbound_emails set status = 'failed', reason = 'gave_up', payload = null, handled_at = th_private.now()
   where status = 'received' and attempts >= 3 and (claimed_until is null or claimed_until < th_private.now());
  select coalesce(array_agg(id), '{}') into ids from (
    select id from public.inbound_emails
     where status = 'received' and payload is not null and (claimed_until is null or claimed_until < th_private.now())
     order by received_at limit p_limit for update skip locked) q;
  update public.inbound_emails set claimed_until = th_private.now() + interval '5 minutes', attempts = attempts + 1
   where id = any (ids);
  select coalesce(json_agg(json_build_object('id', e.id, 'payload', e.payload,
                                             'context', th_private.inbound_context(e.member_id))
                           order by e.received_at), '[]'::json)
    into out from public.inbound_emails e where e.id = any (ids);
  return out;
end $$;

-- The commitments read from one email. p_events: [{
--   title, date, start_time, end_time, location, note, owner ("me"|"partner"|null),
--   flags: {field: {reason, sentence, alternatives}}, uid }]
-- Created as the forwarder, through create_commitment, so the partner is told
-- as for any assignment. Past events and duplicates are skipped.
create function public.create_commitments_from_email(p_inbound uuid, p_events json) returns json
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
         set source = 'email_forward', ai_created = true, ai_flags = flags, source_uid = ev->>'uid'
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

-- Reading failed (AI down, unreadable): the person is told, nothing created.
create function public.inbound_failed(p_inbound uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.inbound_emails;
begin
  update public.inbound_emails set status = 'failed', reason = left(p_reason, 200), payload = null, handled_at = th_private.now()
   where id = p_inbound returning * into e;
  if found then perform th_private.notify_self(e.member_id, null, 'email_no_event', coalesce(e.subject, '(no subject)')); end if;
end $$;

-- Daily tidy-up (called by the delivery worker): email held over 7 days and
-- source sentences of unsure fields past 7 days are deleted.
create function public.purge_email_data() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.inbound_emails set payload = null,
         status = case when status in ('held_sender', 'received') then 'rejected' else status end,
         reason = case when status in ('held_sender', 'received') then 'expired' else reason end,
         handled_at = coalesce(handled_at, th_private.now())
   where payload is not null and received_at < th_private.now() - interval '7 days';
  get diagnostics n = row_count;
  perform set_config('th.ai_write', 'on', true);
  update public.commitments c
     set ai_flags = (select coalesce(jsonb_object_agg(k, case when (v->>'expires_at')::timestamptz < th_private.now()
                                                              then v - 'sentence' else v end), '{}'::jsonb)
                       from jsonb_each(c.ai_flags) as x(k, v))
   where c.ai_flags <> '{}'::jsonb
     and exists (select 1 from jsonb_each(c.ai_flags) as y(k, v)
                  where v ? 'sentence' and (v->>'expires_at')::timestamptz < th_private.now());
  perform set_config('th.ai_write', '', true);
  return n;
end $$;

-- The delivery worker also needs to know whether an assignment has an unsure
-- field, so its push opens the check instead of offering a silent Got it.
create or replace function public.claim_deliveries(p_limit integer default 500) returns json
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
            'gotIt', c.got_it_at is not null, 'deleted', c.deleted_at is not null,
            'needsCheck', c.ai_flags <> '{}'::jsonb) end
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

-- ---------------------------------------------------------------------------
-- Grants

do $$
declare fn text;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.forwarding_addresses, public.member_senders, public.inbound_emails from anon, authenticated;
    revoke all on function th_private.new_forwarding_token(), th_private.notify_self(uuid, uuid, text, text),
      th_private.ai_guard(), th_private.inbound_context(uuid) from public, anon, authenticated;
    foreach fn in array array[
      'my_forwarding()', 'regenerate_forwarding_address()', 'remove_sender(text)',
      'answer_sender_check(uuid,boolean)', 'check_ai_field(uuid,integer,text,text)'
    ] loop
      execute format('revoke all on function public.%s from public, anon', fn);
      execute format('grant execute on function public.%s to authenticated', fn);
    end loop;
    foreach fn in array array[
      'inbound_lookup(text,text)', 'inbound_record(uuid,text,text,text,text,jsonb)', 'inbound_take_released(integer)',
      'create_commitments_from_email(uuid,json)', 'inbound_failed(uuid,text)', 'purge_email_data()'
    ] loop
      execute format('revoke all on function public.%s from public, anon, authenticated', fn);
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute format('grant execute on function public.%s to service_role', fn);
      end if;
    end loop;
  end if;
end $$;

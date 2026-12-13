-- Delete account (App Store guideline 5.1.1(v)): You > Delete account.
--
-- The delete-account Edge Function first revokes what lives outside our
-- database (the Google Calendar token and TeamHome calendar, Sign in with
-- Apple), then calls delete_account_data() below with the service role, then
-- deletes the person from auth.users.
--
-- What happens to the space:
-- - Nobody else ever joined: the whole space is deleted.
-- - The partner stays: the shared list stays theirs. The leaver's slot becomes
--   an empty partner slot again (left_at set), so the partner can invite them
--   back or someone new. The leaver's name stays on past history lines.
--   * Upcoming items the leaver had become Not decided, so they show up in the
--     partner's Needs action. Their handoff requests are cleared.
--   * The partner's own handoff requests to the leaver are cleared (no one can
--     answer them); the item stays the partner's.
--   * Items the leaver added stay: they are the household's.
--   * Past and done items are left as they were (history).
--   * The partner is told once ('partner_left'), by push and by email.
-- - Everything personal to the leaver is deleted: notification settings,
--   phones, delivery log, notices to them, forwarding address and senders,
--   forwarded emails, calendar connection, busy times and links, and their
--   usage data (analytics.app_events). One anonymous row is kept in
--   analytics.account_deletions so the numbers can count leavers.

alter table public.space_members add column left_at timestamptz;

-- Joining a slot (again) clears "deleted their account".
create function th_private.clear_left_on_join() returns trigger
language plpgsql as $$
begin
  if new.user_id is not null then new.left_at := null; end if;
  return new;
end $$;
create trigger space_members_clear_left before update of user_id on public.space_members
  for each row execute function th_private.clear_left_on_join();

-- No person in it: just when, whether a partner stayed, and how long they used TeamHome.
create table analytics.account_deletions (
  id bigint generated always as identity primary key,
  space_id uuid,                     -- no foreign key: the space may be gone
  partner_stayed boolean not null,
  days_in_space integer,
  items_released integer not null default 0,
  deleted_at timestamptz not null default now()
);

-- p_user: the auth user being deleted. Safe to call again (returns found = false).
create function public.delete_account_data(p_user uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members;
  partner public.space_members;
  t_now timestamptz := th_private.now();
  released integer := 0;
  c public.commitments;
begin
  select * into m from public.space_members where user_id = p_user for update;
  if not found then
    return json_build_object('found', false);
  end if;
  select * into partner from public.space_members
   where space_id = m.space_id and id <> m.id and user_id is not null
   order by created_at limit 1;

  -- Personal data, whichever way the space goes.
  delete from analytics.app_events where member_id = m.id;
  delete from public.notification_outbox where recipient_id = m.id;
  delete from public.delivery_log where recipient_id = m.id;
  delete from public.push_devices where member_id = m.id;
  delete from public.member_settings where member_id = m.id;
  delete from public.forwarding_addresses where member_id = m.id;
  delete from public.member_senders where member_id = m.id;
  delete from public.inbound_emails where member_id = m.id;
  delete from public.calendar_links where member_id = m.id;
  delete from public.calendar_busy where member_id = m.id;
  delete from public.calendar_oauth_states where member_id = m.id;
  delete from public.calendar_connections where member_id = m.id;

  if partner.id is null then
    insert into analytics.account_deletions (space_id, partner_stayed, days_in_space, deleted_at)
    values (m.space_id, false, (t_now::date - coalesce(m.joined_at, m.created_at)::date), t_now);
    delete from public.spaces where id = m.space_id; -- cascades to everything in it
    return json_build_object('found', true, 'space_deleted', true, 'items_released', 0);
  end if;

  -- Their upcoming items: Not decided, so the partner sees them in Needs action.
  for c in
    select * from public.commitments x
     where x.space_id = m.space_id and x.owner_id = m.id
       and x.deleted_at is null and x.done_at is null
       and not th_private.is_past(x.date, x.start_time, x.end_time, th_private.local_now(x.space_id))
     for update
  loop
    update public.commitments
       set owner_id = null, assigned_by = null, assigned_at = null, needs_got_it = false, got_it_at = null,
           handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = t_now
     where id = c.id returning * into c;
    perform th_private.log(c, m.id, 'account_deleted');
    released := released + 1;
  end loop;

  -- The partner's handoff requests to them: nobody can answer, so cancel them.
  for c in
    select * from public.commitments x
     where x.space_id = m.space_id and x.owner_id = partner.id and x.handoff_requested_at is not null
     for update
  loop
    update public.commitments
       set handoff_requested_at = null, handoff_reason = null, version = version + 1, updated_at = t_now
     where id = c.id returning * into c;
    perform th_private.log(c, m.id, 'account_deleted');
  end loop;

  -- Any assignment they gave and later withdrew stays as it is; items they
  -- assigned to the partner stay the partner's.

  update public.invites set revoked_at = t_now
   where space_id = m.space_id and used_at is null and revoked_at is null;
  update public.space_members set user_id = null, joined_at = null, left_at = t_now where id = m.id;

  -- reason: how many of their items are now Not decided.
  perform th_private.notify(m.space_id, partner.id, m.id, null, 'partner_left', released::text);

  insert into analytics.account_deletions (space_id, partner_stayed, days_in_space, items_released, deleted_at)
  values (m.space_id, true, (t_now::date - coalesce(m.joined_at, m.created_at)::date), released, t_now);

  return json_build_object('found', true, 'space_deleted', false, 'items_released', released);
end $$;

-- ---------------------------------------------------------------------------
-- Grants

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on analytics.account_deletions from anon, authenticated;
    revoke all on function public.delete_account_data(uuid) from public, anon, authenticated;
    revoke all on function th_private.clear_left_on_join() from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      grant execute on function public.delete_account_data(uuid) to service_role;
    end if;
  end if;
end $$;

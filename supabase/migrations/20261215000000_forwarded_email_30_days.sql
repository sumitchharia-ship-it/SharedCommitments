-- Forwarded emails: the sender address and subject line go after 30 days
-- (Sumit, Dec 12 2026). Before, each handled email's sender, subject and
-- result stayed in inbound_emails (the "recent" list under Forward emails)
-- until the account was deleted, and two kinds of notice carried them too.
--
-- The daily tidy-up (purge_email_data, run by the delivery worker) now also:
-- * deletes inbound_emails rows over 30 days old (the email itself is gone
--   after 7 days already);
-- * blanks the subject / sender in notices about forwarded email over 30
--   days old ("No event found in: <subject>", "Is <address> yours?"), in the
--   outbox and in the delivery log.
-- Senders the person confirmed as theirs (member_senders) stay: they are a
-- setting, kept until removed in the app or the account is deleted.

create or replace function public.purge_email_data() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; cutoff timestamptz := th_private.now() - interval '30 days';
begin
  update public.inbound_emails set payload = null,
         status = case when status in ('held_sender', 'received') then 'rejected' else status end,
         reason = case when status in ('held_sender', 'received') then 'expired' else reason end,
         handled_at = coalesce(handled_at, th_private.now())
   where payload is not null and received_at < th_private.now() - interval '7 days';
  get diagnostics n = row_count;

  -- 30 days: what was left of each email (sender, subject, result).
  delete from public.inbound_emails where received_at < cutoff;
  update public.notification_outbox set reason = null
   where kind in ('email_no_event', 'email_sender_check') and reason is not null and created_at < cutoff;
  update public.delivery_log set title = case kind
           when 'email_no_event' then 'No event found in your email'
           else 'Is this your email address?' end
   where kind in ('email_no_event', 'email_sender_check') and sent_at < cutoff
     and title not in ('No event found in your email', 'Is this your email address?');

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

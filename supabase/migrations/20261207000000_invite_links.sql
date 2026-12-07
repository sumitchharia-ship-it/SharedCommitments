-- Invite links (FR9): someone who taps an invite link sees who invited them
-- before signing in. Only first names are shown, and only for a code that
-- still works.

create function public.invite_preview(p_code text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare inv public.invites; inviter text; invitee text; sname text;
begin
  select * into inv from public.invites where code = upper(btrim(coalesce(p_code, '')));
  if not found or inv.used_at is not null or inv.revoked_at is not null or inv.expires_at < th_private.now() then
    return json_build_object('valid', false);
  end if;
  select display_name into inviter from public.space_members where id = inv.created_by;
  select display_name into invitee from public.space_members where id = inv.member_id and user_id is null;
  if invitee is null then return json_build_object('valid', false); end if;
  select name into sname from public.spaces where id = inv.space_id;
  return json_build_object('valid', true, 'inviter_name', inviter, 'invitee_name', invitee, 'space_name', sname);
end $$;

revoke all on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;

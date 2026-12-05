-- A trainer can remove one of their own clients.
-- Safe to run more than once. Does not delete the client's login or their
-- meals and workouts. This file has not been applied to the live project.
-- Until it is, the app leaves the client on the list and says the remove
-- step has not been added to the database.

alter table public.invites
  add column if not exists claimed_by uuid references public.profiles(id) on delete set null;

create or replace function public.cgf_remove_client(target_client uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  if target_client is null or target_client = auth.uid() then
    raise exception 'That client is not on your list';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'trainer'
  ) then
    raise exception 'Only a trainer can remove a client';
  end if;
  if not exists (
    select 1 from public.trainer_clients tc
    where tc.trainer_id = auth.uid() and tc.client_id = target_client
  ) then
    raise exception 'That client is not on your list';
  end if;

  delete from public.trainer_clients
  where trainer_id = auth.uid() and client_id = target_client;

  delete from public.client_assignments
  where trainer_id = auth.uid() and client_id = target_client;

  update public.private_logs
    set trainer_id = null
    where owner_id = target_client and trainer_id = auth.uid();

  update public.invites
    set claimed_by = null
    where trainer_id = auth.uid() and claimed_by = target_client;
end;
$$;

revoke all on function public.cgf_remove_client(uuid) from public, anon;
grant execute on function public.cgf_remove_client(uuid) to authenticated;

comment on function public.cgf_remove_client(uuid) is
  'Ends this trainer''s link to one client. Does not delete the client account or their logs.';

notify pgrst, 'reload schema';

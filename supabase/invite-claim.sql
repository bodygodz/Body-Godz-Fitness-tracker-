-- One invite code can be claimed by one client.
-- Safe to run more than once. Existing codes stay unclaimed, so a code a
-- client already joined with still works until someone claims it.
-- This file has not been applied to the live project. Until it is, the app
-- still joins through the current public.cgf_join_trainer and does not
-- treat a code as already used.

alter table public.invites
  add column if not exists claimed_by uuid references public.profiles(id) on delete set null;

comment on column public.invites.claimed_by is
  'The client who used this invite. Null until the first successful join.';

create or replace function public.cgf_join_trainer(invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tid uuid;
  clean text := upper(regexp_replace(coalesce(invite_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if auth.uid() is null then
    raise exception 'Sign in to join your trainer.';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'client'
  ) then
    raise exception 'Only a client can join';
  end if;
  select trainer_id into tid
  from public.invites
  where code = clean;
  if tid is null then
    raise exception 'That invite link is not valid';
  end if;
  update public.invites
    set claimed_by = auth.uid()
    where code = clean
      and (claimed_by is null or claimed_by = auth.uid());
  if not found then
    raise exception 'That invite was already used';
  end if;
  insert into public.trainer_clients (trainer_id, client_id)
  values (tid, auth.uid())
  on conflict do nothing;
  update public.private_logs set trainer_id = tid where owner_id = auth.uid();
  return tid;
end;
$$;

revoke all on function public.cgf_join_trainer(text) from public, anon;
grant execute on function public.cgf_join_trainer(text) to authenticated;

notify pgrst, 'reload schema';

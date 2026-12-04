-- Unique invite codes, reserved forever.
-- Safe to run more than once. Do not change public.invites rows that clients
-- already joined with. Joining still looks the code up on public.invites.
--
-- This file is the migration. It has not been applied to the live project.
-- Until it is applied, the app still creates invites by inserting into
-- public.invites (code is already the primary key) and retries on 23505.

create table if not exists public.issued_invite_codes (
  code text primary key,
  trainer_id uuid,
  created_at timestamptz not null default now()
);

comment on table public.issued_invite_codes is
  'Every invite code ever issued. A code stays reserved after its invite row is deleted.';

alter table public.issued_invite_codes enable row level security;

revoke all on table public.issued_invite_codes from public, anon, authenticated;

insert into public.issued_invite_codes (code, trainer_id, created_at)
select upper(trim(code)), trainer_id, created_at
from public.invites
where length(upper(trim(code))) >= 4
on conflict (code) do nothing;

do $$
begin
  if to_regclass('public.pairs') is not null then
    insert into public.issued_invite_codes (code, trainer_id)
    select upper(trim(invite_code)), null
    from public.pairs
    where invite_code is not null and length(upper(trim(invite_code))) >= 4
    on conflict (code) do nothing;
  end if;
end $$;

-- Copies each new invite into the ledger inside the same transaction.
-- A code that was issued before raises unique_violation (23505).
create or replace function public.cgf_reserve_invite_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  clean text := upper(regexp_replace(coalesce(new.code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if length(clean) < 4 then
    raise exception 'No invite code to save';
  end if;
  new.code := clean;
  insert into public.issued_invite_codes (code, trainer_id)
  values (clean, new.trainer_id);
  return new;
end;
$$;

revoke all on function public.cgf_reserve_invite_code() from public, anon, authenticated;

drop trigger if exists cgf_reserve_invite_code on public.invites;
create trigger cgf_reserve_invite_code
  before insert on public.invites
  for each row
  execute function public.cgf_reserve_invite_code();

-- One new code for the signed-in trainer. Sees every reserved code, so two
-- trainers cannot be given the same code. Old invite rows are not rewritten.
create or replace function public.cgf_create_invite()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  bytes bytea;
  attempt int;
  i int;
begin
  if auth.uid() is null then
    raise exception 'Sign in to add a client.';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'trainer'
  ) then
    raise exception 'Sign in as a trainer to add a client.';
  end if;

  for attempt in 1..16 loop
    bytes := extensions.gen_random_bytes(8);
    candidate := '';
    for i in 0..7 loop
      candidate := candidate || substr(alphabet, 1 + (get_byte(bytes, i) % length(alphabet)), 1);
    end loop;
    begin
      insert into public.invites (code, trainer_id)
      values (candidate, auth.uid());
      return candidate;
    exception
      when unique_violation then
        null;
    end;
  end loop;
  raise exception 'Could not save the invite';
end;
$$;

revoke all on function public.cgf_create_invite() from public, anon;
grant execute on function public.cgf_create_invite() to authenticated;

comment on function public.cgf_create_invite() is
  'Creates one new invite code for the signed-in trainer. The code is reserved forever.';

notify pgrst, 'reload schema';

-- Free beta signup for Curly Gurl Fitness.
-- Run this once in the Supabase SQL editor. Safe to run again.
-- It does not send email and it does not create app logins.
-- A failed email cannot roll back a signup. Nic is notified by the
-- beta-signup-email edge function, which a Database Webhook calls after
-- the row is saved. Setup for that function is in
-- supabase/functions/beta-signup-email/index.ts.
--
-- See who signed up (SQL editor or Table Editor → beta_signups):
--   select name, email, created_at as signup_time, kind
--   from public.beta_signups
--   order by created_at;
--
-- Raise the cap and reopen signups:
--   update public.beta_settings set cap = 25, signups_open = true where id = 1;
-- Close signups before the cap is reached:
--   update public.beta_settings set signups_open = false where id = 1;
-- Deleting a kind = 'beta' row frees that spot. Waitlist rows do not count.

create table if not exists public.beta_settings (
  id integer primary key,
  cap integer not null default 10,
  signups_open boolean not null default true,
  constraint beta_settings_singleton check (id = 1),
  constraint beta_settings_cap_nonnegative check (cap >= 0)
);

insert into public.beta_settings (id, cap, signups_open)
values (1, 10, true)
on conflict (id) do nothing;

create table if not exists public.beta_signups (
  id bigint generated always as identity primary key,
  name text not null,
  email text not null,
  kind text not null default 'beta',
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'beta_signups_kind_check'
      and conrelid = 'public.beta_signups'::regclass
  ) then
    alter table public.beta_signups
      add constraint beta_signups_kind_check
      check (kind in ('beta', 'waitlist'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'beta_signups_name_check'
      and conrelid = 'public.beta_signups'::regclass
  ) then
    alter table public.beta_signups
      add constraint beta_signups_name_check
      check (char_length(name) between 1 and 80);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'beta_signups_email_check'
      and conrelid = 'public.beta_signups'::regclass
  ) then
    alter table public.beta_signups
      add constraint beta_signups_email_check
      check (char_length(email) between 3 and 254);
  end if;
end $$;

create unique index if not exists beta_signups_email_lower_idx
  on public.beta_signups (lower(email));

create index if not exists beta_signups_kind_idx
  on public.beta_signups (kind);

comment on table public.beta_signups is
  'Free beta roster. Anonymous and signed-in clients cannot read these rows.';
comment on column public.beta_signups.created_at is 'When this person signed up.';
comment on column public.beta_signups.kind is 'beta counts toward the cap. waitlist does not.';
comment on column public.beta_settings.cap is 'Maximum beta signups. Waitlist rows do not count.';
comment on column public.beta_settings.signups_open is
  'Set false to close beta signup before the cap is reached.';

alter table public.beta_signups enable row level security;
alter table public.beta_settings enable row level security;

-- No policies: anon and authenticated are denied. The SQL editor still
-- shows every row because it connects as the database owner.
revoke all on table public.beta_signups from public, anon, authenticated, service_role;
revoke all on table public.beta_settings from public, anon, authenticated, service_role;
grant select on table public.beta_signups to service_role;
grant select on table public.beta_settings to service_role;

-- Normalizes each row, then rejects beta insert number cap+1.
-- pg_advisory_xact_lock serializes the count so two people cannot take the last spot.
create or replace function public.beta_signups_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  settings public.beta_settings%rowtype;
  taken integer;
begin
  new.name := regexp_replace(btrim(coalesce(new.name, '')), '[[:space:]]+', ' ', 'g');
  new.email := lower(btrim(coalesce(new.email, '')));
  new.kind := lower(btrim(coalesce(new.kind, '')));
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.id := old.id;
    new.created_at := old.created_at;
  end if;

  if new.kind is distinct from 'beta' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.kind = 'beta' then
    return new;
  end if;

  perform pg_advisory_xact_lock(872341001);
  select * into settings
  from public.beta_settings
  where id = 1
  for update;
  if not found or settings.signups_open is not true then
    raise exception 'beta_closed' using errcode = 'P0001';
  end if;
  select count(*)::integer into taken
  from public.beta_signups
  where kind = 'beta';
  if taken >= settings.cap then
    raise exception 'beta_full' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.beta_signups_before_write() from public, anon, authenticated, service_role;

drop trigger if exists beta_signups_before_write on public.beta_signups;
create trigger beta_signups_before_write
  before insert or update on public.beta_signups
  for each row
  execute function public.beta_signups_before_write();

-- Internal writer. Not granted to anon. Returns a status and never the roster.
-- Per-address rate limiting is added in
-- supabase/migrations/20261205183000_security_audit.sql.
-- Re-running only this file replaces beta_add and removes that limit.
-- Run the migration after this file.
create or replace function public.beta_add(p_name text, p_email text, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_name text;
  clean_email text;
begin
  if p_kind is distinct from 'beta' and p_kind is distinct from 'waitlist' then
    return jsonb_build_object('ok', false, 'status', 'invalid', 'message', 'Enter your name and email');
  end if;
  if p_name is null or p_email is null
     or char_length(p_name) > 200 or char_length(p_email) > 320 then
    return jsonb_build_object(
      'ok', false,
      'status', 'invalid',
      'message', case
        when p_name is not null and char_length(p_name) > 200 then 'Use 80 characters or fewer'
        else 'Enter a valid email'
      end
    );
  end if;
  clean_name := regexp_replace(btrim(p_name), '[[:space:]]+', ' ', 'g');
  clean_email := lower(btrim(p_email));
  if char_length(clean_name) < 1
     or char_length(clean_name) > 80
     or clean_name ~ '[[:cntrl:]]'
     or clean_name ~ '^[[:punct:][:space:]]*$' then
    return jsonb_build_object(
      'ok', false,
      'status', 'invalid',
      'message', case
        when char_length(clean_name) > 80 then 'Use 80 characters or fewer'
        else 'Enter your name'
      end
    );
  end if;
  if char_length(clean_email) > 254
     or clean_email ~ '[[:cntrl:][:space:]]'
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    return jsonb_build_object('ok', false, 'status', 'invalid', 'message', 'Enter a valid email');
  end if;
  -- Say so even when the beta is already full. The unique index still
  -- catches two requests for the same email that pass this check together.
  if exists (select 1 from public.beta_signups where lower(email) = clean_email) then
    return jsonb_build_object('ok', false, 'status', 'duplicate');
  end if;

  insert into public.beta_signups (name, email, kind)
  values (clean_name, clean_email, p_kind);
  return jsonb_build_object('ok', true, 'status', 'joined');
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'status', 'duplicate');
  when sqlstate 'P0001' then
    if sqlerrm = 'beta_closed' then
      return jsonb_build_object('ok', false, 'status', 'closed');
    elsif sqlerrm = 'beta_full' then
      return jsonb_build_object('ok', false, 'status', 'full');
    end if;
    raise;
end;
$$;

revoke all on function public.beta_add(text, text, text) from public, anon, authenticated, service_role;

-- Public spot count only. No names and no emails.
create or replace function public.beta_spots()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  settings public.beta_settings%rowtype;
  taken integer;
  spots integer;
begin
  select * into settings from public.beta_settings where id = 1;
  if not found then
    return jsonb_build_object('open', false, 'spots_left', 0, 'cap', 10, 'reason', 'closed');
  end if;
  select count(*)::integer into taken
  from public.beta_signups
  where kind = 'beta';
  spots := greatest(settings.cap - taken, 0);
  if settings.signups_open is not true then
    return jsonb_build_object(
      'open', false, 'spots_left', spots, 'cap', settings.cap, 'reason', 'closed'
    );
  end if;
  if spots <= 0 then
    return jsonb_build_object(
      'open', false, 'spots_left', 0, 'cap', settings.cap, 'reason', 'full'
    );
  end if;
  return jsonb_build_object(
    'open', true, 'spots_left', spots, 'cap', settings.cap, 'reason', 'open'
  );
end;
$$;

create or replace function public.beta_signup(p_name text, p_email text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.beta_add(p_name, p_email, 'beta');
$$;

create or replace function public.beta_waitlist(p_name text, p_email text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.beta_add(p_name, p_email, 'waitlist');
$$;

-- anon may call these three functions and nothing else on these tables.
-- That is intentional: the page is public, and each function inserts one
-- validated row or returns the spot count. None of them return the roster.
revoke all on function public.beta_spots() from public, anon, authenticated, service_role;
revoke all on function public.beta_signup(text, text) from public, anon, authenticated, service_role;
revoke all on function public.beta_waitlist(text, text) from public, anon, authenticated, service_role;
grant execute on function public.beta_spots() to anon, authenticated;
grant execute on function public.beta_signup(text, text) to anon, authenticated;
grant execute on function public.beta_waitlist(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

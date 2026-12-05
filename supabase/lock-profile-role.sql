-- Lock profile.role so a signed-in person cannot promote themselves.
-- This file has not been applied to the live project.
-- Run the whole file once in the Supabase SQL editor for the Curly Girl
-- project (igqxmqirscpurssbuacu). Safe to run more than once.
-- Do not apply it from the app, and do not create accounts to test it.
--
-- What it does:
-- 1. authenticated may update name and email (and later profile columns
--    if those columns exist). They may not update role, and they may not
--    insert a profile row.
-- 2. A trigger rejects a role change while a user JWT is present
--    (auth.uid() is set). The SQL editor, running as postgres with no
--    user JWT, can still correct a role.
-- 3. The update policy still requires the stored role to stay the same.
-- 4. cgf_ensure_profile no longer reads user_metadata.role and no longer
--    promotes an existing client to trainer. Signup still sets the first
--    role in cgf_handle_new_user, once, from the metadata on that insert.
--    Later edits to user_metadata do not change the profile role.
--
-- After this, a client who switches the on-screen role, edits
-- localStorage, or patches profiles.role still has role = client.
-- Trainer-only policies keep using profiles.role, not a browser value.

revoke insert on table public.profiles from public, anon, authenticated;
revoke update on table public.profiles from public, anon, authenticated;
grant update (email, name) on table public.profiles to authenticated;

do $$
declare
  col text;
begin
  foreach col in array array[
    'phone', 'birthday', 'gender', 'height_in', 'goal_weight',
    'goals', 'bio', 'units', 'avatar_url', 'wearables'
  ]
  loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'profiles'
        and column_name = col
    ) then
      execute format('grant update (%I) on table public.profiles to authenticated', col);
    end if;
  end loop;
end $$;

create or replace function public.cgf_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_role text := case when new.raw_user_meta_data->>'role' = 'trainer' then 'trainer' else 'client' end;
  stored text;
begin
  insert into public.profiles (id, email, name, role)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'name', ''), next_role)
  on conflict (id) do update set
    email = coalesce(nullif(excluded.email, ''), public.profiles.email),
    name = coalesce(nullif(excluded.name, ''), public.profiles.name);
  select role into stored from public.profiles where id = new.id;
  if coalesce(new.raw_app_meta_data->>'cgf_role', '') = '' and stored in ('trainer', 'client') then
    update auth.users
      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('cgf_role', stored)
      where id = new.id
        and coalesce(raw_app_meta_data->>'cgf_role', '') = '';
  end if;
  return new;
end;
$$;

create or replace function public.cgf_ensure_profile()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  app_role text;
  meta_name text;
  meta_email text;
  current_role text;
begin
  if uid is null then
    raise exception 'Sign in to continue.';
  end if;
  select coalesce(u.raw_app_meta_data->>'cgf_role', ''),
         coalesce(u.raw_user_meta_data->>'name', ''),
         coalesce(u.email, '')
    into app_role, meta_name, meta_email
  from auth.users u
  where u.id = uid;
  if app_role <> 'trainer' and app_role <> 'client' then
    app_role := 'client';
    update auth.users
      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('cgf_role', app_role)
      where id = uid
        and coalesce(raw_app_meta_data->>'cgf_role', '') = '';
  end if;
  select role into current_role from public.profiles where id = uid;
  if current_role is null then
    insert into public.profiles (id, email, name, role)
    values (uid, meta_email, meta_name, app_role);
    return app_role;
  end if;
  update public.profiles
    set email = coalesce(nullif(meta_email, ''), email),
        name = coalesce(nullif(meta_name, ''), name)
    where id = uid;
  return current_role;
end;
$$;

revoke all on function public.cgf_ensure_profile() from public, anon;
grant execute on function public.cgf_ensure_profile() to authenticated;

create or replace function public.cgf_lock_profile_role()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null then
    raise exception 'You cannot change your own role.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.cgf_lock_profile_role() from public, anon, authenticated;

drop trigger if exists cgf_lock_profile_role on public.profiles;
create trigger cgf_lock_profile_role
  before update of role on public.profiles
  for each row
  execute function public.cgf_lock_profile_role();

drop policy if exists "cgf profiles update" on public.profiles;
create policy "cgf profiles update"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check (
    (select auth.uid()) = id
    and role = (select public.cgf_own_role())
  );

notify pgrst, 'reload schema';

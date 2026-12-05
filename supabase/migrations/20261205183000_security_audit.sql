-- Security audit fixes for project igqxmqirscpurssbuacu.
-- NOT APPLIED. Run this once in the Supabase SQL editor after review.
-- Safe to run again. It does not create accounts and it does not delete logs.
--
-- Leaked-password protection is a dashboard toggle, not SQL:
-- Authentication → Providers → Email → Password security →
-- "Prevent use of leaked passwords". Leave it on.

-- ---------------------------------------------------------------------------
-- 1. cgf_notify_new_account is a trigger on auth.users. It reads the Resend
--    key from the vault. anon and authenticated must not be able to call it
--    through /rest/v1/rpc. The auth service still needs EXECUTE so signups
--    can fire the trigger.
-- ---------------------------------------------------------------------------

revoke all on function public.cgf_notify_new_account() from public, anon, authenticated;
grant execute on function public.cgf_notify_new_account() to supabase_auth_admin;

-- pg_net is installed in public and is not relocatable (extrelocatable = false
-- on this project, version 0.20.4). ALTER EXTENSION pg_net SET SCHEMA extensions
-- fails. Its HTTP functions already live in the net schema. Do not drop and
-- recreate the extension: cgf_notify_new_account calls net.http_post.

-- ---------------------------------------------------------------------------
-- 2. Role lock. Apply supabase/lock-profile-role.sql as well.
--    That file creates cgf_handle_new_user so the signup choice is stored
--    once, stops cgf_ensure_profile from reading user_metadata.role, and
--    rejects a signed-in change of profiles.role. It is not copied here.
--    Live cgf_ensure_profile still defaults an empty cgf_role to client
--    and does not install that trigger. On 5 Dec 2026, 0 existing profiles
--    disagreed with their signup choice.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 3. Invite joins. A client cannot link to an arbitrary trainer by inserting
--    trainer_clients. Self-invite, a second trainer, and a used code are refused.
--    Joining the trainer they already have is idempotent.
-- ---------------------------------------------------------------------------

revoke insert on table public.trainer_clients from public, anon, authenticated;

drop policy if exists "cgf links insert" on public.trainer_clients;

create or replace function public.cgf_join_trainer(invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tid uuid;
  trainer_role text;
  clean text := upper(regexp_replace(coalesce(invite_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if auth.uid() is null then
    raise exception 'Sign in to join your trainer.';
  end if;
  if length(clean) < 4 then
    raise exception 'That invite link is not valid';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'client'
  ) then
    raise exception 'Only a client can join';
  end if;

  select i.trainer_id, t.role
    into tid, trainer_role
  from public.invites i
  left join public.profiles t on t.id = i.trainer_id
  where i.code = clean;

  if tid is null or trainer_role is distinct from 'trainer' then
    raise exception 'That invite link is not valid';
  end if;
  if tid = auth.uid() then
    raise exception 'You cannot use your own invite';
  end if;
  if exists (
    select 1 from public.trainer_clients tc
    where tc.client_id = auth.uid()
      and tc.trainer_id <> tid
  ) then
    raise exception 'You are already connected to a trainer';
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

  update public.private_logs
    set trainer_id = tid
    where owner_id = auth.uid();
  return tid;
end;
$$;

revoke all on function public.cgf_join_trainer(text) from public, anon;
grant execute on function public.cgf_join_trainer(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Removing a client ends new messages and drops the assignment row.
--    Old messages stay readable. The client's own meals and workouts stay.
-- ---------------------------------------------------------------------------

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

drop policy if exists "cgf messages insert" on public.direct_messages;
create policy "cgf messages insert"
  on public.direct_messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and char_length(btrim(body)) between 1 and 2000
    and exists (
      select 1
      from public.conversations c
      join public.trainer_clients tc
        on tc.trainer_id = c.trainer_id
       and tc.client_id = c.client_id
      where c.id = conversation_id
        and (
          c.trainer_id = (select auth.uid())
          or c.client_id = (select auth.uid())
        )
    )
  );

drop policy if exists "cgf videos insert" on public.direct_videos;
create policy "cgf videos insert"
  on public.direct_videos
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1
      from public.conversations c
      join public.trainer_clients tc
        on tc.trainer_id = c.trainer_id
       and tc.client_id = c.client_id
      where c.id = conversation_id
        and c.trainer_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Assignment writes stay limited to the linked trainer, and a payload
--    cannot be an unbounded JSON document.
-- ---------------------------------------------------------------------------

create or replace function public.cgf_save_assignment(
  target_client uuid,
  next_workouts jsonb,
  next_meals jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'trainer'
  ) then
    raise exception 'Only a trainer can assign a workout.';
  end if;
  if not exists (
    select 1
    from public.trainer_clients tc
    join public.profiles client on client.id = tc.client_id
    where tc.trainer_id = auth.uid()
      and tc.client_id = target_client
      and client.role = 'client'
  ) then
    raise exception 'That person is not a client on your account.';
  end if;
  if next_workouts is not null and (
    jsonb_typeof(next_workouts) <> 'array'
    or octet_length(next_workouts::text) > 200000
  ) then
    raise exception 'Workouts must be a list.';
  end if;
  if next_meals is not null and (
    jsonb_typeof(next_meals) <> 'object'
    or octet_length(next_meals::text) > 200000
  ) then
    raise exception 'Meals must be a plan.';
  end if;

  insert into public.client_assignments (trainer_id, client_id, workouts, meals, updated_at)
  values (
    auth.uid(),
    target_client,
    coalesce(next_workouts, '[]'::jsonb),
    coalesce(next_meals, '{}'::jsonb),
    now()
  )
  on conflict (trainer_id, client_id) do update
  set workouts = case
        when next_workouts is null then public.client_assignments.workouts
        else excluded.workouts
      end,
      meals = case
        when next_meals is null then public.client_assignments.meals
        else excluded.meals
      end,
      updated_at = now();
end;
$$;

revoke all on function public.cgf_save_assignment(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.cgf_save_assignment(uuid, jsonb, jsonb) to authenticated;

-- Coach videos: do not accept application/octet-stream. The app sends a
-- real video type, including when the phone left the type blank.
update storage.buckets
set allowed_mime_types = array[
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/3gpp',
  'video/3gpp2',
  'video/x-m4v',
  'video/mpeg',
  'video/ogg'
]::text[]
where id = 'coach-videos';

-- ---------------------------------------------------------------------------
-- 6. Session files were readable by every signed-in account.
--    The uploader and that trainer's linked clients can still read them.
-- ---------------------------------------------------------------------------

drop policy if exists "cgf sessions read" on public.session_uploads;
create policy "cgf sessions read"
  on public.session_uploads
  for select
  to authenticated
  using (
    trainer_id = (select auth.uid())
    or exists (
      select 1 from public.trainer_clients tc
      where tc.trainer_id = session_uploads.trainer_id
        and tc.client_id = (select auth.uid())
    )
  );

drop policy if exists "cgf session media read" on storage.objects;
create policy "cgf session media read"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'session-media'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1
        from public.session_uploads s
        join public.trainer_clients tc on tc.trainer_id = s.trainer_id
        where tc.client_id = (select auth.uid())
          and s.storage_path = objects.name
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 7. Beta signup stays public on purpose (the page has no login).
--    beta_settings and beta_signups stay RLS-on with no policies.
--    anon cannot read those tables. Add a per-address attempt cap so a
--    script cannot fill the 10 spots or the waitlist in one burst.
--    The existing advisory lock still stops two people taking the last spot.
-- ---------------------------------------------------------------------------

create table if not exists public.beta_signup_attempts (
  id bigint generated always as identity primary key,
  ip text not null,
  created_at timestamptz not null default now()
);

create index if not exists beta_signup_attempts_ip_created_idx
  on public.beta_signup_attempts (ip, created_at desc);

alter table public.beta_signup_attempts enable row level security;
revoke all on table public.beta_signup_attempts from public, anon, authenticated, service_role;

create or replace function public.beta_add(p_name text, p_email text, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_name text;
  clean_email text;
  hdr text;
  headers json;
  client_ip text;
  recent integer;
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

  begin
    hdr := current_setting('request.headers', true);
    headers := case when hdr is null or btrim(hdr) = '' then '{}'::json else hdr::json end;
    client_ip := left(btrim(split_part(coalesce(
      headers->>'cf-connecting-ip',
      headers->>'x-real-ip',
      headers->>'x-forwarded-for',
      ''
    ), ',', 1)), 80);
  exception when others then
    client_ip := '';
  end;

  if client_ip <> '' then
    perform pg_advisory_xact_lock(872341002, hashtext(client_ip));
    delete from public.beta_signup_attempts as attempt
    where attempt.ip = client_ip
      and attempt.created_at < now() - interval '2 hours';
    select count(*)::integer into recent
    from public.beta_signup_attempts as attempt
    where attempt.ip = client_ip
      and attempt.created_at > now() - interval '1 hour';
    if recent >= 5 then
      return jsonb_build_object(
        'ok', false,
        'status', 'rate_limited',
        'message', 'Too many tries. Wait a while and try again.'
      );
    end if;
    insert into public.beta_signup_attempts (ip) values (client_ip);
  end if;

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
revoke all on function public.beta_spots() from public;
revoke all on function public.beta_signup(text, text) from public;
revoke all on function public.beta_waitlist(text, text) from public;
grant execute on function public.beta_spots() to anon, authenticated;
grant execute on function public.beta_signup(text, text) to anon, authenticated;
grant execute on function public.beta_waitlist(text, text) to anon, authenticated;

-- beta_spots, beta_signup, and beta_waitlist stay callable without a login.
-- That is the public signup page. They do not return names or emails.
-- cgf_mark_notifications_read, cgf_own_role, cgf_remove_client, and
-- cgf_save_assignment stay callable by authenticated. Each one checks
-- auth.uid() and, where it writes someone else's row, the trainer link.
-- Their search_path is already pinned to public.

notify pgrst, 'reload schema';

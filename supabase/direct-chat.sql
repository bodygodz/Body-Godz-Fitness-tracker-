-- Trainer and client messaging, private coach videos, and assigned workouts.
-- This file has not been applied to the live project. Run the whole file
-- once in the Supabase SQL editor for project igqxmqirscpurssbuacu
-- (Curly Girl). Safe to run more than once.
--
-- Apply this file before supabase/notifications.sql.
-- Until it is applied, the app cannot store a message, a coach video, or
-- a workout a trainer assigns to a client. Those used to be written only
-- on the trainer's phone, or into tables (pairs, messages, videos) and a
-- coach-videos bucket that this project does not have.

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint conversations_pair unique (trainer_id, client_id),
  constraint conversations_distinct check (trainer_id <> client_id)
);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint direct_messages_body_len check (char_length(btrim(body)) between 1 and 2000)
);

create table if not exists public.direct_videos (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('link', 'file')),
  url text not null default '',
  storage_path text not null default '',
  note text not null default '',
  file_name text not null default '',
  mime text not null default '',
  created_at timestamptz not null default now(),
  constraint direct_videos_payload check (
    (kind = 'link' and url <> '')
    or (kind = 'file' and storage_path <> '')
  )
);

create table if not exists public.client_assignments (
  trainer_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  workouts jsonb not null default '[]'::jsonb,
  meals jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (trainer_id, client_id),
  constraint client_assignments_workouts_array check (jsonb_typeof(workouts) = 'array'),
  constraint client_assignments_meals_object check (jsonb_typeof(meals) = 'object')
);

create index if not exists direct_messages_conversation_created_idx
  on public.direct_messages (conversation_id, created_at);
create index if not exists direct_videos_conversation_created_idx
  on public.direct_videos (conversation_id, created_at);
create index if not exists conversations_client_idx
  on public.conversations (client_id);

alter table public.conversations enable row level security;
alter table public.direct_messages enable row level security;
alter table public.direct_videos enable row level security;
alter table public.client_assignments enable row level security;

revoke all on public.conversations, public.direct_messages, public.direct_videos, public.client_assignments from public, anon;
grant select, insert on public.conversations to authenticated;
grant select, insert on public.direct_messages to authenticated;
grant select, insert on public.direct_videos to authenticated;
grant select on public.client_assignments to authenticated;

drop policy if exists "cgf conversations read" on public.conversations;
create policy "cgf conversations read"
  on public.conversations
  for select
  to authenticated
  using (
    (select auth.uid()) = trainer_id
    or (select auth.uid()) = client_id
  );

drop policy if exists "cgf conversations insert" on public.conversations;
create policy "cgf conversations insert"
  on public.conversations
  for insert
  to authenticated
  with check (
    trainer_id <> client_id
    and (
      (select auth.uid()) = trainer_id
      or (select auth.uid()) = client_id
    )
    and exists (
      select 1
      from public.trainer_clients tc
      join public.profiles trainer on trainer.id = tc.trainer_id
      join public.profiles client on client.id = tc.client_id
      where tc.trainer_id = conversations.trainer_id
        and tc.client_id = conversations.client_id
        and trainer.role = 'trainer'
        and client.role = 'client'
    )
  );

drop policy if exists "cgf messages read" on public.direct_messages;
create policy "cgf messages read"
  on public.direct_messages
  for select
  to authenticated
  using (
    exists (
      select 1 from public.conversations c
      where c.id = direct_messages.conversation_id
        and (
          c.trainer_id = (select auth.uid())
          or c.client_id = (select auth.uid())
        )
    )
  );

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

drop policy if exists "cgf videos read" on public.direct_videos;
create policy "cgf videos read"
  on public.direct_videos
  for select
  to authenticated
  using (
    exists (
      select 1 from public.conversations c
      where c.id = direct_videos.conversation_id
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

drop policy if exists "cgf assignments read" on public.client_assignments;
create policy "cgf assignments read"
  on public.client_assignments
  for select
  to authenticated
  using (
    (
      trainer_id = (select auth.uid())
      or client_id = (select auth.uid())
    )
    and exists (
      select 1 from public.trainer_clients tc
      where tc.trainer_id = client_assignments.trainer_id
        and tc.client_id = client_assignments.client_id
    )
  );

-- Only the signed-in trainer can write an assignment, and only for a
-- client already linked to that trainer. Passing null keeps the other
-- column, so a workout save does not wipe the meal plan.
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

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'coach-videos',
  'coach-videos',
  false,
  52428800,
  array[
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/3gpp',
    'video/3gpp2',
    'video/x-m4v',
    'video/mpeg',
    'video/ogg'
  ]::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "cgf coach video read" on storage.objects;
create policy "cgf coach video read"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'coach-videos'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and (
          c.trainer_id = (select auth.uid())
          or c.client_id = (select auth.uid())
        )
    )
  );

drop policy if exists "cgf coach video write" on storage.objects;
create policy "cgf coach video write"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'coach-videos'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and c.trainer_id = (select auth.uid())
    )
  );

drop policy if exists "cgf coach video update" on storage.objects;
create policy "cgf coach video update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'coach-videos'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and c.trainer_id = (select auth.uid())
    )
  )
  with check (
    bucket_id = 'coach-videos'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and c.trainer_id = (select auth.uid())
    )
  );

alter table public.direct_messages replica identity full;
alter table public.direct_videos replica identity full;
alter table public.client_assignments replica identity full;

do $$ begin
  alter publication supabase_realtime add table public.direct_messages;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.direct_videos;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.client_assignments;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';

-- Header notifications for messages, coach videos, and assigned plans.
-- This file has not been applied to the live project. Run it in the
-- Supabase SQL editor for project igqxmqirscpurssbuacu (Curly Girl)
-- AFTER supabase/direct-chat.sql. Safe to run more than once.
--
-- Rows are inserted by triggers. A signed-in person can read and mark
-- only their own notifications. They cannot insert a notification for
-- someone else.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('message', 'video', 'workout', 'meal')),
  title text not null,
  body text not null default '',
  target text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);

alter table public.notifications enable row level security;

revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;

drop policy if exists "cgf notifications read" on public.notifications;
create policy "cgf notifications read"
  on public.notifications
  for select
  to authenticated
  using (recipient_id = (select auth.uid()));

create or replace function public.cgf_push_notification(
  recipient uuid,
  actor uuid,
  kind text,
  title text,
  body text,
  target text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if recipient is null or recipient = actor then
    return;
  end if;
  if kind not in ('message', 'video', 'workout', 'meal') then
    return;
  end if;
  insert into public.notifications (recipient_id, actor_id, kind, title, body, target)
  values (
    recipient,
    actor,
    kind,
    left(coalesce(title, ''), 120),
    left(coalesce(body, ''), 280),
    left(coalesce(target, ''), 40)
  );
end;
$$;

revoke all on function public.cgf_push_notification(uuid, uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.cgf_mark_notifications_read(ids uuid[] default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  update public.notifications
  set read_at = now()
  where recipient_id = auth.uid()
    and read_at is null
    and (ids is null or cardinality(ids) = 0 or id = any(ids));
end;
$$;

revoke all on function public.cgf_mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.cgf_mark_notifications_read(uuid[]) to authenticated;

create or replace function public.cgf_notify_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  other uuid;
begin
  select case when c.trainer_id = new.sender_id then c.client_id else c.trainer_id end
    into other
  from public.conversations c
  where c.id = new.conversation_id;
  perform public.cgf_push_notification(other, new.sender_id, 'message', 'New message', new.body, 'coach');
  return new;
end;
$$;

create or replace function public.cgf_notify_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  client uuid;
  detail text;
begin
  select c.client_id into client
  from public.conversations c
  where c.id = new.conversation_id;
  detail := coalesce(nullif(btrim(new.note), ''), nullif(btrim(new.file_name), ''), 'A video from your trainer');
  perform public.cgf_push_notification(client, new.sender_id, 'video', 'New video', detail, 'videos');
  return new;
end;
$$;

create or replace function public.cgf_notify_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  workouts_changed boolean := tg_op = 'INSERT' or new.workouts is distinct from old.workouts;
  meals_changed boolean := tg_op = 'INSERT' or new.meals is distinct from old.meals;
begin
  if workouts_changed and jsonb_typeof(new.workouts) = 'array' and jsonb_array_length(new.workouts) > 0 then
    perform public.cgf_push_notification(
      new.client_id, new.trainer_id, 'workout', 'Workout assigned', 'Your trainer assigned a workout.', 'workout'
    );
  end if;
  if meals_changed and new.meals is not null and new.meals <> '{}'::jsonb then
    perform public.cgf_push_notification(
      new.client_id, new.trainer_id, 'meal', 'Meal plan assigned', 'Your trainer updated your meal plan.', 'meals'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.cgf_notify_message() from public, anon, authenticated;
revoke all on function public.cgf_notify_video() from public, anon, authenticated;
revoke all on function public.cgf_notify_assignment() from public, anon, authenticated;

drop trigger if exists cgf_notify_message on public.direct_messages;
create trigger cgf_notify_message
  after insert on public.direct_messages
  for each row execute function public.cgf_notify_message();

drop trigger if exists cgf_notify_video on public.direct_videos;
create trigger cgf_notify_video
  after insert on public.direct_videos
  for each row execute function public.cgf_notify_video();

drop trigger if exists cgf_notify_assignment on public.client_assignments;
create trigger cgf_notify_assignment
  after insert or update on public.client_assignments
  for each row execute function public.cgf_notify_assignment();

alter table public.notifications replica identity full;

do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';

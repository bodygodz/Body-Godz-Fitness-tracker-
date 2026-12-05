-- Per-trainer (and per-profile) toggles for actionable notification types.
-- Default is all five types on. Do not apply this to production until approved.

alter table public.profiles
  add column if not exists notification_prefs jsonb not null default '{}'::jsonb;

alter table public.profiles
  drop constraint if exists profiles_notification_prefs_object;

alter table public.profiles
  add constraint profiles_notification_prefs_object
  check (jsonb_typeof(notification_prefs) = 'object');

comment on column public.profiles.notification_prefs is
  'Trainer notification type toggles: checkin_add, stale_chat, stale_meals, stale_workout, checkin_due. Missing keys default to on.';

grant update (notification_prefs) on table public.profiles to authenticated;

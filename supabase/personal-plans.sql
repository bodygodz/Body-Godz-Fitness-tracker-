-- Account workout week and meal plan, one row per signed-in person.
-- The app saves this from Plan chat. It does not replace private_logs,
-- logged meals, logged workouts, weight, or the starter week in the app.
-- Run this in the Supabase SQL editor. Safe to run more than once.
-- Until this is run, Plan chat keeps the plan on that sign-in on the phone only.

create table if not exists public.personal_plans (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  plan jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint personal_plans_plan_object check (jsonb_typeof(plan) = 'object')
);

alter table public.personal_plans enable row level security;
alter table public.personal_plans force row level security;

revoke all on table public.personal_plans from public, anon;
revoke delete on table public.personal_plans from authenticated;
grant select, insert, update on table public.personal_plans to authenticated;

drop policy if exists "cgf personal plans owner read" on public.personal_plans;
create policy "cgf personal plans owner read"
  on public.personal_plans
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "cgf personal plans owner insert" on public.personal_plans;
create policy "cgf personal plans owner insert"
  on public.personal_plans
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "cgf personal plans owner update" on public.personal_plans;
create policy "cgf personal plans owner update"
  on public.personal_plans
  for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

notify pgrst, 'reload schema';

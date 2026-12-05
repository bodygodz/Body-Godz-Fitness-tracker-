-- Video calls between a trainer and their client (WebRTC, peer to peer).
-- Applied to project igqxmqirscpurssbuacu on 5 Dec 2026. Additive and safe
-- to run again.
--
-- Flow:
--   1. Caller inserts a row in public.video_calls (status 'ringing').
--      RLS only allows it when caller and callee are the trainer and client
--      of the same conversation and still linked in trainer_clients.
--   2. Trigger cgf_video_call_alert -> notify-new-message edge function,
--      which sends the callee a phone push + email (respecting
--      message_alert_prefs, including the new calls_enabled switch).
--   3. The callee's open app sees the row through Realtime postgres_changes
--      (RLS-filtered) and shows the incoming-call banner.
--   4. Both sides exchange WebRTC offer/answer/ICE over a PRIVATE Realtime
--      broadcast channel "call:<call id>". realtime.messages policies below
--      let only the caller and callee join that topic.
--   5. Status changes go through cgf_set_call_status(), which enforces who
--      may move a call to which state.
-- Media flows browser to browser (DTLS-SRTP encrypted); nothing is recorded.

-- 1. Calls ------------------------------------------------------------------
create table if not exists public.video_calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  caller_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  callee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'ringing',
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  constraint video_calls_status check (status in ('ringing', 'active', 'declined', 'cancelled', 'missed', 'ended')),
  constraint video_calls_distinct check (caller_id <> callee_id)
);
create index if not exists video_calls_callee_idx on public.video_calls (callee_id, created_at desc);
create index if not exists video_calls_caller_idx on public.video_calls (caller_id, created_at desc);
create index if not exists video_calls_conversation_idx on public.video_calls (conversation_id, created_at desc);

alter table public.video_calls enable row level security;
revoke all on public.video_calls from public, anon, authenticated;
grant select, insert on public.video_calls to authenticated;

drop policy if exists "cgf calls read own" on public.video_calls;
create policy "cgf calls read own" on public.video_calls
  for select to authenticated
  using ((select auth.uid()) = caller_id or (select auth.uid()) = callee_id);

drop policy if exists "cgf calls start" on public.video_calls;
create policy "cgf calls start" on public.video_calls
  for insert to authenticated
  with check (
    caller_id = (select auth.uid())
    and status = 'ringing'
    and answered_at is null
    and ended_at is null
    and exists (
      select 1
      from public.conversations c
      join public.trainer_clients tc
        on tc.trainer_id = c.trainer_id
       and tc.client_id = c.client_id
      where c.id = video_calls.conversation_id
        and (
          (c.trainer_id = video_calls.caller_id and c.client_id = video_calls.callee_id)
          or (c.client_id = video_calls.caller_id and c.trainer_id = video_calls.callee_id)
        )
    )
  );

-- No direct UPDATE/DELETE grant: status changes go through the RPC below.

-- Before a new call rings: cap call spam and retire older ringing calls in
-- the same conversation.
create or replace function public.cgf_video_call_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.video_calls v
      where v.caller_id = new.caller_id and v.created_at > now() - interval '1 minute') >= 4 then
    raise exception 'Too many calls. Wait a minute and try again.';
  end if;
  update public.video_calls
     set status = case when status = 'ringing' then 'missed' else 'ended' end,
         ended_at = now()
   where conversation_id = new.conversation_id
     and status in ('ringing', 'active');
  new.created_at := now();
  return new;
end;
$$;
revoke all on function public.cgf_video_call_before_insert() from public, anon, authenticated;

drop trigger if exists cgf_video_call_before_insert on public.video_calls;
create trigger cgf_video_call_before_insert
  before insert on public.video_calls
  for each row execute function public.cgf_video_call_before_insert();

-- 2. Status changes (only the two people on the call) ----------------------
--   callee: ringing -> active | declined
--   caller: ringing -> cancelled
--   either: ringing -> missed (no answer), active -> ended
create or replace function public.cgf_set_call_status(p_call uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v public.video_calls;
begin
  if me is null then raise exception 'Sign in to continue.'; end if;
  select * into v from public.video_calls where id = p_call for update;
  if not found or (v.caller_id <> me and v.callee_id <> me) then
    raise exception 'Call not found.';
  end if;
  if v.status = p_status then return v.status; end if;
  if v.status in ('declined', 'cancelled', 'missed', 'ended') then return v.status; end if;
  if v.status = 'ringing' and p_status = 'active' and me = v.callee_id then
    update public.video_calls set status = 'active', answered_at = now() where id = p_call;
  elsif v.status = 'ringing' and p_status = 'declined' and me = v.callee_id then
    update public.video_calls set status = 'declined', ended_at = now() where id = p_call;
  elsif v.status = 'ringing' and p_status = 'cancelled' and me = v.caller_id then
    update public.video_calls set status = 'cancelled', ended_at = now() where id = p_call;
  elsif v.status = 'ringing' and p_status = 'missed' then
    update public.video_calls set status = 'missed', ended_at = now() where id = p_call;
  elsif v.status = 'active' and p_status = 'ended' then
    update public.video_calls set status = 'ended', ended_at = now() where id = p_call;
  elsif v.status = 'ringing' and p_status = 'ended' then
    update public.video_calls set status = case when me = v.caller_id then 'cancelled' else 'declined' end, ended_at = now() where id = p_call;
  else
    raise exception 'That call change is not allowed.';
  end if;
  return (select status from public.video_calls where id = p_call);
end;
$$;
revoke all on function public.cgf_set_call_status(uuid, text) from public, anon;
grant execute on function public.cgf_set_call_status(uuid, text) to authenticated;

-- 3. Realtime: callee's app hears new calls; signaling is private ----------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'video_calls'
  ) then
    alter publication supabase_realtime add table public.video_calls;
  end if;
end;
$$;

-- Helper for the realtime.messages policies: is the signed-in user on the
-- call named by topic "call:<uuid>"? Recent calls only.
create or replace function public.cgf_on_call_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_topic is null or p_topic !~ '^call:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then false
    else exists (
      select 1 from public.video_calls v
      where v.id = substr(p_topic, 6)::uuid
        and (v.caller_id = auth.uid() or v.callee_id = auth.uid())
        and v.created_at > now() - interval '6 hours'
    )
  end;
$$;
revoke all on function public.cgf_on_call_topic(text) from public, anon;
grant execute on function public.cgf_on_call_topic(text) to authenticated;

drop policy if exists "cgf call signaling read" on realtime.messages;
create policy "cgf call signaling read" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.cgf_on_call_topic((select realtime.topic()))
  );
drop policy if exists "cgf call signaling send" on realtime.messages;
create policy "cgf call signaling send" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and public.cgf_on_call_topic((select realtime.topic()))
  );

-- 4. Alert prefs: one more switch (on by default) --------------------------
alter table public.message_alert_prefs
  add column if not exists calls_enabled boolean not null default true;

-- 5. Alert the callee (push + email) through notify-new-message ------------
create or replace function public.cgf_video_call_alert_hook()
returns trigger
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  secret text;
begin
  begin
    select decrypted_secret into secret from vault.decrypted_secrets where name = 'message_alert_hook_secret' limit 1;
    if secret is null or secret = '' then return null; end if;
    perform net.http_post(
      url := 'https://igqxmqirscpurssbuacu.supabase.co/functions/v1/notify-new-message',
      body := jsonb_build_object(
        'type', 'INSERT',
        'table', 'video_calls',
        'record', jsonb_build_object(
          'id', new.id,
          'conversation_id', new.conversation_id,
          'caller_id', new.caller_id,
          'callee_id', new.callee_id,
          'created_at', new.created_at
        )
      ),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cgf-hook', secret),
      timeout_milliseconds := 8000
    );
  exception when others then
    return null;
  end;
  return null;
end;
$$;
revoke all on function public.cgf_video_call_alert_hook() from public, anon, authenticated;

drop trigger if exists cgf_video_call_alert on public.video_calls;
create trigger cgf_video_call_alert
  after insert on public.video_calls
  for each row execute function public.cgf_video_call_alert_hook();

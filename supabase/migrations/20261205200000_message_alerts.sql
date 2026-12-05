-- Message alerts: email + phone (Web Push) when a trainer or client
-- sends a chat message. Applied to project igqxmqirscpurssbuacu on
-- 5 Dec 2026. Safe to run again.
--
-- Flow: insert on public.direct_messages -> trigger cgf_message_alert_hook
-- -> net.http_post to the notify-new-message edge function. The function
-- checks the recipient's prefs, sends one email per sender/recipient pair
-- per 10 minutes (Resend), and a push to every saved phone/browser.
--
-- Secrets live in Supabase Vault (never in this repo):
--   resend_api_key            existing, shared with the beta/new-account alerts
--   resend_from_email         optional; defaults to "Curly Gurl Fitness <onboarding@resend.dev>"
--   message_alert_hook_secret random, created below; the trigger sends it, the function checks it
--   vapid_private_key         created by the function on first run (never leaves Supabase)
--   vapid_public_key          created with it; also hard-coded in push-alerts.js
-- pg_net stays in public (not relocatable). Do not move it.

-- 1. Phone/browser push subscriptions -------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint text not null,
  keys jsonb not null,
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_unique unique (endpoint),
  constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  constraint push_subscriptions_keys_shape check (
    jsonb_typeof(keys) = 'object'
    and coalesce(keys->>'p256dh', '') <> ''
    and coalesce(keys->>'auth', '') <> ''
  )
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

drop policy if exists "cgf push subs read own" on public.push_subscriptions;
create policy "cgf push subs read own" on public.push_subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "cgf push subs insert own" on public.push_subscriptions;
create policy "cgf push subs insert own" on public.push_subscriptions
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "cgf push subs update own" on public.push_subscriptions;
create policy "cgf push subs update own" on public.push_subscriptions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "cgf push subs delete own" on public.push_subscriptions;
create policy "cgf push subs delete own" on public.push_subscriptions
  for delete to authenticated using ((select auth.uid()) = user_id);

-- A phone that signs into a different account takes its endpoint along, so
-- the old account stops getting that phone's alerts. Only the caller's own
-- row is ever written.
create or replace function public.cgf_save_push_subscription(sub_endpoint text, sub_p256dh text, sub_auth text, sub_agent text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in to continue.'; end if;
  if sub_endpoint is null or sub_endpoint !~ '^https://' or char_length(sub_endpoint) > 1000 then
    raise exception 'Bad push endpoint.';
  end if;
  if coalesce(sub_p256dh, '') = '' or coalesce(sub_auth, '') = ''
     or char_length(sub_p256dh) > 200 or char_length(sub_auth) > 100 then
    raise exception 'Bad push keys.';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, keys, user_agent)
  values (auth.uid(), sub_endpoint, jsonb_build_object('p256dh', sub_p256dh, 'auth', sub_auth), left(coalesce(sub_agent, ''), 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, keys = excluded.keys, user_agent = excluded.user_agent, created_at = now();
end;
$$;
revoke all on function public.cgf_save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.cgf_save_push_subscription(text, text, text, text) to authenticated;

-- 2. Per-user message alert preferences (both default on) ------------------
create table if not exists public.message_alert_prefs (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  email_enabled boolean not null default true,
  push_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.message_alert_prefs enable row level security;
revoke all on public.message_alert_prefs from public, anon;
grant select, insert, update on public.message_alert_prefs to authenticated;

drop policy if exists "cgf alert prefs read own" on public.message_alert_prefs;
create policy "cgf alert prefs read own" on public.message_alert_prefs
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "cgf alert prefs insert own" on public.message_alert_prefs;
create policy "cgf alert prefs insert own" on public.message_alert_prefs
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "cgf alert prefs update own" on public.message_alert_prefs;
create policy "cgf alert prefs update own" on public.message_alert_prefs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 3. Email throttle (service role only; RLS on, no policies) ---------------
create table if not exists public.message_email_throttle (
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  last_sent_at timestamptz not null default now(),
  primary key (sender_id, recipient_id)
);
alter table public.message_email_throttle enable row level security;
revoke all on public.message_email_throttle from public, anon, authenticated;

-- Atomically claims the email slot for a pair. True = send now.
create or replace function public.cgf_claim_message_email(p_sender uuid, p_recipient uuid, p_window_seconds integer default 600)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare claimed boolean;
begin
  insert into public.message_email_throttle (sender_id, recipient_id, last_sent_at)
  values (p_sender, p_recipient, now())
  on conflict (sender_id, recipient_id) do update
    set last_sent_at = now()
    where public.message_email_throttle.last_sent_at < now() - make_interval(secs => greatest(p_window_seconds, 0))
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
revoke all on function public.cgf_claim_message_email(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.cgf_claim_message_email(uuid, uuid, integer) to service_role;

-- Gives a failed email its slot back so the next message can try again.
create or replace function public.cgf_release_message_email(p_sender uuid, p_recipient uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.message_email_throttle where sender_id = p_sender and recipient_id = p_recipient;
$$;
revoke all on function public.cgf_release_message_email(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cgf_release_message_email(uuid, uuid) to service_role;

-- 4. Secrets for the edge function (service role only) --------------------
create or replace function public.cgf_message_alert_config()
returns jsonb
language sql
security definer
set search_path = public, vault
as $$
  select jsonb_build_object(
    'hook_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'message_alert_hook_secret' limit 1),
    'resend_api_key', (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1),
    'resend_from_email', (select decrypted_secret from vault.decrypted_secrets where name = 'resend_from_email' limit 1),
    'vapid_public_key', (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public_key' limit 1),
    'vapid_private_key', (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private_key' limit 1)
  );
$$;
revoke all on function public.cgf_message_alert_config() from public, anon, authenticated;
grant execute on function public.cgf_message_alert_config() to service_role;

-- Stores a VAPID pair once. A second call never replaces an existing pair,
-- so phones that already subscribed keep working.
create or replace function public.cgf_store_vapid_keys(p_public text, p_private text)
returns boolean
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  if exists (select 1 from vault.secrets where name = 'vapid_private_key') then
    return false;
  end if;
  perform vault.create_secret(p_private, 'vapid_private_key', 'Web Push VAPID private key (message alerts)');
  perform vault.create_secret(p_public, 'vapid_public_key', 'Web Push VAPID public key (message alerts)');
  return true;
end;
$$;
revoke all on function public.cgf_store_vapid_keys(text, text) from public, anon, authenticated;
grant execute on function public.cgf_store_vapid_keys(text, text) to service_role;

-- Random hook secret, generated inside the database.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'message_alert_hook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'message_alert_hook_secret', 'Shared secret: direct_messages trigger -> notify-new-message');
  end if;
end;
$$;

-- 5. Trigger: hand each new message to the edge function -------------------
create or replace function public.cgf_message_alert_hook()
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
        'table', 'direct_messages',
        'record', jsonb_build_object(
          'id', new.id,
          'conversation_id', new.conversation_id,
          'sender_id', new.sender_id,
          'body', new.body,
          'created_at', new.created_at
        )
      ),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cgf-hook', secret),
      timeout_milliseconds := 8000
    );
  exception when others then
    -- an alert problem must never block a message
    return null;
  end;
  return null;
end;
$$;
revoke all on function public.cgf_message_alert_hook() from public, anon, authenticated;

drop trigger if exists cgf_message_alert on public.direct_messages;
create trigger cgf_message_alert
  after insert on public.direct_messages
  for each row execute function public.cgf_message_alert_hook();

-- TURN credentials (Cloudflare Realtime) and exclusive call-ring claim.
-- Applied to project igqxmqirscpurssbuacu on 5 Dec 2026. Additive and safe
-- to run again.
--
-- The get-turn-credentials edge function (JWT required) reads
-- public.cgf_turn_config() and mints short-lived ICE servers. If the
-- Vault secrets turn_key_id / turn_key_secret are missing, it returns
-- STUN only. Secrets are not created here; add them after the Cloudflare
-- TURN key exists.
--
-- notify-new-message claims a ring once per call (cgf_claim_call_ring),
-- re-sends the phone alert every 5 seconds for 30 seconds, then marks the
-- call missed (cgf_expire_ringing_call). Email is sent only on the first
-- alert.

alter table public.video_calls
  add column if not exists ring_claimed_at timestamptz;

-- First alert wins. Later retries or a second hook skip the ring loop.
create or replace function public.cgf_claim_call_ring(p_call uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare claimed boolean;
begin
  update public.video_calls
     set ring_claimed_at = now()
   where id = p_call
     and status = 'ringing'
     and ring_claimed_at is null
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
revoke all on function public.cgf_claim_call_ring(uuid) from public, anon, authenticated;
grant execute on function public.cgf_claim_call_ring(uuid) to service_role;

-- Marks a still-ringing call as missed (used when nobody answers in 30s).
create or replace function public.cgf_expire_ringing_call(p_call uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare st text;
begin
  update public.video_calls
     set status = 'missed', ended_at = now()
   where id = p_call
     and status = 'ringing'
  returning status into st;
  if st is not null then return st; end if;
  return (select status from public.video_calls where id = p_call);
end;
$$;
revoke all on function public.cgf_expire_ringing_call(uuid) from public, anon, authenticated;
grant execute on function public.cgf_expire_ringing_call(uuid) to service_role;

-- Cloudflare TURN key (service role only). Missing row = STUN fallback.
create or replace function public.cgf_turn_config()
returns jsonb
language sql
security definer
set search_path = public, vault
as $$
  select jsonb_build_object(
    'turn_key_id', (select decrypted_secret from vault.decrypted_secrets where name = 'turn_key_id' limit 1),
    'turn_key_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'turn_key_secret' limit 1)
  );
$$;
revoke all on function public.cgf_turn_config() from public, anon, authenticated;
grant execute on function public.cgf_turn_config() to service_role;

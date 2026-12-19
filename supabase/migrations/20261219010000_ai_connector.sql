-- Personal AI app connections for Curly Gurl Fitness.
-- A signed-in person (client, personal account, or trainer) creates a
-- named token. The plaintext token is returned once. Only a SHA-256 hash
-- is stored. The MCP edge function cgf-mcp looks up that hash.
--
-- Run this in the Supabase SQL editor for project igqxmqirscpurssbuacu.
-- Safe to run more than once.

create table if not exists public.ai_connector_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  label text not null,
  token_hash text not null,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint ai_connector_tokens_label_len check (char_length(btrim(label)) between 1 and 40),
  constraint ai_connector_tokens_hash_len check (char_length(token_hash) = 64),
  constraint ai_connector_tokens_prefix_len check (char_length(token_prefix) between 4 and 16)
);

create unique index if not exists ai_connector_tokens_hash_uidx
  on public.ai_connector_tokens (token_hash);

create index if not exists ai_connector_tokens_owner_created_idx
  on public.ai_connector_tokens (owner_id, created_at desc);

alter table public.ai_connector_tokens enable row level security;
alter table public.ai_connector_tokens force row level security;

revoke all on table public.ai_connector_tokens from public, anon, authenticated;
grant select on table public.ai_connector_tokens to authenticated;

drop policy if exists "cgf ai connector owner read" on public.ai_connector_tokens;
create policy "cgf ai connector owner read"
  on public.ai_connector_tokens
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

-- Create a named connection. The plaintext token is returned once.
-- Only the SHA-256 hash is stored.
create or replace function public.cgf_create_ai_connector_token(p_label text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_label text;
  raw_token text;
  hashed text;
  prefix text;
  row_id uuid;
  created timestamptz;
  active_count integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = auth.uid()) then
    raise exception 'Sign in to continue.';
  end if;

  clean_label := left(btrim(regexp_replace(coalesce(p_label, ''), '\s+', ' ', 'g')), 40);
  if clean_label = '' then
    raise exception 'Name this connection, for example Grok Bot.';
  end if;

  select count(*) into active_count
  from public.ai_connector_tokens
  where owner_id = auth.uid()
    and revoked_at is null;
  if active_count >= 20 then
    raise exception 'Revoke an unused connection before adding another.';
  end if;

  raw_token := 'cgf_' || encode(extensions.gen_random_bytes(32), 'hex');
  hashed := encode(sha256(convert_to(raw_token, 'UTF8')), 'hex');
  prefix := left(raw_token, 12);

  insert into public.ai_connector_tokens (owner_id, label, token_hash, token_prefix)
  values (auth.uid(), clean_label, hashed, prefix)
  returning id, created_at into row_id, created;

  return jsonb_build_object(
    'id', row_id,
    'label', clean_label,
    'token', raw_token,
    'token_prefix', prefix,
    'created_at', created
  );
end;
$$;

create or replace function public.cgf_list_ai_connector_tokens()
returns table (
  id uuid,
  label text,
  token_prefix text,
  created_at timestamptz,
  last_used_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  return query
    select t.id, t.label, t.token_prefix, t.created_at, t.last_used_at
    from public.ai_connector_tokens t
    where t.owner_id = auth.uid()
      and t.revoked_at is null
    order by t.created_at desc;
end;
$$;

create or replace function public.cgf_revoke_ai_connector_token(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  update public.ai_connector_tokens
  set revoked_at = now()
  where id = p_id
    and owner_id = auth.uid()
    and revoked_at is null;
  if not found then
    raise exception 'That connection is already gone.';
  end if;
end;
$$;

revoke all on function public.cgf_create_ai_connector_token(text) from public, anon;
revoke all on function public.cgf_list_ai_connector_tokens() from public, anon;
revoke all on function public.cgf_revoke_ai_connector_token(uuid) from public, anon;
grant execute on function public.cgf_create_ai_connector_token(text) to authenticated;
grant execute on function public.cgf_list_ai_connector_tokens() to authenticated;
grant execute on function public.cgf_revoke_ai_connector_token(uuid) to authenticated;

notify pgrst, 'reload schema';

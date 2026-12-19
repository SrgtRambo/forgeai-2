create table if not exists public.forge_connection_secrets (
  owner_id uuid not null references auth.users(id) on delete cascade,
  connector text not null,
  secret_name text not null,
  secret_value text not null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, connector, secret_name),
  constraint forge_connection_secrets_value_nonempty check (char_length(secret_value) > 0)
);

create index if not exists forge_connection_secrets_owner_idx
  on public.forge_connection_secrets(owner_id, connector);

alter table public.forge_connection_secrets enable row level security;
revoke all on public.forge_connection_secrets from anon, authenticated;
grant select, insert, update, delete on public.forge_connection_secrets to authenticated;
revoke select on public.forge_connection_secrets from authenticated;

drop policy if exists "Owners manage their own connection secrets" on public.forge_connection_secrets;
create policy "Owners manage their own connection secrets"
  on public.forge_connection_secrets
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

create table if not exists public.forge_connector_idempotency (
  owner_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null,
  connector text not null,
  action text not null,
  provider_id text,
  created_at timestamptz not null default now(),
  primary key (owner_id, idempotency_key)
);

create index if not exists forge_connector_idempotency_owner_idx
  on public.forge_connector_idempotency(owner_id, created_at desc);

alter table public.forge_connector_idempotency enable row level security;
revoke all on public.forge_connector_idempotency from anon, authenticated;
grant select, insert, update, delete on public.forge_connector_idempotency to authenticated;

drop policy if exists "Owners manage their own idempotency keys" on public.forge_connector_idempotency;
create policy "Owners manage their own idempotency keys"
  on public.forge_connector_idempotency
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

grant select, insert, update, delete on public.forge_connection_secrets to service_role;
grant select, insert, update, delete on public.forge_connector_idempotency to service_role;

-- Secure, revocable, read-only project sharing.
-- Apply this migration in the Foundable/Supabase database before enabling share links.
create table if not exists public.forge_project_shares (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.forge_projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  constraint forge_project_shares_token_length check (char_length(token) between 32 and 128)
);

create index if not exists forge_project_shares_project_idx
  on public.forge_project_shares(project_id, created_at desc);

alter table public.forge_project_shares enable row level security;
revoke all on public.forge_project_shares from anon, authenticated;
grant select, insert, update, delete on public.forge_project_shares to authenticated;

drop policy if exists "Owners manage their project shares" on public.forge_project_shares;
drop policy if exists "Owners manage their project shares" on public.forge_project_shares;
drop policy if exists "Owners read their project shares" on public.forge_project_shares;
drop policy if exists "Owners create their project shares" on public.forge_project_shares;
drop policy if exists "Owners update their project shares" on public.forge_project_shares;
drop policy if exists "Owners delete their project shares" on public.forge_project_shares;

create policy "Owners read their project shares"
  on public.forge_project_shares for select to authenticated
  using (
    owner_id = auth.uid()
    and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid())
  );

create policy "Owners create their project shares"
  on public.forge_project_shares for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid())
  );

create policy "Owners update their project shares"
  on public.forge_project_shares for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and exists (select 1 from public.forge_projects p where p.id = project_id and p.user_id = auth.uid())
  );

create policy "Owners delete their project shares"
  on public.forge_project_shares for delete to authenticated
  using (owner_id = auth.uid());


-- Link holders never touch the database directly. A narrow server route
-- (GET /api/share/:token) calls this lookup with the server key only.
-- SECURITY INVOKER with an empty search_path, executable by service_role
-- alone (never PUBLIC, anon or authenticated), so a link cannot be
-- enumerated or read from a browser. It returns an allowlisted shape:
-- the raw token and owner id are never returned, and from the plan only
-- the business name, page labels and product part names pass through
-- (the owner's request facts, design internals and generated code do
-- not). The share only works while the sharer still owns the project.
create or replace function public.get_forge_shared_project(p_token text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'brief', p.brief,
    'category', p.category,
    'stage', p.stage,
    'plan', jsonb_strip_nulls(jsonb_build_object(
      'businessName', case when jsonb_typeof(p.plan -> 'businessName') = 'string' then p.plan -> 'businessName' end,
      'pages', case when jsonb_typeof(p.plan -> 'pages') = 'array' then (
        select coalesce(jsonb_agg(jsonb_build_object('key', e -> 'key', 'label', e -> 'label')), '[]'::jsonb)
        from jsonb_array_elements(p.plan -> 'pages') e
        where jsonb_typeof(e) = 'object'
      ) end,
      'product', case when jsonb_typeof(p.plan -> 'product') = 'object' then (
        select coalesce(jsonb_object_agg(k, true), '{}'::jsonb)
        from jsonb_object_keys(p.plan -> 'product') k
      ) end
    )),
    'created_at', p.created_at,
    'shared_at', s.created_at,
    'expires_at', s.expires_at
  )
  from public.forge_project_shares s
  join public.forge_projects p on p.id = s.project_id and p.user_id = s.owner_id
  where char_length(p_token) between 32 and 128
    and s.token = p_token
    and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
  limit 1;
$$;

revoke all on function public.get_forge_shared_project(text) from public, anon, authenticated;
grant execute on function public.get_forge_shared_project(text) to service_role;
grant select, insert, update, delete on public.forge_project_shares to service_role;
grant select on public.forge_projects to service_role;

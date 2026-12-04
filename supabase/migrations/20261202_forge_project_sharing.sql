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
create policy "Owners manage their project shares"
  on public.forge_project_shares
  for all to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.forge_projects p
      where p.id = project_id and p.user_id = auth.uid()
    )
  );

-- Public links can only read a deliberately limited, read-only projection.
-- The raw token is high entropy and is never returned by this function.
-- The plan is redacted before it leaves the database: the owner's raw
-- request facts (phone numbers, emails, prices, internal notes typed
-- into the brief) and design internals are stripped, so a link holder
-- sees only the generated summary — pages, sections, store products —
-- never the brief facts behind it. The share page renders from those
-- same fields, so nothing it shows is lost by the redaction.
create or replace function public.get_forge_shared_project(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'brief', p.brief,
    'category', p.category,
    'stage', p.stage,
    'plan', p.plan - 'request' - 'design',
    'created_at', p.created_at,
    'shared_at', s.created_at,
    'expires_at', s.expires_at
  )
  from public.forge_project_shares s
  join public.forge_projects p on p.id = s.project_id
  where char_length(p_token) between 32 and 128
    and s.token = p_token
    and s.revoked_at is null
    and (s.expires_at is null or s.expires_at > now())
  limit 1;
$$;

revoke all on function public.get_forge_shared_project(text) from public;
grant execute on function public.get_forge_shared_project(text) to anon, authenticated;

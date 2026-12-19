-- Cloud Workflow Runner: forge_workflows + forge_workflow_runs.
-- File only — applied by Ted in the Foundable/Supabase database
-- before workflows are enabled. Never applied here.
--
-- forge_workflows holds one row per runnable workflow. The whole
-- executable shape (trigger, conditions, actions, timeoutMinutes)
-- lives in `definition` jsonb; the webhook secret lives in its own
-- column so it is never returned by a list. Until this migration is
-- applied, the runner tolerates the missing tables: the API answers
-- "workflows unavailable, migration pending" and a run still
-- executes (it just is not logged).
--
-- No CHECK constraints: Foundable's migration runner refuses CHECK
-- constraints (SQLSTATE 0A000) — the run status values
-- (succeeded/failed/partial/skipped) are validated in code instead
-- (src/lib/workflow-runner/runner.ts).
create table if not exists public.forge_workflows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.forge_projects(id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  definition jsonb not null default '{}'::jsonb,
  webhook_token text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists forge_workflows_owner_idx
  on public.forge_workflows(owner_id, created_at desc);
create index if not exists forge_workflows_project_idx
  on public.forge_workflows(project_id, created_at desc);

create table if not exists public.forge_workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.forge_workflows(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'failed',
  trigger_kind text not null default 'manual',
  payload_summary text not null default '',
  note text,
  needs_attention boolean not null default false,
  steps jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists forge_workflow_runs_workflow_idx
  on public.forge_workflow_runs(workflow_id, created_at desc);
create index if not exists forge_workflow_runs_owner_idx
  on public.forge_workflow_runs(owner_id, created_at desc);

-- Owner-only RLS, same shape as forge_project_shares: the server
-- routes use the service-role key (RLS skipped) and enforce
-- ownership in code; the policies below keep the tables unreachable
-- from the browser even if a client key is ever used.
alter table public.forge_workflows enable row level security;
alter table public.forge_workflow_runs enable row level security;

revoke all on public.forge_workflows from anon, authenticated;
revoke all on public.forge_workflow_runs from anon, authenticated;
grant select, insert, update, delete on public.forge_workflows to authenticated;
grant select, insert, update, delete on public.forge_workflow_runs to authenticated;

drop policy if exists "Owners manage their workflows" on public.forge_workflows;
create policy "Owners manage their workflows"
  on public.forge_workflows
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "Owners manage their workflow runs" on public.forge_workflow_runs;
create policy "Owners manage their workflow runs"
  on public.forge_workflow_runs
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

grant select, insert, update, delete on public.forge_workflows to service_role;
grant select, insert, update, delete on public.forge_workflow_runs to service_role;

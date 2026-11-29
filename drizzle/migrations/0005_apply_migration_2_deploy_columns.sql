alter table public.forge_projects
  add column if not exists live_url text,
  add column if not exists vercel_project_id text;

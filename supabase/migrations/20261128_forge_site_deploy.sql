-- Approve & deploy to Vercel: record where a Forge project is live.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
-- Approval itself needs no new column: it is forge_projects.stage =
-- 'approved' (see src/lib/site-deploy.server.ts); saving a changed draft
-- resets the stage to 'draft', so a new draft needs approving again.
alter table public.forge_projects
  add column if not exists live_url text,
  add column if not exists vercel_project_id text;

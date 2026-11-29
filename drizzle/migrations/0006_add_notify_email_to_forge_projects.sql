-- Phase 2B: per-site owner email notification for form submissions.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
-- The owner enters their address in Studio (website builder, step 4);
-- the submit route mails them on each new submission via Foundable's
-- own mailer (src/lib/email.server.ts). Null means notifications off.
-- NOTE: no CHECK constraint on this column — Foundable's migration
-- runner refuses CHECK constraints on existing tables (SQLSTATE 0A000);
-- length/format is validated in the website instead.
alter table public.forge_projects
  add column if not exists notify_email text;

-- Phase 2B: per-site owner email notification for form submissions.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
-- The owner enters their address in Studio (website builder, step 4);
-- the submit route mails them on each new submission via Foundable's
-- own mailer (src/lib/email.server.ts). Null means notifications off.
alter table public.forge_projects
  add column if not exists notify_email text
    check (notify_email is null or (char_length(notify_email) between 3 and 254));

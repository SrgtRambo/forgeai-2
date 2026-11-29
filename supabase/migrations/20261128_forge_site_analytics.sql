-- Phase 2 connectors (§4.1): GA4 analytics + Search Console verification
-- on generated sites.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
-- The owner enters their GA4 measurement id and Google site verification
-- string in Studio (website builder, step 4); the download/deploy routes
-- read them and bake the gtag.js snippet + verification meta tag into the
-- built site (backend/src/site/build.js). Blank means no tracking.
-- NOTE: no CHECK constraint on these columns — Foundable's migration
-- runner refuses CHECK constraints on existing tables (SQLSTATE 0A000);
-- length/format is validated in the website instead.
alter table public.forge_projects
  add column if not exists ga4_measurement_id text,
  add column if not exists google_site_verification text;

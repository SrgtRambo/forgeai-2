-- Phase 2 connectors (§4.2): Google Calendar availability cache for
-- bookings.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
--
-- forge_site_calendar_cache holds the owner's busy times for one
-- project, refreshed by the connection-events handler
-- (src/lib/site-connection-events.server.ts) whenever Foundable posts
-- a watched calendar_event for that owner: the handler re-reads the
-- owner's calendar freeBusy (next 30 days, primary calendar) and
-- upserts the row. busy is an array of { start, end } ISO-8601
-- strings. The booking submit route reads this row only: a row that
-- exists can refuse a clashing booking with 409; no row, a missing
-- table, or any read error means today's behaviour (accept) — a
-- stale or missing cache never blocks a booking.
--
-- Same locked shape as forge_site_payment_keys: RLS enabled, no
-- grants at all to anon/authenticated/public, service_role only.
-- Reads and writes go through the server routes (service role) only.
-- NOTE: no CHECK constraints — Foundable's migration runner refuses
-- CHECK constraints on existing tables (SQLSTATE 0A000); the busy
-- shape is validated in code instead.
create table if not exists public.forge_site_calendar_cache (
  project_id uuid primary key references public.forge_projects(id) on delete cascade,
  busy jsonb not null default '[]',
  updated_at timestamptz not null default now()
);
alter table public.forge_site_calendar_cache enable row level security;
-- No anon/authenticated grants: reads and writes go through the server
-- routes (service role), so the owner's calendar data cannot be
-- reached from the browser. (Foundable gives new tables no access
-- until granted — error 42501 without this.)
revoke all on public.forge_site_calendar_cache from anon, authenticated, public;
grant select, insert, update, delete on public.forge_site_calendar_cache to service_role;

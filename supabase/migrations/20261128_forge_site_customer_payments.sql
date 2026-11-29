-- Phase 2C: per-site customer accounts/login + Stripe payments.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
--
-- Customer accounts are auth.users rows in Forge AI's own Supabase
-- project, scoped by user_metadata = { siteKey, role: "site_customer" };
-- no new auth table is needed.
--
-- stripe_secret_key: the site owner's own Stripe secret key (test mode
-- first — the server route refuses anything but sk_test_… until a
-- deliberate live-key cutover). Service-role-only: it is written and
-- read ONLY through the POST /api/site/payments-key and checkout server
-- routes (service role). No browser code ever selects it — every select
-- on forge_projects in the app names its columns explicitly without
-- this column — and no API ever returns it; the payments-key route
-- answers only { paymentsConfigured: boolean }. (RLS is table-level, so
-- the guarantee is enforced by those explicit column lists + the
-- server-only routes, not by a column-level policy; see the design doc
-- §2C.) Null means payments are not configured for the site.
-- NOTE: no CHECK constraint on this column — Foundable's migration
-- runner refuses CHECK constraints on existing tables (SQLSTATE 0A000);
-- the key format (sk_test_…) is validated by the payments-key route.
alter table public.forge_projects
  add column if not exists stripe_secret_key text;
-- The authenticated role inherits table-level privileges on
-- forge_projects, which would expose this secret column to browser
-- queries. Revoke it at column level; only service_role may touch it.
-- (Foundable's rehearsal checks this with has_column_privilege.)
revoke select, insert, update on public.forge_projects (stripe_secret_key) from authenticated, anon, public;
grant select, insert, update on public.forge_projects (stripe_secret_key) to service_role;
comment on column public.forge_projects.stripe_secret_key is
  'Owner Stripe secret key (test mode, sk_test_…) for this generated site. Service-role only: never select it from browser code and never return it from any API.';

-- Orders created by POST /api/site/checkout (one row per Stripe Checkout
-- Session). customer_id is the site-customer auth uid, null for guest
-- checkout. status follows Stripe: "open" while unpaid, "paid" once
-- payment_status is paid (confirmed server-side by the session lookup,
-- not by a webhook — webhook verification is future work, design doc §2C).
create table if not exists public.forge_site_orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.forge_projects(id) on delete cascade,
  customer_id uuid,
  stripe_session_id text not null unique,
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'usd' check (char_length(currency) = 3),
  status text not null default 'open',
  created_at timestamptz not null default now()
);
alter table public.forge_site_orders enable row level security;
-- No anon/authenticated grants: reads and writes go through the server
-- routes (service role), so the owner's key and the order book cannot
-- be reached from the browser.
create index if not exists forge_site_orders_project_idx
  on public.forge_site_orders (project_id, created_at desc);
create index if not exists forge_site_orders_session_idx
  on public.forge_site_orders (stripe_session_id);
-- Same access pattern as forge_site_submissions: service_role only,
-- nothing for anon/authenticated/public (Foundable gives new tables
-- no access until granted — error 42501 without this).
revoke all on public.forge_site_orders from anon, authenticated, public;
grant select, insert, update, delete on public.forge_site_orders to service_role;

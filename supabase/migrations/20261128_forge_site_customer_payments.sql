-- Phase 2C: per-site customer accounts/login + Stripe payments.
-- File only — applied by Jones in Foundable/Supabase. Never applied here.
--
-- Customer accounts are auth.users rows in Forge AI's own Supabase
-- project, scoped by user_metadata = { siteKey, role: "site_customer" };
-- no new auth table is needed.
--
-- stripe_secret_key: the site owner's own Stripe secret key (test mode
-- first — the server route refuses anything but sk_test_… until a
-- deliberate live-key cutover). It lives in its own locked table,
-- forge_site_payment_keys (see below), NOT as a column on
-- forge_projects — and it must never become one. WHY: a column on
-- forge_projects can never be service-role-only. The authenticated
-- role inherits table-level grants on forge_projects, and a
-- column-level REVOKE cannot override a table-level grant (a
-- table-level grant leaks to every new column added later, and
-- Foundable's rehearsal proved the column REVOKE does not hold).
-- So the secret lives in a separate table with RLS enabled and no
-- grants at all to anon/authenticated/public — only service_role.
-- It is written and read ONLY through the POST /api/site/payments-key
-- and checkout server routes (service role). No browser code ever
-- selects it — every select on forge_projects in the app names its
-- columns explicitly — and no API ever returns it; the payments-key
-- route answers only { paymentsConfigured: boolean }. Null (or no
-- row) means payments are not configured for the site.
-- NOTE: no CHECK constraint on stripe_secret_key — Foundable's
-- migration runner refuses CHECK constraints on existing tables
-- (SQLSTATE 0A000); the key format (sk_test_…) is validated by the
-- payments-key route.
create table if not exists public.forge_site_payment_keys (
  project_id uuid primary key references public.forge_projects(id) on delete cascade,
  stripe_secret_key text,
  updated_at timestamptz not null default now()
);
alter table public.forge_site_payment_keys enable row level security;
-- No anon/authenticated grants: reads and writes go through the server
-- routes (service role), so the owner's key cannot be reached from
-- the browser. (Foundable gives new tables no access until granted —
-- error 42501 without this.)
revoke all on public.forge_site_payment_keys from anon, authenticated, public;
grant select, insert, update, delete on public.forge_site_payment_keys to service_role;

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

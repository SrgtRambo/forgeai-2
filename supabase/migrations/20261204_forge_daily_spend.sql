-- Daily spend ledger for Forge AI generation: forge_daily_spend.
-- File only — applied by Ted in the Foundable/Supabase database
-- before the daily spend cap is enforced. Never applied here.
--
-- One row per UTC day ("YYYY-MM-DD") holding the total estimated
-- generation spend for that day across all users and providers
-- (src/lib/daily-spend.server.ts). The per-generation ceiling (R6)
-- stops one runaway run; this ledger is what stops a bad day from
-- burning the owner's whole credit across many small runs.
-- Until this migration is applied, the cap fails open honestly: the
-- store returns "unknown", generation proceeds, and the response's
-- cost object says dailyCapEnforced is false — it never blocks a
-- generation it cannot measure, and never pretends to enforce.
--
-- No CHECK constraints: Foundable's migration runner refuses CHECK
-- constraints (SQLSTATE 0A000) — the day format and non-negative
-- spend are validated in code instead (daily-spend.server.ts).
create table if not exists public.forge_daily_spend (
  day text primary key,
  spend_usd numeric(12, 6) not null default 0,
  updated_at timestamptz not null default now()
);

-- Total recorded spend for one UTC day; 0 when the day has no row.
create or replace function public.forge_daily_spend_total(p_day text)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce((select spend_usd from public.forge_daily_spend where day = p_day), 0);
$$;

-- Atomically add one attempt's cost to the day and return the new
-- total. One upsert, so concurrent generations record accurately even
-- though each run's pre-attempt check reads the total once at its
-- start (see the module header — enforcement can overshoot by at most
-- one generation's cost).
create or replace function public.forge_daily_spend_add(p_day text, p_cost_usd numeric)
returns numeric language plpgsql security invoker set search_path = '' as $$
declare total numeric;
begin
  insert into public.forge_daily_spend (day, spend_usd)
    values (p_day, p_cost_usd)
  on conflict (day) do update
    set spend_usd = forge_daily_spend.spend_usd + excluded.spend_usd,
        updated_at = now()
  returning spend_usd into total;
  return total;
end $$;

revoke all on function public.forge_daily_spend_total(text) from public, anon, authenticated;
grant execute on function public.forge_daily_spend_total(text) to service_role;
revoke all on function public.forge_daily_spend_add(text, numeric) from public, anon, authenticated;
grant execute on function public.forge_daily_spend_add(text, numeric) to service_role;

-- Owner-only RLS, same shape as forge_workflows: the server routes
-- use the service-role key (RLS skipped) and the functions above are
-- service_role-only, so the table stays unreachable from the browser
-- even if a client key is ever used.
alter table public.forge_daily_spend enable row level security;

grant select, insert, update, delete on public.forge_daily_spend to service_role;

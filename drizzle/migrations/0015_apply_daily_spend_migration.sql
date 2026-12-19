create table if not exists public.forge_daily_spend (
  day text primary key,
  spend_usd numeric(12, 6) not null default 0,
  updated_at timestamptz not null default now()
);

create or replace function public.forge_daily_spend_total(p_day text)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce((select spend_usd from public.forge_daily_spend where day = p_day), 0);
$$;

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

alter table public.forge_daily_spend enable row level security;

grant select, insert, update, delete on public.forge_daily_spend to service_role;

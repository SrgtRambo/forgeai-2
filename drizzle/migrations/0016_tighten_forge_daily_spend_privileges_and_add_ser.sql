revoke all on public.forge_daily_spend from public, anon, authenticated;
revoke all on public.forge_daily_spend from service_role;
grant select, insert, update, delete on public.forge_daily_spend to service_role;

drop policy if exists "service role manages daily spend" on public.forge_daily_spend;
create policy "service role manages daily spend"
  on public.forge_daily_spend
  for all to service_role
  using (true)
  with check (true);

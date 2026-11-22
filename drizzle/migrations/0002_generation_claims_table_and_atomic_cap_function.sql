create table public.forge_generation_claims (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
create index forge_generation_claims_user_idx on public.forge_generation_claims (user_id, created_at);
create index forge_generation_claims_time_idx on public.forge_generation_claims (created_at);
select private.service_rows('public.forge_generation_claims'::regclass);

create or replace function public.forge_claim_generation(p_user uuid, p_user_limit int, p_user_window_minutes int, p_daily_cap int)
returns text language plpgsql security invoker set search_path = '' as $$
declare u int; d int;
begin
  perform pg_advisory_xact_lock(hashtext('forge_generation_claims'));
  select count(*) into d from public.forge_generation_claims where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  if d >= p_daily_cap then return 'daily_cap'; end if;
  select count(*) into u from public.forge_generation_claims where user_id = p_user and created_at >= now() - make_interval(mins => p_user_window_minutes);
  if u >= p_user_limit then return 'user_limit'; end if;
  insert into public.forge_generation_claims (user_id) values (p_user);
  delete from public.forge_generation_claims where created_at < now() - interval '3 days';
  return 'ok';
end $$;
revoke all on function public.forge_claim_generation(uuid,int,int,int) from public, anon, authenticated;
grant execute on function public.forge_claim_generation(uuid,int,int,int) to service_role;

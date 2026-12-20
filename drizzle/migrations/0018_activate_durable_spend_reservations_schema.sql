create table if not exists public.forge_spend_reservations (
  request_id text primary key,
  owner_id uuid not null,
  endpoint text not null,
  input_hash text not null,
  day text not null,
  reserved_micro bigint not null,
  settled_micro bigint,
  state text not null default 'reserved',
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

alter table public.forge_spend_reservations enable row level security;
revoke all on public.forge_spend_reservations from public, anon, authenticated;
grant select, insert, update, delete on public.forge_spend_reservations to service_role;
create policy forge_spend_reservations_service_only on public.forge_spend_reservations
  for all to service_role using (true) with check (true);

create or replace function public.forge_spend_reserve(
  p_day text, p_request_id text, p_owner uuid, p_endpoint text, p_input_hash text,
  p_reserve_micro bigint, p_cap_micro bigint)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare cur numeric; r public.forge_spend_reservations%rowtype;
begin
  if p_reserve_micro is null or p_reserve_micro < 0 or p_cap_micro is null or p_cap_micro <= 0
     or p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,64}$' or p_day !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'invalid spend reservation arguments';
  end if;
  insert into public.forge_daily_spend (day, spend_usd) values (p_day, 0) on conflict (day) do nothing;
  select spend_usd into cur from public.forge_daily_spend where day = p_day for update;
  select * into r from public.forge_spend_reservations where request_id = p_request_id;
  if found then
    if r.owner_id <> p_owner or r.endpoint <> p_endpoint or r.input_hash <> p_input_hash then
      return jsonb_build_object('status', 'binding_mismatch');
    end if;
    if r.day <> p_day then return jsonb_build_object('status', 'stale_day'); end if;
    if r.state = 'settled' then return jsonb_build_object('status', 'replay_settled'); end if;
    return jsonb_build_object('status', 'replay_pending');
  end if;
  if (cur * 1000000) + p_reserve_micro > p_cap_micro then
    return jsonb_build_object('status', 'cap_exceeded', 'total_micro', ceil(cur * 1000000)::bigint);
  end if;
  insert into public.forge_spend_reservations (request_id, owner_id, endpoint, input_hash, day, reserved_micro)
    values (p_request_id, p_owner, p_endpoint, p_input_hash, p_day, p_reserve_micro);
  update public.forge_daily_spend set spend_usd = spend_usd + (p_reserve_micro::numeric / 1000000), updated_at = now()
    where day = p_day returning spend_usd into cur;
  return jsonb_build_object('status', 'reserved', 'total_micro', ceil(cur * 1000000)::bigint);
end $$;

create or replace function public.forge_spend_settle(p_request_id text, p_owner uuid, p_actual_micro bigint)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.forge_spend_reservations%rowtype;
begin
  if p_actual_micro is null or p_actual_micro < 0 then raise exception 'invalid actual spend'; end if;
  select * into r from public.forge_spend_reservations where request_id = p_request_id;
  if not found or r.owner_id <> p_owner then return jsonb_build_object('status', 'not_found'); end if;
  perform 1 from public.forge_daily_spend where day = r.day for update;
  select * into r from public.forge_spend_reservations where request_id = p_request_id for update;
  if r.state = 'settled' then return jsonb_build_object('status', 'already_settled'); end if;
  update public.forge_daily_spend
    set spend_usd = greatest(0, spend_usd - (r.reserved_micro::numeric / 1000000) + (p_actual_micro::numeric / 1000000)), updated_at = now()
    where day = r.day;
  update public.forge_spend_reservations set state = 'settled', settled_micro = p_actual_micro, settled_at = now()
    where request_id = p_request_id;
  return jsonb_build_object('status', 'settled');
end $$;

revoke all on function public.forge_spend_reserve(text, text, uuid, text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.forge_spend_reserve(text, text, uuid, text, text, bigint, bigint) to service_role;
revoke all on function public.forge_spend_settle(text, uuid, bigint) from public, anon, authenticated;
grant execute on function public.forge_spend_settle(text, uuid, bigint) to service_role;

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.forge_spend_reservations'::regclass)
     or has_table_privilege('anon', 'public.forge_spend_reservations', 'select')
     or has_table_privilege('authenticated', 'public.forge_spend_reservations', 'select')
     or has_function_privilege('anon', 'public.forge_spend_reserve(text,text,uuid,text,text,bigint,bigint)', 'execute')
     or has_function_privilege('authenticated', 'public.forge_spend_reserve(text,text,uuid,text,text,bigint,bigint)', 'execute')
     or has_function_privilege('anon', 'public.forge_spend_settle(text,uuid,bigint)', 'execute')
     or has_function_privilege('authenticated', 'public.forge_spend_settle(text,uuid,bigint)', 'execute')
     or not has_function_privilege('service_role', 'public.forge_spend_reserve(text,text,uuid,text,text,bigint,bigint)', 'execute')
     or not has_function_privilege('service_role', 'public.forge_spend_settle(text,uuid,bigint)', 'execute') then
    raise exception 'spend reservation postcondition failed';
  end if;
end $$;

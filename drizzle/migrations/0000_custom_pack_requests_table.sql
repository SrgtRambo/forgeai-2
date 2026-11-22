create table public.custom_pack_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 200),
  product_type text not null check (char_length(product_type) between 1 and 120),
  demo_date date not null,
  column_names text not null check (char_length(btrim(column_names)) between 1 and 3000),
  template_filename text check (char_length(template_filename) <= 200),
  created_at timestamptz not null default now()
);
select private.anyone_adds('public.custom_pack_requests');
select private.admins_change('public.custom_pack_requests', '{select}');
select private.only_columns('public.custom_pack_requests', '{email,product_type,demo_date,column_names,template_filename}', '{}', '{anon,authenticated}');
select private.email_owner('public.custom_pack_requests', 'New custom demo pack request');
insert into public.admins (email) select current_setting('foundable.owner_email', true) where current_setting('foundable.owner_email', true) <> '' on conflict do nothing;

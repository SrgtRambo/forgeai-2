create table public.forge_business_profiles (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  business_name text not null default '' check (char_length(business_name) <= 80),
  description text not null default '' check (char_length(description) <= 500),
  industry text not null default '' check (char_length(industry) <= 60),
  voice text not null default '' check (char_length(voice) <= 200),
  audience text not null default '' check (char_length(audience) <= 200),
  colors text not null default '' check (char_length(colors) <= 120),
  services text not null default '' check (char_length(services) <= 600),
  goals text not null default '' check (char_length(goals) <= 400),
  asset_refs text not null default '' check (char_length(asset_refs) <= 600),
  updated_at timestamptz not null default now()
);
select private.own_rows('public.forge_business_profiles', 'user_id', '{select,insert,update,delete}');
select private.only_columns('public.forge_business_profiles',
  '{user_id,business_name,description,industry,voice,audience,colors,services,goals,asset_refs,updated_at}',
  '{business_name,description,industry,voice,audience,colors,services,goals,asset_refs,updated_at}');

alter table public.forge_projects add column category text not null default 'website';

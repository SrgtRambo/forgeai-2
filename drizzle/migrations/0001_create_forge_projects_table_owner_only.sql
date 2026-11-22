create table public.forge_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  brief text not null check (char_length(brief) <= 2000),
  stage text not null default 'draft' check (stage in ('draft')),
  plan jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index forge_projects_user_idx on public.forge_projects (user_id, updated_at desc);
select private.own_rows('public.forge_projects', 'user_id', '{select,insert,update,delete}');

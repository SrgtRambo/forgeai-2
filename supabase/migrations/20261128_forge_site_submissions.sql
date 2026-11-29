create table if not exists public.forge_site_submissions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.forge_projects(id) on delete cascade,
  type text not null check (type in ('contact', 'booking')),
  name text not null check (char_length(name) between 1 and 100),
  -- Email is null for phone-only bookings; contact submissions always carry
  -- one (enforced by the server validation + the checks below).
  email text check (email is null or (char_length(email) between 3 and 254)),
  phone text check (phone is null or char_length(phone) <= 30),
  message text not null check (char_length(message) between 1 and 2000),
  booking_date date,
  booking_time time,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'new' check (status in ('new', 'read', 'archived')),
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null),
  check (type <> 'contact' or email is not null)
);
alter table public.forge_site_submissions enable row level security;
-- No anon/authenticated grants: writes and reads go through the server routes
-- below (service role), so server-side validation and ownership checks cannot
-- be bypassed. Deliberately NOT private.anyone_adds.
create index if not exists forge_site_submissions_project_idx
  on public.forge_site_submissions (project_id, created_at desc);
-- Foundable's database gives new tables no access until granted
-- (error 42501 without this): the server routes run as service_role,
-- so grant it explicitly and revoke from everyone else.
revoke all on public.forge_site_submissions from anon, authenticated, public;
grant select, insert, update, delete on public.forge_site_submissions to service_role;

-- Migration 0003: Academic Years, Semesters, Departments & Authority Assignments

create table if not exists public.academic_years (
  id uuid primary key default gen_random_uuid(),
  label text not null unique, -- e.g. '2026-27'
  start_date date not null,
  end_date date not null,
  is_current boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date > start_date)
);

create trigger trg_academic_years_updated_at
before update on public.academic_years
for each row execute function public.set_updated_at();

create unique index if not exists idx_academic_years_single_current
  on public.academic_years (is_current) where is_current = true;

create table if not exists public.semesters (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_number integer not null check (semester_number between 1 and 8),
  label text not null, -- e.g. 'Odd Semester (Sem 5)'
  start_date date not null,
  end_date date not null,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(academic_year_id, semester_number),
  check (end_date > start_date)
);

create trigger trg_semesters_updated_at
before update on public.semesters
for each row execute function public.set_updated_at();

create unique index if not exists idx_semesters_single_current
  on public.semesters (is_current) where is_current = true;

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  short_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_departments_updated_at
before update on public.departments
for each row execute function public.set_updated_at();

create table if not exists public.department_authority_assignments (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  authority_role public.app_role not null check (authority_role in ('department_head', 'hod')),
  is_active boolean not null default true,
  effective_from date not null default current_date,
  effective_to date,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(department_id, user_id, authority_role)
);

alter table public.academic_years enable row level security;
alter table public.semesters enable row level security;
alter table public.departments enable row level security;
alter table public.department_authority_assignments enable row level security;

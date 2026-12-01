-- Migration 0004: Classes (Configurable Sections A-E+) and Class Admin Assignments

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  year_of_study integer not null check (year_of_study between 1 and 5),
  section text not null check (char_length(trim(section)) between 1 and 10),
  display_name text generated always as (
    'Year ' || year_of_study::text || ' - Sec ' || upper(trim(section))
  ) stored,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(department_id, academic_year_id, semester_id, year_of_study, section)
);

create trigger trg_classes_updated_at
before update on public.classes
for each row execute function public.set_updated_at();

create table if not exists public.class_admin_assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  staff_id text,
  is_active boolean not null default true,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(class_id, user_id)
);

alter table public.classes enable row level security;
alter table public.class_admin_assignments enable row level security;

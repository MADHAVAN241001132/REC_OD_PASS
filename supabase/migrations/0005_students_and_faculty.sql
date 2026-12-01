-- Migration 0005: Faculty, Students & Student Enrollments

create table if not exists public.faculty (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles(id) on delete set null,
  staff_id text not null unique,
  full_name text not null,
  email text not null unique,
  department_id uuid not null references public.departments(id) on delete restrict,
  designation text not null default 'Assistant Professor',
  is_active boolean not null default true,
  legacy_source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_faculty_updated_at
before update on public.faculty
for each row execute function public.set_updated_at();

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles(id) on delete set null,
  roll_no text not null unique,
  register_no text,
  full_name text not null,
  email text,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid references public.semesters(id) on delete restrict,
  year_of_study integer not null check (year_of_study between 1 and 5),
  section text not null,
  class_id uuid references public.classes(id) on delete set null,
  date_of_birth date, -- Sensitive: never exposed publicly
  is_active boolean not null default true,
  legacy_source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_students_updated_at
before update on public.students
for each row execute function public.set_updated_at();

-- Historical & current student class enrollments (supports transfers & year promotion without losing history)
create table if not exists public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  year_of_study integer not null check (year_of_study between 1 and 5),
  section text not null,
  status text not null default 'active' check (status in ('active', 'transferred', 'promoted', 'completed')),
  effective_from date not null default current_date,
  effective_to date,
  created_at timestamptz not null default now(),
  unique(student_id, academic_year_id, semester_id, class_id)
);

alter table public.faculty enable row level security;
alter table public.students enable row level security;
alter table public.student_enrollments enable row level security;

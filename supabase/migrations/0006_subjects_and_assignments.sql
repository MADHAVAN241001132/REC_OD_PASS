-- Migration 0006: Subjects, Subject Offerings & Faculty/Student Mappings

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  subject_code text not null,
  subject_name text not null,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  year_of_study integer not null check (year_of_study between 1 and 5),
  subject_type text not null default 'core' check (subject_type in ('core', 'elective', 'lab')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(subject_code, department_id, academic_year_id, semester_id)
);

create trigger trg_subjects_updated_at
before update on public.subjects
for each row execute function public.set_updated_at();

create table if not exists public.subject_offerings (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  student_group text not null default 'ALL', -- e.g. 'ALL', 'BATCH_1', 'BATCH_2', 'ELECTIVE_A'
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(subject_id, class_id, student_group)
);

create table if not exists public.faculty_subject_assignments (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references public.faculty(id) on delete restrict,
  subject_offering_id uuid not null references public.subject_offerings(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  is_active boolean not null default true,
  effective_from date not null default current_date,
  effective_to date,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(faculty_id, subject_offering_id, academic_year_id, semester_id)
);

create table if not exists public.student_subject_assignments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject_offering_id uuid not null references public.subject_offerings(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  student_group text not null default 'ALL',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(student_id, subject_offering_id, academic_year_id, semester_id)
);

alter table public.subjects enable row level security;
alter table public.subject_offerings enable row level security;
alter table public.faculty_subject_assignments enable row level security;
alter table public.student_subject_assignments enable row level security;

-- Migration 0007: Centralized Timetable Engine & Academic Calendar

create table if not exists public.academic_calendar (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  calendar_date date not null,
  day_type public.calendar_day_type not null default 'working_day',
  day_order_override integer check (day_order_override between 1 and 6), -- 1=Mon..6=Sat for special working days
  title text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(academic_year_id, calendar_date)
);

create table if not exists public.timetable_versions (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  version_number integer not null default 1,
  version_label text not null,
  effective_from date not null,
  effective_to date,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  published_by uuid references auth.users(id),
  published_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(class_id, academic_year_id, semester_id, version_number),
  check (effective_to is null or effective_to >= effective_from)
);

create trigger trg_timetable_versions_updated_at
before update on public.timetable_versions
for each row execute function public.set_updated_at();

create table if not exists public.class_timetable (
  id uuid primary key default gen_random_uuid(),
  timetable_version_id uuid not null references public.timetable_versions(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  year_of_study integer not null check (year_of_study between 1 and 5),
  class_id uuid not null references public.classes(id) on delete cascade,
  day_of_week integer not null check (day_of_week between 1 and 6), -- 1=Monday .. 6=Saturday
  period_number integer not null check (period_number >= 1 and period_number <= 12),
  start_time time not null,
  end_time time not null,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  subject_offering_id uuid references public.subject_offerings(id) on delete set null,
  faculty_id uuid references public.faculty(id) on delete set null,
  student_group text not null default 'ALL',
  room_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time),
  unique(timetable_version_id, day_of_week, period_number, student_group)
);

create trigger trg_class_timetable_updated_at
before update on public.class_timetable
for each row execute function public.set_updated_at();

create table if not exists public.timetable_exceptions (
  id uuid primary key default gen_random_uuid(),
  class_timetable_id uuid references public.class_timetable(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  exception_date date not null,
  period_number integer not null check (period_number >= 1 and period_number <= 12),
  exception_type text not null check (exception_type in ('substitution', 'cancelled', 'rescheduled')),
  substitute_faculty_id uuid references public.faculty(id) on delete set null,
  override_subject_id uuid references public.subjects(id) on delete set null,
  override_start_time time,
  override_end_time time,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(class_id, exception_date, period_number)
);

create table if not exists public.timetable_change_requests (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references public.faculty(id) on delete cascade,
  class_timetable_id uuid not null references public.class_timetable(id) on delete cascade,
  requested_date date,
  proposed_faculty_id uuid references public.faculty(id),
  proposed_start_time time,
  proposed_end_time time,
  reason text not null,
  status public.change_request_status not null default 'pending',
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now()
);

-- Single authoritative derived faculty timetable view
create or replace view public.v_faculty_timetable as
select
  ct.id as class_timetable_id,
  ct.timetable_version_id,
  tv.version_number,
  tv.version_label,
  tv.effective_from,
  tv.effective_to,
  tv.status as version_status,
  ct.department_id,
  d.name as department_name,
  ct.academic_year_id,
  ct.semester_id,
  ct.year_of_study,
  ct.class_id,
  c.section,
  c.display_name as class_name,
  ct.day_of_week,
  ct.period_number,
  ct.start_time,
  ct.end_time,
  ct.subject_id,
  s.subject_code,
  s.subject_name,
  ct.faculty_id,
  f.full_name as faculty_name,
  f.staff_id,
  ct.student_group,
  ct.room_code
from public.class_timetable ct
join public.timetable_versions tv on tv.id = ct.timetable_version_id
join public.classes c on c.id = ct.class_id
join public.departments d on d.id = ct.department_id
join public.subjects s on s.id = ct.subject_id
left join public.faculty f on f.id = ct.faculty_id;

-- Server-side timetable conflict detector
create or replace function public.check_timetable_conflicts(p_timetable_version_id uuid)
returns table (
  conflict_type text,
  severity text,
  day_of_week integer,
  period_number integer,
  description text,
  class_timetable_id uuid
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tv public.timetable_versions%rowtype;
begin
  select * into v_tv from public.timetable_versions where id = p_timetable_version_id;
  if not found then
    return;
  end if;

  -- 1. Overlapping period times within same version & compatible student_group
  return query
  select
    'class_time_overlap'::text,
    'error'::text,
    a.day_of_week,
    a.period_number,
    format('Period %s (%s-%s) overlaps with Period %s (%s-%s)', a.period_number, a.start_time, a.end_time, b.period_number, b.start_time, b.end_time),
    a.id
  from public.class_timetable a
  join public.class_timetable b
    on a.timetable_version_id = b.timetable_version_id
   and a.day_of_week = b.day_of_week
   and a.id < b.id
   and (a.student_group = 'ALL' or b.student_group = 'ALL' or a.student_group = b.student_group)
   and a.start_time < b.end_time
   and a.end_time > b.start_time
  where a.timetable_version_id = p_timetable_version_id;

  -- 2. Faculty double-booked across published or target versions in same academic year & semester
  return query
  select
    'faculty_double_booking'::text,
    'error'::text,
    a.day_of_week,
    a.period_number,
    format('Faculty %s is double-booked with %s on day %s (%s-%s)', f.full_name, c2.display_name, a.day_of_week, b.start_time, b.end_time),
    a.id
  from public.class_timetable a
  join public.faculty f on f.id = a.faculty_id
  join public.class_timetable b
    on a.faculty_id = b.faculty_id
   and a.day_of_week = b.day_of_week
   and a.academic_year_id = b.academic_year_id
   and a.semester_id = b.semester_id
   and a.id <> b.id
   and a.start_time < b.end_time
   and a.end_time > b.start_time
  join public.timetable_versions tv2 on tv2.id = b.timetable_version_id
  join public.classes c2 on c2.id = b.class_id
  where a.timetable_version_id = p_timetable_version_id
    and (tv2.status = 'published' or tv2.id = p_timetable_version_id);

  -- 3. Missing faculty assignment
  return query
  select
    'missing_faculty'::text,
    'warning'::text,
    a.day_of_week,
    a.period_number,
    format('Period %s (%s) has no assigned faculty', a.period_number, s.subject_code),
    a.id
  from public.class_timetable a
  join public.subjects s on s.id = a.subject_id
  where a.timetable_version_id = p_timetable_version_id
    and a.faculty_id is null;

  -- 4. Inactive faculty assignment
  return query
  select
    'inactive_faculty'::text,
    'error'::text,
    a.day_of_week,
    a.period_number,
    format('Assigned faculty %s is inactive', f.full_name),
    a.id
  from public.class_timetable a
  join public.faculty f on f.id = a.faculty_id
  where a.timetable_version_id = p_timetable_version_id
    and f.is_active = false;
end;
$$;

alter table public.academic_calendar enable row level security;
alter table public.timetable_versions enable row level security;
alter table public.class_timetable enable row level security;
alter table public.timetable_exceptions enable row level security;
alter table public.timetable_change_requests enable row level security;

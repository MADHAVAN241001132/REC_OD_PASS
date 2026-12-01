-- Migration 0016: Bulk Excel/CSV Import Staging, Validation & History

create table if not exists public.academic_upload_history (
  id uuid primary key default gen_random_uuid(),
  dataset_type public.import_dataset_type not null,
  file_name text not null,
  storage_path text,
  file_sha256 text not null,
  idempotency_key text not null unique,
  duplicate_mode text not null default 'reject' check (duplicate_mode in ('reject', 'skip', 'update_authorized')),
  total_rows integer not null default 0,
  valid_rows integer not null default 0,
  invalid_rows integer not null default 0,
  committed_rows integer not null default 0,
  status public.import_status not null default 'staged',
  uploaded_by uuid not null references public.profiles(id),
  committed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.import_staging_records (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references public.academic_upload_history(id) on delete cascade,
  row_number integer not null,
  raw_payload jsonb not null,
  normalized_payload jsonb,
  is_valid boolean not null default false,
  validation_errors jsonb not null default '[]'::jsonb,
  is_committed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.academic_import_errors (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references public.academic_upload_history(id) on delete cascade,
  row_number integer not null,
  field_name text,
  error_message text not null,
  raw_value text,
  created_at timestamptz not null default now()
);

-- Academic data readiness check for Admin dashboard
create or replace function public.validate_academic_data_readiness()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_classes_without_tt integer;
  v_periods_without_faculty integer;
  v_students_without_class integer;
  v_depts_without_dh integer;
  v_depts_without_hod integer;
begin
  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  select count(*) into v_classes_without_tt
  from public.classes c
  where c.is_active = true
    and not exists (
      select 1 from public.timetable_versions tv
      where tv.class_id = c.id and tv.status = 'published'
    );

  select count(*) into v_periods_without_faculty
  from public.class_timetable ct
  join public.timetable_versions tv on tv.id = ct.timetable_version_id
  where tv.status = 'published' and ct.faculty_id is null;

  select count(*) into v_students_without_class
  from public.students s
  where s.is_active = true and s.class_id is null;

  select count(*) into v_depts_without_dh
  from public.departments d
  where d.is_active = true
    and not exists (
      select 1 from public.department_authority_assignments daa
      where daa.department_id = d.id and daa.authority_role = 'department_head' and daa.is_active = true
    );

  select count(*) into v_depts_without_hod
  from public.departments d
  where d.is_active = true
    and not exists (
      select 1 from public.department_authority_assignments daa
      where daa.department_id = d.id and daa.authority_role = 'hod' and daa.is_active = true
    );

  return jsonb_build_object(
    'classes_without_timetable', v_classes_without_tt,
    'periods_without_faculty', v_periods_without_faculty,
    'students_without_class', v_students_without_class,
    'departments_without_dept_head', v_depts_without_dh,
    'departments_without_hod', v_depts_without_hod
  );
end;
$$;

alter table public.academic_upload_history enable row level security;
alter table public.import_staging_records enable row level security;
alter table public.academic_import_errors enable row level security;

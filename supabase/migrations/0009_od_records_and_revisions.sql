-- Migration 0009: OD Records, Revisions & Attachments
-- Supports single-day and multi-day OD (daily start_time..end_time applied per date in Asia/Kolkata).
-- Maximum 2 reapplications after the original rejected submission.

create table if not exists public.od_records (
  id uuid primary key default gen_random_uuid(),
  od_type public.od_type not null,
  student_id uuid not null references public.students(id) on delete restrict,
  event_id uuid references public.events(id) on delete set null,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid references public.semesters(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  class_id uuid references public.classes(id) on delete set null,
  event_or_activity_name text not null,
  reason text not null,
  start_date date not null,
  end_date date not null,
  start_time time not null,
  end_time time not null,
  status public.od_status not null default 'draft',
  current_revision integer not null default 1,
  reapply_count integer not null default 0 check (reapply_count between 0 and 2),
  parent_od_record_id uuid references public.od_records(id) on delete set null,
  root_od_record_id uuid references public.od_records(id) on delete set null,
  department_head_id uuid references public.profiles(id),
  department_approved_at timestamptz,
  hod_id uuid references public.profiles(id),
  hod_approved_at timestamptz,
  hod_letter_path text,
  rejection_reason text,
  rejected_by uuid references public.profiles(id),
  rejected_role public.app_role,
  rejected_at timestamptz,
  legacy_source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  check (end_time > start_time)
);

create trigger trg_od_records_updated_at
before update on public.od_records
for each row execute function public.set_updated_at();

create table if not exists public.od_application_revisions (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  revision_number integer not null,
  event_or_activity_name text not null,
  reason text not null,
  start_date date not null,
  end_date date not null,
  start_time time not null,
  end_time time not null,
  submitted_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(od_record_id, revision_number)
);

create table if not exists public.od_attachments (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  revision_number integer not null default 1,
  attachment_kind text not null default 'supporting_proof'
    check (attachment_kind in ('supporting_proof', 'hod_letter', 'event_document')),
  bucket_id text not null,
  storage_path text not null,
  file_name text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  file_size_bytes integer not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  checksum_sha256 text,
  is_current boolean not null default true,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.od_records enable row level security;
alter table public.od_application_revisions enable row level security;
alter table public.od_attachments enable row level security;

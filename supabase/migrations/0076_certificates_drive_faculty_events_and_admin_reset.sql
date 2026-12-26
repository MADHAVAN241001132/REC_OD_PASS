-- Migration 0076:
-- Q1: Safeguard 'No batch' -> 'ALL' normalization
-- Q3: Post-Event Certificates & Google Drive Integration tables, bucket & RLS
-- Q4: Universal Faculty Event Creation & Management RLS

-- 1. Q1 Safeguard
update public.class_timetable set student_group = 'ALL' where student_group = 'No batch';
update public.student_subject_assignments set student_group = 'ALL' where student_group = 'No batch';

-- 2. Q3 Post-Event Certificate Tables
create table if not exists public.event_certificate_submissions (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null unique references public.od_records(id) on delete cascade,
  od_pass_id text,
  student_id uuid not null references public.students(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  event_name text not null,
  event_category text,
  event_date date not null,
  responsible_faculty_id uuid references public.faculty(id) on delete set null,
  responsible_user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'pending_upload'
    check (status in ('pending_upload', 'submitted', 'verified', 'resubmission_required')),
  remarks text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  submitted_at timestamptz,
  drive_sync_status text not null default 'pending'
    check (drive_sync_status in ('pending', 'uploading', 'synced', 'failed', 'not_configured')),
  drive_sync_error text,
  drive_folder_id text,
  drive_folder_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_certificate_files (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.event_certificate_submissions(id) on delete cascade,
  file_slot integer not null check (file_slot between 1 and 3),
  file_name text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/jpg', 'image/png')),
  file_size bigint not null check (file_size > 0 and file_size <= 10485760),
  storage_path text not null,
  drive_file_id text,
  drive_web_view_link text,
  drive_sync_status text not null default 'pending'
    check (drive_sync_status in ('pending', 'uploading', 'synced', 'failed', 'not_configured')),
  drive_sync_error text,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (submission_id, file_slot)
);

create table if not exists public.event_certificate_history (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.event_certificate_submissions(id) on delete cascade,
  action text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text,
  remarks text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.google_drive_configs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  folder_id text not null,
  folder_url text not null,
  folder_name text,
  auth_mode text not null default 'service_account' check (auth_mode in ('service_account', 'oauth')),
  is_verified boolean not null default false,
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_user_id, event_id)
);

create index if not exists idx_ecs_student on public.event_certificate_submissions(student_id);
create index if not exists idx_ecs_resp_user on public.event_certificate_submissions(responsible_user_id);
create index if not exists idx_ecs_status on public.event_certificate_submissions(status);
create index if not exists idx_ecf_sub on public.event_certificate_files(submission_id);

alter table public.event_certificate_submissions enable row level security;
alter table public.event_certificate_files enable row level security;
alter table public.event_certificate_history enable row level security;
alter table public.google_drive_configs enable row level security;

-- RLS: event_certificate_submissions
drop policy if exists ecs_student_select on public.event_certificate_submissions;
create policy ecs_student_select on public.event_certificate_submissions
for select to authenticated
using (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or responsible_user_id = auth.uid()
  or public.is_admin()
  or public.has_role('event_head')
  or public.has_role('hod')
  or public.has_role('ahod')
);

drop policy if exists ecs_student_upsert on public.event_certificate_submissions;
create policy ecs_student_upsert on public.event_certificate_submissions
for all to authenticated
using (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or responsible_user_id = auth.uid()
  or public.is_admin()
  or public.has_role('event_head')
)
with check (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or responsible_user_id = auth.uid()
  or public.is_admin()
  or public.has_role('event_head')
);

-- RLS: event_certificate_files
drop policy if exists ecf_select on public.event_certificate_files;
create policy ecf_select on public.event_certificate_files
for select to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or ecs.responsible_user_id = auth.uid()
        or public.is_admin()
        or public.has_role('event_head')
        or public.has_role('hod')
        or public.has_role('ahod')
      )
  )
);

drop policy if exists ecf_write on public.event_certificate_files;
create policy ecf_write on public.event_certificate_files
for all to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or ecs.responsible_user_id = auth.uid()
        or public.is_admin()
        or public.has_role('event_head')
      )
  )
)
with check (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or ecs.responsible_user_id = auth.uid()
        or public.is_admin()
        or public.has_role('event_head')
      )
  )
);

-- RLS: event_certificate_history
drop policy if exists ech_select on public.event_certificate_history;
create policy ech_select on public.event_certificate_history
for select to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or ecs.responsible_user_id = auth.uid()
        or public.is_admin()
        or public.has_role('event_head')
      )
  )
);

drop policy if exists ech_insert on public.event_certificate_history;
create policy ech_insert on public.event_certificate_history
for insert to authenticated
with check (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or ecs.responsible_user_id = auth.uid()
        or public.is_admin()
        or public.has_role('event_head')
      )
  )
);

-- RLS: google_drive_configs
drop policy if exists gdc_owner_rw on public.google_drive_configs;
create policy gdc_owner_rw on public.google_drive_configs
for all to authenticated
using (
  owner_user_id = auth.uid()
  or public.is_admin()
)
with check (
  owner_user_id = auth.uid()
  or public.is_admin()
);

-- Private storage bucket for event-certificates
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'event-certificates',
  'event-certificates',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];

drop policy if exists event_certs_storage_select on storage.objects;
create policy event_certs_storage_select on storage.objects
for select to authenticated
using (
  bucket_id = 'event-certificates'
  and (
    owner = auth.uid()
    or public.is_admin()
    or public.has_role('event_head')
    or exists (
      select 1 from public.faculty f where f.user_id = auth.uid() and f.is_active = true
    )
  )
);

drop policy if exists event_certs_storage_insert on storage.objects;
create policy event_certs_storage_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'event-certificates'
  and owner = auth.uid()
);

drop policy if exists event_certs_storage_update on storage.objects;
create policy event_certs_storage_update on storage.objects
for update to authenticated
using (bucket_id = 'event-certificates' and owner = auth.uid())
with check (bucket_id = 'event-certificates' and owner = auth.uid());

drop policy if exists event_certs_storage_delete on storage.objects;
create policy event_certs_storage_delete on storage.objects
for delete to authenticated
using (bucket_id = 'event-certificates' and owner = auth.uid());

-- 3. Q4: Universal Faculty Event Creation & Management RLS
create or replace function public.is_active_faculty()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.faculty f
    where f.user_id = auth.uid()
      and f.is_active = true
  );
$$;

drop policy if exists events_faculty_insert on public.events;
create policy events_faculty_insert on public.events
for insert to authenticated
with check (
  public.is_active_faculty()
  and event_head_id = auth.uid()
);

drop policy if exists events_faculty_update on public.events;
create policy events_faculty_update on public.events
for update to authenticated
using (
  event_head_id = auth.uid()
  or public.is_admin()
  or public.has_role('event_head')
)
with check (
  event_head_id = auth.uid()
  or public.is_admin()
  or public.has_role('event_head')
);

drop policy if exists events_faculty_delete on public.events;
create policy events_faculty_delete on public.events
for delete to authenticated
using (
  event_head_id = auth.uid()
  or public.is_admin()
);

drop policy if exists ep_faculty_organizer_manage on public.event_participants;
create policy ep_faculty_organizer_manage on public.event_participants
for all to authenticated
using (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and (e.event_head_id = auth.uid() or public.is_admin() or public.has_role('event_head'))
  )
)
with check (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and (e.event_head_id = auth.uid() or public.is_admin() or public.has_role('event_head'))
  )
);

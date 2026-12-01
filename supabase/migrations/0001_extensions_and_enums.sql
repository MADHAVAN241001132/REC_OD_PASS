-- Migration 0001: Extensions and Custom Types (Enums)
-- Institutional Timezone: Asia/Kolkata

create extension if not exists "pgcrypto";
create extension if not exists "uuid-ossp";

do $$ begin
  create type public.app_role as enum (
    'admin',
    'student',
    'faculty',
    'department_head',
    'hod',
    'event_head',
    'class_admin'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.od_type as enum ('individual', 'event');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.od_status as enum (
    'draft',
    'pending_department',
    'department_approved',
    'hod_approved',
    'rejected',
    'revoked',
    'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.event_status as enum (
    'draft',
    'submitted',
    'partially_processed',
    'completed',
    'rejected',
    'cancelled'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.pass_validity_state as enum (
    'upcoming',
    'active_today_in_window',
    'active_today_outside_window',
    'expired',
    'revoked'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.calendar_day_type as enum (
    'working_day',
    'holiday',
    'special_working_day'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.notification_job_status as enum (
    'pending',
    'processing',
    'completed',
    'partial_warning',
    'failed'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.import_dataset_type as enum (
    'faculty',
    'students',
    'subjects',
    'faculty_subject_mapping',
    'student_subject_mapping',
    'class_timetable',
    'bulk_users'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.import_status as enum (
    'staged',
    'validated',
    'committed',
    'failed',
    'rolled_back'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.change_request_status as enum (
    'pending',
    'approved',
    'rejected'
  );
exception when duplicate_object then null; end $$;

-- Shared updated_at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

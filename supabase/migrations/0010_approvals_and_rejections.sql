-- Migration 0010: Approvals, Rejection History & Server-Side Proof View Logs

create table if not exists public.od_approvals (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  revision_number integer not null default 1,
  actor_id uuid not null references public.profiles(id),
  actor_role public.app_role not null check (actor_role in ('department_head', 'hod')),
  previous_status public.od_status not null,
  new_status public.od_status not null,
  remarks text,
  hod_letter_attachment_id uuid references public.od_attachments(id),
  created_at timestamptz not null default now()
);

create table if not exists public.od_rejection_history (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  revision_number integer not null default 1,
  rejected_by uuid not null references public.profiles(id),
  rejected_role public.app_role not null check (rejected_role in ('department_head', 'hod')),
  rejection_reason text not null check (char_length(trim(rejection_reason)) >= 10),
  created_at timestamptz not null default now()
);

-- Server-side log proving the HOD opened the current supporting proof attachment before final approval.
-- Invalidated automatically if a newer attachment is uploaded.
create table if not exists public.proof_view_logs (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  attachment_id uuid not null references public.od_attachments(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id),
  viewer_role public.app_role not null,
  viewed_at timestamptz not null default now(),
  unique(od_record_id, attachment_id, viewer_id)
);

alter table public.od_approvals enable row level security;
alter table public.od_rejection_history enable row level security;
alter table public.proof_view_logs enable row level security;

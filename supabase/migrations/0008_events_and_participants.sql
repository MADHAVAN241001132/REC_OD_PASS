-- Migration 0008: Events and Event Participants

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  event_name text not null,
  event_type text not null default 'symposium',
  description text default '',
  venue text not null,
  start_date date not null,
  end_date date not null,
  start_time time not null,
  end_time time not null,
  instructions text default '',
  supporting_doc_path text,
  event_head_id uuid not null references public.profiles(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  status public.event_status not null default 'draft',
  rejection_reason text,
  legacy_source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  check (end_time > start_time)
);

create trigger trg_events_updated_at
before update on public.events
for each row execute function public.set_updated_at();

create table if not exists public.event_participants (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  added_by uuid references auth.users(id),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'removed')),
  created_at timestamptz not null default now(),
  unique(event_id, student_id)
);

alter table public.events enable row level security;
alter table public.event_participants enable row level security;

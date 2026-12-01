-- Migration 0011: Digital OD Passes, Revocations & Dynamic Validity (Asia/Kolkata)

create table if not exists public.od_passes (
  id uuid primary key default gen_random_uuid(),
  pass_id text not null unique, -- e.g. OD-2026-CS-0001 (legacy preserved)
  verification_token text not null unique default encode(gen_random_bytes(24), 'hex'),
  od_record_id uuid not null unique references public.od_records(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  od_type public.od_type not null,
  event_or_activity_name text not null,
  reason text not null,
  start_date date not null,
  end_date date not null,
  start_time time not null,
  end_time time not null,
  hod_id uuid not null references public.profiles(id),
  hod_name text not null,
  hod_letter_path text,
  approved_at timestamptz not null default now(),
  is_revoked boolean not null default false,
  revoked_at timestamptz,
  legacy_source_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.pass_revocations (
  id uuid primary key default gen_random_uuid(),
  od_pass_id uuid not null references public.od_passes(id) on delete restrict,
  od_record_id uuid not null references public.od_records(id) on delete restrict,
  revoked_by uuid not null references public.profiles(id),
  revocation_reason text not null check (char_length(trim(revocation_reason)) >= 10),
  revoked_at timestamptz not null default now()
);

-- Collision-safe Pass ID generator: OD-YYYY-DEPTCODE-XXXX
create sequence if not exists public.od_pass_seq start 1;

create or replace function public.generate_pass_code(p_dept_code text, p_year integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seq bigint;
  v_candidate text;
begin
  loop
    v_seq := nextval('public.od_pass_seq');
    v_candidate := format('OD-%s-%s-%s', p_year, upper(regexp_replace(p_dept_code, '[^A-Za-z0-9]', '', 'g')), lpad(v_seq::text, 4, '0'));
    exit when not exists (select 1 from public.od_passes where pass_id = v_candidate);
  end loop;
  return v_candidate;
end;
$$;

-- Dynamic pass validity evaluated in Asia/Kolkata (never stored permanently)
create or replace function public.compute_pass_validity(
  p_start_date date,
  p_end_date date,
  p_start_time time,
  p_end_time time,
  p_is_revoked boolean,
  p_now timestamptz default now()
)
returns public.pass_validity_state
language plpgsql
stable
as $$
declare
  v_ist timestamp := p_now at time zone 'Asia/Kolkata';
  v_today date := v_ist::date;
  v_time time := v_ist::time;
begin
  if p_is_revoked then
    return 'revoked';
  end if;

  if v_today < p_start_date then
    return 'upcoming';
  end if;

  if v_today > p_end_date then
    return 'expired';
  end if;

  -- Today is within [start_date, end_date]
  if v_time >= p_start_time and v_time <= p_end_time then
    return 'active_today_in_window';
  else
    return 'active_today_outside_window';
  end if;
end;
$$;

alter table public.od_passes enable row level security;
alter table public.pass_revocations enable row level security;

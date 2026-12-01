-- Migration 0024: Multi-Role Architecture, Role Migration & Mentor Assignments

-- 1. Roles Reference Catalog
create table if not exists public.roles (
  code public.app_role primary key,
  display_name text not null,
  description text not null,
  is_staff_role boolean not null default true
);

insert into public.roles (code, display_name, description, is_staff_role) values
  ('admin', 'Administrator', 'System, user, academic, and timetable administration', true),
  ('student', 'Student', 'Apply for Advance/Retrospective OD and view passes', false),
  ('faculty', 'Faculty', 'View timetable, class summary, OD notifications and verify passes', true),
  ('class_incharge', 'Class Incharge', 'First-level Advance OD approval and class oversight', true),
  ('mentor', 'Mentor', 'Second-level Advance OD approval and mentee guidance', true),
  ('ahod', 'AHOD', 'Assistant Head of Department review for Advance & Retrospective OD', true),
  ('hod', 'HOD', 'Head of Department digital signature and final OD approval', true),
  ('event_head', 'Event Head', 'Manage events and verify Retrospective OD participation', true)
on conflict (code) do update set
  display_name = excluded.display_name,
  description = excluded.description;

-- 2. Enhance user_roles with scope, active flag, and effective dates
alter table public.user_roles
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists class_id uuid references public.classes(id) on delete set null,
  add column if not exists is_active boolean not null default true,
  add column if not exists effective_from date not null default current_date,
  add column if not exists effective_to date,
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists trg_user_roles_updated_at on public.user_roles;
create trigger trg_user_roles_updated_at
before update on public.user_roles
for each row execute function public.set_updated_at();

-- 3. Safely migrate legacy role names without losing historical records
-- First remove duplicate target rows if both exist, then rename
delete from public.user_roles ur
where ur.role = 'class_admin'
  and exists (select 1 from public.user_roles u2 where u2.user_id = ur.user_id and u2.role = 'class_incharge');
update public.user_roles set role = 'class_incharge' where role = 'class_admin';

delete from public.user_roles ur
where ur.role = 'department_head'
  and exists (select 1 from public.user_roles u2 where u2.user_id = ur.user_id and u2.role = 'ahod');
update public.user_roles set role = 'ahod' where role = 'department_head';

-- Update department_authority_assignments constraint to allow 'ahod' and migrate 'department_head' -> 'ahod'
alter table public.department_authority_assignments
  drop constraint if exists department_authority_assignments_authority_role_check;
alter table public.department_authority_assignments
  add constraint department_authority_assignments_authority_role_check
  check (authority_role in ('department_head', 'ahod', 'hod'));

update public.department_authority_assignments
set authority_role = 'ahod'
where authority_role = 'department_head';

-- 4. Mentor Groups & Mentor Student Assignments
create table if not exists public.mentor_groups (
  id uuid primary key default gen_random_uuid(),
  group_name text not null,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  mentor_user_id uuid not null references public.profiles(id) on delete restrict,
  is_active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_mentor_groups_updated_at
before update on public.mentor_groups
for each row execute function public.set_updated_at();

create table if not exists public.mentor_assignments (
  id uuid primary key default gen_random_uuid(),
  mentor_group_id uuid references public.mentor_groups(id) on delete set null,
  mentor_user_id uuid not null references public.profiles(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete cascade,
  is_active boolean not null default true,
  effective_from date not null default current_date,
  effective_to date,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_mentor_assignments_updated_at
before update on public.mentor_assignments
for each row execute function public.set_updated_at();

create unique index if not exists idx_mentor_assignments_single_active_student
  on public.mentor_assignments (student_id) where is_active = true;

-- 5. Event Head Assignments
create table if not exists public.event_head_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  is_active boolean not null default true,
  effective_from date not null default current_date,
  effective_to date,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(user_id, department_id)
);

-- 6. Update trusted role helper functions for multi-role support
create or replace function public.has_role(p_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = auth.uid()
      and p.is_active = true
      and ur.is_active = true
      and (ur.effective_to is null or ur.effective_to >= current_date)
      and (
        ur.role = p_role
        or (p_role = 'department_head' and ur.role = 'ahod')
        or (p_role = 'class_admin' and ur.role = 'class_incharge')
      )
  );
$$;

create or replace function public.get_my_active_roles()
returns table (
  role public.app_role,
  display_name text,
  department_id uuid,
  class_id uuid,
  is_primary boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    ur.role,
    r.display_name,
    ur.department_id,
    ur.class_id,
    ur.is_primary
  from public.user_roles ur
  join public.profiles p on p.id = ur.user_id
  join public.roles r on r.code = ur.role
  where ur.user_id = auth.uid()
    and p.is_active = true
    and ur.is_active = true
    and (ur.effective_to is null or ur.effective_to >= current_date)
  order by ur.is_primary desc, ur.created_at asc;
$$;

alter table public.roles enable row level security;
alter table public.mentor_groups enable row level security;
alter table public.mentor_assignments enable row level security;
alter table public.event_head_assignments enable row level security;

revoke all on function public.get_my_active_roles() from public;
grant execute on function public.get_my_active_roles() to authenticated;

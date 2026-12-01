-- Migration 0028: Align mentor_assignments schema (academic_year_id, assigned_at) & enable Realtime sync

alter table public.mentor_assignments
  add column if not exists academic_year_id uuid references public.academic_years(id) on delete restrict,
  add column if not exists assigned_at timestamptz not null default now();

-- Backfill academic_year_id from mentor_groups or current active academic year where null
update public.mentor_assignments ma
set academic_year_id = coalesce(
  (select mg.academic_year_id from public.mentor_groups mg where mg.id = ma.mentor_group_id),
  (select ay.id from public.academic_years ay where ay.is_current = true limit 1)
)
where ma.academic_year_id is null;

-- Backfill assigned_at from created_at
update public.mentor_assignments
set assigned_at = created_at
where assigned_at is null;

create index if not exists idx_mentor_assignments_mentor_active
  on public.mentor_assignments (mentor_user_id, is_active);

create index if not exists idx_mentor_groups_ay_dept
  on public.mentor_groups (academic_year_id, department_id, is_active);

-- Ensure Realtime publication includes key cross-portal synchronization tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'mentor_groups',
    'mentor_assignments',
    'user_roles',
    'od_records',
    'od_passes',
    'notifications'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;

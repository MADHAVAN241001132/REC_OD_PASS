-- Migration 0088: Allow 'faculty' and 'admin' in od_approvals_actor_role_check for Faculty-created Event OD submissions

alter table public.od_approvals
  drop constraint if exists od_approvals_actor_role_check;

alter table public.od_approvals
  add constraint od_approvals_actor_role_check
  check (
    actor_role in (
      'faculty',
      'class_incharge',
      'mentor',
      'event_head',
      'ahod',
      'department_head',
      'hod',
      'admin'
    )
  );

-- Ensure event_participants has withdrawn_at and status columns used by event registration/withdrawal RPCs
alter table public.event_participants
  add column if not exists withdrawn_at timestamptz,
  add column if not exists status text default 'registered';

notify pgrst, 'reload schema';

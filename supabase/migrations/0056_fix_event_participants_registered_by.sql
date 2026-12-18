-- Ensure event_participants has registered_by and registration_source/status columns used by event RPCs
alter table public.event_participants
  add column if not exists registered_by uuid references auth.users(id),
  add column if not exists registration_source text default 'student',
  add column if not exists registration_status text default 'registered';

notify pgrst, 'reload schema';

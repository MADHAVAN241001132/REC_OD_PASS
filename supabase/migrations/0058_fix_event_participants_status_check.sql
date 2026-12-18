-- Allow 'registered', 'withdrawn', 'cancelled' alongside legacy ('draft', 'submitted', 'removed') on event_participants.status
alter table public.event_participants
  drop constraint if exists event_participants_status_check;

alter table public.event_participants
  add constraint event_participants_status_check
  check (status in ('draft', 'submitted', 'removed', 'registered', 'withdrawn', 'cancelled'));

notify pgrst, 'reload schema';

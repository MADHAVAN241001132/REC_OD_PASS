-- Add missing nullable club_name (and ensure poster_path) on public.events + reload PostgREST schema cache

alter table public.events
  add column if not exists club_name text,
  add column if not exists poster_path text;

notify pgrst, 'reload schema';

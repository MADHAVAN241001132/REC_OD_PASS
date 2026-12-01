-- Migration 0015: Supabase Realtime Configuration

do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.faculty_od_notifications;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.od_records;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.od_passes;
exception when duplicate_object then null; end $$;

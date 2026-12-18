-- Drop legacy truncated 63-char constraint name on class_timetable so multiple teaching groups/allocations
-- can coexist at the same day_of_week & period_number under class_timetable_unique_alloc_slot.
alter table public.class_timetable
  drop constraint if exists class_timetable_timetable_version_id_day_of_week_period_num_key;

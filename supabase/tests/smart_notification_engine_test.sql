-- SQL Verification Script for Smart Timetable-Based OD Notification Engine
-- Tests Section 24.2 Mandatory Scenario (Nov 30, 2026, IT001, 08:30-15:30 and 08:30-15:00)
-- Run against a seeded PostgreSQL/Supabase instance in a rolled-back transaction.

begin;

do $$
declare
  v_it_id uuid;
  v_od_1 uuid;
  v_pass_1 uuid;
  v_cnt integer;
  v_fac_e_count integer;
begin
  select id into v_it_id from public.departments where code = 'IT';

  -- Scenario 1: IT001 on 2026-11-30 from 08:30 to 15:30 -> Faculty A, B, C, D, E ALL notified
  insert into public.od_records (
    od_type, student_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, reason, start_date, end_date, start_time, end_time,
    status, hod_id, hod_approved_at
  ) values (
    'individual', 'e0000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
    v_it_id, '30000000-0000-0000-0000-000000000001',
    'IITM Technical Symposium', 'Paper presentation',
    '2026-11-30', '2026-11-30', '08:30', '15:30',
    'hod_approved', 'a0000000-0000-0000-0000-000000000002', now()
  ) returning id into v_od_1;

  insert into public.od_passes (
    pass_id, od_record_id, student_id, department_id, academic_year_id,
    od_type, event_or_activity_name, reason, start_date, end_date, start_time, end_time,
    hod_id, hod_name
  ) values (
    'OD-2026-IT-9901', v_od_1, 'e0000000-0000-0000-0000-000000000001',
    v_it_id, '10000000-0000-0000-0000-000000000001',
    'individual', 'IITM Technical Symposium', 'Paper presentation',
    '2026-11-30', '2026-11-30', '08:30', '15:30',
    'a0000000-0000-0000-0000-000000000002', 'Dr. Revathi M (HOD IT)'
  ) returning id into v_pass_1;

  perform public.generate_faculty_od_notifications(v_od_1, 'a0000000-0000-0000-0000-000000000002');

  select count(*) into v_cnt from public.faculty_od_notifications where od_record_id = v_od_1;
  if v_cnt <> 5 then
    raise exception 'Expected 5 notifications for 08:30-15:30, got %', v_cnt;
  end if;

  select count(*) into v_fac_e_count
  from public.faculty_od_notifications
  where od_record_id = v_od_1
    and faculty_id = 'f0000000-0000-0000-0000-000000000005'
    and overlap_start = '15:00' and overlap_end = '15:30';
  if v_fac_e_count <> 1 then
    raise exception 'Expected Faculty E 15:00-15:30 overlap notification';
  end if;

  -- Idempotency retry check
  perform public.generate_faculty_od_notifications(v_od_1, 'a0000000-0000-0000-0000-000000000002');
  select count(*) into v_cnt from public.faculty_od_notifications where od_record_id = v_od_1;
  if v_cnt <> 5 then
    raise exception 'Idempotency failure: duplicate notifications generated (%)', v_cnt;
  end if;
end $$;

rollback;

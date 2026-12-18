-- Dynamic Faculty Timetable Approved OD Integration RPC
-- Matches HOD-approved, non-revoked OD records against faculty class_timetable sessions
-- using actual student_subject_assignments, faculty_subject_assignments, student_group/batch,
-- and time overlap. Automatically excludes pending, rejected, and revoked ODs.

create or replace function public.get_faculty_timetable_approved_ods(p_faculty_id uuid default null)
returns table (
  class_timetable_id uuid,
  day_of_week integer,
  period_number integer,
  session_start_time time,
  session_end_time time,
  subject_id uuid,
  subject_code text,
  subject_name text,
  class_id uuid,
  class_name text,
  student_id uuid,
  student_name text,
  roll_no text,
  od_record_id uuid,
  event_or_reason text,
  od_type text,
  application_category text,
  od_start_date date,
  od_end_date date,
  od_start_time time,
  od_end_time time,
  pass_id text,
  pass_record_id uuid,
  verification_token text,
  hod_approved_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_faculty_id uuid;
begin
  if public.is_admin() and p_faculty_id is not null then
    v_faculty_id := p_faculty_id;
  else
    select f.id into v_faculty_id
    from public.faculty f
    where f.user_id = auth.uid()
    limit 1;
  end if;

  if v_faculty_id is null then
    return;
  end if;

  return query
  select distinct on (ct.id, o.id, s.id)
    ct.id as class_timetable_id,
    ct.day_of_week,
    ct.period_number,
    ct.start_time as session_start_time,
    ct.end_time as session_end_time,
    ct.subject_id,
    sub.subject_code,
    sub.subject_name,
    coalesce(s.class_id, ct.class_id) as class_id,
    coalesce(scls.display_name, ccls.display_name, 'Section') as class_name,
    s.id as student_id,
    s.full_name as student_name,
    s.roll_no,
    o.id as od_record_id,
    coalesce(nullif(trim(o.event_or_activity_name), ''), o.reason) as event_or_reason,
    o.od_type::text,
    o.application_category::text,
    o.start_date as od_start_date,
    o.end_date as od_end_date,
    o.start_time as od_start_time,
    o.end_time as od_end_time,
    op.pass_id,
    op.id as pass_record_id,
    op.verification_token,
    o.hod_approved_at
  from public.class_timetable ct
  join public.timetable_versions tv
    on tv.id = ct.timetable_version_id
   and tv.status = 'published'
  join public.subjects sub
    on sub.id = ct.subject_id
  join public.subject_offerings so
    on so.subject_id = ct.subject_id
   and so.academic_year_id = ct.academic_year_id
   and so.semester_id = ct.semester_id
   and so.is_active = true
  join public.faculty_subject_assignments fsa
    on fsa.subject_offering_id = so.id
   and fsa.faculty_id = ct.faculty_id
   and fsa.academic_year_id = ct.academic_year_id
   and fsa.semester_id = ct.semester_id
   and fsa.is_active = true
  join public.student_subject_assignments ssa
    on ssa.subject_offering_id = so.id
   and ssa.academic_year_id = ct.academic_year_id
   and ssa.semester_id = ct.semester_id
   and ssa.is_active = true
   and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
  join public.students s
    on s.id = ssa.student_id
  left join public.classes scls on scls.id = s.class_id
  left join public.classes ccls on ccls.id = ct.class_id
  join public.od_records o
    on o.student_id = s.id
   and o.status = 'hod_approved'
   and o.start_time < ct.end_time
   and o.end_time > ct.start_time
  join public.od_passes op
    on op.od_record_id = o.id
   and op.is_revoked = false
  where ct.faculty_id = v_faculty_id
  order by ct.id, o.id, s.id, o.hod_approved_at desc nulls last;
end;
$$;

revoke all on function public.get_faculty_timetable_approved_ods(uuid) from public;
grant execute on function public.get_faculty_timetable_approved_ods(uuid) to authenticated;

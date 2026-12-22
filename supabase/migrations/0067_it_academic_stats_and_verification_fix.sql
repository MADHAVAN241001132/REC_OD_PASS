-- Migration 0067: Fix ct.is_active error, enforce IT Department scoping,
-- centralized IT academic statistics, and flexible timetable integrity verification.

-- ── 1. Centralized IT Department Academic Statistics RPC ──────────────────────
create or replace function public.get_it_academic_overview_stats(
  p_academic_year_id uuid default null,
  p_semester_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_it_id uuid;
  v_dept_name text;
  v_dept_code text;
  v_hod_name text;
  v_ahod_name text;
  v_missing_auth integer := 0;
  v_total_students integer := 0;
  v_active_students integer := 0;
  v_inactive_students integer := 0;
  v_total_faculty integer := 0;
  v_active_faculty integer := 0;
  v_inactive_faculty integer := 0;
  v_classes_count integer := 0;
  v_sections_count integer := 0;
  v_total_subjects integer := 0;
  v_active_subjects integer := 0;
  v_teaching_groups integer := 0;
  v_lab_batches integer := 0;
  v_enrollments integer := 0;
  v_fac_assignments integer := 0;
  v_tt_entries integer := 0;
  v_students_missing_enroll integer := 0;
  v_students_missing_mentor integer := 0;
  v_classes_missing_ci integer := 0;
  v_tg_missing_tt integer := 0;
  v_periods_missing_fac integer := 0;
  v_faculty_conflicts integer := 0;
  v_student_conflicts integer := 0;
  v_active_ay text;
  v_active_sem text;
  v_role_counts jsonb;
  v_year_counts jsonb;
  v_section_counts jsonb;
  v_desig_counts jsonb;
begin
  if not (public.is_admin() or public.has_role('hod') or public.has_role('ahod')) then
    raise exception 'Authorization required.';
  end if;

  select id, name, code into v_it_id, v_dept_name, v_dept_code
  from public.departments
  where code = 'IT'
  limit 1;

  if v_it_id is null then
    raise exception 'Information Technology (IT) department record not found.';
  end if;

  select p.full_name into v_hod_name
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id and p.is_active = true
  where daa.department_id = v_it_id and daa.authority_role = 'hod' and daa.is_active = true
  order by daa.created_at desc limit 1;

  select p.full_name into v_ahod_name
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id and p.is_active = true
  where daa.department_id = v_it_id and daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
  order by daa.created_at desc limit 1;

  v_missing_auth := (case when v_hod_name is null then 1 else 0 end) + (case when v_ahod_name is null then 1 else 0 end);

  select label into v_active_ay from public.academic_years where is_current = true order by start_date desc limit 1;
  select string_agg(label, ', ' order by semester_number) into v_active_sem from public.semesters where is_current = true;

  select count(*), count(*) filter (where is_active), count(*) filter (where not is_active)
  into v_total_students, v_active_students, v_inactive_students
  from public.students
  where department_id = v_it_id
    and (p_academic_year_id is null or academic_year_id = p_academic_year_id)
    and (p_semester_id is null or semester_id = p_semester_id);

  select count(*), count(*) filter (where is_active), count(*) filter (where not is_active)
  into v_total_faculty, v_active_faculty, v_inactive_faculty
  from public.faculty
  where department_id = v_it_id;

  select count(*), count(distinct section)
  into v_classes_count, v_sections_count
  from public.classes
  where department_id = v_it_id and is_active = true
    and (p_academic_year_id is null or academic_year_id = p_academic_year_id)
    and (p_semester_id is null or semester_id = p_semester_id);

  select count(*), count(*) filter (where is_active)
  into v_total_subjects, v_active_subjects
  from public.subjects
  where department_id = v_it_id
    and (p_academic_year_id is null or academic_year_id = p_academic_year_id)
    and (p_semester_id is null or semester_id = p_semester_id);

  select count(distinct ssa.id) into v_enrollments
  from public.student_subject_assignments ssa
  join public.students s on s.id = ssa.student_id
  where s.department_id = v_it_id and ssa.is_active = true
    and (p_academic_year_id is null or ssa.academic_year_id = p_academic_year_id)
    and (p_semester_id is null or ssa.semester_id = p_semester_id);

  select count(distinct fsa.id) into v_fac_assignments
  from public.faculty_subject_assignments fsa
  join public.faculty f on f.id = fsa.faculty_id
  where f.department_id = v_it_id and fsa.is_active = true
    and (p_academic_year_id is null or fsa.academic_year_id = p_academic_year_id)
    and (p_semester_id is null or fsa.semester_id = p_semester_id);

  select count(ct.id),
         count(distinct nullif(coalesce(ct.teaching_group, ct.student_group), '')),
         count(distinct nullif(ct.allocation_id, '')) filter (where lower(coalesce(ct.session_type, '')) = 'lab')
  into v_tt_entries, v_teaching_groups, v_lab_batches
  from public.class_timetable ct
  join public.timetable_versions tv on tv.id = ct.timetable_version_id
  where ct.department_id = v_it_id
    and tv.status <> 'archived'
    and (p_academic_year_id is null or ct.academic_year_id = p_academic_year_id)
    and (p_semester_id is null or ct.semester_id = p_semester_id);

  select count(*) into v_students_missing_enroll
  from public.students s
  where s.department_id = v_it_id and s.is_active = true
    and not exists (
      select 1 from public.student_subject_assignments ssa
      where ssa.student_id = s.id and ssa.is_active = true
    );

  select count(*) into v_students_missing_mentor
  from public.students s
  where s.department_id = v_it_id and s.is_active = true
    and not exists (
      select 1 from public.mentor_assignments ma
      where ma.student_id = s.id and ma.is_active = true
    );

  select count(*) into v_classes_missing_ci
  from public.classes c
  where c.department_id = v_it_id and c.is_active = true
    and not exists (
      select 1 from public.class_admin_assignments caa
      where caa.class_id = c.id and caa.is_active = true
    );

  select count(*) into v_periods_missing_fac
  from public.class_timetable ct
  join public.timetable_versions tv on tv.id = ct.timetable_version_id
  where ct.department_id = v_it_id and tv.status <> 'archived' and ct.faculty_id is null;

  -- Flexible timetable check: active subject offerings with enrolled students missing any scheduled timetable entry
  select count(*) into v_tg_missing_tt
  from (
    select distinct so.subject_id, coalesce(nullif(ssa.student_group, ''), 'ALL') as grp
    from public.student_subject_assignments ssa
    join public.students s on s.id = ssa.student_id
    join public.subject_offerings so on so.id = ssa.subject_offering_id and so.is_active = true
    where s.department_id = v_it_id and ssa.is_active = true
      and not exists (
        select 1 from public.class_timetable ct
        join public.timetable_versions tv on tv.id = ct.timetable_version_id
        where ct.department_id = v_it_id
          and tv.status <> 'archived'
          and ct.subject_id = so.subject_id
          and (
            coalesce(nullif(ct.teaching_group, ''), nullif(ct.student_group, ''), 'ALL') = coalesce(nullif(ssa.student_group, ''), 'ALL')
            or coalesce(nullif(ct.student_group, ''), 'ALL') = 'ALL'
          )
      )
  ) missing_tg;

  -- Faculty timetable overlaps (same faculty, same day, overlapping time)
  select count(*) into v_faculty_conflicts
  from (
    select distinct least(a.id, b.id) as id1, greatest(a.id, b.id) as id2
    from public.class_timetable a
    join public.timetable_versions tva on tva.id = a.timetable_version_id and tva.status <> 'archived'
    join public.class_timetable b
      on a.id < b.id
     and a.department_id = v_it_id and b.department_id = v_it_id
     and a.faculty_id is not null and a.faculty_id = b.faculty_id
     and a.day_of_week = b.day_of_week
     and a.academic_year_id = b.academic_year_id
     and a.semester_id = b.semester_id
     and a.start_time < b.end_time and b.start_time < a.end_time
    join public.timetable_versions tvb on tvb.id = b.timetable_version_id and tvb.status <> 'archived'
  ) fc;

  -- Student timetable overlaps via actual subject enrollment + group
  select count(*) into v_student_conflicts
  from (
    select distinct s.id, ct1.day_of_week, ct1.start_time
    from public.students s
    join public.student_subject_assignments ssa1 on ssa1.student_id = s.id and ssa1.is_active = true
    join public.subject_offerings so1 on so1.id = ssa1.subject_offering_id and so1.is_active = true
    join public.class_timetable ct1 on ct1.subject_id = so1.subject_id and ct1.department_id = v_it_id
    join public.timetable_versions tv1 on tv1.id = ct1.timetable_version_id and tv1.status <> 'archived'
    join public.student_subject_assignments ssa2 on ssa2.student_id = s.id and ssa2.is_active = true and ssa2.id > ssa1.id
    join public.subject_offerings so2 on so2.id = ssa2.subject_offering_id and so2.is_active = true
    join public.class_timetable ct2 on ct2.subject_id = so2.subject_id and ct2.department_id = v_it_id
    join public.timetable_versions tv2 on tv2.id = ct2.timetable_version_id and tv2.status <> 'archived'
    where s.department_id = v_it_id
      and ct1.day_of_week = ct2.day_of_week
      and ct1.start_time < ct2.end_time and ct2.start_time < ct1.end_time
      and coalesce(nullif(ssa1.student_group, ''), 'ALL') = coalesce(nullif(ct1.teaching_group, ''), nullif(ct1.student_group, ''), coalesce(nullif(ssa1.student_group, ''), 'ALL'))
      and coalesce(nullif(ssa2.student_group, ''), 'ALL') = coalesce(nullif(ct2.teaching_group, ''), nullif(ct2.student_group, ''), coalesce(nullif(ssa2.student_group, ''), 'ALL'))
  ) sc;

  select jsonb_build_object(
    'faculty', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role = 'faculty' and ur.is_active = true),
    'class_incharge', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role = 'class_incharge' and ur.is_active = true),
    'mentor', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role = 'mentor' and ur.is_active = true),
    'event_head', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role = 'event_head' and ur.is_active = true),
    'ahod', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role in ('ahod', 'department_head') and ur.is_active = true),
    'hod', (select count(distinct ur.user_id) from public.user_roles ur join public.faculty f on f.user_id = ur.user_id where f.department_id = v_it_id and ur.role = 'hod' and ur.is_active = true)
  ) into v_role_counts;

  select coalesce(jsonb_agg(jsonb_build_object('year_of_study', year_of_study, 'count', cnt) order by year_of_study), '[]'::jsonb)
  into v_year_counts
  from (select year_of_study, count(*) as cnt from public.students where department_id = v_it_id and is_active = true group by year_of_study) y;

  select coalesce(jsonb_agg(jsonb_build_object('section', section, 'count', cnt) order by section), '[]'::jsonb)
  into v_section_counts
  from (select section, count(*) as cnt from public.students where department_id = v_it_id and is_active = true group by section) sec;

  select coalesce(jsonb_agg(jsonb_build_object('designation', designation, 'count', cnt) order by cnt desc), '[]'::jsonb)
  into v_desig_counts
  from (select coalesce(designation, 'Unassigned') as designation, count(*) as cnt from public.faculty where department_id = v_it_id and is_active = true group by designation) d;

  return jsonb_build_object(
    'department_id', v_it_id,
    'department_code', v_dept_code,
    'department_name', v_dept_name,
    'hod_name', v_hod_name,
    'hod_assigned', v_hod_name is not null,
    'ahod_name', v_ahod_name,
    'ahod_assigned', v_ahod_name is not null,
    'missing_it_authorities', v_missing_auth,
    'total_students', v_total_students,
    'active_students', v_active_students,
    'inactive_students', v_inactive_students,
    'total_faculty', v_total_faculty,
    'active_faculty', v_active_faculty,
    'inactive_faculty', v_inactive_faculty,
    'classes_count', v_classes_count,
    'sections_count', v_sections_count,
    'total_subjects', v_total_subjects,
    'active_subjects', v_active_subjects,
    'teaching_groups_count', v_teaching_groups,
    'lab_batches_count', v_lab_batches,
    'subject_enrollments_count', v_enrollments,
    'faculty_assignments_count', v_fac_assignments,
    'timetable_entries_count', v_tt_entries,
    'students_missing_enrollments', v_students_missing_enroll,
    'students_missing_mentor', v_students_missing_mentor,
    'classes_missing_ci', v_classes_missing_ci,
    'teaching_groups_missing_timetable', v_tg_missing_tt,
    'periods_missing_faculty', v_periods_missing_fac,
    'faculty_timetable_conflicts', v_faculty_conflicts,
    'student_timetable_conflicts', v_student_conflicts,
    'active_academic_year', coalesce(v_active_ay, 'Not Configured'),
    'active_semesters', coalesce(v_active_sem, 'Not Configured'),
    'role_counts', v_role_counts,
    'year_wise_students', v_year_counts,
    'section_wise_students', v_section_counts,
    'designation_wise_faculty', v_desig_counts
  );
end;
$$;

grant execute on function public.get_it_academic_overview_stats(uuid, uuid) to authenticated;

-- ── 2. Replace outdated validate_academic_data_readiness() with IT-scoped flexible stats ─
create or replace function public.validate_academic_data_readiness()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.get_it_academic_overview_stats(null, null);
end;
$$;

-- ── 3. Schema-Accurate IT Academic Data Integrity Verification Engine ─────────
create or replace function public.run_it_academic_data_verification()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_started_at timestamptz := clock_timestamp();
  v_stats jsonb;
  v_it_id uuid;
  v_checks jsonb := '[]'::jsonb;
  v_cnt integer;
  v_samples jsonb;
  v_err text;
  v_passed integer := 0;
  v_warn integer := 0;
  v_crit integer := 0;
  v_exec_fail integer := 0;
  v_total_affected integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  v_stats := public.get_it_academic_overview_stats(null, null);
  v_it_id := (v_stats->>'department_id')::uuid;

  -- Helper pattern per check: isolated exception handling so failed checks report 'fail_exec' with SQLERRM

  -- 1. IT Department Authority Check
  begin
    v_cnt := coalesce((v_stats->>'missing_it_authorities')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'it_authorities', 'category', 'Department Configuration',
      'label', 'IT Department HOD & AHOD Assignment',
      'count', v_cnt, 'severity', 'critical',
      'status', case when v_cnt = 0 then 'pass' else 'fail' end,
      'reason', case when v_cnt = 0 then 'Active HOD (' || coalesce(v_stats->>'hod_name', '-') || ') and AHOD (' || coalesce(v_stats->>'ahod_name', '-') || ') assigned.' else 'Missing active HOD or AHOD assignment for IT.' end,
      'suggestion', 'Verify active HOD and AHOD assignments in Role & Mentor Assignments.',
      'route', '/admin/assignments'
    );
  exception when others then
    v_err := SQLERRM;
    v_checks := v_checks || jsonb_build_object('key', 'it_authorities', 'category', 'Department Configuration', 'label', 'IT Department HOD & AHOD Assignment', 'count', 0, 'severity', 'critical', 'status', 'fail_exec', 'reason', v_err, 'suggestion', 'Inspect department_authority_assignments schema.', 'route', '/admin/assignments');
  end;

  -- 2. Duplicate Register Numbers
  begin
    select count(*), coalesce(jsonb_agg(roll_no), '[]'::jsonb) into v_cnt, v_samples
    from (select roll_no from public.students where department_id = v_it_id group by roll_no having count(*) > 1) t;
    v_checks := v_checks || jsonb_build_object(
      'key', 'dup_reg', 'category', 'Student Integrity', 'label', 'Duplicate Student Register Numbers',
      'count', v_cnt, 'severity', 'critical', 'status', case when v_cnt = 0 then 'pass' else 'fail' end,
      'reason', case when v_cnt = 0 then 'All IT register numbers are unique.' else 'Duplicate register numbers detected.' end,
      'samples', v_samples, 'suggestion', 'Review duplicate register numbers in Student Management.', 'route', '/admin/academic/students'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'dup_reg', 'category', 'Student Integrity', 'label', 'Duplicate Student Register Numbers', 'count', 0, 'severity', 'critical', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect students table.', 'route', '/admin/academic/students');
  end;

  -- 3. Students Missing Class Assignment
  begin
    select count(*) into v_cnt from public.students where department_id = v_it_id and is_active = true and class_id is null;
    v_checks := v_checks || jsonb_build_object(
      'key', 'missing_class', 'category', 'Student Integrity', 'label', 'Students Missing Class Assignment',
      'count', v_cnt, 'severity', 'high', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'All active IT students belong to a valid class & section.' else format('%s student(s) lack a class assignment.', v_cnt) end,
      'suggestion', 'Assign class & section in Student Management.', 'route', '/admin/academic/students'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'missing_class', 'category', 'Student Integrity', 'label', 'Students Missing Class Assignment', 'count', 0, 'severity', 'high', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect students table.', 'route', '/admin/academic/students');
  end;

  -- 4. Students Missing Mentor Assignment
  begin
    v_cnt := coalesce((v_stats->>'students_missing_mentor')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'missing_mentor', 'category', 'Administrative Assignment Integrity', 'label', 'Students Missing Mentor Assignment',
      'count', v_cnt, 'severity', 'medium', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'All active IT students have an active mentor.' else format('%s student(s) do not have an active mentor.', v_cnt) end,
      'suggestion', 'Map mentees under Role & Mentor Assignments.', 'route', '/admin/assignments'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'missing_mentor', 'category', 'Administrative Assignment Integrity', 'label', 'Students Missing Mentor Assignment', 'count', 0, 'severity', 'medium', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect mentor_assignments.', 'route', '/admin/assignments');
  end;

  -- 5. Duplicate Staff IDs
  begin
    select count(*) into v_cnt from (select staff_id from public.faculty where department_id = v_it_id group by staff_id having count(*) > 1) t;
    v_checks := v_checks || jsonb_build_object(
      'key', 'dup_staff', 'category', 'Faculty Integrity', 'label', 'Duplicate Faculty Staff IDs',
      'count', v_cnt, 'severity', 'critical', 'status', case when v_cnt = 0 then 'pass' else 'fail' end,
      'reason', case when v_cnt = 0 then 'All IT Staff IDs are unique.' else 'Duplicate Staff IDs found.' end,
      'suggestion', 'Merge or correct duplicate Staff IDs in Faculty Management.', 'route', '/admin/academic/faculty'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'dup_staff', 'category', 'Faculty Integrity', 'label', 'Duplicate Faculty Staff IDs', 'count', 0, 'severity', 'critical', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect faculty table.', 'route', '/admin/academic/faculty');
  end;

  -- 6. Classes Missing Class Incharge
  begin
    v_cnt := coalesce((v_stats->>'classes_missing_ci')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'missing_ci', 'category', 'Administrative Assignment Integrity', 'label', 'IT Classes Missing Class Incharge',
      'count', v_cnt, 'severity', 'high', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'All active IT classes have an assigned Class Incharge.' else format('%s class(es) missing Class Incharge.', v_cnt) end,
      'suggestion', 'Assign Class Incharge under Role & Mentor Assignments.', 'route', '/admin/assignments'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'missing_ci', 'category', 'Administrative Assignment Integrity', 'label', 'IT Classes Missing Class Incharge', 'count', 0, 'severity', 'high', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect class_admin_assignments.', 'route', '/admin/assignments');
  end;

  -- 7. Students Missing Subject Enrollments
  begin
    v_cnt := coalesce((v_stats->>'students_missing_enrollments')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'missing_enroll', 'category', 'Subject and Enrollment Integrity', 'label', 'Students Missing Subject Enrollments',
      'count', v_cnt, 'severity', 'high', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'All active IT students have subject enrollments.' else format('%s student(s) have no active subject enrollments.', v_cnt) end,
      'suggestion', 'Import or map student subjects under Subjects & Mappings.', 'route', '/admin/academic/subjects'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'missing_enroll', 'category', 'Subject and Enrollment Integrity', 'label', 'Students Missing Subject Enrollments', 'count', 0, 'severity', 'high', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect student_subject_assignments.', 'route', '/admin/academic/subjects');
  end;

  -- 8. Teaching Groups Missing Scheduled Timetable (Flexible Timetable)
  begin
    v_cnt := coalesce((v_stats->>'teaching_groups_missing_timetable')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'tg_missing_tt', 'category', 'Flexible Timetable Integrity', 'label', 'Teaching Groups Missing Timetable Schedule',
      'count', v_cnt, 'severity', 'high', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'All enrolled subject teaching groups have scheduled timetable entries.' else format('%s enrolled subject-group pair(s) have no scheduled timetable entry.', v_cnt) end,
      'suggestion', 'Configure group timetable sessions in Flexible Timetable Engine.', 'route', '/admin/academic/timetable'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'tg_missing_tt', 'category', 'Flexible Timetable Integrity', 'label', 'Teaching Groups Missing Timetable Schedule', 'count', 0, 'severity', 'high', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect class_timetable & student_subject_assignments.', 'route', '/admin/academic/timetable');
  end;

  -- 9. Scheduled Periods Missing Faculty
  begin
    v_cnt := coalesce((v_stats->>'periods_missing_faculty')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'periods_missing_fac', 'category', 'Flexible Timetable Integrity', 'label', 'Scheduled Timetable Periods Missing Faculty',
      'count', v_cnt, 'severity', 'high', 'status', case when v_cnt = 0 then 'pass' else 'fail' end,
      'reason', case when v_cnt = 0 then 'Every IT timetable session has an assigned faculty member.' else format('%s timetable session(s) have no faculty assigned.', v_cnt) end,
      'suggestion', 'Assign faculty to timetable periods in Timetable Engine.', 'route', '/admin/academic/timetable'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'periods_missing_fac', 'category', 'Flexible Timetable Integrity', 'label', 'Scheduled Timetable Periods Missing Faculty', 'count', 0, 'severity', 'high', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect class_timetable.', 'route', '/admin/academic/timetable');
  end;

  -- 10. Faculty Timetable Overlaps
  begin
    v_cnt := coalesce((v_stats->>'faculty_timetable_conflicts')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'faculty_conflicts', 'category', 'Flexible Timetable Integrity', 'label', 'Faculty Timetable Overlapping Sessions',
      'count', v_cnt, 'severity', 'medium', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'No overlapping teaching sessions for IT faculty.' else format('%s overlapping faculty timetable pair(s) detected.', v_cnt) end,
      'suggestion', 'Review overlapping faculty sessions in Timetable Engine.', 'route', '/admin/academic/timetable'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'faculty_conflicts', 'category', 'Flexible Timetable Integrity', 'label', 'Faculty Timetable Overlapping Sessions', 'count', 0, 'severity', 'medium', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect class_timetable.', 'route', '/admin/academic/timetable');
  end;

  -- 11. Student Timetable Overlaps (Enrollment + Teaching Group)
  begin
    v_cnt := coalesce((v_stats->>'student_timetable_conflicts')::integer, 0);
    v_checks := v_checks || jsonb_build_object(
      'key', 'student_conflicts', 'category', 'Flexible Timetable Integrity', 'label', 'Student Timetable Overlapping Sessions',
      'count', v_cnt, 'severity', 'medium', 'status', case when v_cnt = 0 then 'pass' else 'warn' end,
      'reason', case when v_cnt = 0 then 'No student timetable overlaps across enrolled teaching groups.' else format('%s student-slot overlap(s) detected across enrolled teaching groups (preserved from source schedule).', v_cnt) end,
      'suggestion', 'Inspect elective/teaching-group overlaps in Timetable Engine without overwriting official schedules.', 'route', '/admin/academic/timetable'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'student_conflicts', 'category', 'Flexible Timetable Integrity', 'label', 'Student Timetable Overlapping Sessions', 'count', 0, 'severity', 'medium', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect student_subject_assignments.', 'route', '/admin/academic/timetable');
  end;

  -- 12. Event ODs Pending HOD Without AHOD Approval
  begin
    select count(*) into v_cnt from public.od_records
    where department_id = v_it_id and od_type = 'event' and status = 'pending_hod' and ahod_approved_at is null;
    v_checks := v_checks || jsonb_build_object(
      'key', 'event_missing_ahod', 'category', 'Count Reconciliation', 'label', 'Event ODs Pending HOD Without AHOD Approval',
      'count', v_cnt, 'severity', 'critical', 'status', case when v_cnt = 0 then 'pass' else 'fail' end,
      'reason', case when v_cnt = 0 then 'All pending HOD event ODs have valid AHOD approval.' else format('%s event OD(s) bypassed AHOD approval.', v_cnt) end,
      'suggestion', 'Route all event ODs through AHOD before HOD.', 'route', '/admin/od-records'
    );
  exception when others then
    v_checks := v_checks || jsonb_build_object('key', 'event_missing_ahod', 'category', 'Count Reconciliation', 'label', 'Event ODs Pending HOD Without AHOD Approval', 'count', 0, 'severity', 'critical', 'status', 'fail_exec', 'reason', SQLERRM, 'suggestion', 'Inspect od_records.', 'route', '/admin/od-records');
  end;

  select
    count(*) filter (where x->>'status' = 'pass'),
    count(*) filter (where x->>'status' = 'warn'),
    count(*) filter (where x->>'status' = 'fail'),
    count(*) filter (where x->>'status' = 'fail_exec'),
    coalesce(sum((x->>'count')::integer), 0)
  into v_passed, v_warn, v_crit, v_exec_fail, v_total_affected
  from jsonb_array_elements(v_checks) x;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'run_academic_integrity_verification', 'academic_integrity', v_it_id,
    null, v_stats, 'Executed IT Department Academic Data Integrity Verification'
  );

  return jsonb_build_object(
    'counts', v_stats,
    'checks', v_checks,
    'summary', jsonb_build_object(
      'total_checks', jsonb_array_length(v_checks),
      'passed', v_passed,
      'warnings', v_warn,
      'critical', v_crit,
      'failed_to_execute', v_exec_fail,
      'total_affected', v_total_affected,
      'duration_ms', round(extract(epoch from (clock_timestamp() - v_started_at)) * 1000)
    ),
    'verified_at', now()
  );
end;
$$;

grant execute on function public.run_it_academic_data_verification() to authenticated;

notify pgrst, 'reload schema';

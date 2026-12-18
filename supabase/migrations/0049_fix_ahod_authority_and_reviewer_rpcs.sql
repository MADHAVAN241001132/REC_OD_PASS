-- Migration 0049: Fix missing is_dept_authority_for(uuid), Student Academic Profile RPC,
-- and Reviewer Timeline fallback resolution.

-- 1. Missing helper used by ahod_decide_od in migration 0047
create or replace function public.is_dept_authority_for(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.department_authority_assignments daa
    where daa.user_id = auth.uid()
      and daa.department_id = p_department_id
      and daa.authority_role in ('ahod', 'department_head', 'hod')
      and daa.is_active = true
  )
  or exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.department_id = p_department_id
      and ur.role in ('ahod', 'hod')
      and ur.is_active = true
  );
$$;

grant execute on function public.is_dept_authority_for(uuid) to authenticated;

-- 2. Secure Student Academic Authorities & Subject Faculty RPC
create or replace function public.get_student_academic_profile_details(p_student_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_student public.students%rowtype;
  v_dept_name text;
  v_ay_label text;
  v_sem_label text;
  v_sem_num integer;
  v_ci_name text;
  v_mentor_name text;
  v_ahod_name text;
  v_hod_name text;
  v_subjects jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_student_id is null then
    select * into v_student from public.students where user_id = v_uid limit 1;
  else
    select * into v_student from public.students where id = p_student_id limit 1;
  end if;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- Enforce strict caller authorization
  if v_student.user_id <> v_uid
     and not public.is_admin()
     and not public.is_dept_authority_for(v_student.department_id)
     and not exists (
       select 1 from public.class_admin_assignments caa
       where caa.class_id = v_student.class_id and caa.user_id = v_uid and caa.is_active = true
     )
     and not exists (
       select 1 from public.mentor_assignments ma
       where ma.student_id = v_student.id and ma.mentor_user_id = v_uid and ma.is_active = true
     ) then
    raise exception 'Unauthorized access to student academic details';
  end if;

  select name into v_dept_name from public.departments where id = v_student.department_id;
  select label into v_ay_label from public.academic_years where id = v_student.academic_year_id;
  select s.label, s.semester_number
  into v_sem_label, v_sem_num
  from public.semesters s
  where s.academic_year_id = v_student.academic_year_id and s.is_current = true
  order by s.semester_number desc
  limit 1;

  select p.full_name into v_ci_name
  from public.class_admin_assignments caa
  join public.profiles p on p.id = caa.user_id
  where caa.class_id = v_student.class_id and caa.is_active = true
  order by caa.created_at desc
  limit 1;

  select p.full_name into v_mentor_name
  from public.mentor_assignments ma
  join public.profiles p on p.id = ma.mentor_user_id
  where ma.student_id = v_student.id and ma.is_active = true
  order by ma.created_at desc
  limit 1;

  select p.full_name into v_ahod_name
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  where daa.department_id = v_student.department_id
    and daa.authority_role in ('ahod', 'department_head')
    and daa.is_active = true
  order by daa.created_at desc
  limit 1;

  select p.full_name into v_hod_name
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  where daa.department_id = v_student.department_id
    and daa.authority_role = 'hod'
    and daa.is_active = true
  order by daa.created_at desc
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'code', sub.subject_code,
        'name', sub.subject_name,
        'facultyName', coalesce(fac.full_name, 'Assigned Faculty'),
        'staffId', coalesce(fac.staff_id, '-'),
        'labBatch', ssa.student_group
      )
      order by sub.subject_code
    ),
    '[]'::jsonb
  )
  into v_subjects
  from public.student_subject_assignments ssa
  join public.subject_offerings so on so.id = ssa.subject_offering_id
  join public.subjects sub on sub.id = so.subject_id
  left join public.faculty_subject_assignments fsa
    on fsa.subject_offering_id = so.id
   and fsa.academic_year_id = ssa.academic_year_id
   and fsa.semester_id = ssa.semester_id
   and fsa.is_active = true
  left join public.faculty fac on fac.id = fsa.faculty_id
  where ssa.student_id = v_student.id
    and ssa.is_active = true;

  return jsonb_build_object(
    'found', true,
    'student', jsonb_build_object(
      'id', v_student.id,
      'roll_no', v_student.roll_no,
      'full_name', v_student.full_name,
      'year_of_study', v_student.year_of_study,
      'section', v_student.section,
      'department_name', v_dept_name,
      'academic_year_label', v_ay_label,
      'semester_label', v_sem_label,
      'semester_number', v_sem_num
    ),
    'authorities', jsonb_build_object(
      'ci', v_ci_name,
      'mentor', v_mentor_name,
      'ahod', v_ahod_name,
      'hod', v_hod_name
    ),
    'subjectFaculty', v_subjects
  );
end;
$$;

grant execute on function public.get_student_academic_profile_details(uuid) to authenticated;

-- 3. Strengthen get_od_reviewer_details with student fallback class_id/department_id
create or replace function public.get_od_reviewer_details(p_od_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_stu_class_id uuid;
  v_stu_dept_id uuid;
  v_class_id uuid;
  v_dept_id uuid;
  v_ci_name text;
  v_mentor_name text;
  v_ahod_name text;
  v_hod_name text;
  v_eh_name text;
  v_rev_name text;
  v_rev_role text;
  v_rev_reason text;
  v_rev_at timestamptz;
  v_pass_hod_name text;
begin
  select * into v_od from public.od_records where id = p_od_id;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select s.class_id, s.department_id into v_stu_class_id, v_stu_dept_id
  from public.students s where s.id = v_od.student_id;

  v_class_id := coalesce(v_od.class_id, v_stu_class_id);
  v_dept_id := coalesce(v_od.department_id, v_stu_dept_id);

  select p.full_name into v_ci_name
  from public.profiles p
  where p.id = coalesce(
    v_od.class_incharge_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('class_incharge','class_admin') order by a.created_at desc limit 1),
    (select caa.user_id from public.class_admin_assignments caa where caa.class_id = v_class_id and caa.is_active = true order by caa.created_at desc limit 1)
  );

  select p.full_name into v_mentor_name
  from public.profiles p
  where p.id = coalesce(
    v_od.mentor_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'mentor' order by a.created_at desc limit 1),
    (select ma.mentor_user_id from public.mentor_assignments ma where ma.student_id = v_od.student_id and ma.is_active = true order by ma.created_at desc limit 1)
  );

  select p.full_name into v_ahod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.ahod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('ahod','department_head') order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_dept_id and daa.authority_role in ('ahod','department_head') and daa.is_active = true order by daa.created_at desc limit 1)
  );

  select hod_name into v_pass_hod_name from public.od_passes where od_record_id = v_od.id limit 1;
  select p.full_name into v_hod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.hod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'hod' order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_dept_id and daa.authority_role = 'hod' and daa.is_active = true order by daa.created_at desc limit 1)
  );
  v_hod_name := coalesce(nullif(v_pass_hod_name, ''), v_hod_name);

  select p.full_name into v_eh_name
  from public.profiles p
  where p.id = coalesce(
    v_od.event_head_verified_by,
    v_od.event_head_id,
    (select e.event_head_id from public.events e where e.id = v_od.event_id limit 1),
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'event_head' order by a.created_at desc limit 1)
  );

  select p.full_name, coalesce(pr.revoked_role, 'authority'), pr.revocation_reason, pr.revoked_at
  into v_rev_name, v_rev_role, v_rev_reason, v_rev_at
  from public.pass_revocations pr
  left join public.profiles p on p.id = pr.revoked_by
  where pr.od_record_id = v_od.id
  order by pr.revoked_at desc
  limit 1;

  return jsonb_build_object(
    'found', true,
    'ci_name', v_ci_name,
    'mentor_name', v_mentor_name,
    'ahod_name', v_ahod_name,
    'hod_name', v_hod_name,
    'event_head_name', v_eh_name,
    'revoked_by_name', v_rev_name,
    'revoked_by_role', v_rev_role,
    'revocation_reason', v_rev_reason,
    'revoked_at', v_rev_at
  );
end;
$$;

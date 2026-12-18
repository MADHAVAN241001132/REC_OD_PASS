-- Fix Student Profile missing semester_id/register_no and Subject Faculty camelCase keys + details

-- Backfill students.semester_id and register_no safely where null
update public.students s
set semester_id = coalesce(
      s.semester_id,
      (select c.semester_id from public.classes c where c.id = s.class_id limit 1),
      (select ssa.semester_id from public.student_subject_assignments ssa where ssa.student_id = s.id and ssa.is_active = true limit 1)
    ),
    register_no = coalesce(nullif(s.register_no, ''), s.roll_no)
where s.semester_id is null or s.register_no is null;

create or replace function public.get_student_academic_profile_details(p_student_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_dept_name text;
  v_ay_label text;
  v_class_name text;
  v_class_sem_id uuid;
  v_sem_id uuid;
  v_sem_label text;
  v_sem_num integer;
  v_ci jsonb;
  v_mentor jsonb;
  v_ahod jsonb;
  v_hod jsonb;
  v_event_heads jsonb;
  v_subjects jsonb;
begin
  if p_student_id is null then
    select * into v_student from public.students where user_id = auth.uid() limit 1;
  else
    select * into v_student from public.students where id = p_student_id limit 1;
  end if;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  if v_student.user_id <> auth.uid()
     and not public.is_admin()
     and not public.is_dept_authority_for(v_student.department_id)
     and not public.is_class_admin_for(v_student.class_id)
     and not exists (
       select 1 from public.mentor_assignments ma
       where ma.student_id = v_student.id and ma.mentor_user_id = auth.uid() and ma.is_active = true
     ) then
    return jsonb_build_object('found', false);
  end if;

  select name into v_dept_name from public.departments where id = v_student.department_id;
  select label into v_ay_label from public.academic_years where id = v_student.academic_year_id;
  select display_name, semester_id into v_class_name, v_class_sem_id from public.classes where id = v_student.class_id;

  v_sem_id := coalesce(
    v_student.semester_id,
    v_class_sem_id,
    (select ssa.semester_id from public.student_subject_assignments ssa where ssa.student_id = v_student.id and ssa.is_active = true limit 1)
  );
  select label, semester_number into v_sem_label, v_sem_num from public.semesters where id = v_sem_id;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Class Incharge'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_ci
  from public.class_admin_assignments caa
  join public.profiles p on p.id = caa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where caa.class_id = v_student.class_id and caa.is_active = true
  order by caa.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Mentor'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_mentor
  from public.mentor_assignments ma
  join public.profiles p on p.id = ma.mentor_user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where ma.student_id = v_student.id and ma.is_active = true
  order by ma.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Assistant HOD'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_ahod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role in ('ahod', 'department_head')
    and daa.is_active = true
  order by daa.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Head of Department'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_hod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role = 'hod'
    and daa.is_active = true
  order by daa.created_at desc limit 1;

  select coalesce(jsonb_agg(eh_row), '[]'::jsonb) into v_event_heads
  from (
    select distinct on (p.id, coalesce(e.id::text, ''))
      jsonb_build_object(
        'user_id', p.id,
        'name', coalesce(f.full_name, p.full_name),
        'designation', coalesce(f.designation, 'Event Head'),
        'department', coalesce(d.name, v_dept_name),
        'email', p.email,
        'avatar_url', p.avatar_url,
        'event_name', e.event_name
      ) as eh_row
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id and p.is_active = true
    left join public.faculty f on f.user_id = p.id
    left join public.departments d on d.id = coalesce(f.department_id, ur.department_id)
    left join public.events e on e.event_head_id = p.id and e.status <> 'draft'
    where ur.role = 'event_head' and ur.is_active = true
      and (ur.department_id is null or ur.department_id = v_student.department_id or e.id is not null)
    order by p.id, coalesce(e.id::text, ''), e.start_date desc nulls last
  ) eh;

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb) into v_subjects
  from (
    select distinct on (sub.subject_code, fac.staff_id)
      jsonb_build_object(
        'code', sub.subject_code,
        'name', sub.subject_name,
        'facultyName', fac.full_name,
        'staffId', fac.staff_id,
        'designation', coalesce(fac.designation, 'Faculty'),
        'facultyEmail', coalesce(p.email, fac.email),
        'teachingGroup', coalesce(
          (
            select ct.teaching_group
            from public.class_timetable ct
            join public.timetable_versions tv on tv.id = ct.timetable_version_id and tv.status = 'published'
            where ct.subject_id = sub.id
              and ct.faculty_id = fac.id
              and ct.academic_year_id = ssa.academic_year_id
              and ct.semester_id = ssa.semester_id
              and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
            limit 1
          ),
          nullif(ssa.student_group, 'ALL'),
          'Core'
        )
      ) as row_obj
    from public.student_subject_assignments ssa
    join public.subject_offerings so on so.id = ssa.subject_offering_id and so.is_active = true
    join public.subjects sub on sub.id = so.subject_id
    join public.faculty_subject_assignments fsa
      on fsa.subject_offering_id = so.id
     and fsa.academic_year_id = ssa.academic_year_id
     and fsa.semester_id = ssa.semester_id
     and fsa.is_active = true
    join public.faculty fac on fac.id = fsa.faculty_id
    left join public.profiles p on p.id = fac.user_id
    where ssa.student_id = v_student.id and ssa.is_active = true
    order by sub.subject_code, fac.staff_id
  ) t;

  return jsonb_build_object(
    'found', true,
    'student', jsonb_build_object(
      'id', v_student.id,
      'roll_no', v_student.roll_no,
      'register_no', coalesce(nullif(v_student.register_no, ''), v_student.roll_no),
      'full_name', v_student.full_name,
      'year_of_study', v_student.year_of_study,
      'section', v_student.section,
      'class_name', v_class_name,
      'department_name', v_dept_name,
      'academic_year_label', v_ay_label,
      'semester_label', v_sem_label,
      'semester_number', v_sem_num
    ),
    'authorities', jsonb_build_object(
      'ci', v_ci->>'name',
      'mentor', v_mentor->>'name',
      'ahod', v_ahod->>'name',
      'hod', v_hod->>'name',
      'ciDetails', v_ci,
      'mentorDetails', v_mentor,
      'ahodDetails', v_ahod,
      'hodDetails', v_hod,
      'eventHeads', v_event_heads
    ),
    'subjectFaculty', v_subjects
  );
end;
$$;

grant execute on function public.get_student_academic_profile_details(uuid) to authenticated;
notify pgrst, 'reload schema';

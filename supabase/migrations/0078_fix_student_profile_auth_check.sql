-- Migration 0078: Fix auth check in get_student_academic_profile_details (use is_class_admin_for + mentor_assignments)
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

  select d.name into v_dept_name from public.departments d where d.id = v_student.department_id;
  select ay.label into v_ay_label from public.academic_years ay where ay.id = v_student.academic_year_id;
  select c.display_name, c.semester_id into v_class_name, v_class_sem_id
  from public.classes c where c.id = v_student.class_id;

  v_sem_id := coalesce(v_student.semester_id, v_class_sem_id);
  if v_sem_id is not null then
    select sem.label, sem.semester_number into v_sem_label, v_sem_num
    from public.semesters sem where sem.id = v_sem_id;
  end if;
  if v_sem_num is null then
    select sem.id, sem.label, sem.semester_number into v_sem_id, v_sem_label, v_sem_num
    from public.semesters sem
    where sem.academic_year_id = v_student.academic_year_id and sem.is_current = true
    limit 1;
  end if;

  select jsonb_build_object(
    'user_id', p.id, 'staff_id', f.staff_id, 'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Class Incharge'), 'department', coalesce(d.name, v_dept_name),
    'email', p.email, 'avatar_url', p.avatar_url
  ) into v_ci
  from public.class_admin_assignments caa
  join public.profiles p on p.id = caa.user_id and p.is_active = true
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where caa.class_id = v_student.class_id and caa.is_active = true
  order by caa.created_at desc limit 1;

  select jsonb_build_object(
    'user_id', p.id, 'staff_id', f.staff_id, 'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Mentor'), 'department', coalesce(d.name, v_dept_name),
    'email', p.email, 'avatar_url', p.avatar_url
  ) into v_mentor
  from public.mentor_assignments ma
  join public.profiles p on p.id = ma.mentor_user_id and p.is_active = true
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where ma.student_id = v_student.id and ma.is_active = true
  order by ma.created_at desc limit 1;

  select jsonb_build_object(
    'user_id', p.id, 'staff_id', f.staff_id, 'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'AHOD'), 'department', coalesce(d.name, v_dept_name),
    'email', p.email, 'avatar_url', p.avatar_url
  ) into v_ahod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id and p.is_active = true
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
  order by daa.created_at desc limit 1;

  select jsonb_build_object(
    'user_id', p.id, 'staff_id', f.staff_id, 'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'HOD'), 'department', coalesce(d.name, v_dept_name),
    'email', p.email, 'avatar_url', p.avatar_url
  ) into v_hod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id and p.is_active = true
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role = 'hod' and daa.is_active = true
  order by daa.created_at desc limit 1;

  with assoc_events as (
    select distinct e.id as event_id, e.event_name, e.event_head_id, e.start_date
    from public.events e
    where e.status <> 'draft'
      and e.event_head_id is not null
      and (
        exists (
          select 1 from public.event_participants ep
          where ep.event_id = e.id and ep.student_id = v_student.id and ep.registration_status = 'registered'
        )
        or exists (
          select 1 from public.od_records o
          where o.event_id = e.id and o.student_id = v_student.id and o.status <> 'cancelled'
        )
      )
  )
  select coalesce(jsonb_agg(eh_card), '[]'::jsonb) into v_event_heads
  from (
    select jsonb_build_object(
      'user_id', p.id,
      'staff_id', f.staff_id,
      'name', coalesce(f.full_name, p.full_name),
      'designation', coalesce(f.designation, 'Event Head'),
      'department', coalesce(d.name, v_dept_name),
      'email', p.email,
      'avatar_url', p.avatar_url,
      'event_name', string_agg(ae.event_name, ', ' order by ae.start_date desc, ae.event_name),
      'events', jsonb_agg(
        jsonb_build_object('id', ae.event_id, 'event_name', ae.event_name)
        order by ae.start_date desc, ae.event_name
      )
    ) as eh_card
    from assoc_events ae
    join public.profiles p on p.id = ae.event_head_id and p.is_active = true
    left join public.faculty f on f.user_id = p.id
    left join public.departments d on d.id = f.department_id
    group by p.id, f.staff_id, f.full_name, p.full_name, f.designation, d.name, p.email, p.avatar_url
    order by coalesce(f.full_name, p.full_name) asc
  ) grouped_eh;

  if jsonb_array_length(v_event_heads) = 0 then
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'user_id', p.id,
        'staff_id', f.staff_id,
        'name', coalesce(f.full_name, p.full_name),
        'designation', coalesce(f.designation, 'Event Head'),
        'department', coalesce(d.name, v_dept_name),
        'email', p.email,
        'avatar_url', p.avatar_url,
        'event_name', null,
        'events', '[]'::jsonb
      ) order by coalesce(f.full_name, p.full_name) asc
    ), '[]'::jsonb) into v_event_heads
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id and p.is_active = true
    join public.faculty f on f.user_id = p.id and f.department_id = v_student.department_id and f.is_active = true
    left join public.departments d on d.id = f.department_id
    where ur.role = 'event_head';
  end if;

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
        ),
        'studentGroup', ssa.student_group,
        'subjectType', sub.subject_type::text
      ) as row_obj
    from public.student_subject_assignments ssa
    join public.subject_offerings so on so.id = ssa.subject_offering_id and so.is_active = true
    join public.subjects sub on sub.id = so.subject_id and sub.is_active = true
    join public.faculty_subject_assignments fsa
      on fsa.subject_offering_id = so.id
     and fsa.academic_year_id = ssa.academic_year_id
     and fsa.semester_id = ssa.semester_id
     and fsa.is_active = true
    join public.faculty fac on fac.id = fsa.faculty_id and fac.is_active = true
    left join public.profiles p on p.id = fac.user_id
    where ssa.student_id = v_student.id and ssa.is_active = true
    order by sub.subject_code, fac.staff_id
  ) subj_rows;

  return jsonb_build_object(
    'found', true,
    'student', jsonb_build_object(
      'id', v_student.id,
      'full_name', v_student.full_name,
      'email', v_student.email,
      'roll_no', v_student.roll_no,
      'register_no', coalesce(v_student.register_no, v_student.roll_no),
      'year_of_study', v_student.year_of_study,
      'section', v_student.section,
      'departments', jsonb_build_object('name', v_dept_name),
      'academic_years', jsonb_build_object('label', v_ay_label),
      'semesters', jsonb_build_object('label', v_sem_label, 'semester_number', v_sem_num),
      'classes', jsonb_build_object('display_name', v_class_name)
    ),
    'authorities', jsonb_build_object(
      'ci', coalesce(v_ci->>'name', 'Unassigned'),
      'mentor', coalesce(v_mentor->>'name', 'Unassigned'),
      'ahod', coalesce(v_ahod->>'name', 'Unassigned'),
      'hod', coalesce(v_hod->>'name', 'Unassigned'),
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

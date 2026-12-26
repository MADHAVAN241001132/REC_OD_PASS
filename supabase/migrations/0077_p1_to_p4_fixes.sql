-- Migration 0077:
-- P1: Fix get_faculty_timetable_approved_ods (op.created_at instead of nonexistent op.issued_at) + return register_number & section
-- P2: Exclusive Certificate Management & Google Drive RLS for Event Head (and Admin)
-- P3: Add get_faculty_enrolled_subjects_and_students RPC for Faculty Enrolled Students page
-- P4: Fix get_student_academic_profile_details so department Event Head is always resolved

-- 1. P1: Fix get_faculty_timetable_approved_ods
drop function if exists public.get_faculty_timetable_approved_ods(uuid);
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
  section text,
  teaching_group text,
  student_group text,
  student_id uuid,
  student_name text,
  register_number text,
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
    coalesce(scls.display_name, ccls.display_name, ct.teaching_group, 'Section') as class_name,
    coalesce(s.section, scls.section, '') as section,
    ct.teaching_group,
    ct.student_group,
    s.id as student_id,
    s.full_name as student_name,
    coalesce(s.register_no, s.roll_no) as register_number,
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
   and (ct.allocation_id is null or ssa.schedule_key is null or ct.allocation_id = ssa.schedule_key)
   and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
  join public.students s
    on s.id = ssa.student_id
   and s.is_active = true
  left join public.classes scls on scls.id = s.class_id
  left join public.classes ccls on ccls.id = ct.class_id
  join public.od_records o
    on o.student_id = s.id
   and o.status = 'hod_approved'
  join public.od_passes op
    on op.od_record_id = o.id
   and op.is_revoked = false
  where ct.faculty_id = v_faculty_id
  order by ct.id, o.id, s.id, op.created_at desc;
end;
$$;

revoke all on function public.get_faculty_timetable_approved_ods(uuid) from public;
grant execute on function public.get_faculty_timetable_approved_ods(uuid) to authenticated;

-- 2. P2: Exclusive Event Head (and Admin) permissions for Certificates & Google Drive
drop policy if exists ecs_student_select on public.event_certificate_submissions;
create policy ecs_student_select on public.event_certificate_submissions
for select to authenticated
using (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or public.has_role('event_head')
  or public.is_admin()
  or exists (select 1 from public.events e where e.id = event_id and e.event_head_id = auth.uid())
);

drop policy if exists ecs_student_upsert on public.event_certificate_submissions;
create policy ecs_student_upsert on public.event_certificate_submissions
for all to authenticated
using (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or public.has_role('event_head')
  or public.is_admin()
)
with check (
  exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  or public.has_role('event_head')
  or public.is_admin()
);

drop policy if exists ecf_select on public.event_certificate_files;
create policy ecf_select on public.event_certificate_files
for select to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or public.has_role('event_head')
        or public.is_admin()
      )
  )
);

drop policy if exists ecf_write on public.event_certificate_files;
create policy ecf_write on public.event_certificate_files
for all to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or public.has_role('event_head')
        or public.is_admin()
      )
  )
)
with check (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or public.has_role('event_head')
        or public.is_admin()
      )
  )
);

drop policy if exists ech_select on public.event_certificate_history;
create policy ech_select on public.event_certificate_history
for select to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or public.has_role('event_head')
        or public.is_admin()
      )
  )
);

drop policy if exists ech_insert on public.event_certificate_history;
create policy ech_insert on public.event_certificate_history
for insert to authenticated
with check (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or public.has_role('event_head')
        or public.is_admin()
      )
  )
);

drop policy if exists gdc_owner_rw on public.google_drive_configs;
create policy gdc_owner_rw on public.google_drive_configs
for all to authenticated
using (
  (owner_user_id = auth.uid() and public.has_role('event_head'))
  or public.is_admin()
)
with check (
  (owner_user_id = auth.uid() and public.has_role('event_head'))
  or public.is_admin()
);

drop policy if exists event_certs_storage_select on storage.objects;
create policy event_certs_storage_select on storage.objects
for select to authenticated
using (
  bucket_id = 'event-certificates'
  and (
    owner = auth.uid()
    or public.has_role('event_head')
    or public.is_admin()
  )
);

-- 3. P3: Dedicated RPC for Faculty Enrolled Students Page
create or replace function public.get_faculty_enrolled_subjects_and_students()
returns table (
  subject_id uuid,
  subject_code text,
  subject_name text,
  subject_type text,
  schedule_key text,
  teaching_group text,
  student_group text,
  session_type text,
  student_id uuid,
  register_number text,
  roll_no text,
  full_name text,
  email text,
  department_name text,
  section text,
  class_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_faculty_id uuid;
begin
  select f.id into v_faculty_id
  from public.faculty f
  where f.user_id = auth.uid()
    and f.is_active = true
  limit 1;

  if v_faculty_id is null then
    return;
  end if;

  return query
  select distinct on (so.id, s.id, ct_info.session_type)
    sub.id as subject_id,
    sub.subject_code,
    sub.subject_name,
    sub.subject_type::text,
    coalesce(so.schedule_key, fsa.schedule_key, ssa.schedule_key) as schedule_key,
    coalesce(ct_info.teaching_group, split_part(coalesce(so.schedule_key, ssa.schedule_key, ''), '-', 3), 'Group') as teaching_group,
    ssa.student_group,
    coalesce(ct_info.session_type, case when sub.subject_type = 'lab' then 'lab' else 'theory' end) as session_type,
    s.id as student_id,
    coalesce(s.register_no, s.roll_no) as register_number,
    s.roll_no,
    s.full_name,
    s.email,
    coalesce(d.name, 'Information Technology') as department_name,
    coalesce(s.section, cls.section, '') as section,
    coalesce(cls.display_name, 'Year 3 - Sec ' || coalesce(s.section, '')) as class_name
  from public.faculty_subject_assignments fsa
  join public.subject_offerings so on so.id = fsa.subject_offering_id and so.is_active = true
  join public.subjects sub on sub.id = so.subject_id and sub.is_active = true
  join public.student_subject_assignments ssa
    on ssa.subject_offering_id = so.id
   and ssa.academic_year_id = fsa.academic_year_id
   and ssa.semester_id = fsa.semester_id
   and ssa.is_active = true
  join public.students s on s.id = ssa.student_id and s.is_active = true
  left join public.classes cls on cls.id = s.class_id
  left join public.departments d on d.id = s.department_id
  left join lateral (
    select ct.teaching_group, ct.session_type
    from public.class_timetable ct
    join public.timetable_versions tv on tv.id = ct.timetable_version_id and tv.status = 'published'
    where ct.faculty_id = v_faculty_id
      and ct.subject_id = sub.id
      and (ct.allocation_id is null or so.schedule_key is null or ct.allocation_id = so.schedule_key)
      and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
    order by case when ct.student_group = ssa.student_group then 0 else 1 end
    limit 1
  ) ct_info on true
  where fsa.faculty_id = v_faculty_id
    and fsa.is_active = true
  order by so.id, s.id, ct_info.session_type, s.roll_no asc;
end;
$$;

revoke all on function public.get_faculty_enrolled_subjects_and_students() from public;
grant execute on function public.get_faculty_enrolled_subjects_and_students() to authenticated;

-- 4. P4: Update get_student_academic_profile_details to always include department Event Head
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
     and not public.is_mentor_for_student(v_student.id)
     and not public.is_ci_for_class(v_student.class_id) then
    raise exception 'Access denied';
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

  -- Event Heads: include associated event organizers AND fall back to department Event Head(s)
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

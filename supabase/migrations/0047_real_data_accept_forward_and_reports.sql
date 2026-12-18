-- Migration 0047: Faculty Aliases, Timetable Session Metadata, Personal Timetable RPC,
-- Accept & Forward Workflow Messages, and Database-Enforced Role-Scoped Report RPC.

-- 1. Faculty Aliases table (confirmed identity normalization)
create table if not exists public.faculty_aliases (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references public.faculty(id) on delete cascade,
  alias_name text not null,
  created_at timestamptz not null default now(),
  unique(alias_name)
);

alter table public.faculty_aliases enable row level security;

drop policy if exists faculty_aliases_read on public.faculty_aliases;
create policy faculty_aliases_read on public.faculty_aliases
for select to authenticated using (true);

drop policy if exists faculty_aliases_admin_write on public.faculty_aliases;
create policy faculty_aliases_admin_write on public.faculty_aliases
for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 2. Extend class_timetable for real session metadata (Theory/Lab, Teaching Group, Allocation ID, Block)
alter table public.class_timetable
  add column if not exists session_type text not null default 'theory' check (session_type in ('theory', 'lab')),
  add column if not exists teaching_group text,
  add column if not exists allocation_id text,
  add column if not exists building_block text;

alter table public.class_timetable
  drop constraint if exists class_timetable_timetable_version_id_day_of_week_period_numbe_key;

alter table public.class_timetable
  drop constraint if exists class_timetable_unique_alloc_slot;

alter table public.class_timetable
  add constraint class_timetable_unique_alloc_slot
  unique (timetable_version_id, day_of_week, period_number, start_time, allocation_id, student_group);

-- 3. Dynamic Student Personal Timetable RPC (derived from student_subject_assignments + class_timetable)
create or replace function public.get_student_personal_timetable(p_student_id uuid)
returns table (
  id uuid,
  timetable_version_id uuid,
  department_id uuid,
  academic_year_id uuid,
  semester_id uuid,
  year_of_study integer,
  class_id uuid,
  day_of_week integer,
  period_number integer,
  start_time time,
  end_time time,
  subject_id uuid,
  subject_offering_id uuid,
  faculty_id uuid,
  student_group text,
  room_code text,
  session_type text,
  teaching_group text,
  allocation_id text,
  building_block text,
  subject_code text,
  subject_name text,
  faculty_name text,
  class_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct
    ct.id,
    ct.timetable_version_id,
    ct.department_id,
    ct.academic_year_id,
    ct.semester_id,
    ct.year_of_study,
    ct.class_id,
    ct.day_of_week,
    ct.period_number,
    ct.start_time,
    ct.end_time,
    ct.subject_id,
    ct.subject_offering_id,
    ct.faculty_id,
    ct.student_group,
    ct.room_code,
    ct.session_type,
    ct.teaching_group,
    ct.allocation_id,
    ct.building_block,
    sub.subject_code,
    sub.subject_name,
    fac.full_name as faculty_name,
    cls.display_name as class_name
  from public.student_subject_assignments ssa
  join public.subject_offerings so on so.id = ssa.subject_offering_id and so.is_active = true
  join public.faculty_subject_assignments fsa
    on fsa.subject_offering_id = so.id
   and fsa.academic_year_id = ssa.academic_year_id
   and fsa.semester_id = ssa.semester_id
   and fsa.is_active = true
  join public.class_timetable ct
    on ct.subject_id = so.subject_id
   and ct.faculty_id = fsa.faculty_id
   and ct.academic_year_id = ssa.academic_year_id
   and ct.semester_id = ssa.semester_id
   and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
  join public.timetable_versions tv
    on tv.id = ct.timetable_version_id
   and tv.status = 'published'
  join public.subjects sub on sub.id = ct.subject_id
  left join public.faculty fac on fac.id = ct.faculty_id
  left join public.classes cls on cls.id = ct.class_id
  where ssa.student_id = p_student_id
    and ssa.is_active = true
  order by ct.day_of_week, ct.start_time, sub.subject_code;
$$;

grant execute on function public.get_student_personal_timetable(uuid) to authenticated;

-- 4. Database-Enforced Role-Scoped Report Query RPC
create or replace function public.get_role_scoped_report_records(
  p_role text,
  p_from_date date default null,
  p_to_date date default null
)
returns table (
  od_id uuid,
  student_id uuid,
  roll_no text,
  student_name text,
  department_id uuid,
  department_name text,
  class_id uuid,
  class_name text,
  year_of_study integer,
  od_type text,
  application_category text,
  event_or_activity_name text,
  event_category text,
  start_date date,
  end_date date,
  start_time time,
  end_time time,
  status text,
  pass_id text,
  is_revoked boolean,
  created_at timestamptz,
  mentor_name text,
  class_incharge_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dept_id uuid;
  v_faculty_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not public.has_role(p_role::public.app_role) and not public.is_admin() then
    raise exception 'Unauthorized role % for report access', p_role;
  end if;

  select ur.department_id into v_dept_id
  from public.user_roles ur
  where ur.user_id = v_uid and ur.role = p_role::public.app_role and ur.is_active = true
  limit 1;

  select f.id into v_faculty_id
  from public.faculty f
  where f.user_id = v_uid
  limit 1;

  return query
  select
    o.id as od_id,
    o.student_id,
    s.roll_no,
    s.full_name as student_name,
    o.department_id,
    d.name as department_name,
    o.class_id,
    c.display_name as class_name,
    s.year_of_study,
    o.od_type::text,
    o.application_category::text,
    o.event_or_activity_name,
    o.event_category,
    o.start_date,
    o.end_date,
    o.start_time,
    o.end_time,
    o.status::text,
    p.pass_id,
    coalesce(p.is_revoked, false) as is_revoked,
    o.created_at,
    mp.full_name as mentor_name,
    cip.full_name as class_incharge_name
  from public.od_records o
  join public.students s on s.id = o.student_id
  left join public.departments d on d.id = o.department_id
  left join public.classes c on c.id = o.class_id
  left join public.od_passes p on p.od_record_id = o.id
  left join public.profiles mp on mp.id = o.mentor_id
  left join public.profiles cip on cip.id = o.class_incharge_id
  where (p_from_date is null or o.end_date >= p_from_date)
    and (p_to_date is null or o.start_date <= p_to_date)
    and (
      p_role = 'admin'
      or (p_role = 'student' and s.user_id = v_uid)
      or (p_role = 'class_incharge' and exists (
        select 1 from public.class_admin_assignments caa
        where caa.class_id = o.class_id and caa.user_id = v_uid and caa.is_active = true
      ))
      or (p_role = 'mentor' and exists (
        select 1 from public.mentor_assignments ma
        where ma.student_id = o.student_id and ma.mentor_user_id = v_uid and ma.is_active = true
      ))
      or (p_role in ('ahod', 'hod') and (v_dept_id is null or o.department_id = v_dept_id))
      or (p_role = 'faculty' and v_faculty_id is not null and exists (
        select 1 from public.faculty_od_notifications fon
        where fon.od_record_id = o.id and fon.faculty_id = v_faculty_id and fon.is_valid = true
      ))
    )
  order by o.created_at desc;
end;
$$;

grant execute on function public.get_role_scoped_report_records(text, date, date) to authenticated;

-- 5. Update Accept & Forward notification messages in stage RPCs (preserving all security checks)
create or replace function public.class_incharge_decide_od(
  p_od_record_id uuid,
  p_decision text,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_student public.students%rowtype;
  v_mentor_user uuid;
begin
  if not public.has_role('class_incharge') then
    raise exception 'Class Incharge authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;

  if not public.is_class_admin_for(v_od.class_id) and not public.is_admin() then
    raise exception 'Unauthorized: OD belongs to a class not assigned to you';
  end if;
  if v_od.status <> 'pending_class_incharge' then
    raise exception 'OD is not pending Class Incharge approval (current: %)', v_od.status;
  end if;

  perform public.require_proof_reviewed(v_od.id);
  perform public.check_separation_of_duties(v_od.id, 'class_incharge');

  select * into v_student from public.students where id = v_od.student_id;
  select ma.mentor_user_id into v_mentor_user
  from public.mentor_assignments ma
  where ma.student_id = v_student.id and ma.is_active = true
  limit 1;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'pending_mentor',
        class_incharge_id = auth.uid(),
        class_incharge_approved_at = now(),
        mentor_id = coalesce(mentor_id, v_mentor_user)
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'class_incharge', 'pending_class_incharge', 'pending_mentor',
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to Mentor')
    );

    if v_mentor_user is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_mentor_user, 'submission', 'Accepted & Forwarded to Mentor',
        format('Class Incharge accepted & forwarded OD for %s (%s) to Mentor.', v_student.full_name, v_student.roll_no),
        '/mentor/pending', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'class_incharge', 'class_incharge_accept_forward', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_class_incharge'), jsonb_build_object('status', 'pending_mentor'),
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to Mentor')
    );
  elsif p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 10 then
      raise exception 'Rejection reason must be at least 10 characters';
    end if;
    update public.od_records
    set status = 'rejected', class_incharge_id = auth.uid(),
        rejection_reason = trim(p_remarks), rejected_by = auth.uid(),
        rejected_role = 'class_incharge', rejected_at = now()
    where id = v_od.id;

    insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
    values (v_od.id, v_od.current_revision, auth.uid(), 'class_incharge', trim(p_remarks));

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_rejection', 'OD Rejected by Class Incharge',
        format('Your OD "%s" was rejected: %s', v_od.event_or_activity_name, trim(p_remarks)),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'class_incharge', 'class_incharge_reject', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_class_incharge'), jsonb_build_object('status', 'rejected'), trim(p_remarks)
    );
  else
    raise exception 'Invalid decision: %', p_decision;
  end if;
end;
$$;

create or replace function public.mentor_decide_od(
  p_od_record_id uuid,
  p_decision text,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_student public.students%rowtype;
  v_ahod_user uuid;
begin
  if not public.has_role('mentor') then
    raise exception 'Mentor authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;

  if not exists (
    select 1 from public.mentor_assignments ma
    where ma.student_id = v_od.student_id and ma.mentor_user_id = auth.uid() and ma.is_active = true
  ) and not public.is_admin() then
    raise exception 'Unauthorized: Student is not assigned to you as a mentee';
  end if;

  if v_od.status <> 'pending_mentor' then
    raise exception 'OD is not pending Mentor approval (current: %)', v_od.status;
  end if;

  perform public.require_proof_reviewed(v_od.id);
  perform public.check_separation_of_duties(v_od.id, 'mentor');

  select * into v_student from public.students where id = v_od.student_id;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'pending_ahod',
        mentor_id = auth.uid(),
        mentor_approved_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'mentor', 'pending_mentor', 'pending_ahod',
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to AHOD')
    );

    for v_ahod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id
        and daa.authority_role in ('ahod', 'department_head')
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_ahod_user, 'dept_approval', 'Accepted & Forwarded to AHOD',
        format('Mentor accepted & forwarded OD for %s (%s) to AHOD.', v_student.full_name, v_student.roll_no),
        '/ahod/pending', 'od_records', v_od.id
      );
    end loop;

    perform public.write_audit_log(
      auth.uid(), 'mentor', 'mentor_accept_forward', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_mentor'), jsonb_build_object('status', 'pending_ahod'),
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to AHOD')
    );
  elsif p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 10 then
      raise exception 'Rejection reason must be at least 10 characters';
    end if;
    update public.od_records
    set status = 'rejected', mentor_id = auth.uid(),
        rejection_reason = trim(p_remarks), rejected_by = auth.uid(),
        rejected_role = 'mentor', rejected_at = now()
    where id = v_od.id;

    insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
    values (v_od.id, v_od.current_revision, auth.uid(), 'mentor', trim(p_remarks));

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_rejection', 'OD Rejected by Mentor',
        format('Your OD "%s" was rejected by Mentor: %s', v_od.event_or_activity_name, trim(p_remarks)),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'mentor', 'mentor_reject', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_mentor'), jsonb_build_object('status', 'rejected'), trim(p_remarks)
    );
  else
    raise exception 'Invalid decision: %', p_decision;
  end if;
end;
$$;

create or replace function public.ahod_decide_od(
  p_od_record_id uuid,
  p_decision text,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_student public.students%rowtype;
  v_hod_user uuid;
begin
  if not public.has_role('ahod') and not public.has_role('department_head') then
    raise exception 'AHOD authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;

  if not public.is_dept_authority_for(v_od.department_id) and not public.is_admin() then
    raise exception 'Unauthorized: OD belongs to another department';
  end if;
  if v_od.status not in ('pending_ahod', 'pending_department') then
    raise exception 'OD is not pending AHOD approval (current: %)', v_od.status;
  end if;

  perform public.require_proof_reviewed(v_od.id);
  perform public.check_separation_of_duties(v_od.id, 'ahod');

  select * into v_student from public.students where id = v_od.student_id;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'pending_hod',
        ahod_id = auth.uid(),
        ahod_approved_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'ahod', v_od.status::text, 'pending_hod',
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to HOD')
    );

    for v_hod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id and daa.authority_role = 'hod' and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_hod_user, 'dept_approval', 'Accepted & Forwarded to HOD',
        format('AHOD accepted & forwarded OD for %s (%s) to HOD for digital signature.', v_student.full_name, v_student.roll_no),
        '/hod/pending', 'od_records', v_od.id
      );
    end loop;

    perform public.write_audit_log(
      auth.uid(), 'ahod', 'ahod_accept_forward', 'od_records', v_od.id,
      jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'pending_hod'),
      coalesce(nullif(trim(p_remarks), ''), 'Accepted & Forwarded to HOD')
    );
  elsif p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 10 then
      raise exception 'Rejection reason must be at least 10 characters';
    end if;
    update public.od_records
    set status = 'rejected', ahod_id = auth.uid(),
        rejection_reason = trim(p_remarks), rejected_by = auth.uid(),
        rejected_role = 'ahod', rejected_at = now()
    where id = v_od.id;

    insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
    values (v_od.id, v_od.current_revision, auth.uid(), 'ahod', trim(p_remarks));

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_rejection', 'OD Rejected by AHOD',
        format('Your OD "%s" was rejected by AHOD: %s', v_od.event_or_activity_name, trim(p_remarks)),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'ahod', 'ahod_reject', 'od_records', v_od.id,
      jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'rejected'), trim(p_remarks)
    );
  else
    raise exception 'Invalid decision: %', p_decision;
  end if;
end;
$$;

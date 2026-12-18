-- Migration 0059:
-- 1. SECURITY DEFINER batch approval history RPC with actual staff names & designations
-- 2. Enriched Student Academic Authorities RPC including Event Head(s)
-- 3. Strict HOD-only post-approval revocation with configurable time limit
-- 4. Event participant withdrawal/cancellation history preservation

-- ── 1. System Setting for HOD Revocation Time Limit ──────────────────────────
insert into public.system_settings (key, value, description)
values (
  'hod_revocation_limit_hours',
  '24'::jsonb,
  'Hours after HOD final approval during which HOD may revoke an approved OD pass'
)
on conflict (key) do nothing;

-- ── 2. Event Participants History Columns ────────────────────────────────────
alter table public.event_participants
  add column if not exists withdrawn_by uuid references auth.users(id),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id);

-- ── 3. Batch Approval History with Actual Staff Names & Designations ─────────
create or replace function public.get_od_approval_history_batch(p_od_ids uuid[])
returns table (
  id uuid,
  od_record_id uuid,
  actor_id uuid,
  actor_name text,
  actor_designation text,
  actor_role text,
  previous_status text,
  new_status text,
  remarks text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id,
    a.od_record_id,
    a.actor_id,
    coalesce(f.full_name, p.full_name) as actor_name,
    coalesce(f.designation, '') as actor_designation,
    a.actor_role::text,
    a.previous_status::text,
    a.new_status::text,
    a.remarks,
    a.created_at
  from public.od_approvals a
  left join public.profiles p on p.id = a.actor_id
  left join public.faculty f on f.user_id = a.actor_id
  where a.od_record_id = any(p_od_ids)
  order by a.created_at asc;
$$;

revoke all on function public.get_od_approval_history_batch(uuid[]) from public;
grant execute on function public.get_od_approval_history_batch(uuid[]) to authenticated;

-- ── 4. Enriched Student Academic Profile Details (includes Event Heads) ──────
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
  select label, semester_number into v_sem_label, v_sem_num from public.semesters where id = v_student.semester_id;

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

  -- Event Heads: include active event_head role holders and event-specific coordinators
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
        'subject_code', sub.subject_code,
        'subject_name', sub.subject_name,
        'faculty_name', fac.full_name,
        'staff_id', fac.staff_id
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
    where ssa.student_id = v_student.id and ssa.is_active = true
    order by sub.subject_code, fac.staff_id
  ) t;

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

-- ── 5. Strict Revocation Authority (HOD-only + time-limit after HOD approval) ─
create or replace function public.revoke_od_record_authorized(
  p_od_record_id uuid,
  p_reason text,
  p_acting_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
  v_role text := lower(trim(coalesce(p_acting_role, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_authorized boolean := false;
  v_limit_hours numeric := 24;
  v_deadline timestamptz;
begin
  if char_length(v_reason) < 10 then
    raise exception 'Revocation reason must be at least 10 characters.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;
  if v_od.status = 'revoked' then
    raise exception 'This OD application has already been revoked.';
  end if;

  -- After final HOD approval, ONLY authorized HOD (within configured time limit) or Admin can revoke
  if v_od.status = 'hod_approved' then
    if public.is_admin() and v_role = 'admin' then
      v_authorized := true;
    elsif v_role = 'hod' and public.has_role('hod') then
      v_authorized := exists (
        select 1 from public.department_authority_assignments daa
        where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
          and daa.authority_role = 'hod' and daa.is_active = true
      );
      if v_authorized and v_od.hod_approved_at is not null then
        select coalesce((value #>> '{}')::numeric, 24) into v_limit_hours
        from public.system_settings where key = 'hod_revocation_limit_hours' limit 1;
        v_limit_hours := coalesce(v_limit_hours, 24);
        v_deadline := v_od.hod_approved_at + make_interval(hours => v_limit_hours::integer);
        if now() > v_deadline then
          raise exception 'HOD revocation window (% hours) expired on %.', v_limit_hours, to_char(v_deadline at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI IST');
        end if;
      end if;
    else
      raise exception 'Revocation blocked: Once HOD digitally signs and approves an OD, intermediate reviewers (CI, Mentor, AHOD, Event Head) cannot revoke it. Only the authorized HOD can revoke within the configured revocation period.';
    end if;
  else
    -- Before final HOD approval: authorized intermediate reviewers may withdraw/revoke within scope
    if public.is_admin() then
      v_authorized := true;
      v_role := coalesce(nullif(v_role, ''), 'admin');
    elsif v_role = 'hod' and public.has_role('hod') then
      v_authorized := exists (
        select 1 from public.department_authority_assignments daa
        where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
          and daa.authority_role = 'hod' and daa.is_active = true
      );
    elsif v_role in ('ahod', 'department_head') and public.has_role('ahod') then
      v_authorized := exists (
        select 1 from public.department_authority_assignments daa
        where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
          and daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
      );
    elsif v_role = 'class_incharge' and public.has_role('class_incharge') then
      v_authorized := public.is_class_admin_for(v_od.class_id);
    elsif v_role = 'mentor' and public.has_role('mentor') then
      v_authorized := exists (
        select 1 from public.mentor_assignments ma
        where ma.student_id = v_od.student_id and ma.mentor_user_id = auth.uid() and ma.is_active = true
      );
    elsif v_role = 'event_head' and public.has_role('event_head') then
      v_authorized := (
        v_od.event_head_verified_by = auth.uid()
        or v_od.application_category = 'retrospective'
        or exists (select 1 from public.events e where e.id = v_od.event_id and e.event_head_id = auth.uid())
      );
    end if;
  end if;

  if not v_authorized then
    raise exception 'Unauthorized: You do not have revocation authority for this OD application.';
  end if;

  select * into v_pass from public.od_passes where od_record_id = v_od.id limit 1;
  if found and not v_pass.is_revoked then
    update public.od_passes set is_revoked = true, revoked_at = now() where id = v_pass.id;
    update public.faculty_od_notifications
    set is_valid = false, invalidation_reason = format('Revoked by %s: %s', upper(v_role), v_reason)
    where od_pass_id = v_pass.id;
  end if;

  update public.od_records set status = 'revoked' where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(),
    (case when v_role in ('class_incharge','mentor','ahod','hod','event_head','admin') then v_role else 'hod' end)::public.app_role,
    v_od.status, 'revoked'::public.od_status, v_reason
  );

  insert into public.pass_revocations (od_pass_id, od_record_id, revoked_by, revoked_role, revocation_reason)
  values (v_pass.id, v_od.id, auth.uid(), v_role, v_reason);

  select * into v_student from public.students where id = v_od.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_revoked', 'OD Application / Pass Revoked',
      format('Your OD "%s"%s was revoked by %s: %s',
        v_od.event_or_activity_name,
        case when v_pass.pass_id is not null then ' (' || v_pass.pass_id || ')' else '' end,
        upper(v_role),
        v_reason
      ),
      '/student/records', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), v_role, 'revoke_od_authorized', 'od_records', v_od.id,
    jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'revoked', 'pass_id', v_pass.pass_id), v_reason
  );

  return jsonb_build_object('od_record_id', v_od.id, 'pass_id', v_pass.pass_id, 'status', 'revoked');
end;
$$;

-- Also enforce the same time-limit rule in legacy revoke_od_pass(uuid, text)
create or replace function public.revoke_od_pass(p_od_pass_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pass public.od_passes%rowtype;
begin
  select * into v_pass from public.od_passes where id = p_od_pass_id;
  if not found then raise exception 'OD pass not found.'; end if;
  perform public.revoke_od_record_authorized(v_pass.od_record_id, p_reason, case when public.is_admin() then 'admin' else 'hod' end);
end;
$$;

-- ── 6. Preserve Withdrawal & Cancellation History in Event Participants ──────
create or replace function public.student_withdraw_from_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_part public.event_participants%rowtype;
begin
  if not public.has_role('student') then
    raise exception 'Student authorization required.';
  end if;

  select * into v_student from public.students where user_id = auth.uid() limit 1;
  select * into v_part from public.event_participants
  where event_id = p_event_id and student_id = v_student.id;
  if not found then
    raise exception 'Registration record not found.';
  end if;

  if v_part.registration_source = 'event_head_added' then
    raise exception 'You have been registered for this event by the Event Head. Your attendance is mandatory.';
  end if;
  if v_part.od_pass_id is not null then
    raise exception 'Cannot withdraw after OD pass issuance. Request authorized revocation instead.';
  end if;

  update public.event_participants
  set registration_status = 'withdrawn',
      status = 'withdrawn',
      withdrawn_at = now(),
      withdrawn_by = auth.uid()
  where id = v_part.id;
end;
$$;

create or replace function public.event_head_remove_participant(p_participant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_part public.event_participants%rowtype;
  v_ev public.events%rowtype;
  v_od public.od_records%rowtype;
  v_stu public.students%rowtype;
begin
  select * into v_part from public.event_participants where id = p_participant_id for update;
  if not found then raise exception 'Participant record not found.'; end if;

  select * into v_ev from public.events where id = v_part.event_id;
  if not public.is_admin() and v_ev.event_head_id <> auth.uid() then
    raise exception 'Only the managing Event Head can cancel this registration.';
  end if;

  if v_part.od_record_id is not null then
    select * into v_od from public.od_records where id = v_part.od_record_id;
    if found and v_od.status = 'hod_approved' then
      raise exception 'Cannot cancel registration after final HOD approval. Only the HOD may revoke the approved OD pass.';
    end if;
  end if;

  update public.event_participants
  set registration_status = 'cancelled',
      status = 'cancelled',
      cancelled_at = now(),
      cancelled_by = auth.uid()
  where id = v_part.id;

  select * into v_stu from public.students where id = v_part.student_id;
  if v_stu.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_stu.user_id, 'event_update', 'Event Registration Cancelled',
      format('Your registration for "%s" was cancelled by the Event Head.', v_ev.event_name),
      '/student/events', 'events', v_ev.id
    );
  end if;
end;
$$;

notify pgrst, 'reload schema';

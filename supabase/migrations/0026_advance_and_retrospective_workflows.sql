-- Migration 0026: Dynamic Advance & Retrospective OD Workflows + Signature-Based Final Approval

-- 1. Extend od_records & od_passes for Advance vs Retrospective + New Approval Stages
alter table public.od_records
  add column if not exists application_category text not null default 'advance'
    check (application_category in ('advance', 'retrospective')),
  add column if not exists organizer text,
  add column if not exists event_category text,
  add column if not exists venue text,
  add column if not exists remarks text,
  add column if not exists class_incharge_id uuid references public.profiles(id),
  add column if not exists class_incharge_approved_at timestamptz,
  add column if not exists mentor_id uuid references public.profiles(id),
  add column if not exists mentor_approved_at timestamptz,
  add column if not exists event_head_verified_by uuid references public.profiles(id),
  add column if not exists event_head_verified_at timestamptz,
  add column if not exists ahod_id uuid references public.profiles(id),
  add column if not exists ahod_approved_at timestamptz,
  add column if not exists hod_signature_id uuid references public.hod_signatures(id),
  add column if not exists hod_signature_version integer,
  add column if not exists hod_designation text,
  add column if not exists approval_reference text,
  add column if not exists integrity_hash text;

alter table public.od_passes
  add column if not exists application_category text not null default 'advance'
    check (application_category in ('advance', 'retrospective')),
  add column if not exists hod_signature_id uuid references public.hod_signatures(id),
  add column if not exists hod_signature_version integer,
  add column if not exists hod_designation text,
  add column if not exists approval_reference text,
  add column if not exists integrity_hash text;

-- Update actor_role constraints on approval & rejection history
alter table public.od_approvals
  drop constraint if exists od_approvals_actor_role_check;
alter table public.od_approvals
  add constraint od_approvals_actor_role_check
  check (actor_role in ('class_incharge', 'mentor', 'event_head', 'ahod', 'department_head', 'hod'));

alter table public.od_rejection_history
  drop constraint if exists od_rejection_history_rejected_role_check;
alter table public.od_rejection_history
  add constraint od_rejection_history_rejected_role_check
  check (rejected_role in ('class_incharge', 'mentor', 'event_head', 'ahod', 'department_head', 'hod'));

-- 2. Workflow Definitions & Stages Reference Tables
create table if not exists public.workflow_definitions (
  code text primary key,
  name text not null,
  description text not null
);

insert into public.workflow_definitions (code, name, description) values
  ('advance', 'Advance OD Workflow', 'Class Incharge -> Mentor -> AHOD -> HOD Digital Signature'),
  ('retrospective', 'Retrospective OD Workflow', 'Event Head Verification -> AHOD -> HOD Digital Signature')
on conflict (code) do nothing;

create table if not exists public.workflow_stages (
  id uuid primary key default gen_random_uuid(),
  workflow_code text not null references public.workflow_definitions(code) on delete cascade,
  stage_order integer not null,
  stage_status public.od_status not null,
  required_role public.app_role not null,
  stage_label text not null,
  unique(workflow_code, stage_order)
);

insert into public.workflow_stages (workflow_code, stage_order, stage_status, required_role, stage_label) values
  ('advance', 1, 'pending_class_incharge', 'class_incharge', 'Class Incharge Approval'),
  ('advance', 2, 'pending_mentor', 'mentor', 'Mentor Approval'),
  ('advance', 3, 'pending_ahod', 'ahod', 'AHOD Approval'),
  ('advance', 4, 'pending_hod', 'hod', 'HOD Digital Signature & Final Approval'),
  ('retrospective', 1, 'pending_event_head', 'event_head', 'Event Head Attendance Verification'),
  ('retrospective', 2, 'pending_ahod', 'ahod', 'AHOD Approval'),
  ('retrospective', 3, 'pending_hod', 'hod', 'HOD Digital Signature & Final Approval')
on conflict (workflow_code, stage_order) do nothing;

alter table public.workflow_definitions enable row level security;
alter table public.workflow_stages enable row level security;

create policy "workflow_defs_read" on public.workflow_definitions for select to authenticated using (true);
create policy "workflow_stages_read" on public.workflow_stages for select to authenticated using (true);

-- 3. Submit Advance OD Application (Class Incharge -> Mentor -> AHOD -> HOD)
create or replace function public.submit_advance_od(
  p_event_or_activity_name text,
  p_event_category text,
  p_organizer text,
  p_venue text,
  p_reason text,
  p_start_date date,
  p_end_date date,
  p_start_time time,
  p_end_time time,
  p_remarks text default null,
  p_attachment_bucket text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_od_id uuid;
  v_ci_user uuid;
  v_mentor_user uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can submit Advance OD applications';
  end if;

  select * into v_student from public.students where user_id = auth.uid() and is_active = true;
  if not found then
    raise exception 'Active student profile not found';
  end if;

  if p_end_date < p_start_date then
    raise exception 'End date cannot precede start date';
  end if;
  if p_end_time <= p_start_time then
    raise exception 'End time must be after start time';
  end if;
  if p_start_date < v_today then
    raise exception 'Advance OD must be for today or an upcoming date. Use Retrospective OD for past attended events.';
  end if;

  -- Check required Class Incharge & Mentor assignments
  select caa.user_id into v_ci_user
  from public.class_admin_assignments caa
  where caa.class_id = v_student.class_id and caa.is_active = true
  limit 1;

  select ma.mentor_user_id into v_mentor_user
  from public.mentor_assignments ma
  where ma.student_id = v_student.id and ma.is_active = true
  limit 1;

  if exists (
    select 1 from public.od_records r
    where r.student_id = v_student.id
      and r.status not in ('rejected', 'revoked', 'cancelled')
      and r.start_date <= p_end_date
      and r.end_date >= p_start_date
      and r.start_time < p_end_time
      and r.end_time > p_start_time
  ) then
    raise exception 'Conflicting pending or approved OD exists for the selected date and time window';
  end if;

  insert into public.od_records (
    od_type, application_category, student_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, event_category, organizer, venue, reason, remarks,
    start_date, end_date, start_time, end_time, status,
    class_incharge_id, mentor_id
  ) values (
    'individual', 'advance', v_student.id, v_student.academic_year_id, v_student.semester_id,
    v_student.department_id, v_student.class_id,
    trim(p_event_or_activity_name), nullif(trim(coalesce(p_event_category, '')), ''),
    nullif(trim(coalesce(p_organizer, '')), ''), nullif(trim(coalesce(p_venue, '')), ''),
    trim(p_reason), nullif(trim(coalesce(p_remarks, '')), ''),
    p_start_date, p_end_date, p_start_time, p_end_time, 'pending_class_incharge',
    v_ci_user, v_mentor_user
  ) returning id into v_od_id;

  insert into public.od_application_revisions (
    od_record_id, revision_number, event_or_activity_name, reason,
    start_date, end_date, start_time, end_time, submitted_by
  ) values (
    v_od_id, 1, trim(p_event_or_activity_name), trim(p_reason),
    p_start_date, p_end_date, p_start_time, p_end_time, auth.uid()
  );

  if p_attachment_path is not null then
    insert into public.od_attachments (
      od_record_id, revision_number, attachment_kind, bucket_id, storage_path,
      file_name, mime_type, file_size_bytes, uploaded_by
    ) values (
      v_od_id, 1, 'supporting_proof', coalesce(p_attachment_bucket, 'od-proofs'),
      p_attachment_path, p_attachment_name, p_attachment_mime, p_attachment_size, auth.uid()
    );
  end if;

  if v_ci_user is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ci_user, 'submission', 'New Advance OD for Class Incharge Review',
      format('%s (%s) submitted Advance OD for "%s".', v_student.full_name, v_student.roll_no, p_event_or_activity_name),
      '/class-incharge/pending', 'od_records', v_od_id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'student', 'submit_advance_od', 'od_records', v_od_id,
    null, jsonb_build_object('category', 'advance', 'status', 'pending_class_incharge'), null
  );

  return v_od_id;
end;
$$;

-- 4. Submit Retrospective OD Application (Event Head Verification -> AHOD -> HOD)
create or replace function public.submit_retrospective_od(
  p_event_or_activity_name text,
  p_event_category text,
  p_organizer text,
  p_venue text,
  p_reason text,
  p_start_date date,
  p_end_date date,
  p_start_time time,
  p_end_time time,
  p_event_id uuid default null,
  p_remarks text default null,
  p_attachment_bucket text default null,
  p_attachment_path text default null,
  p_attachment_name text default null,
  p_attachment_mime text default null,
  p_attachment_size integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_od_id uuid;
  v_eh_user uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can submit Retrospective OD applications';
  end if;

  select * into v_student from public.students where user_id = auth.uid() and is_active = true;
  if not found then
    raise exception 'Active student profile not found';
  end if;

  if p_end_date < p_start_date then
    raise exception 'End date cannot precede start date';
  end if;
  if p_end_time <= p_start_time then
    raise exception 'End time must be after start time';
  end if;
  if p_end_date > v_today then
    raise exception 'Retrospective OD can only be submitted for already-attended dates (on or before today).';
  end if;

  -- Auto-resolve Event Head from registered event or department/active event_head assignment
  if p_event_id is not null then
    select event_head_id into v_eh_user from public.events where id = p_event_id;
  end if;
  if v_eh_user is null then
    select eha.user_id into v_eh_user
    from public.event_head_assignments eha
    where eha.is_active = true
      and (eha.department_id = v_student.department_id or eha.department_id is null)
    order by (eha.department_id = v_student.department_id) desc, eha.created_at asc
    limit 1;
  end if;
  if v_eh_user is null then
    select ur.user_id into v_eh_user
    from public.user_roles ur
    where ur.role = 'event_head' and ur.is_active = true
    limit 1;
  end if;

  insert into public.od_records (
    od_type, application_category, student_id, event_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, event_category, organizer, venue, reason, remarks,
    start_date, end_date, start_time, end_time, status, event_head_verified_by
  ) values (
    'individual', 'retrospective', v_student.id, p_event_id, v_student.academic_year_id, v_student.semester_id,
    v_student.department_id, v_student.class_id,
    trim(p_event_or_activity_name), nullif(trim(coalesce(p_event_category, '')), ''),
    nullif(trim(coalesce(p_organizer, '')), ''), nullif(trim(coalesce(p_venue, '')), ''),
    trim(p_reason), nullif(trim(coalesce(p_remarks, '')), ''),
    p_start_date, p_end_date, p_start_time, p_end_time, 'pending_event_head', v_eh_user
  ) returning id into v_od_id;

  insert into public.od_application_revisions (
    od_record_id, revision_number, event_or_activity_name, reason,
    start_date, end_date, start_time, end_time, submitted_by
  ) values (
    v_od_id, 1, trim(p_event_or_activity_name), trim(p_reason),
    p_start_date, p_end_date, p_start_time, p_end_time, auth.uid()
  );

  if p_attachment_path is not null then
    insert into public.od_attachments (
      od_record_id, revision_number, attachment_kind, bucket_id, storage_path,
      file_name, mime_type, file_size_bytes, uploaded_by
    ) values (
      v_od_id, 1, 'supporting_proof', coalesce(p_attachment_bucket, 'od-proofs'),
      p_attachment_path, p_attachment_name, p_attachment_mime, p_attachment_size, auth.uid()
    );
  end if;

  if v_eh_user is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_eh_user, 'submission', 'Retrospective OD Attendance Verification Needed',
      format('%s (%s) submitted Retrospective OD for "%s".', v_student.full_name, v_student.roll_no, p_event_or_activity_name),
      '/event-head/retrospective', 'od_records', v_od_id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'student', 'submit_retrospective_od', 'od_records', v_od_id,
    null, jsonb_build_object('category', 'retrospective', 'status', 'pending_event_head'), null
  );

  return v_od_id;
end;
$$;

-- 5. Class Incharge Decision (Advance OD Stage 1 -> Mentor)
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
      v_od.id, v_od.current_revision, auth.uid(), 'class_incharge', 'pending_class_incharge', 'pending_mentor', p_remarks
    );

    if v_mentor_user is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_mentor_user, 'submission', 'Advance OD Pending Mentor Approval',
        format('Class Incharge approved OD for %s (%s). Pending your Mentor review.', v_student.full_name, v_student.roll_no),
        '/mentor/pending', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'class_incharge', 'class_incharge_approve', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_class_incharge'), jsonb_build_object('status', 'pending_mentor'), p_remarks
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

-- 6. Mentor Decision (Advance OD Stage 2 -> AHOD)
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
  v_sod boolean := false;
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

  select coalesce((value::text)::boolean, false) into v_sod
  from public.system_settings where key = 'enforce_separation_of_duties';
  if v_sod and v_od.class_incharge_id = auth.uid() then
    raise exception 'Separation of duties policy prevents approving multiple stages of the same OD';
  end if;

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
      v_od.id, v_od.current_revision, auth.uid(), 'mentor', 'pending_mentor', 'pending_ahod', p_remarks
    );

    for v_ahod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id
        and daa.authority_role in ('ahod', 'department_head')
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_ahod_user, 'dept_approval', 'Advance OD Pending AHOD Approval',
        format('Mentor approved OD for %s (%s). Ready for AHOD review.', v_student.full_name, v_student.roll_no),
        '/ahod/pending', 'od_records', v_od.id
      );
    end loop;

    perform public.write_audit_log(
      auth.uid(), 'mentor', 'mentor_approve', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_mentor'), jsonb_build_object('status', 'pending_ahod'), p_remarks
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

-- 7. Event Head Retrospective Verification (Retrospective Stage 1 -> AHOD)
create or replace function public.event_head_verify_retrospective_od(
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
  if not public.has_role('event_head') then
    raise exception 'Event Head authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;
  if v_od.application_category <> 'retrospective' or v_od.status <> 'pending_event_head' then
    raise exception 'OD is not awaiting Event Head retrospective verification';
  end if;

  select * into v_student from public.students where id = v_od.student_id;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'pending_ahod',
        event_head_verified_by = auth.uid(),
        event_head_verified_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'event_head', 'pending_event_head', 'pending_ahod', p_remarks
    );

    for v_ahod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id
        and daa.authority_role in ('ahod', 'department_head')
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_ahod_user, 'event_status', 'Retrospective OD Verified by Event Head',
        format('Event Head verified attendance for %s (%s). Ready for AHOD review.', v_student.full_name, v_student.roll_no),
        '/ahod/pending', 'od_records', v_od.id
      );
    end loop;

    perform public.write_audit_log(
      auth.uid(), 'event_head', 'event_head_verify_retrospective', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_event_head'), jsonb_build_object('status', 'pending_ahod'), p_remarks
    );
  elsif p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 10 then
      raise exception 'Rejection reason must be at least 10 characters';
    end if;
    update public.od_records
    set status = 'rejected', event_head_verified_by = auth.uid(),
        rejection_reason = trim(p_remarks), rejected_by = auth.uid(),
        rejected_role = 'event_head', rejected_at = now()
    where id = v_od.id;

    insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
    values (v_od.id, v_od.current_revision, auth.uid(), 'event_head', trim(p_remarks));

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_rejection', 'Retrospective OD Rejected by Event Head',
        format('Your Retrospective OD "%s" was rejected: %s', v_od.event_or_activity_name, trim(p_remarks)),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'event_head', 'event_head_reject_retrospective', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_event_head'), jsonb_build_object('status', 'rejected'), trim(p_remarks)
    );
  else
    raise exception 'Invalid decision: %', p_decision;
  end if;
end;
$$;

-- 8. AHOD Decision (Advance & Retrospective -> HOD)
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
  v_sod boolean := false;
begin
  if not public.has_role('ahod') then
    raise exception 'AHOD authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;

  if not exists (
    select 1 from public.department_authority_assignments daa
    where daa.user_id = auth.uid()
      and daa.department_id = v_od.department_id
      and daa.authority_role in ('ahod', 'department_head')
      and daa.is_active = true
  ) then
    raise exception 'Unauthorized: OD belongs to a different department';
  end if;

  if v_od.status not in ('pending_ahod', 'pending_department') then
    raise exception 'OD is not pending AHOD approval (current: %)', v_od.status;
  end if;

  select coalesce((value::text)::boolean, false) into v_sod
  from public.system_settings where key = 'enforce_separation_of_duties';
  if v_sod and (v_od.class_incharge_id = auth.uid() or v_od.mentor_id = auth.uid() or v_od.event_head_verified_by = auth.uid()) then
    raise exception 'Separation of duties policy prevents approving multiple stages of the same OD';
  end if;

  select * into v_student from public.students where id = v_od.student_id;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'pending_hod',
        ahod_id = auth.uid(),
        ahod_approved_at = now(),
        department_head_id = auth.uid(),
        department_approved_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'ahod', v_od.status, 'pending_hod', p_remarks
    );

    for v_hod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id
        and daa.authority_role = 'hod'
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_hod_user, 'dept_approval', 'OD Pending HOD Digital Signature',
        format('AHOD approved %s OD for %s (%s). Ready for HOD digital signature.', upper(v_od.application_category), v_student.full_name, v_student.roll_no),
        '/hod/pending', 'od_records', v_od.id
      );
    end loop;

    perform public.write_audit_log(
      auth.uid(), 'ahod', 'ahod_approve', 'od_records', v_od.id,
      jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'pending_hod'), p_remarks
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

-- 9. HOD Digital Signature & Final Approval (NO HOD letter upload required!)
create or replace function public.hod_sign_and_approve_od(
  p_od_record_id uuid,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_hod_profile public.profiles%rowtype;
  v_sig public.hod_signatures%rowtype;
  v_pass_code text;
  v_pass_uuid uuid;
  v_token text;
  v_log_id uuid;
  v_ref text;
  v_hash text;
  v_ist_year integer := extract(year from (now() at time zone 'Asia/Kolkata'))::integer;
begin
  if not public.has_role('hod') then
    raise exception 'HOD authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then
    raise exception 'OD record not found';
  end if;

  if v_od.status not in ('pending_hod', 'department_approved') then
    raise exception 'OD must complete preceding approval stages before HOD digital signature (current: %)', v_od.status;
  end if;

  -- Require active configured HOD digital signature
  select * into v_sig
  from public.hod_signatures
  where hod_user_id = auth.uid() and is_active = true
  limit 1;

  if not found then
    raise exception 'Please configure your HOD Digital Signature before signing and approving OD applications.';
  end if;

  select * into v_student from public.students where id = v_od.student_id;
  select * into v_dept from public.departments where id = v_od.department_id;
  select * into v_hod_profile from public.profiles where id = auth.uid();

  v_pass_code := public.generate_pass_code(v_dept.code, v_ist_year);
  v_ref := format('REC-SIGN-%s-%s', to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD'), upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8)));
  v_hash := encode(extensions.digest(format('%s|%s|%s|%s|%s|%s|%s', v_od.id, v_pass_code, v_sig.id, v_sig.version_number, v_od.start_date, v_od.end_date, now()::text), 'sha256'), 'hex');

  update public.od_records
  set status = 'hod_approved',
      hod_id = auth.uid(),
      hod_approved_at = now(),
      hod_signature_id = v_sig.id,
      hod_signature_version = v_sig.version_number,
      hod_designation = v_sig.designation,
      approval_reference = v_ref,
      integrity_hash = v_hash
  where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role,
    previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod',
    v_od.status, 'hod_approved', coalesce(p_remarks, 'Digitally signed by HOD (' || v_ref || ')')
  );

  insert into public.od_passes (
    pass_id, od_record_id, student_id, department_id, academic_year_id,
    od_type, application_category, event_or_activity_name, reason,
    start_date, end_date, start_time, end_time,
    hod_id, hod_name, hod_signature_id, hod_signature_version, hod_designation,
    approval_reference, integrity_hash
  ) values (
    v_pass_code, v_od.id, v_od.student_id, v_od.department_id, v_od.academic_year_id,
    v_od.od_type, v_od.application_category, v_od.event_or_activity_name, v_od.reason,
    v_od.start_date, v_od.end_date, v_od.start_time, v_od.end_time,
    auth.uid(), v_hod_profile.full_name, v_sig.id, v_sig.version_number, v_sig.designation,
    v_ref, v_hash
  ) returning id, verification_token into v_pass_uuid, v_token;

  insert into public.notification_jobs (od_record_id, od_pass_id, revision_number, status)
  values (v_od.id, v_pass_uuid, v_od.current_revision, 'processing')
  on conflict (od_record_id, revision_number) do update set status = 'processing';

  v_log_id := public.generate_faculty_od_notifications(v_od.id, auth.uid());

  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_issued',
      case when v_od.application_category = 'retrospective' then 'Retrospective OD Approved & Signed' else 'Digital OD Pass Issued' end,
      format('Your %s OD "%s" has been digitally signed by HOD. Pass ID: %s', v_od.application_category, v_od.event_or_activity_name, v_pass_code),
      '/student/passes', 'od_passes', v_pass_uuid
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_sign_and_approve', 'od_records', v_od.id,
    jsonb_build_object('status', v_od.status),
    jsonb_build_object('status', 'hod_approved', 'pass_id', v_pass_code, 'signature_version', v_sig.version_number, 'approval_reference', v_ref),
    p_remarks
  );

  return jsonb_build_object(
    'od_record_id', v_od.id,
    'pass_uuid', v_pass_uuid,
    'pass_id', v_pass_code,
    'verification_token', v_token,
    'approval_reference', v_ref,
    'notification_log_id', v_log_id
  );
end;
$$;

-- Update hod_reject_od to also accept pending_hod
create or replace function public.hod_reject_od(p_od_record_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_student public.students%rowtype;
begin
  if not public.has_role('hod') then
    raise exception 'HOD authorization required';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 10 then
    raise exception 'Rejection reason must be at least 10 meaningful characters';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;
  if v_od.status not in ('pending_hod', 'department_approved') then
    raise exception 'OD is not awaiting final HOD decision';
  end if;

  update public.od_records
  set status = 'rejected', hod_id = auth.uid(),
      rejection_reason = trim(p_reason), rejected_by = auth.uid(),
      rejected_role = 'hod', rejected_at = now()
  where id = v_od.id;

  insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
  values (v_od.id, v_od.current_revision, auth.uid(), 'hod', trim(p_reason));

  select * into v_student from public.students where id = v_od.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'hod_rejection', 'OD Rejected by HOD',
      format('Your OD "%s" was rejected by HOD: %s', v_od.event_or_activity_name, trim(p_reason)),
      '/student/records', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_reject', 'od_records', v_od.id,
    jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'rejected'), trim(p_reason)
  );
end;
$$;

-- Update public pass verification to include application_category, approval_reference, and HOD designation
create or replace function public.verify_od_pass_public(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_validity public.pass_validity_state;
begin
  select * into v_pass from public.od_passes where verification_token = trim(p_token);
  if not found then
    return jsonb_build_object('found', false, 'validity', 'invalid');
  end if;

  v_validity := public.compute_pass_validity(
    v_pass.start_date, v_pass.end_date, v_pass.start_time, v_pass.end_time, v_pass.is_revoked
  );

  select * into v_student from public.students where id = v_pass.student_id;
  select * into v_dept from public.departments where id = v_pass.department_id;

  return jsonb_build_object(
    'found', true,
    'validity', v_validity,
    'pass_id', v_pass.pass_id,
    'application_category', v_pass.application_category,
    'student_name', v_student.full_name,
    'roll_no', v_student.roll_no,
    'department', v_dept.name,
    'year_of_study', v_student.year_of_study,
    'section', v_student.section,
    'od_type', v_pass.od_type,
    'event_or_activity_name', v_pass.event_or_activity_name,
    'start_date', v_pass.start_date,
    'end_date', v_pass.end_date,
    'start_time', v_pass.start_time,
    'end_time', v_pass.end_time,
    'hod_name', v_pass.hod_name,
    'hod_designation', v_pass.hod_designation,
    'approval_reference', v_pass.approval_reference,
    'approved_at', v_pass.approved_at,
    'is_revoked', v_pass.is_revoked
  );
end;
$$;

revoke all on function public.submit_advance_od(text, text, text, text, text, date, date, time, time, text, text, text, text, text, integer) from public;
grant execute on function public.submit_advance_od(text, text, text, text, text, date, date, time, time, text, text, text, text, text, integer) to authenticated;

revoke all on function public.submit_retrospective_od(text, text, text, text, text, date, date, time, time, uuid, text, text, text, text, text, integer) from public;
grant execute on function public.submit_retrospective_od(text, text, text, text, text, date, date, time, time, uuid, text, text, text, text, text, integer) to authenticated;

revoke all on function public.class_incharge_decide_od(uuid, text, text) from public;
grant execute on function public.class_incharge_decide_od(uuid, text, text) to authenticated;

revoke all on function public.mentor_decide_od(uuid, text, text) from public;
grant execute on function public.mentor_decide_od(uuid, text, text) to authenticated;

revoke all on function public.event_head_verify_retrospective_od(uuid, text, text) from public;
grant execute on function public.event_head_verify_retrospective_od(uuid, text, text) to authenticated;

revoke all on function public.ahod_decide_od(uuid, text, text) from public;
grant execute on function public.ahod_decide_od(uuid, text, text) to authenticated;

revoke all on function public.hod_sign_and_approve_od(uuid, text) from public;
grant execute on function public.hod_sign_and_approve_od(uuid, text) to authenticated;

-- Migration 0019: Server-Enforced Workflow & Reporting RPCs
-- All OD state transitions, proof-view acknowledgements, approvals, rejections,
-- revocations, verification, and faculty class summary execute here with row locks.

-- 1. Submit Individual OD Application (supports single-day & multi-day)
create or replace function public.submit_individual_od(
  p_event_or_activity_name text,
  p_reason text,
  p_start_date date,
  p_end_date date,
  p_start_time time,
  p_end_time time,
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
  v_dh_user uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can submit individual OD applications';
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
    raise exception 'Cannot submit OD application for past dates';
  end if;

  -- Check overlapping non-rejected/non-revoked/non-cancelled OD applications
  if exists (
    select 1 from public.od_records r
    where r.student_id = v_student.id
      and r.status in ('pending_department', 'department_approved', 'hod_approved')
      and r.start_date <= p_end_date
      and r.end_date >= p_start_date
      and r.start_time < p_end_time
      and r.end_time > p_start_time
  ) then
    raise exception 'Conflicting pending or approved OD exists for the selected date and time window';
  end if;

  insert into public.od_records (
    od_type, student_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, reason, start_date, end_date, start_time, end_time, status
  ) values (
    'individual', v_student.id, v_student.academic_year_id, v_student.semester_id,
    v_student.department_id, v_student.class_id,
    trim(p_event_or_activity_name), trim(p_reason), p_start_date, p_end_date, p_start_time, p_end_time,
    'pending_department'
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

  -- Notify Department Head(s) for student's department
  for v_dh_user in
    select daa.user_id from public.department_authority_assignments daa
    where daa.department_id = v_student.department_id
      and daa.authority_role = 'department_head'
      and daa.is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_dh_user, 'submission', 'New Individual OD Request',
      format('%s (%s) submitted an OD request for %s.', v_student.full_name, v_student.roll_no, p_event_or_activity_name),
      '/department-head/pending', 'od_records', v_od_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(), 'student', 'submit_individual_od', 'od_records', v_od_id,
    null, jsonb_build_object('start_date', p_start_date, 'end_date', p_end_date, 'status', 'pending_department'), null
  );

  return v_od_id;
end;
$$;

-- 2. Reapply Rejected OD Application (max 2 reapplications, preserves original history)
create or replace function public.reapply_od_application(
  p_rejected_od_id uuid,
  p_reason text,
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
  v_orig public.od_records%rowtype;
  v_student public.students%rowtype;
  v_root_id uuid;
  v_attempt_count integer;
  v_new_id uuid;
  v_dh_user uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can reapply';
  end if;

  select * into v_student from public.students where user_id = auth.uid();
  select * into v_orig from public.od_records where id = p_rejected_od_id and student_id = v_student.id for update;
  if not found then
    raise exception 'OD application not found';
  end if;
  if v_orig.status <> 'rejected' then
    raise exception 'Only rejected applications can be reapplied';
  end if;

  v_root_id := coalesce(v_orig.root_od_record_id, v_orig.id);
  select count(*) into v_attempt_count
  from public.od_records
  where root_od_record_id = v_root_id;

  if v_attempt_count >= 2 then
    raise exception 'Max attempts reached. Contact HOD directly.';
  end if;

  insert into public.od_records (
    od_type, student_id, event_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, reason, start_date, end_date, start_time, end_time,
    status, current_revision, reapply_count, parent_od_record_id, root_od_record_id
  ) values (
    v_orig.od_type, v_orig.student_id, v_orig.event_id, v_orig.academic_year_id, v_orig.semester_id,
    v_orig.department_id, v_orig.class_id, v_orig.event_or_activity_name, trim(p_reason),
    v_orig.start_date, v_orig.end_date, v_orig.start_time, v_orig.end_time,
    'pending_department', v_attempt_count + 2, v_attempt_count + 1, v_orig.id, v_root_id
  ) returning id into v_new_id;

  insert into public.od_application_revisions (
    od_record_id, revision_number, event_or_activity_name, reason,
    start_date, end_date, start_time, end_time, submitted_by
  ) values (
    v_new_id, 1, v_orig.event_or_activity_name, trim(p_reason),
    v_orig.start_date, v_orig.end_date, v_orig.start_time, v_orig.end_time, auth.uid()
  );

  if p_attachment_path is not null then
    insert into public.od_attachments (
      od_record_id, revision_number, attachment_kind, bucket_id, storage_path,
      file_name, mime_type, file_size_bytes, uploaded_by
    ) values (
      v_new_id, 1, 'supporting_proof', 'od-proofs',
      p_attachment_path, p_attachment_name, p_attachment_mime, p_attachment_size, auth.uid()
    );
  end if;

  for v_dh_user in
    select daa.user_id from public.department_authority_assignments daa
    where daa.department_id = v_student.department_id
      and daa.authority_role = 'department_head'
      and daa.is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_dh_user, 'submission', 'OD Reapplication Submitted',
      format('%s (%s) reapplied for %s (Attempt %s of 2).', v_student.full_name, v_student.roll_no, v_orig.event_or_activity_name, v_attempt_count + 1),
      '/department-head/pending', 'od_records', v_new_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(), 'student', 'reapply_od', 'od_records', v_new_id,
    jsonb_build_object('parent_id', v_orig.id), jsonb_build_object('reapply_count', v_attempt_count + 1), null
  );

  return v_new_id;
end;
$$;

-- 3. Submit Event OD (creates individual per-student OD records routed to their respective departments)
create or replace function public.submit_event_od(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.events%rowtype;
  v_part record;
  v_od_id uuid;
  v_count integer := 0;
  v_dh_user uuid;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required';
  end if;

  select * into v_event from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found';
  end if;
  if v_event.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You are not authorized for this event';
  end if;
  if v_event.status not in ('draft', 'rejected') then
    raise exception 'Event cannot be submitted in current status: %', v_event.status;
  end if;

  for v_part in
    select ep.*, s.id as sid, s.user_id as s_user_id, s.full_name, s.roll_no,
           s.department_id, s.academic_year_id, s.semester_id, s.class_id
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id and ep.status = 'draft'
  loop
    -- Skip if already created active OD for this event/student
    if exists (
      select 1 from public.od_records r
      where r.event_id = p_event_id and r.student_id = v_part.sid and r.status <> 'rejected'
    ) then
      continue;
    end if;

    insert into public.od_records (
      od_type, student_id, event_id, academic_year_id, semester_id, department_id, class_id,
      event_or_activity_name, reason, start_date, end_date, start_time, end_time, status
    ) values (
      'event', v_part.sid, v_event.id, v_part.academic_year_id, v_part.semester_id,
      v_part.department_id, v_part.class_id, v_event.event_name,
      coalesce(nullif(v_event.description, ''), v_event.event_name),
      v_event.start_date, v_event.end_date, v_event.start_time, v_event.end_time, 'pending_department'
    ) returning id into v_od_id;

    insert into public.od_application_revisions (
      od_record_id, revision_number, event_or_activity_name, reason,
      start_date, end_date, start_time, end_time, submitted_by
    ) values (
      v_od_id, 1, v_event.event_name,
      coalesce(nullif(v_event.description, ''), v_event.event_name),
      v_event.start_date, v_event.end_date, v_event.start_time, v_event.end_time, auth.uid()
    );

    if v_event.supporting_doc_path is not null then
      insert into public.od_attachments (
        od_record_id, revision_number, attachment_kind, bucket_id, storage_path,
        file_name, mime_type, file_size_bytes, uploaded_by
      ) values (
        v_od_id, 1, 'event_document', 'event-docs', v_event.supporting_doc_path,
        'event-supporting-document.pdf', 'application/pdf', 1024, auth.uid()
      );
    end if;

    update public.event_participants set status = 'submitted' where id = v_part.id;
    v_count := v_count + 1;

    for v_dh_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_part.department_id
        and daa.authority_role = 'department_head'
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_dh_user, 'event_status', 'New Event OD Participant',
        format('Event "%s": %s (%s) requires department review.', v_event.event_name, v_part.full_name, v_part.roll_no),
        '/department-head/pending', 'od_records', v_od_id
      );
    end loop;
  end loop;

  update public.events set status = 'submitted', rejection_reason = null where id = p_event_id;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'submit_event_od', 'events', p_event_id,
    null, jsonb_build_object('submitted_students', v_count), null
  );

  return v_count;
end;
$$;

-- 4. Department Head Decision (Department-scoped, row-locked)
create or replace function public.department_head_decide_od(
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
  if not public.has_role('department_head') then
    raise exception 'Department Head authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then
    raise exception 'OD record not found';
  end if;

  if not exists (
    select 1 from public.department_authority_assignments daa
    where daa.user_id = auth.uid()
      and daa.department_id = v_od.department_id
      and daa.authority_role = 'department_head'
      and daa.is_active = true
  ) then
    raise exception 'Unauthorized: OD belongs to a different department';
  end if;

  if v_od.status <> 'pending_department' then
    raise exception 'OD is not pending department approval (status: %)', v_od.status;
  end if;

  select * into v_student from public.students where id = v_od.student_id;

  if p_decision = 'approve' then
    update public.od_records
    set status = 'department_approved',
        department_head_id = auth.uid(),
        department_approved_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'department_head', 'pending_department', 'department_approved', p_remarks
    );

    for v_hod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_od.department_id
        and daa.authority_role = 'hod'
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_hod_user, 'dept_approval', 'Pending Final HOD Approval',
        format('Department Head approved OD for %s (%s).', v_student.full_name, v_student.roll_no),
        '/hod/pending', 'od_records', v_od.id
      );
    end loop;

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_approval', 'Department Head Approved OD',
        format('Your OD for "%s" was approved by Department Head and forwarded to HOD.', v_od.event_or_activity_name),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'department_head', 'dept_approve_od', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_department'), jsonb_build_object('status', 'department_approved'), p_remarks
    );
  elsif p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 10 then
      raise exception 'Rejection reason must be at least 10 characters';
    end if;

    update public.od_records
    set status = 'rejected',
        department_head_id = auth.uid(),
        rejection_reason = trim(p_remarks),
        rejected_by = auth.uid(),
        rejected_role = 'department_head',
        rejected_at = now()
    where id = v_od.id;

    insert into public.od_rejection_history (
      od_record_id, revision_number, rejected_by, rejected_role, rejection_reason
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'department_head', trim(p_remarks)
    );

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_student.user_id, 'dept_rejection', 'OD Rejected by Department Head',
        format('Your OD "%s" was rejected: %s', v_od.event_or_activity_name, trim(p_remarks)),
        '/student/records', 'od_records', v_od.id
      );
    end if;

    perform public.write_audit_log(
      auth.uid(), 'department_head', 'dept_reject_od', 'od_records', v_od.id,
      jsonb_build_object('status', 'pending_department'), jsonb_build_object('status', 'rejected'), trim(p_remarks)
    );
  else
    raise exception 'Invalid decision: %', p_decision;
  end if;
end;
$$;

-- 5. Acknowledge Proof View (server-side prerequisite before HOD final approval)
create or replace function public.acknowledge_proof_view(p_od_record_id uuid, p_attachment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role := public.current_user_role();
begin
  if v_role not in ('hod', 'department_head', 'admin') then
    raise exception 'Unauthorized proof viewer role';
  end if;

  if not exists (
    select 1 from public.od_attachments a
    where a.id = p_attachment_id and a.od_record_id = p_od_record_id and a.is_current = true
  ) then
    raise exception 'Attachment does not belong to current OD revision';
  end if;

  insert into public.proof_view_logs (od_record_id, attachment_id, viewer_id, viewer_role)
  values (p_od_record_id, p_attachment_id, auth.uid(), v_role)
  on conflict (od_record_id, attachment_id, viewer_id) do update set viewed_at = now();

  perform public.write_audit_log(
    auth.uid(), v_role::text, 'view_supporting_proof', 'od_attachments', p_attachment_id,
    null, jsonb_build_object('od_record_id', p_od_record_id), null
  );
end;
$$;

-- 6. HOD Final Approval (Enforces department_approved -> proof_view_logs -> HOD letter -> Pass -> Smart Notifications)
create or replace function public.hod_final_approve_od(
  p_od_record_id uuid,
  p_hod_letter_path text,
  p_hod_letter_name text default 'hod_approval_letter.pdf',
  p_hod_letter_size integer default 1024,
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
  v_proof_att_id uuid;
  v_letter_att_id uuid;
  v_pass_code text;
  v_pass_uuid uuid;
  v_token text;
  v_log_id uuid;
  v_ist_year integer := extract(year from (now() at time zone 'Asia/Kolkata'))::integer;
begin
  if not public.has_role('hod') then
    raise exception 'HOD authorization required';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then
    raise exception 'OD record not found';
  end if;

  if v_od.status <> 'department_approved' then
    raise exception 'OD must be approved by Department Head before final HOD approval (current: %)', v_od.status;
  end if;

  -- Enforce mandatory current supporting proof exists and has been viewed by this HOD
  select a.id into v_proof_att_id
  from public.od_attachments a
  where a.od_record_id = v_od.id
    and a.attachment_kind in ('supporting_proof', 'event_document')
    and a.is_current = true
  order by a.created_at desc
  limit 1;

  if v_proof_att_id is null then
    raise exception 'Supporting proof document is required before final HOD approval';
  end if;

  if not exists (
    select 1 from public.proof_view_logs pvl
    where pvl.od_record_id = v_od.id
      and pvl.attachment_id = v_proof_att_id
      and pvl.viewer_id = auth.uid()
  ) then
    raise exception 'You must open and review the current supporting proof document before final approval';
  end if;

  -- Enforce mandatory HOD approval letter PDF
  if p_hod_letter_path is null or char_length(trim(p_hod_letter_path)) = 0 then
    raise exception 'Mandatory HOD approval letter PDF must be uploaded';
  end if;

  insert into public.od_attachments (
    od_record_id, revision_number, attachment_kind, bucket_id, storage_path,
    file_name, mime_type, file_size_bytes, uploaded_by
  ) values (
    v_od.id, v_od.current_revision, 'hod_letter', 'hod-letters', p_hod_letter_path,
    coalesce(p_hod_letter_name, 'hod_approval_letter.pdf'), 'application/pdf', greatest(coalesce(p_hod_letter_size, 1024), 1), auth.uid()
  ) returning id into v_letter_att_id;

  select * into v_student from public.students where id = v_od.student_id;
  select * into v_dept from public.departments where id = v_od.department_id;
  select * into v_hod_profile from public.profiles where id = auth.uid();

  update public.od_records
  set status = 'hod_approved',
      hod_id = auth.uid(),
      hod_approved_at = now(),
      hod_letter_path = p_hod_letter_path
  where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role,
    previous_status, new_status, remarks, hod_letter_attachment_id
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod',
    'department_approved', 'hod_approved', p_remarks, v_letter_att_id
  );

  -- Issue Digital OD Pass
  v_pass_code := public.generate_pass_code(v_dept.code, v_ist_year);

  insert into public.od_passes (
    pass_id, od_record_id, student_id, department_id, academic_year_id,
    od_type, event_or_activity_name, reason, start_date, end_date, start_time, end_time,
    hod_id, hod_name, hod_letter_path
  ) values (
    v_pass_code, v_od.id, v_od.student_id, v_od.department_id, v_od.academic_year_id,
    v_od.od_type, v_od.event_or_activity_name, v_od.reason,
    v_od.start_date, v_od.end_date, v_od.start_time, v_od.end_time,
    auth.uid(), v_hod_profile.full_name, p_hod_letter_path
  ) returning id, verification_token into v_pass_uuid, v_token;

  -- Create durable notification job & run Smart Timetable Notification Engine inside transaction
  insert into public.notification_jobs (od_record_id, od_pass_id, revision_number, status)
  values (v_od.id, v_pass_uuid, v_od.current_revision, 'processing')
  on conflict (od_record_id, revision_number) do update set status = 'processing';

  v_log_id := public.generate_faculty_od_notifications(v_od.id, auth.uid());

  -- Notify Student
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_issued', 'Digital OD Pass Issued',
      format('Your OD "%s" has received final HOD approval. Pass ID: %s', v_od.event_or_activity_name, v_pass_code),
      '/student/passes', 'od_passes', v_pass_uuid
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_final_approve', 'od_records', v_od.id,
    jsonb_build_object('status', 'department_approved'),
    jsonb_build_object('status', 'hod_approved', 'pass_id', v_pass_code, 'notification_log_id', v_log_id),
    p_remarks
  );

  return jsonb_build_object(
    'od_record_id', v_od.id,
    'pass_uuid', v_pass_uuid,
    'pass_id', v_pass_code,
    'verification_token', v_token,
    'notification_log_id', v_log_id
  );
end;
$$;

-- 7. HOD Reject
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
  if not found then
    raise exception 'OD record not found';
  end if;
  if v_od.status <> 'department_approved' then
    raise exception 'OD is not awaiting final HOD decision';
  end if;

  update public.od_records
  set status = 'rejected',
      hod_id = auth.uid(),
      rejection_reason = trim(p_reason),
      rejected_by = auth.uid(),
      rejected_role = 'hod',
      rejected_at = now()
  where id = v_od.id;

  insert into public.od_rejection_history (
    od_record_id, revision_number, rejected_by, rejected_role, rejection_reason
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod', trim(p_reason)
  );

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
    jsonb_build_object('status', 'department_approved'), jsonb_build_object('status', 'rejected'), trim(p_reason)
  );
end;
$$;

-- 8. HOD Revoke Approved Pass (immediately invalidates pass + faculty notifications)
create or replace function public.revoke_od_pass(p_od_pass_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD or Admin authorization required to revoke pass';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 10 then
    raise exception 'Revocation reason must be at least 10 characters';
  end if;

  select * into v_pass from public.od_passes where id = p_od_pass_id for update;
  if not found then
    raise exception 'Pass not found';
  end if;
  if v_pass.is_revoked then
    raise exception 'Pass is already revoked';
  end if;

  update public.od_passes
  set is_revoked = true, revoked_at = now()
  where id = v_pass.id;

  update public.od_records
  set status = 'revoked'
  where id = v_pass.od_record_id;

  insert into public.pass_revocations (od_pass_id, od_record_id, revoked_by, revocation_reason)
  values (v_pass.id, v_pass.od_record_id, auth.uid(), trim(p_reason));

  -- Invalidate associated faculty OD notifications
  update public.faculty_od_notifications
  set is_valid = false, invalidation_reason = 'Pass revoked: ' || trim(p_reason)
  where od_pass_id = v_pass.id;

  select * into v_student from public.students where id = v_pass.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_revoked', 'Digital OD Pass Revoked',
      format('Pass %s has been revoked: %s', v_pass.pass_id, trim(p_reason)),
      '/student/passes', 'od_passes', v_pass.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), public.current_user_role()::text, 'revoke_od_pass', 'od_passes', v_pass.id,
    jsonb_build_object('is_revoked', false), jsonb_build_object('is_revoked', true), trim(p_reason)
  );
end;
$$;

-- 9. Authoritative Live Pass Verification (used by public token verify & authenticated manual Pass ID)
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

  -- Minimized public institutional fields ONLY (never DOB, phone, docs, or internal audit records)
  return jsonb_build_object(
    'found', true,
    'validity', v_validity,
    'pass_id', v_pass.pass_id,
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
    'approved_at', v_pass.approved_at,
    'is_revoked', v_pass.is_revoked
  );
end;
$$;

create or replace function public.verify_od_pass_by_code(p_pass_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if not (public.has_role('faculty') or public.has_role('hod') or public.has_role('department_head') or public.is_admin()) then
    raise exception 'Authenticated institutional staff role required for manual Pass ID lookup';
  end if;

  select verification_token into v_token from public.od_passes where upper(pass_id) = upper(trim(p_pass_id));
  if v_token is null then
    return jsonb_build_object('found', false, 'validity', 'invalid');
  end if;

  return public.verify_od_pass_public(v_token);
end;
$$;

-- 10. Faculty Class Summary (Strictly hod_approved + exact overlap + unique student counts)
create or replace function public.get_faculty_class_summary(
  p_date date default ((now() at time zone 'Asia/Kolkata')::date),
  p_period_number integer default null,
  p_class_id uuid default null,
  p_subject_id uuid default null
)
returns table (
  faculty_od_notification_id uuid,
  period_number integer,
  period_start time,
  period_end time,
  overlap_start time,
  overlap_end time,
  subject_id uuid,
  subject_code text,
  subject_name text,
  class_id uuid,
  class_name text,
  department_name text,
  student_id uuid,
  student_name text,
  roll_no text,
  od_type public.od_type,
  event_or_activity_name text,
  reason text,
  pass_id text,
  validity public.pass_validity_state
)
language sql
stable
security definer
set search_path = public
as $$
  select
    fon.id,
    fon.period_number,
    fon.period_start,
    fon.period_end,
    fon.overlap_start,
    fon.overlap_end,
    s.id,
    s.subject_code,
    s.subject_name,
    c.id,
    c.display_name,
    d.name,
    st.id,
    st.full_name,
    st.roll_no,
    op.od_type,
    op.event_or_activity_name,
    op.reason,
    op.pass_id,
    public.compute_pass_validity(op.start_date, op.end_date, op.start_time, op.end_time, op.is_revoked)
  from public.faculty_od_notifications fon
  join public.faculty f on f.id = fon.faculty_id
  join public.subjects s on s.id = fon.subject_id
  join public.classes c on c.id = fon.class_id
  join public.departments d on d.id = fon.department_id
  join public.students st on st.id = fon.student_id
  join public.od_passes op on op.id = fon.od_pass_id
  join public.od_records r on r.id = fon.od_record_id
  where f.user_id = auth.uid()
    and fon.od_date = p_date
    and fon.is_valid = true
    and op.is_revoked = false
    and r.status = 'hod_approved'
    and (p_period_number is null or fon.period_number = p_period_number)
    and (p_class_id is null or fon.class_id = p_class_id)
    and (p_subject_id is null or fon.subject_id = p_subject_id)
  order by fon.period_number asc, st.roll_no asc;
$$;

-- Revoke overly broad execute permissions and grant strictly to authenticated / anon where required
revoke all on function public.verify_od_pass_public(text) from public;
grant execute on function public.verify_od_pass_public(text) to anon, authenticated;

revoke all on function public.submit_individual_od(text, text, date, date, time, time, text, text, text, text, integer) from public;
grant execute on function public.submit_individual_od(text, text, date, date, time, time, text, text, text, text, integer) to authenticated;

revoke all on function public.reapply_od_application(uuid, text, text, text, text, integer) from public;
grant execute on function public.reapply_od_application(uuid, text, text, text, text, integer) to authenticated;

revoke all on function public.submit_event_od(uuid) from public;
grant execute on function public.submit_event_od(uuid) to authenticated;

revoke all on function public.department_head_decide_od(uuid, text, text) from public;
grant execute on function public.department_head_decide_od(uuid, text, text) to authenticated;

revoke all on function public.acknowledge_proof_view(uuid, uuid) from public;
grant execute on function public.acknowledge_proof_view(uuid, uuid) to authenticated;

revoke all on function public.hod_final_approve_od(uuid, text, text, integer, text) from public;
grant execute on function public.hod_final_approve_od(uuid, text, text, integer, text) to authenticated;

revoke all on function public.hod_reject_od(uuid, text) from public;
grant execute on function public.hod_reject_od(uuid, text) to authenticated;

revoke all on function public.revoke_od_pass(uuid, text) from public;
grant execute on function public.revoke_od_pass(uuid, text) to authenticated;

revoke all on function public.verify_od_pass_by_code(text) from public;
grant execute on function public.verify_od_pass_by_code(text) to authenticated;

revoke all on function public.get_faculty_class_summary(date, integer, uuid, uuid) from public;
grant execute on function public.get_faculty_class_summary(date, integer, uuid, uuid) to authenticated;

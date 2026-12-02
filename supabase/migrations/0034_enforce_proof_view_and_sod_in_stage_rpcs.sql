-- Enforce mandatory supporting proof review (and separation of duties)
-- across all single-record stage decision RPCs, matching bulk_decide_od_records.

-- 1. Class Incharge Decision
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

-- 2. Mentor Decision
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

-- 3. Event Head Retrospective Verification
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

  perform public.require_proof_reviewed(v_od.id);
  perform public.check_separation_of_duties(v_od.id, 'event_head');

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

-- 4. AHOD Decision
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
  ) and not public.is_admin() then
    raise exception 'Unauthorized: OD belongs to a different department';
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

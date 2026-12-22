-- Migration 0070:
-- 1) Fix non-existent od_records column references (ahod_approved_by, ahod_remarks, hod_approved_by,
--    hod_remarks, class_incharge_approved_by, mentor_approved_by) and invalid 'pending_ci' enum literal.
-- 2) Fix notifications_category_check in hod_sign_and_approve_od ('pass_issued' instead of 'od_approved').
-- 3) Block od_type = 'event' in class_incharge_decide_od & mentor_decide_od and record od_approvals on reject.
-- 4) Upgrade ahod_bulk_decide_event_ods & hod_bulk_decide_event_ods to support approve, reject, withdraw/revoke,
--    and return { succeeded, skipped, failed, failure_reasons, batch_id }.

-- ── 1. Notifications constraint (keep backwards-compatible) ────────────────────
alter table public.notifications drop constraint if exists notifications_category_check;
alter table public.notifications add constraint notifications_category_check check (
  category in (
    'submission', 'dept_approval', 'dept_rejection', 'hod_approval',
    'hod_rejection', 'pass_issued', 'pass_revoked', 'event_status',
    'faculty_od', 'admin_validation', 'account', 'general',
    'support_ticket', 'od_update', 'event_update', 'od_approved'
  )
);

-- ── 2. Strict Event OD exclusion in CI & Mentor single-record RPCs ────────────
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

  if v_od.od_type = 'event' then
    raise exception 'Class Incharge cannot approve or reject Event Head-created Event ODs.';
  end if;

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

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'class_incharge', 'pending_class_incharge', 'rejected', trim(p_remarks)
    );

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

  if v_od.od_type = 'event' then
    raise exception 'Mentor cannot approve or reject Event Head-created Event ODs.';
  end if;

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

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'mentor', 'pending_mentor', 'rejected', trim(p_remarks)
    );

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
      v_od.id, v_od.current_revision, auth.uid(), 'event_head', 'pending_event_head', 'pending_ahod',
      coalesce(nullif(trim(p_remarks), ''), 'Verified & Forwarded to AHOD')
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

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'event_head', 'pending_event_head', 'rejected', trim(p_remarks)
    );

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
        ahod_approved_at = now(),
        updated_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'ahod', v_od.status, 'pending_hod'::public.od_status,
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
    if p_remarks is null or char_length(trim(p_remarks)) < 5 then
      raise exception 'Rejection reason must be at least 5 characters';
    end if;
    update public.od_records
    set status = 'rejected', ahod_id = auth.uid(),
        rejection_reason = trim(p_remarks), rejected_by = auth.uid(),
        rejected_role = 'ahod', rejected_at = now(),
        updated_at = now()
    where id = v_od.id;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od.id, v_od.current_revision, auth.uid(), 'ahod', v_od.status, 'rejected'::public.od_status, trim(p_remarks)
    );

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

-- ── 3. Fix hod_sign_and_approve_od & hod_reject_od ────────────────────────────
create or replace function public.hod_sign_and_approve_od(
  p_od_record_id uuid,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_od public.od_records%rowtype;
  v_sig public.hod_signatures%rowtype;
  v_existing_pass public.od_passes%rowtype;
  v_pass_id text;
  v_qr_token text;
  v_sig_hash text;
  v_pass_row_id uuid;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD authorization required.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;

  if v_od.status <> 'pending_hod' then
    raise exception 'This application is not pending HOD approval (current status: %).', v_od.status;
  end if;

  if v_od.ahod_approved_at is null then
    raise exception 'Mandatory AHOD approval is required before HOD final signature.';
  end if;

  perform public.require_proof_reviewed(p_od_record_id);
  perform public.check_separation_of_duties(p_od_record_id, 'hod');

  select * into v_sig from public.hod_signatures
  where hod_user_id = auth.uid() and is_active = true
  order by created_at desc limit 1;

  if not found then
    raise exception 'Active HOD digital signature not found. Upload your signature under Digital Signature first.';
  end if;

  select * into v_student from public.students where id = v_od.student_id;
  select * into v_dept from public.departments where id = v_od.department_id;

  -- Prevent duplicate active pass for same OD record
  select * into v_existing_pass from public.od_passes
  where od_record_id = v_od.id and is_revoked = false
  order by created_at desc limit 1;

  if found then
    v_pass_row_id := v_existing_pass.id;
    v_pass_id := v_existing_pass.pass_id;
  else
    v_pass_id := format('OD-%s-%s-%s',
      to_char(now() at time zone 'Asia/Kolkata', 'YYYY'),
      coalesce(v_dept.code, 'IT'),
      lpad((floor(random() * 9000 + 1000))::int::text, 4, '0')
    );
    v_qr_token := encode(gen_random_bytes(24), 'hex');
    v_sig_hash := encode(digest(v_pass_id || ':' || v_od.id::text || ':' || auth.uid()::text || ':' || now()::text, 'sha256'), 'hex');

    insert into public.od_passes (
      od_record_id, pass_id, qr_token, verification_hash, student_id,
      hod_signature_id, hod_signed_by, hod_signed_at, is_revoked
    ) values (
      v_od.id, v_pass_id, v_qr_token, v_sig_hash, v_od.student_id,
      v_sig.id, auth.uid(), now(), false
    ) returning id into v_pass_row_id;
  end if;

  update public.od_records
  set status = 'hod_approved',
      hod_id = auth.uid(),
      hod_approved_at = now(),
      hod_signature_id = v_sig.id,
      hod_signature_version = v_sig.version_number,
      hod_designation = coalesce(v_sig.designation_snapshot, 'Head of Department'),
      approval_reference = coalesce(approval_reference, v_pass_id),
      updated_at = now()
  where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod', 'pending_hod'::public.od_status, 'hod_approved'::public.od_status,
    coalesce(nullif(trim(coalesce(p_remarks, '')), ''), 'Approved & Digitally Signed by HOD')
  );

  if v_od.event_id is not null then
    update public.event_participants
    set od_pass_id = v_pass_row_id, status = 'approved'
    where event_id = v_od.event_id and student_id = v_od.student_id;

    if not exists (
      select 1 from public.od_records o
      where o.event_id = v_od.event_id and o.status in ('pending_ahod', 'pending_hod')
    ) then
      update public.events set status = 'hod_approved', hod_approved_at = now(), hod_approved_by = auth.uid()
      where id = v_od.event_id;
    end if;
  end if;

  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_issued', 'Digital OD Pass Issued',
      format('Your OD for "%s" has been digitally signed and approved (%s).', v_od.event_or_activity_name, v_pass_id),
      '/student/passes', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_sign_and_approve', 'od_records', v_od.id,
    jsonb_build_object('status', 'pending_hod'),
    jsonb_build_object('status', 'hod_approved', 'pass_id', v_pass_id),
    p_remarks
  );

  return jsonb_build_object('od_record_id', v_od.id, 'pass_id', v_pass_id, 'status', 'hod_approved');
end;
$$;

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
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD authorization required';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 5 then
    raise exception 'Rejection reason must be at least 5 characters';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD record not found'; end if;
  if v_od.status not in ('pending_hod', 'department_approved') then
    raise exception 'OD is not awaiting final HOD decision (current: %)', v_od.status;
  end if;

  update public.od_records
  set status = 'rejected',
      hod_id = auth.uid(),
      rejection_reason = trim(p_reason),
      rejected_by = auth.uid(),
      rejected_role = 'hod',
      rejected_at = now(),
      updated_at = now()
  where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod', v_od.status, 'rejected'::public.od_status, trim(p_reason)
  );

  insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
  values (v_od.id, v_od.current_revision, auth.uid(), 'hod', trim(p_reason));

  if v_od.event_id is not null then
    update public.event_participants
    set status = 'rejected'
    where od_record_id = v_od.id;
  end if;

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

-- ── 4. Fix submit_event_od_participants & withdraw_od_approval ────────────────
create or replace function public.submit_event_od_participants(
  p_event_id uuid,
  p_participant_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_part record;
  v_od_id uuid;
  v_rev integer;
  v_count integer := 0;
  v_skipped integer := 0;
  v_ahod_user uuid;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You can only submit your own events.';
  end if;

  for v_part in
    select ep.id as part_id, ep.od_record_id, s.*
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id
      and ep.registration_status = 'registered'
      and (p_participant_ids is null or ep.id = any(p_participant_ids))
    order by s.roll_no asc
  loop
    if v_part.od_record_id is not null then
      if exists (
        select 1 from public.od_records o
        where o.id = v_part.od_record_id and o.status not in ('draft', 'cancelled', 'rejected')
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      update public.od_records
      set status = 'pending_ahod',
          current_revision = current_revision + 1,
          event_or_activity_name = v_ev.event_name,
          start_date = v_ev.start_date,
          end_date = v_ev.end_date,
          start_time = v_ev.start_time,
          end_time = v_ev.end_time,
          event_head_verified_by = auth.uid(),
          event_head_verified_at = now(),
          ahod_id = null,
          ahod_approved_at = null,
          hod_id = null,
          hod_approved_at = null,
          updated_at = now()
      where id = v_part.od_record_id
      returning id, current_revision into v_od_id, v_rev;

      update public.event_participants
      set status = 'submitted'
      where id = v_part.part_id;
    else
      insert into public.od_records (
        od_type, application_category, student_id, event_id,
        academic_year_id, semester_id, department_id, class_id,
        event_or_activity_name, event_category, organizer, venue,
        reason, start_date, end_date, start_time, end_time,
        status, event_head_verified_by, event_head_verified_at
      ) values (
        'event', 'advance', v_part.id, p_event_id,
        v_part.academic_year_id, v_part.semester_id, v_part.department_id, v_part.class_id,
        v_ev.event_name, coalesce(v_ev.category, v_ev.event_type), v_ev.organizer, v_ev.venue,
        coalesce(nullif(v_ev.description, ''), 'Official Event Participation: ' || v_ev.event_name),
        v_ev.start_date, v_ev.end_date, v_ev.start_time, v_ev.end_time,
        'pending_ahod', auth.uid(), now()
      ) returning id, current_revision into v_od_id, v_rev;

      update public.event_participants
      set od_record_id = v_od_id, status = 'submitted'
      where id = v_part.part_id;
    end if;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od_id, coalesce(v_rev, 1), auth.uid(), 'event_head', 'draft'::public.od_status, 'pending_ahod'::public.od_status,
      'Submitted by Event Head to AHOD for review'
    );

    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'No eligible participants to submit (skipped % already-submitted participant(s)).', v_skipped;
  end if;

  update public.events
  set status = 'pending_ahod',
      submitted_at = coalesce(submitted_at, now())
  where id = p_event_id;

  for v_ahod_user in
    select distinct daa.user_id
    from public.department_authority_assignments daa
    where daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ahod_user, 'dept_approval', 'Event Group OD Awaiting AHOD Review',
      format('Event Head submitted %s participant(s) for "%s" to AHOD review.', v_count, v_ev.event_name),
      '/ahod/event-ods', 'events', p_event_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_submit_group_od_to_ahod', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('status', 'pending_ahod', 'participant_count', v_count, 'skipped', v_skipped),
    null
  );

  return jsonb_build_object('event_id', p_event_id, 'participant_count', v_count, 'skipped', v_skipped, 'status', 'pending_ahod');
end;
$$;

create or replace function public.withdraw_od_approval(
  p_od_record_id uuid,
  p_reason text,
  p_acting_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_role text := lower(trim(coalesce(p_acting_role, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_prev public.od_status;
  v_next public.od_status;
  v_authorized boolean := false;
  v_student public.students%rowtype;
begin
  if char_length(v_reason) < 5 then
    raise exception 'Withdrawal reason must be at least 5 characters.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;
  v_prev := v_od.status;

  if v_od.status in ('hod_approved', 'rejected', 'revoked', 'cancelled') then
    raise exception 'Intermediate withdrawal is locked (current status: %).', v_od.status;
  end if;

  if v_od.od_type = 'event' and v_role in ('class_incharge', 'mentor') then
    raise exception 'Class Incharge and Mentor cannot withdraw or modify Event Head-created Event ODs.';
  end if;

  if v_role = 'class_incharge' and public.has_role('class_incharge') then
    if v_od.status <> 'pending_mentor' then
      raise exception 'Class Incharge can only withdraw while application is Pending Mentor Approval (current: %).', v_od.status;
    end if;
    v_authorized := public.is_class_admin_for(v_od.class_id);
    v_next := 'pending_class_incharge';
    update public.od_records
    set status = v_next, class_incharge_id = null, class_incharge_approved_at = null, updated_at = now()
    where id = v_od.id;

  elsif v_role = 'mentor' and public.has_role('mentor') then
    if v_od.status <> 'pending_ahod' or v_od.application_category <> 'advance' then
      raise exception 'Mentor can only withdraw while Advance OD is Pending AHOD Approval (current: %).', v_od.status;
    end if;
    v_authorized := exists (
      select 1 from public.mentor_assignments ma
      where ma.student_id = v_od.student_id and ma.mentor_user_id = auth.uid() and ma.is_active = true
    );
    v_next := 'pending_mentor';
    update public.od_records
    set status = v_next, mentor_id = null, mentor_approved_at = null, updated_at = now()
    where id = v_od.id;

  elsif v_role in ('ahod', 'department_head') and public.has_role('ahod') then
    if v_od.status <> 'pending_hod' then
      raise exception 'AHOD can only withdraw while application is Pending HOD Approval (current: %).', v_od.status;
    end if;
    v_authorized := exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
        and daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
    );
    v_next := 'pending_ahod';
    update public.od_records
    set status = v_next, ahod_id = null, ahod_approved_at = null, updated_at = now()
    where id = v_od.id;

    if v_od.od_type = 'event' and v_od.event_id is not null then
      update public.events set status = 'pending_ahod' where id = v_od.event_id and status = 'pending_hod';
    end if;

  elsif v_role = 'event_head' and public.has_role('event_head') then
    if v_od.status <> 'pending_ahod' then
      raise exception 'Event Head can only withdraw while application is Pending AHOD Approval (current: %).', v_od.status;
    end if;
    v_authorized := (
      v_od.event_head_verified_by = auth.uid()
      or v_od.application_category = 'retrospective'
      or exists (select 1 from public.events e where e.id = v_od.event_id and e.event_head_id = auth.uid())
    );
    v_next := case when v_od.application_category = 'retrospective' then 'pending_event_head'::public.od_status else 'cancelled'::public.od_status end;
    update public.od_records
    set status = v_next, event_head_verified_by = null, event_head_verified_at = null, updated_at = now()
    where id = v_od.id;

    if v_od.od_type = 'event' and v_od.event_id is not null then
      update public.event_participants
      set status = 'registered', od_record_id = null
      where od_record_id = v_od.id;

      if not exists (
        select 1 from public.od_records o
        where o.event_id = v_od.event_id and o.status in ('pending_ahod', 'pending_hod', 'hod_approved')
      ) then
        update public.events set status = 'registration_closed' where id = v_od.event_id and status = 'pending_ahod';
      end if;
    end if;
  end if;

  if not v_authorized then
    raise exception 'Unauthorized: You do not have withdrawal authority for this stage.';
  end if;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(),
    (case when v_role in ('class_incharge','mentor','ahod','hod','event_head','admin') then v_role else 'ahod' end)::public.app_role,
    v_prev, v_next, 'Approval Withdrawn: ' || v_reason
  );

  select * into v_student from public.students where id = v_od.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'od_update', 'OD Approval Withdrawn',
      format('%s withdrew their approval for "%s": %s', upper(replace(v_role, '_', ' ')), v_od.event_or_activity_name, v_reason),
      '/student/records', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), v_role, 'withdraw_od_approval', 'od_records', v_od.id,
    jsonb_build_object('status', v_prev), jsonb_build_object('status', v_next), v_reason
  );

  return jsonb_build_object('od_record_id', v_od.id, 'previous_status', v_prev, 'status', v_next);
end;
$$;

-- ── 5. Fix ahod_bulk_decide_event_ods & hod_bulk_decide_event_ods ─────────────
create or replace function public.ahod_bulk_decide_event_ods(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null,
  p_od_record_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_od record;
  v_decision text := lower(trim(coalesce(p_decision, '')));
  v_remarks text := trim(coalesce(p_remarks, ''));
  v_succeeded integer := 0;
  v_skipped integer := 0;
  v_failed integer := 0;
  v_failure_reasons jsonb := '[]'::jsonb;
  v_hod_user uuid;
  v_student public.students%rowtype;
  v_batch_id uuid := gen_random_uuid();
  v_target_status text;
  v_requested_count integer := coalesce(array_length(p_od_record_ids, 1), 0);
  v_seen_count integer := 0;
begin
  if not (public.has_role('ahod') or public.has_role('department_head') or public.is_admin()) then
    raise exception 'AHOD authorization required.';
  end if;
  if v_decision not in ('approve', 'reject', 'withdraw') then
    raise exception 'Decision must be approve, reject, or withdraw.';
  end if;
  if v_decision in ('reject', 'withdraw') and char_length(v_remarks) < 5 then
    raise exception 'Reason must be at least 5 characters.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;

  v_target_status := case when v_decision = 'withdraw' then 'pending_hod' else 'pending_ahod' end;

  for v_od in
    select o.*
    from public.od_records o
    where o.event_id = p_event_id
      and o.od_type = 'event'
      and o.status::text = v_target_status
      and (p_od_record_ids is null or o.id = any(p_od_record_ids))
    for update
  loop
    v_seen_count := v_seen_count + 1;
    begin
      if v_decision = 'approve' then
        update public.od_records
        set status = 'pending_hod',
            ahod_id = auth.uid(),
            ahod_approved_at = now(),
            updated_at = now()
        where id = v_od.id;

        insert into public.od_approvals (
          od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
        ) values (
          v_od.id, v_od.current_revision, auth.uid(), 'ahod',
          'pending_ahod'::public.od_status, 'pending_hod'::public.od_status,
          coalesce(nullif(v_remarks, ''), 'Accepted & Forwarded by AHOD to HOD')
        );
      elsif v_decision = 'reject' then
        update public.od_records
        set status = 'rejected',
            ahod_id = auth.uid(),
            rejected_by = auth.uid(),
            rejected_role = 'ahod',
            rejected_at = now(),
            rejection_reason = v_remarks,
            updated_at = now()
        where id = v_od.id;

        insert into public.od_approvals (
          od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
        ) values (
          v_od.id, v_od.current_revision, auth.uid(), 'ahod',
          'pending_ahod'::public.od_status, 'rejected'::public.od_status, v_remarks
        );

        insert into public.od_rejection_history (od_record_id, revision_number, rejected_by, rejected_role, rejection_reason)
        values (v_od.id, v_od.current_revision, auth.uid(), 'ahod', v_remarks);

        update public.event_participants set status = 'rejected' where od_record_id = v_od.id;

        select * into v_student from public.students where id = v_od.student_id;
        if v_student.user_id is not null then
          insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
          values (
            v_student.user_id, 'dept_rejection', 'Event OD Rejected by AHOD',
            format('Your Event OD for "%s" was rejected by AHOD: %s', v_ev.event_name, v_remarks),
            '/student/records', 'od_records', v_od.id
          );
        end if;
      else
        perform public.withdraw_od_approval(v_od.id, v_remarks, 'ahod');
      end if;
      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
      v_failure_reasons := v_failure_reasons || jsonb_build_object('id', v_od.id, 'reason', SQLERRM);
    end;
  end loop;

  if v_requested_count > v_seen_count then
    v_skipped := v_requested_count - v_seen_count;
  end if;

  if v_succeeded = 0 and v_failed > 0 then
    raise exception '%', coalesce(v_failure_reasons->0->>'reason', 'Bulk AHOD action failed.');
  end if;

  if v_decision = 'approve' and v_succeeded > 0 then
    if not exists (
      select 1 from public.od_records where event_id = p_event_id and status = 'pending_ahod'
    ) then
      update public.events set status = 'pending_hod' where id = p_event_id and status = 'pending_ahod';
    end if;

    for v_hod_user in
      select distinct daa.user_id
      from public.department_authority_assignments daa
      where daa.authority_role = 'hod' and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_hod_user, 'dept_approval', 'Event Group OD Forwarded by AHOD',
        format('AHOD forwarded %s participant(s) for "%s" to HOD Digital Signature.', v_succeeded, v_ev.event_name),
        '/hod/event-ods', 'events', p_event_id
      );
    end loop;
  end if;

  perform public.write_audit_log(
    auth.uid(), 'ahod', 'ahod_bulk_' || v_decision || '_event_od', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('batch_id', v_batch_id, 'succeeded', v_succeeded, 'skipped', v_skipped, 'failed', v_failed),
    nullif(v_remarks, '')
  );

  return jsonb_build_object(
    'succeeded', v_succeeded,
    'skipped', v_skipped,
    'failed', v_failed,
    'failure_reasons', v_failure_reasons,
    'batch_id', v_batch_id
  );
end;
$$;

create or replace function public.hod_bulk_decide_event_ods(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null,
  p_od_record_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ev public.events%rowtype;
  v_od record;
  v_decision text := lower(trim(coalesce(p_decision, '')));
  v_remarks text := trim(coalesce(p_remarks, ''));
  v_succeeded integer := 0;
  v_skipped integer := 0;
  v_failed integer := 0;
  v_failure_reasons jsonb := '[]'::jsonb;
  v_sig public.hod_signatures%rowtype;
  v_batch_id uuid := gen_random_uuid();
  v_target_status text;
  v_requested_count integer := coalesce(array_length(p_od_record_ids, 1), 0);
  v_seen_count integer := 0;
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD authorization required.';
  end if;
  if v_decision not in ('approve', 'reject', 'revoke') then
    raise exception 'Decision must be approve, reject, or revoke.';
  end if;
  if v_decision in ('reject', 'revoke') and char_length(v_remarks) < 5 then
    raise exception 'Reason must be at least 5 characters.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;

  if v_decision = 'approve' then
    select * into v_sig from public.hod_signatures
    where hod_user_id = auth.uid() and is_active = true
    order by created_at desc limit 1;
    if not found then
      raise exception 'Active HOD digital signature not found. Configure your signature under Digital Signature first.';
    end if;
  end if;

  v_target_status := case when v_decision = 'revoke' then 'hod_approved' else 'pending_hod' end;

  for v_od in
    select o.*
    from public.od_records o
    where o.event_id = p_event_id
      and o.od_type = 'event'
      and o.status::text = v_target_status
      and (v_decision = 'revoke' or o.ahod_approved_at is not null)
      and (p_od_record_ids is null or o.id = any(p_od_record_ids))
    for update
  loop
    v_seen_count := v_seen_count + 1;
    begin
      if v_decision = 'approve' then
        perform public.hod_sign_and_approve_od(
          v_od.id,
          coalesce(nullif(v_remarks, ''), 'Approved & Digitally Signed by HOD (Event Batch)')
        );
      elsif v_decision = 'reject' then
        perform public.hod_reject_od(v_od.id, v_remarks);
      else
        perform public.revoke_od_record_authorized(v_od.id, v_remarks, 'hod');
      end if;
      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
      v_failure_reasons := v_failure_reasons || jsonb_build_object('id', v_od.id, 'reason', SQLERRM);
    end;
  end loop;

  if v_requested_count > v_seen_count then
    v_skipped := v_requested_count - v_seen_count;
  end if;

  if v_succeeded = 0 and v_failed > 0 then
    raise exception '%', coalesce(v_failure_reasons->0->>'reason', 'Bulk HOD action failed.');
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_bulk_' || v_decision || '_event_od', 'events', p_event_id,
    null,
    jsonb_build_object('batch_id', v_batch_id, 'succeeded', v_succeeded, 'skipped', v_skipped, 'failed', v_failed),
    nullif(v_remarks, '')
  );

  return jsonb_build_object(
    'succeeded', v_succeeded,
    'skipped', v_skipped,
    'failed', v_failed,
    'failure_reasons', v_failure_reasons,
    'batch_id', v_batch_id
  );
end;
$$;

notify pgrst, 'reload schema';

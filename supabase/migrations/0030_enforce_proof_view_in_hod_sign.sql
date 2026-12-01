-- Migration 0030: Enforce server-side proof_view_logs check inside hod_sign_and_approve_od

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
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_hod_profile public.profiles%rowtype;
  v_sig public.hod_signatures%rowtype;
  v_has_proof boolean;
  v_viewed boolean;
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

  if v_od.status = 'hod_approved' then
    raise exception 'This OD application has already been signed and approved.';
  end if;

  if v_od.status not in ('pending_hod', 'department_approved') then
    raise exception 'OD must complete preceding approval stages before HOD digital signature (current: %)', v_od.status;
  end if;

  -- Enforce supporting proof review before HOD signature
  select exists (
    select 1 from public.od_attachments a
    where a.od_record_id = v_od.id
      and a.is_current = true
      and a.attachment_kind in ('supporting_proof', 'event_document')
  ) into v_has_proof;

  if v_has_proof then
    select exists (
      select 1 from public.proof_view_logs pvl
      where pvl.od_record_id = v_od.id
        and pvl.viewer_id = auth.uid()
    ) into v_viewed;

    if not v_viewed then
      raise exception 'HOD must view and acknowledge the supporting proof document before signing and approving.';
    end if;
  end if;

  -- Require active configured HOD digital signature
  select * into v_sig
  from public.hod_signatures
  where hod_user_id = auth.uid() and is_active = true
  order by version_number desc
  limit 1;

  if not found then
    raise exception 'Please configure your HOD Digital Signature before signing and approving OD applications.';
  end if;

  select * into v_student from public.students where id = v_od.student_id;
  select * into v_dept from public.departments where id = v_od.department_id;
  select * into v_hod_profile from public.profiles where id = auth.uid();

  v_pass_code := public.generate_pass_code(v_dept.code, v_ist_year);
  v_ref := format(
    'REC-SIGN-%s-%s',
    to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD'),
    upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 8))
  );
  v_hash := encode(
    extensions.digest(
      format(
        '%s|%s|%s|%s|%s|%s|%s',
        v_od.id, v_pass_code, v_sig.id, v_sig.version_number,
        v_od.start_date, v_od.end_date, now()::text
      ),
      'sha256'
    ),
    'hex'
  );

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
    pass_id, verification_token, od_record_id, student_id, department_id, academic_year_id,
    od_type, application_category, event_or_activity_name, reason,
    start_date, end_date, start_time, end_time,
    hod_id, hod_name, hod_signature_id, hod_signature_version, hod_designation,
    approval_reference, integrity_hash
  ) values (
    v_pass_code, encode(extensions.gen_random_bytes(24), 'hex'),
    v_od.id, v_od.student_id, v_od.department_id, v_od.academic_year_id,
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

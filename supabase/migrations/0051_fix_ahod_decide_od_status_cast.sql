-- Fix ahod_decide_od previous_status type mismatch (od_status vs text)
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

-- Only insert into pass_revocations when an issued od_passes record exists (pre-pass withdrawals are logged in od_approvals & audit_logs)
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
  if found then
    if not v_pass.is_revoked then
      update public.od_passes set is_revoked = true, revoked_at = now() where id = v_pass.id;
      update public.faculty_od_notifications
      set is_valid = false, invalidation_reason = format('Revoked by %s: %s', upper(v_role), v_reason)
      where od_pass_id = v_pass.id;
    end if;
    insert into public.pass_revocations (od_pass_id, od_record_id, revoked_by, revoked_role, revocation_reason)
    values (v_pass.id, v_od.id, auth.uid(), v_role, v_reason);
  end if;

  update public.od_records set status = 'revoked' where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(),
    (case when v_role in ('class_incharge','mentor','ahod','hod','event_head','admin') then v_role else 'hod' end)::public.app_role,
    v_od.status, 'revoked'::public.od_status, v_reason
  );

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

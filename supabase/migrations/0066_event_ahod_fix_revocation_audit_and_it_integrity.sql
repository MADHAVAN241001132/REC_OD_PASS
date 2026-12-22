-- Migration 0066: Event AHOD Mandatory Workflow Fix (Req 5), Stage-Based Revocation (Req 11),
-- Centralized Admin-Only Audit Log (Req 12), and IT Academic Data Verification (Req 8)

-- ── 1. Centralized Admin-Only Audit Log Enrichment (Req 12) ───────────────────
drop policy if exists "audit_logs_read_admin_hod" on public.audit_logs;
drop policy if exists "audit_logs_read_admin_only" on public.audit_logs;
create policy "audit_logs_read_admin_only"
on public.audit_logs for select to authenticated
using (public.is_admin());

alter table public.audit_logs
  add column if not exists actor_name_snapshot text,
  add column if not exists actor_identifier text,
  add column if not exists department_id uuid,
  add column if not exists activity_category text,
  add column if not exists target_user_id uuid,
  add column if not exists target_name_snapshot text,
  add column if not exists human_message text,
  add column if not exists result text not null default 'success',
  add column if not exists parent_audit_id uuid references public.audit_logs(id),
  add column if not exists batch_id uuid,
  add column if not exists platform text;

create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc);
create index if not exists idx_audit_logs_category on public.audit_logs(activity_category, created_at desc);
create index if not exists idx_audit_logs_parent on public.audit_logs(parent_audit_id);

create or replace function public.derive_audit_category(p_action text, p_entity_type text)
returns text
language sql
immutable
as $$
  select case
    when p_action ilike '%login%' or p_action ilike '%logout%' or p_action ilike '%password%' or p_action ilike '%session%' then 'Authentication'
    when p_action ilike '%switch_role%' then 'Role Switching'
    when p_action ilike '%revoke%' or p_action ilike '%withdraw%' or p_action ilike '%reject%' then 'Rejections and Revocations'
    when p_action ilike '%approve%' or p_action ilike '%decide%' or p_action ilike '%forward%' or p_action ilike '%verify%' then 'OD Approvals'
    when p_entity_type = 'od_records' or p_action ilike '%od_%' then 'OD Applications'
    when p_entity_type = 'events' or p_action ilike '%event%' then 'Event Management'
    when p_entity_type = 'support_tickets' or p_action ilike '%support%' then 'Support Management'
    when p_entity_type in ('profiles', 'user_roles', 'staff_designations') or p_action ilike '%user%' or p_action ilike '%designation%' then 'User Management'
    when p_entity_type in ('students', 'faculty', 'subjects', 'class_timetable', 'mentor_assignments', 'class_admin_assignments', 'academic_years', 'semesters') then 'Academic Management'
    when p_action ilike '%export%' then 'Reports and Exports'
    else 'Security and Errors'
  end;
$$;

create or replace function public.write_audit_log(
  p_actor_id uuid,
  p_actor_role text,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_before jsonb default null,
  p_after jsonb default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_actor_name text;
  v_actor_ident text;
  v_dept_id uuid;
  v_target_uid uuid;
  v_target_name text;
  v_category text;
  v_human text;
  v_role_label text;
begin
  if p_actor_id is not null then
    select full_name into v_actor_name from public.profiles where id = p_actor_id;
    select roll_no, department_id into v_actor_ident, v_dept_id from public.students where user_id = p_actor_id limit 1;
    if v_actor_ident is null then
      select staff_id, department_id into v_actor_ident, v_dept_id from public.faculty where user_id = p_actor_id limit 1;
    end if;
  end if;

  if p_entity_type = 'od_records' and p_entity_id is not null then
    select s.user_id, s.full_name, s.department_id
    into v_target_uid, v_target_name, v_dept_id
    from public.od_records o
    join public.students s on s.id = o.student_id
    where o.id = p_entity_id;
  elsif p_entity_type in ('profiles', 'faculty', 'students') and p_entity_id is not null then
    select id, full_name into v_target_uid, v_target_name from public.profiles where id = p_entity_id;
    if v_target_name is null then
      select user_id, full_name into v_target_uid, v_target_name from public.students where id = p_entity_id;
    end if;
  elsif p_entity_type = 'events' and p_entity_id is not null then
    select event_name into v_target_name from public.events where id = p_entity_id;
  elsif p_entity_type = 'support_tickets' and p_entity_id is not null then
    select requester_id, requester_name into v_target_uid, v_target_name from public.support_tickets where id = p_entity_id;
  end if;

  v_category := public.derive_audit_category(p_action, p_entity_type);
  v_role_label := case lower(coalesce(p_actor_role, ''))
    when 'class_incharge' then 'Class Incharge'
    when 'event_head' then 'Event Head'
    when 'ahod' then 'AHOD'
    when 'hod' then 'HOD'
    when 'mentor' then 'Mentor'
    when 'faculty' then 'Faculty'
    when 'student' then 'Student'
    when 'admin' then 'Admin'
    else initcap(replace(coalesce(p_actor_role, 'system'), '_', ' '))
  end;

  v_actor_name := coalesce(v_actor_name, 'System');
  v_human := case
    when p_action = 'login' then format('%s logged in as %s.', v_actor_name, v_role_label)
    when p_action = 'logout' then format('%s logged out from %s.', v_actor_name, v_role_label)
    when p_action = 'switch_role' then format('%s switched active workspace to %s.', v_actor_name, v_role_label)
    when p_action = 'password_changed' then format('%s completed a password update.', v_actor_name)
    when p_action = 'withdraw_od_approval' and v_target_name is not null then format('%s (%s) withdrew approval for the OD application of %s.', v_actor_name, v_role_label, v_target_name)
    when p_action in ('revoke_od_authorized', 'revoke_od_pass') and v_target_name is not null then format('%s (%s) revoked the OD pass of %s.', v_actor_name, v_role_label, v_target_name)
    when p_action ilike '%approve%' and v_target_name is not null then format('%s, acting as %s, approved/forwarded the OD application of %s.', v_actor_name, v_role_label, v_target_name)
    when p_action ilike '%reject%' and v_target_name is not null then format('%s, acting as %s, rejected the record for %s.', v_actor_name, v_role_label, v_target_name)
    when p_action = 'event_submit_group_od_to_ahod' and v_target_name is not null then format('%s submitted Event Group OD for "%s" to AHOD.', v_actor_name, v_target_name)
    when p_action = 'update_staff_designation' and v_target_name is not null then format('%s updated the designation of %s.', v_actor_name, v_target_name)
    when v_target_name is not null then format('%s (%s) performed %s on %s.', v_actor_name, v_role_label, replace(p_action, '_', ' '), v_target_name)
    else format('%s (%s) performed %s.', v_actor_name, v_role_label, replace(p_action, '_', ' '))
  end;

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, reason,
    actor_name_snapshot, actor_identifier, department_id, activity_category,
    target_user_id, target_name_snapshot, human_message, result
  ) values (
    p_actor_id, p_actor_role, p_action, p_entity_type, p_entity_id, p_before, p_after, p_reason,
    v_actor_name, v_actor_ident, v_dept_id, v_category,
    v_target_uid, v_target_name, v_human, 'success'
  ) returning id into v_id;

  return v_id;
end;
$$;

-- Backfill human_message & actor_name_snapshot for existing audit_logs safely (disable append-only trigger temporarily in transaction)
alter table public.audit_logs disable trigger trg_audit_logs_no_update;
update public.audit_logs al
set actor_name_snapshot = coalesce(al.actor_name_snapshot, p.full_name, 'System'),
    activity_category = coalesce(al.activity_category, public.derive_audit_category(al.action, al.entity_type)),
    human_message = coalesce(al.human_message, format('%s (%s) performed %s.', coalesce(p.full_name, 'System'), upper(al.actor_role), replace(al.action, '_', ' '))),
    result = coalesce(al.result, 'success')
from public.profiles p
where p.id = al.actor_id and al.human_message is null;
alter table public.audit_logs enable trigger trg_audit_logs_no_update;

create or replace function public.log_auth_or_workspace_event(
  p_action text,
  p_active_role text default null,
  p_details jsonb default null,
  p_reason text default null,
  p_result text default 'success'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := lower(trim(coalesce(p_active_role, 'student')));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;
  if p_action not in ('login', 'logout', 'switch_role', 'password_changed', 'export_report', 'export_audit_logs') then
    raise exception 'Unsupported audit event action.';
  end if;

  v_id := public.write_audit_log(
    v_uid, v_role, p_action, 'auth_session', v_uid, null, p_details, p_reason
  );
  return v_id;
end;
$$;

grant execute on function public.log_auth_or_workspace_event(text, text, jsonb, text, text) to authenticated;

-- ── 2. Mandatory AHOD Event OD Workflow & Existing Record Correction (Req 5) ─
-- Fix any existing non-finalized event ODs in pending_hod without AHOD approval
do $$
declare
  v_fixed_count integer := 0;
  v_ev_id uuid;
  v_ahod uuid;
begin
  with fixed as (
    update public.od_records
    set status = 'pending_ahod',
        updated_at = now()
    where od_type = 'event'
      and status = 'pending_hod'
      and ahod_approved_at is null
    returning id, event_id
  )
  select count(*) into v_fixed_count from fixed;

  for v_ev_id in
    select distinct e.id
    from public.events e
    where e.status = 'pending_hod'
      and exists (
        select 1 from public.od_records o
        where o.event_id = e.id and o.status = 'pending_ahod'
      )
  loop
    update public.events set status = 'pending_ahod' where id = v_ev_id;
    for v_ahod in
      select distinct daa.user_id
      from public.department_authority_assignments daa
      where daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_ahod, 'dept_approval', 'Event Group OD Returned to AHOD Queue',
        'Non-finalized Event OD applications without AHOD approval were safely returned to Pending AHOD Approval.',
        '/ahod/pending', 'events', v_ev_id
      );
    end loop;
  end loop;

  if v_fixed_count > 0 then
    perform public.write_audit_log(
      null, 'system', 'corrective_migration_event_ahod', 'od_records', null,
      jsonb_build_object('status', 'pending_hod'),
      jsonb_build_object('status', 'pending_ahod', 'corrected_count', v_fixed_count),
      'Returned non-finalized event ODs missing AHOD approval to pending_ahod'
    );
  end if;
end;
$$;

-- Enforce mandatory AHOD approval in hod_sign_and_approve_od (cannot bypass AHOD for event/advance/retrospective)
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

  update public.od_records
  set status = 'hod_approved',
      hod_approved_by = auth.uid(),
      hod_approved_at = now(),
      hod_remarks = nullif(trim(coalesce(p_remarks, '')), ''),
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
      v_student.user_id, 'od_approved', 'Digital OD Pass Issued',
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

-- Allow Event Head to submit individual/selected/all eligible participants to AHOD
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
          event_or_activity_name = v_ev.event_name,
          start_date = v_ev.start_date,
          end_date = v_ev.end_date,
          start_time = v_ev.start_time,
          end_time = v_ev.end_time,
          event_head_verified_by = auth.uid(),
          event_head_verified_at = now(),
          ahod_approved_by = null,
          ahod_approved_at = null,
          hod_approved_by = null,
          hod_approved_at = null
      where id = v_part.od_record_id;
      v_od_id := v_part.od_record_id;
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
      ) returning id into v_od_id;

      update public.event_participants
      set od_record_id = v_od_id, status = 'submitted'
      where id = v_part.part_id;
    end if;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od_id, 1, auth.uid(), 'event_head', 'draft'::public.od_status, 'pending_ahod'::public.od_status,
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
      '/ahod/pending', 'events', p_event_id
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

grant execute on function public.submit_event_od_participants(uuid, uuid[]) to authenticated;

-- Lock Event Head submission withdrawal after AHOD has approved any participant
drop function if exists public.event_head_revoke_submission(uuid, text);
create or replace function public.event_head_revoke_submission(
  p_event_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_reason text := trim(coalesce(p_reason, ''));
  v_withdrawn integer := 0;
  v_locked integer := 0;
  v_od record;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Withdrawal reason must be at least 5 characters.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'Only the managing Event Head can withdraw this submission.';
  end if;

  for v_od in
    select * from public.od_records where event_id = p_event_id for update
  loop
    if v_od.status = 'pending_ahod' then
      update public.od_records
      set status = 'cancelled',
          updated_at = now()
      where id = v_od.id;

      insert into public.od_approvals (
        od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
      ) values (
        v_od.id, v_od.current_revision, auth.uid(), 'event_head', 'pending_ahod'::public.od_status, 'cancelled'::public.od_status,
        'Event Head withdrew submission before AHOD approval: ' || v_reason
      );

      update public.event_participants
      set status = 'registered', od_record_id = null
      where od_record_id = v_od.id;

      v_withdrawn := v_withdrawn + 1;
    elsif v_od.status in ('pending_hod', 'hod_approved') then
      v_locked := v_locked + 1;
    end if;
  end loop;

  if v_withdrawn = 0 and v_locked > 0 then
    raise exception 'Withdrawal blocked: % participant(s) have already been approved by AHOD or HOD.', v_locked;
  end if;

  if v_locked = 0 then
    update public.events set status = 'registration_closed' where id = p_event_id;
  end if;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_head_withdraw_submission', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('withdrawn', v_withdrawn, 'locked', v_locked),
    v_reason
  );

  return jsonb_build_object('withdrawn', v_withdrawn, 'locked', v_locked);
end;
$$;

-- ── 3. Stage-Based Intermediate Withdrawal & HOD Deadline Revocation (Req 11) ─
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

  if v_role = 'class_incharge' and public.has_role('class_incharge') then
    if v_od.status <> 'pending_mentor' then
      raise exception 'Class Incharge can only withdraw while application is Pending Mentor Approval (current: %).', v_od.status;
    end if;
    v_authorized := public.is_class_admin_for(v_od.class_id);
    v_next := 'pending_ci';
    update public.od_records
    set status = v_next, class_incharge_approved_by = null, class_incharge_approved_at = null, updated_at = now()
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
    set status = v_next, mentor_approved_by = null, mentor_approved_at = null, updated_at = now()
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
    set status = v_next, ahod_approved_by = null, ahod_approved_at = null, updated_at = now()
    where id = v_od.id;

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

grant execute on function public.withdraw_od_approval(uuid, text, text) to authenticated;

-- Update revoke_od_record_authorized:
-- 1) Before HOD final approval -> delegates to withdraw_od_approval
-- 2) After HOD final approval -> ONLY HOD (or Admin) before 00:00 IST on v_od.start_date (end of previous calendar day)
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
  v_deadline_ist timestamptz;
begin
  if char_length(v_reason) < 5 then
    raise exception 'Revocation reason must be at least 5 characters.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;

  if v_od.status = 'revoked' then
    raise exception 'This OD application has already been revoked.';
  end if;

  if v_od.status <> 'hod_approved' then
    return public.withdraw_od_approval(p_od_record_id, v_reason, v_role);
  end if;

  if public.is_admin() and v_role = 'admin' then
    v_authorized := true;
  elsif v_role = 'hod' and public.has_role('hod') then
    v_authorized := exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
        and daa.authority_role = 'hod' and daa.is_active = true
    );
    if v_authorized then
      -- Deadline: end of calendar day immediately preceding first OD date (blocked from start_date 00:00 IST onward)
      v_deadline_ist := ((v_od.start_date::timestamp) AT TIME ZONE 'Asia/Kolkata');
      if now() >= v_deadline_ist then
        raise exception 'HOD revocation locked: Revocation is allowed only until the end of % (23:59 IST) prior to the OD start date.',
          to_char((v_od.start_date - interval '1 day')::date, 'DD Mon YYYY');
      end if;
    end if;
  else
    raise exception 'Revocation blocked: Once HOD digitally signs and approves an OD, intermediate reviewers cannot revoke it. Only the authorized HOD can revoke before the OD date.';
  end if;

  if not v_authorized then
    raise exception 'Unauthorized: You do not have final revocation authority for this OD application.';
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

  update public.od_records set status = 'revoked', updated_at = now() where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(),
    (case when v_role = 'admin' then 'admin' else 'hod' end)::public.app_role,
    'hod_approved'::public.od_status, 'revoked'::public.od_status, v_reason
  );

  select * into v_student from public.students where id = v_od.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_revoked', 'Digital OD Pass Revoked',
      format('Your OD pass%s for "%s" was revoked by %s: %s',
        case when v_pass.pass_id is not null then ' (' || v_pass.pass_id || ')' else '' end,
        v_od.event_or_activity_name, upper(v_role), v_reason
      ),
      '/student/records', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), v_role, 'revoke_od_authorized', 'od_records', v_od.id,
    jsonb_build_object('status', 'hod_approved'),
    jsonb_build_object('status', 'revoked', 'pass_id', v_pass.pass_id),
    v_reason
  );

  return jsonb_build_object('od_record_id', v_od.id, 'pass_id', v_pass.pass_id, 'status', 'revoked');
end;
$$;

-- Bulk withdrawal/revocation RPC with parent/child audit logging
create or replace function public.bulk_revoke_or_withdraw_od(
  p_od_record_ids uuid[],
  p_reason text,
  p_acting_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_succeeded integer := 0;
  v_locked integer := 0;
  v_results jsonb := '[]'::jsonb;
  v_err text;
  v_batch_id uuid := gen_random_uuid();
  v_parent_audit_id uuid;
begin
  if p_od_record_ids is null or array_length(p_od_record_ids, 1) is null then
    raise exception 'Select at least one OD record.';
  end if;

  foreach v_id in array p_od_record_ids loop
    begin
      perform public.revoke_od_record_authorized(v_id, p_reason, p_acting_role);
      v_succeeded := v_succeeded + 1;
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'succeeded');
    exception when others then
      v_err := SQLERRM;
      v_locked := v_locked + 1;
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'locked', 'error', v_err);
    end;
  end loop;

  v_parent_audit_id := public.write_audit_log(
    auth.uid(), p_acting_role, 'bulk_withdraw_or_revoke', 'od_records', null,
    null,
    jsonb_build_object('batch_id', v_batch_id, 'total', array_length(p_od_record_ids, 1), 'succeeded', v_succeeded, 'locked', v_locked),
    p_reason
  );

  return jsonb_build_object(
    'total', array_length(p_od_record_ids, 1),
    'succeeded', v_succeeded,
    'locked', v_locked,
    'batch_id', v_batch_id,
    'audit_id', v_parent_audit_id,
    'results', v_results
  );
end;
$$;

grant execute on function public.bulk_revoke_or_withdraw_od(uuid[], text, text) to authenticated;

-- ── 4. IT Department Academic Data Integrity Verification RPC (Req 8) ─────────
create or replace function public.run_it_academic_data_verification()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_it_dept_id uuid;
  v_dup_reg integer;
  v_dup_staff integer;
  v_dup_roll integer;
  v_missing_class integer;
  v_missing_mentor integer;
  v_missing_ci integer;
  v_invalid_dept integer;
  v_invalid_enroll integer;
  v_missing_fac_assign integer;
  v_missing_tt_slot integer;
  v_student_conflicts integer;
  v_faculty_conflicts integer;
  v_event_missing_ahod integer;
  v_checks jsonb;
  v_counts jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  select id into v_it_dept_id from public.departments where code = 'IT' limit 1;

  select count(*) into v_dup_reg from (
    select roll_no from public.students group by roll_no having count(*) > 1
  ) t;

  select count(*) into v_dup_staff from (
    select staff_id from public.faculty group by staff_id having count(*) > 1
  ) t;

  select count(*) into v_dup_roll from (
    select class_id, roll_no from public.students where class_id is not null group by class_id, roll_no having count(*) > 1
  ) t;

  select count(*) into v_missing_class from public.students where is_active = true and class_id is null;

  select count(*) into v_missing_mentor from public.students s
  where s.is_active = true and not exists (
    select 1 from public.mentor_assignments ma where ma.student_id = s.id and ma.is_active = true
  );

  select count(*) into v_missing_ci from public.classes c
  where c.is_active = true and c.department_id = v_it_dept_id and not exists (
    select 1 from public.class_admin_assignments caa where caa.class_id = c.id and caa.is_active = true
  );

  select count(*) into v_invalid_dept from public.students where department_id is distinct from v_it_dept_id;

  select count(*) into v_invalid_enroll from public.student_subject_assignments ssa
  where ssa.is_active = true and not exists (
    select 1 from public.subject_offerings so where so.id = ssa.subject_offering_id and so.is_active = true
  );

  select count(*) into v_missing_fac_assign from public.subject_offerings so
  where so.is_active = true and not exists (
    select 1 from public.faculty_subject_assignments fsa where fsa.subject_offering_id = so.id and fsa.is_active = true
  );

  select count(*) into v_missing_tt_slot from public.class_timetable ct
  where ct.is_active = true and (ct.start_time is null or ct.end_time is null);

  -- Overlapping faculty timetable slots
  select count(*) into v_faculty_conflicts from (
    select a.id
    from public.class_timetable a
    join public.class_timetable b
      on a.id < b.id
     and a.faculty_id = b.faculty_id
     and a.day_of_week = b.day_of_week
     and a.academic_year_id = b.academic_year_id
     and a.semester_id = b.semester_id
     and a.is_active = true and b.is_active = true
     and a.start_time < b.end_time and b.start_time < a.end_time
  ) fc;

  -- Overlapping student timetable slots via enrollment + teaching group
  select count(*) into v_student_conflicts from (
    select distinct s.id, ct1.day_of_week, ct1.start_time
    from public.students s
    join public.student_subject_assignments ssa1 on ssa1.student_id = s.id and ssa1.is_active = true
    join public.subject_offerings so1 on so1.id = ssa1.subject_offering_id
    join public.class_timetable ct1 on ct1.subject_id = so1.subject_id and ct1.is_active = true
    join public.student_subject_assignments ssa2 on ssa2.student_id = s.id and ssa2.is_active = true and ssa2.id > ssa1.id
    join public.subject_offerings so2 on so2.id = ssa2.subject_offering_id
    join public.class_timetable ct2 on ct2.subject_id = so2.subject_id and ct2.is_active = true
    where ct1.day_of_week = ct2.day_of_week
      and ct1.start_time < ct2.end_time and ct2.start_time < ct1.end_time
      and (ct1.teaching_group is null or ct1.teaching_group = coalesce(ssa1.teaching_group, ct1.teaching_group))
      and (ct2.teaching_group is null or ct2.teaching_group = coalesce(ssa2.teaching_group, ct2.teaching_group))
  ) sc;

  select count(*) into v_event_missing_ahod from public.od_records
  where od_type = 'event' and status = 'pending_hod' and ahod_approved_at is null;

  v_checks := jsonb_build_array(
    jsonb_build_object('key', 'dup_reg', 'label', 'Duplicate Register Numbers', 'count', v_dup_reg, 'severity', 'critical', 'status', case when v_dup_reg = 0 then 'pass' else 'fail' end, 'suggestion', 'Merge or deactivate duplicate register numbers.'),
    jsonb_build_object('key', 'dup_staff', 'label', 'Duplicate Staff IDs', 'count', v_dup_staff, 'severity', 'critical', 'status', case when v_dup_staff = 0 then 'pass' else 'fail' end, 'suggestion', 'Ensure unique IT Staff IDs per faculty member.'),
    jsonb_build_object('key', 'dup_roll', 'label', 'Duplicate Roll Numbers in Same Class', 'count', v_dup_roll, 'severity', 'high', 'status', case when v_dup_roll = 0 then 'pass' else 'fail' end, 'suggestion', 'Verify class roll numbers.'),
    jsonb_build_object('key', 'missing_class', 'label', 'Students Missing Class Assignment', 'count', v_missing_class, 'severity', 'high', 'status', case when v_missing_class = 0 then 'pass' else 'warn' end, 'suggestion', 'Assign class & section in Student Management.'),
    jsonb_build_object('key', 'missing_mentor', 'label', 'Students Missing Mentor Assignment', 'count', v_missing_mentor, 'severity', 'medium', 'status', case when v_missing_mentor = 0 then 'pass' else 'warn' end, 'suggestion', 'Map mentees under Role & Mentor Assignments.'),
    jsonb_build_object('key', 'missing_ci', 'label', 'Classes Missing Class Incharge', 'count', v_missing_ci, 'severity', 'medium', 'status', case when v_missing_ci = 0 then 'pass' else 'warn' end, 'suggestion', 'Assign Class Incharge under Role Assignments.'),
    jsonb_build_object('key', 'invalid_dept', 'label', 'Non-IT Department Student Mappings', 'count', v_invalid_dept, 'severity', 'medium', 'status', case when v_invalid_dept = 0 then 'pass' else 'warn' end, 'suggestion', 'Verify IT department scope.'),
    jsonb_build_object('key', 'invalid_enroll', 'label', 'Invalid Subject Enrollments', 'count', v_invalid_enroll, 'severity', 'high', 'status', case when v_invalid_enroll = 0 then 'pass' else 'fail' end, 'suggestion', 'Re-link inactive subject offerings.'),
    jsonb_build_object('key', 'missing_fac_assign', 'label', 'Offerings Missing Faculty Assignment', 'count', v_missing_fac_assign, 'severity', 'high', 'status', case when v_missing_fac_assign = 0 then 'pass' else 'warn' end, 'suggestion', 'Map faculty to active subject offerings.'),
    jsonb_build_object('key', 'missing_tt_slot', 'label', 'Timetable Entries Missing Time Slots', 'count', v_missing_tt_slot, 'severity', 'high', 'status', case when v_missing_tt_slot = 0 then 'pass' else 'fail' end, 'suggestion', 'Set start and end times in Timetable Engine.'),
    jsonb_build_object('key', 'faculty_conflicts', 'label', 'Faculty Timetable Overlapping Periods', 'count', v_faculty_conflicts, 'severity', 'warn', 'status', case when v_faculty_conflicts = 0 then 'pass' else 'warn' end, 'suggestion', 'Review overlapping faculty sessions in Timetable Engine.'),
    jsonb_build_object('key', 'student_conflicts', 'label', 'Student Timetable Overlapping Sessions', 'count', v_student_conflicts, 'severity', 'warn', 'status', case when v_student_conflicts = 0 then 'pass' else 'warn' end, 'suggestion', 'Review elective/teaching-group overlaps.'),
    jsonb_build_object('key', 'event_missing_ahod', 'label', 'Event ODs Pending HOD Without AHOD Approval', 'count', v_event_missing_ahod, 'severity', 'critical', 'status', case when v_event_missing_ahod = 0 then 'pass' else 'fail' end, 'suggestion', 'All event ODs must pass AHOD review first.')
  );

  v_counts := jsonb_build_object(
    'department_id', v_it_dept_id,
    'department_code', 'IT',
    'department_name', 'Department of Information Technology',
    'unique_students', (select count(*) from public.students where department_id = v_it_dept_id),
    'active_students', (select count(*) from public.students where department_id = v_it_dept_id and is_active = true),
    'unique_faculty', (select count(*) from public.faculty where department_id = v_it_dept_id),
    'active_faculty', (select count(*) from public.faculty where department_id = v_it_dept_id and is_active = true),
    'classes', (select count(*) from public.classes where department_id = v_it_dept_id and is_active = true),
    'mentors', (select count(distinct user_id) from public.user_roles where role = 'mentor' and is_active = true),
    'class_incharges', (select count(distinct user_id) from public.user_roles where role = 'class_incharge' and is_active = true),
    'subjects', (select count(*) from public.subjects where department_id = v_it_dept_id and is_active = true),
    'subject_enrollments', (select count(*) from public.student_subject_assignments where is_active = true),
    'faculty_assignments', (select count(*) from public.faculty_subject_assignments where is_active = true),
    'timetable_entries', (select count(*) from public.class_timetable where is_active = true),
    'teaching_groups', (select count(distinct teaching_group) from public.class_timetable where is_active = true and teaching_group is not null),
    'verified_at', now()
  );

  perform public.write_audit_log(
    auth.uid(), 'admin', 'run_academic_integrity_verification', 'academic_integrity', v_it_dept_id,
    null, v_counts, 'Ran IT Department Academic Data Integrity Verification'
  );

  return jsonb_build_object('counts', v_counts, 'checks', v_checks, 'verified_at', now());
end;
$$;

grant execute on function public.run_it_academic_data_verification() to authenticated;

notify pgrst, 'reload schema';

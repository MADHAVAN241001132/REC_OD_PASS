-- Migration 0032: Mandatory Proof Review Across Stages, Separation of Duties, Bulk Approval, Event Publishing/Registration/Consolidated OD, and Admin RPCs

-- 1. Extend proof_view_logs for per-stage multi-role tracking
alter table public.proof_view_logs
  add column if not exists viewer_role text,
  add column if not exists document_version integer not null default 1;

create or replace function public.acknowledge_proof_view(
  p_od_record_id uuid,
  p_attachment_id uuid,
  p_viewer_role text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_rev integer := 1;
begin
  select revision_number into v_rev
  from public.od_attachments
  where id = p_attachment_id and od_record_id = p_od_record_id;

  insert into public.proof_view_logs (
    od_record_id, attachment_id, viewer_id, viewer_role, document_version
  ) values (
    p_od_record_id, p_attachment_id, auth.uid(),
    coalesce(nullif(trim(coalesce(p_viewer_role, '')), ''), 'reviewer'),
    coalesce(v_rev, 1)
  )
  on conflict (od_record_id, attachment_id, viewer_id) do update
  set viewed_at = now(),
      viewer_role = coalesce(excluded.viewer_role, public.proof_view_logs.viewer_role),
      document_version = excluded.document_version
  returning id into v_id;

  return v_id;
end;
$$;

-- Helper: check if current reviewer has viewed current supporting proof
create or replace function public.require_proof_reviewed(p_od_record_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_has_proof boolean;
  v_viewed boolean;
  v_require_proof boolean := true;
begin
  select coalesce((value::text)::boolean, true) into v_require_proof
  from public.system_settings where key = 'hod_require_proof_view';

  if not coalesce(v_require_proof, true) then
    return;
  end if;

  select exists (
    select 1 from public.od_attachments a
    where a.od_record_id = p_od_record_id
      and a.is_current = true
      and a.attachment_kind in ('supporting_proof', 'event_document')
  ) into v_has_proof;

  if v_has_proof then
    select exists (
      select 1 from public.proof_view_logs pvl
      join public.od_attachments a on a.id = pvl.attachment_id
      where pvl.od_record_id = p_od_record_id
        and pvl.viewer_id = auth.uid()
        and a.is_current = true
    ) into v_viewed;

    if not v_viewed then
      raise exception 'Supporting proof document must be opened and reviewed before approving or rejecting.';
    end if;
  end if;
end;
$$;

-- Helper: enforce separation of duties when enabled in system_settings
create or replace function public.check_separation_of_duties(p_od_record_id uuid, p_current_role text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_enforce boolean := false;
  v_already_acted boolean := false;
begin
  select coalesce((value::text)::boolean, false) into v_enforce
  from public.system_settings where key = 'enforce_separation_of_duties';

  if not coalesce(v_enforce, false) then
    return;
  end if;

  select exists (
    select 1 from public.od_approvals oa
    where oa.od_record_id = p_od_record_id
      and oa.actor_id = auth.uid()
      and oa.actor_role <> p_current_role
  ) into v_already_acted;

  if v_already_acted then
    raise exception 'Separation of duties is enabled: you have already approved an earlier stage of this OD application. Assign an alternate reviewer.';
  end if;
end;
$$;

-- Enforce allow_past_date_od inside submit_retrospective_od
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
  v_allow_retro boolean := true;
  v_od_id uuid;
  v_eh_user uuid;
begin
  select coalesce((value::text)::boolean, true) into v_allow_retro
  from public.system_settings where key = 'allow_past_date_od';
  if not coalesce(v_allow_retro, true) then
    raise exception 'Retrospective (past-date) OD submissions are currently disabled by institutional policy.';
  end if;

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

-- 2. Bulk Approval RPC across all 5 reviewer stages
create or replace function public.bulk_decide_od_records(
  p_od_record_ids uuid[],
  p_role text,
  p_decision text,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_results jsonb := '[]'::jsonb;
  v_err text;
begin
  if p_od_record_ids is null or array_length(p_od_record_ids, 1) is null then
    raise exception 'Select at least one OD application.';
  end if;

  foreach v_id in array p_od_record_ids
  loop
    begin
      perform public.require_proof_reviewed(v_id);
      perform public.check_separation_of_duties(v_id, p_role);

      if p_role = 'class_incharge' then
        perform public.class_incharge_decide_od(v_id, p_decision, p_remarks);
      elsif p_role = 'mentor' then
        perform public.mentor_decide_od(v_id, p_decision, p_remarks);
      elsif p_role = 'event_head' then
        perform public.event_head_verify_retrospective_od(v_id, p_decision, p_remarks);
      elsif p_role = 'ahod' then
        perform public.ahod_decide_od(v_id, p_decision, p_remarks);
      elsif p_role = 'hod' then
        if p_decision = 'approve' then
          perform public.hod_sign_and_approve_od(v_id, p_remarks);
        else
          perform public.hod_reject_od(v_id, p_remarks);
        end if;
      else
        raise exception 'Unsupported reviewer role: %', p_role;
      end if;

      v_succeeded := v_succeeded + 1;
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'succeeded');
    exception when others then
      v_err := SQLERRM;
      v_failed := v_failed + 1;
      v_results := v_results || jsonb_build_object('id', v_id, 'status', 'failed', 'error', v_err);
    end;
  end loop;

  perform public.write_audit_log(
    auth.uid(), p_role, 'bulk_' || p_decision, 'od_records', null,
    null,
    jsonb_build_object('total', array_length(p_od_record_ids, 1), 'succeeded', v_succeeded, 'failed', v_failed),
    p_remarks
  );

  return jsonb_build_object(
    'total', array_length(p_od_record_ids, 1),
    'succeeded', v_succeeded,
    'failed', v_failed,
    'results', v_results
  );
end;
$$;

-- 3. Extend Events & Event Participants for Full Publishing, Registration & Consolidated Group OD
alter table public.events
  add column if not exists category text,
  add column if not exists organizer text,
  add column if not exists registration_deadline_date date,
  add column if not exists registration_deadline_time time default '23:59'::time,
  add column if not exists max_capacity integer,
  add column if not exists eligible_departments uuid[],
  add column if not exists eligible_years integer[],
  add column if not exists poster_path text,
  add column if not exists additional_instructions text,
  add column if not exists submission_version integer not null default 1,
  add column if not exists submitted_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists revocation_reason text,
  add column if not exists hod_approved_at timestamptz,
  add column if not exists hod_approved_by uuid references public.profiles(id),
  add column if not exists rejection_reason text;

-- events.status uses public.event_status enum (extended in 0032)

alter table public.event_participants
  add column if not exists registered_at timestamptz not null default now(),
  add column if not exists registration_status text not null default 'registered'
    check (registration_status in ('registered', 'withdrawn', 'cancelled')),
  add column if not exists od_record_id uuid references public.od_records(id) on delete set null,
  add column if not exists od_pass_id uuid references public.od_passes(id) on delete set null;

-- Allow students to read published / open events
drop policy if exists "events_read_published" on public.events;
create policy "events_read_published" on public.events for select to authenticated
using (
  public.is_admin()
  or event_head_id = auth.uid()
  or public.has_role('hod')
  or status <> 'draft'
);

-- Allow students to view their own event_participants rows
drop policy if exists "event_participants_student_read" on public.event_participants;
create policy "event_participants_student_read" on public.event_participants for select to authenticated
using (
  public.is_admin()
  or student_id = public.current_student_id()
  or public.has_role('hod')
  or exists (select 1 from public.events e where e.id = event_participants.event_id and e.event_head_id = auth.uid())
);

-- Student Register for Published Event (atomic capacity & deadline check in Asia/Kolkata)
create or replace function public.student_register_for_event(p_event_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_st public.students%rowtype;
  v_now_ist timestamp := now() at time zone 'Asia/Kolkata';
  v_deadline_ts timestamp;
  v_reg_count integer;
  v_part_id uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can register for events.';
  end if;

  select * into v_st from public.students where user_id = auth.uid() and is_active = true;
  if not found then
    raise exception 'Active student profile not found.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found.';
  end if;

  if v_ev.status not in ('published', 'registration_open') then
    raise exception 'Registration is closed for this event (status: %).', v_ev.status;
  end if;

  if v_ev.registration_deadline_date is not null then
    v_deadline_ts := v_ev.registration_deadline_date + coalesce(v_ev.registration_deadline_time, '23:59'::time);
    if v_now_ist > v_deadline_ts then
      update public.events set status = 'registration_closed' where id = v_ev.id;
      raise exception 'Registration deadline has passed.';
    end if;
  end if;

  if v_ev.eligible_departments is not null and array_length(v_ev.eligible_departments, 1) > 0 then
    if not (v_st.department_id = any(v_ev.eligible_departments)) then
      raise exception 'Your department is not listed in the eligible departments for this event.';
    end if;
  end if;

  if v_ev.eligible_years is not null and array_length(v_ev.eligible_years, 1) > 0 then
    if not (v_st.year_of_study = any(v_ev.eligible_years)) then
      raise exception 'Your year of study is not eligible for this event.';
    end if;
  end if;

  if exists (
    select 1 from public.event_participants ep
    where ep.event_id = p_event_id and ep.student_id = v_st.id and ep.registration_status = 'registered'
  ) then
    raise exception 'You are already registered for this event.';
  end if;

  if v_ev.max_capacity is not null then
    select count(*) into v_reg_count
    from public.event_participants ep
    where ep.event_id = p_event_id and ep.registration_status = 'registered';
    if v_reg_count >= v_ev.max_capacity then
      raise exception 'Event registration capacity (%) has been reached.', v_ev.max_capacity;
    end if;
  end if;

  insert into public.event_participants (event_id, student_id, status, registration_status, registered_at)
  values (p_event_id, v_st.id, 'draft', 'registered', now())
  on conflict (event_id, student_id) do update
  set registration_status = 'registered',
      registered_at = now(),
      status = 'draft'
  returning id into v_part_id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'event_register', 'events', p_event_id,
    null, jsonb_build_object('student_id', v_st.id, 'participant_id', v_part_id), null
  );

  return v_part_id;
end;
$$;

create or replace function public.student_withdraw_from_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_st public.students%rowtype;
  v_now_ist timestamp := now() at time zone 'Asia/Kolkata';
  v_deadline_ts timestamp;
begin
  select * into v_st from public.students where user_id = auth.uid() and is_active = true;
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    raise exception 'Event not found.';
  end if;

  if v_ev.status not in ('published', 'registration_open') then
    raise exception 'Cannot withdraw after registration has closed or OD has been submitted.';
  end if;

  if v_ev.registration_deadline_date is not null then
    v_deadline_ts := v_ev.registration_deadline_date + coalesce(v_ev.registration_deadline_time, '23:59'::time);
    if v_now_ist > v_deadline_ts then
      raise exception 'Withdrawal deadline has passed.';
    end if;
  end if;

  update public.event_participants
  set registration_status = 'withdrawn'
  where event_id = p_event_id and student_id = v_st.id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'event_withdraw', 'events', p_event_id,
    null, jsonb_build_object('student_id', v_st.id), null
  );
end;
$$;

-- Event Head: Submit Consolidated Event OD directly to HOD (skips Class Incharge, Mentor, AHOD)
create or replace function public.event_head_submit_consolidated_od(p_event_id uuid)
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
  v_hod_user uuid;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found.';
  end if;

  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You can only submit your own events.';
  end if;

  if v_ev.status in ('pending_hod', 'hod_approved', 'passes_issued') then
    raise exception 'Event OD is already submitted or approved (status: %).', v_ev.status;
  end if;

  for v_part in
    select ep.id as part_id, s.*
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id
      and ep.registration_status = 'registered'
  loop
    v_count := v_count + 1;

    -- Create or reactivate linked OD record in pending_hod
    if exists (select 1 from public.event_participants where id = v_part.part_id and od_record_id is not null) then
      select od_record_id into v_od_id from public.event_participants where id = v_part.part_id;
      update public.od_records
      set status = 'pending_hod',
          event_or_activity_name = v_ev.event_name,
          start_date = v_ev.start_date,
          end_date = v_ev.end_date,
          start_time = v_ev.start_time,
          end_time = v_ev.end_time
      where id = v_od_id and status in ('draft', 'cancelled', 'rejected');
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
        coalesce(v_ev.description, 'Official Event Participation: ' || v_ev.event_name),
        v_ev.start_date, v_ev.end_date, v_ev.start_time, v_ev.end_time,
        'pending_hod', auth.uid(), now()
      ) returning id into v_od_id;

      update public.event_participants
      set od_record_id = v_od_id, status = 'submitted'
      where id = v_part.part_id;
    end if;
  end loop;

  if v_count = 0 then
    raise exception 'Cannot submit Event OD with 0 registered participants.';
  end if;

  update public.events
  set status = 'pending_hod',
      submitted_at = now(),
      submission_version = submission_version + case when status = 'submission_revoked' then 1 else 0 end
  where id = p_event_id;

  for v_hod_user in
    select distinct user_id from public.user_roles where role = 'hod' and is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_hod_user, 'dept_approval', 'Consolidated Event OD Awaiting HOD Approval',
      format('Event Head submitted "%s" with %s registered participant(s) for HOD signature.', v_ev.event_name, v_count),
      '/hod/pending', 'events', p_event_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_submit_consolidated_od', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('status', 'pending_hod', 'participant_count', v_count),
    null
  );

  return jsonb_build_object('event_id', p_event_id, 'participant_count', v_count, 'status', 'pending_hod');
end;
$$;

-- Event Head: Revoke Submission Before HOD Approval
create or replace function public.event_head_revoke_submission(p_event_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  if p_reason is null or char_length(trim(p_reason)) < 5 then
    raise exception 'Revocation reason (minimum 5 characters) is required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found.';
  end if;

  if v_ev.status <> 'pending_hod' then
    raise exception 'Only Pending HOD submissions can be revoked (current status: %).', v_ev.status;
  end if;

  update public.events
  set status = 'submission_revoked',
      revoked_at = now(),
      revocation_reason = trim(p_reason)
  where id = p_event_id;

  update public.od_records
  set status = 'draft'
  where event_id = p_event_id and status = 'pending_hod';

  update public.event_participants
  set status = 'draft'
  where event_id = p_event_id and registration_status = 'registered';

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_revoke_submission', 'events', p_event_id,
    jsonb_build_object('status', 'pending_hod'),
    jsonb_build_object('status', 'submission_revoked'),
    trim(p_reason)
  );
end;
$$;

-- HOD: Consolidated Event OD Sign & Approve (issues passes ONLY for registered students)
create or replace function public.hod_approve_event_consolidated_od(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ev public.events%rowtype;
  v_sig public.hod_signatures%rowtype;
  v_od record;
  v_res jsonb;
  v_approved_count integer := 0;
begin
  if not public.has_role('hod') then
    raise exception 'HOD authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found.';
  end if;

  if v_ev.status <> 'pending_hod' then
    raise exception 'Event must be in Pending HOD Approval status (current: %).', v_ev.status;
  end if;

  if p_decision = 'reject' then
    if p_remarks is null or char_length(trim(p_remarks)) < 5 then
      raise exception 'Rejection reason is required.';
    end if;

    update public.events
    set status = 'rejected',
        rejection_reason = trim(p_remarks)
    where id = p_event_id;

    update public.od_records
    set status = 'rejected',
        rejection_reason = trim(p_remarks),
        rejected_by = auth.uid(),
        rejected_role = 'hod',
        rejected_at = now()
    where event_id = p_event_id and status = 'pending_hod';

    return jsonb_build_object('event_id', p_event_id, 'status', 'rejected');
  end if;

  select * into v_sig
  from public.hod_signatures
  where hod_user_id = auth.uid() and is_active = true
  order by version_number desc
  limit 1;

  if not found then
    raise exception 'Please configure your HOD Digital Signature first.';
  end if;

  for v_od in
    select o.id as od_id, ep.id as part_id
    from public.event_participants ep
    join public.od_records o on o.id = ep.od_record_id
    where ep.event_id = p_event_id
      and ep.registration_status = 'registered'
      and o.status = 'pending_hod'
  loop
    v_res := public.hod_sign_and_approve_od(v_od.od_id, coalesce(p_remarks, 'Consolidated Event OD signed by HOD'));
    update public.event_participants
    set status = 'hod_approved',
        od_pass_id = (v_res->>'pass_uuid')::uuid
    where id = v_od.part_id;
    v_approved_count := v_approved_count + 1;
  end loop;

  update public.events
  set status = 'passes_issued',
      hod_approved_at = now(),
      hod_approved_by = auth.uid()
  where id = p_event_id;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_approve_event_consolidated', 'events', p_event_id,
    jsonb_build_object('status', 'pending_hod'),
    jsonb_build_object('status', 'passes_issued', 'passes_issued', v_approved_count),
    p_remarks
  );

  return jsonb_build_object('event_id', p_event_id, 'status', 'passes_issued', 'passes_issued', v_approved_count);
end;
$$;

-- 4. Single User Create RPC fallback for UserManagementPage
create or replace function public.admin_create_user_rpc(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_role public.app_role := (p_payload->>'role')::public.app_role;
  v_full_name text := trim(coalesce(p_payload->>'full_name', ''));
  v_roll_no text := upper(trim(coalesce(p_payload->>'roll_no', '')));
  v_staff_id text := upper(trim(coalesce(p_payload->>'staff_id', '')));
  v_email text := lower(trim(coalesce(p_payload->>'email', '')));
  v_phone text := nullif(trim(coalesce(p_payload->>'phone_number', '')), '');
  v_dept_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_ay_id uuid := nullif(p_payload->>'academic_year_id', '')::uuid;
  v_sem_id uuid := nullif(p_payload->>'semester_id', '')::uuid;
  v_class_id uuid := nullif(p_payload->>'class_id', '')::uuid;
  v_year integer := coalesce(nullif(p_payload->>'year_of_study', '')::integer, 1);
  v_section text := upper(trim(coalesce(p_payload->>'section', 'A')));
  v_temp_pw text := coalesce(nullif(trim(coalesce(p_payload->>'password', '')), ''), 'Rec@2026');
  v_prov jsonb;
  v_uid uuid;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  if v_email = '' and v_roll_no <> '' then
    v_email := lower(v_roll_no) || '@rajalakshmi.edu.in';
  end if;

  v_prov := public.provision_auth_user_internal(v_email, v_full_name, v_role, v_phone, v_dept_id, v_class_id, v_temp_pw);
  v_uid := (v_prov->>'user_id')::uuid;

  if v_role = 'student' and v_roll_no <> '' then
    insert into public.login_identifiers (user_id, identifier_type, identifier_value)
    values (v_uid, 'roll_no', v_roll_no)
    on conflict do nothing;

    if v_ay_id is null then select id into v_ay_id from public.academic_years where is_current = true limit 1; end if;
    if v_sem_id is null then select id into v_sem_id from public.semesters where is_current = true limit 1; end if;

    insert into public.students (
      user_id, roll_no, full_name, email, department_id, academic_year_id, semester_id, year_of_study, section, class_id, is_active
    ) values (
      v_uid, v_roll_no, v_full_name, v_email, v_dept_id, v_ay_id, v_sem_id, v_year, v_section, v_class_id, true
    ) on conflict (roll_no) do nothing;
  elsif v_staff_id <> '' then
    insert into public.login_identifiers (user_id, identifier_type, identifier_value)
    values (v_uid, 'staff_id', v_staff_id)
    on conflict do nothing;

    if v_dept_id is not null then
      insert into public.faculty (user_id, staff_id, full_name, email, department_id, is_active)
      values (v_uid, v_staff_id, v_full_name, v_email, v_dept_id, true)
      on conflict (staff_id) do nothing;
    end if;
  end if;

  return jsonb_build_object('user_id', v_uid, 'email', v_email, 'temporary_password', v_temp_pw);
end;
$$;

revoke all on function public.bulk_decide_od_records(uuid[], text, text, text) from public;
grant execute on function public.bulk_decide_od_records(uuid[], text, text, text) to authenticated;

revoke all on function public.student_register_for_event(uuid) from public;
grant execute on function public.student_register_for_event(uuid) to authenticated;

revoke all on function public.student_withdraw_from_event(uuid) from public;
grant execute on function public.student_withdraw_from_event(uuid) to authenticated;

revoke all on function public.event_head_submit_consolidated_od(uuid) from public;
grant execute on function public.event_head_submit_consolidated_od(uuid) to authenticated;

revoke all on function public.event_head_revoke_submission(uuid, text) from public;
grant execute on function public.event_head_revoke_submission(uuid, text) to authenticated;

revoke all on function public.hod_approve_event_consolidated_od(uuid, text, text) from public;
grant execute on function public.hod_approve_event_consolidated_od(uuid, text, text) to authenticated;

revoke all on function public.admin_create_user_rpc(jsonb) from public;
grant execute on function public.admin_create_user_rpc(jsonb) to authenticated;

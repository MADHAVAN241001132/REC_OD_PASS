-- Migration 0069:
-- 1) Priority 1: Event Student Joining Details columns + updated student_register_for_event + event_head_update_event
-- 2) Priority 2: Strict Event OD workflow enforcement (exclude CI & Mentor, separate Event Head & AHOD withdrawal RPCs)

-- ── 1. Extend events table for Step 2 Student Joining Details ─────────────────
alter table public.events
  add column if not exists registration_mode text not null default 'both'
    check (registration_mode in ('self_only', 'assigned_only', 'both')),
  add column if not exists eligible_semesters integer[],
  add column if not exists eligible_sections text[],
  add column if not exists registration_open_date date,
  add column if not exists registration_open_time time default '08:00'::time;

-- Update student_register_for_event to enforce registration_mode, open window, semesters & sections
create or replace function public.student_register_for_event(p_event_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_st public.students%rowtype;
  v_sem_num integer;
  v_now_ist timestamp := now() at time zone 'Asia/Kolkata';
  v_open_ts timestamp;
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

  if v_ev.registration_mode = 'assigned_only' then
    raise exception 'This event accepts Event Head-assigned participants only.';
  end if;

  if v_ev.registration_open_date is not null then
    v_open_ts := v_ev.registration_open_date + coalesce(v_ev.registration_open_time, '00:00'::time);
    if v_now_ist < v_open_ts then
      raise exception 'Registration has not opened yet.';
    end if;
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

  if v_ev.eligible_semesters is not null and array_length(v_ev.eligible_semesters, 1) > 0 then
    select semester_number into v_sem_num from public.semesters where id = v_st.semester_id;
    if v_sem_num is null or not (v_sem_num = any(v_ev.eligible_semesters)) then
      raise exception 'Your current semester is not eligible for this event.';
    end if;
  end if;

  if v_ev.eligible_sections is not null and array_length(v_ev.eligible_sections, 1) > 0 then
    if v_st.section is null or not (upper(v_st.section) = any(v_ev.eligible_sections)) then
      raise exception 'Your section is not eligible for this event.';
    end if;
  end if;

  if exists (
    select 1 from public.event_participants ep
    where ep.event_id = p_event_id and ep.student_id = v_st.id and ep.registration_status = 'registered'
  ) then
    raise exception 'You are already registered for this event.';
  end if;

  -- Check conflicting active event registration during overlapping date/time
  if exists (
    select 1 from public.event_participants ep
    join public.events oe on oe.id = ep.event_id
    where ep.student_id = v_st.id
      and ep.registration_status = 'registered'
      and oe.id <> p_event_id
      and oe.status <> 'cancelled'
      and oe.start_date <= v_ev.end_date and v_ev.start_date <= oe.end_date
      and oe.start_time < v_ev.end_time and v_ev.start_time < oe.end_time
  ) then
    raise exception 'Schedule conflict: You are already registered for another overlapping event.';
  end if;

  if v_ev.max_capacity is not null then
    select count(*) into v_reg_count
    from public.event_participants
    where event_id = p_event_id and registration_status = 'registered';
    if v_reg_count >= v_ev.max_capacity then
      raise exception 'Event capacity (%) has been reached.', v_ev.max_capacity;
    end if;
  end if;

  insert into public.event_participants (
    event_id, student_id, registration_source, registration_status, status, registered_at
  ) values (
    p_event_id, v_st.id, 'student_self', 'registered', 'registered', now()
  )
  on conflict (event_id, student_id) do update
    set registration_status = 'registered',
        registration_source = 'student_self',
        status = 'registered',
        registered_at = now(),
        withdrawn_at = null,
        withdrawn_by = null,
        cancelled_at = null,
        cancelled_by = null
  returning id into v_part_id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'student_register_for_event', 'events', p_event_id,
    null, jsonb_build_object('student_id', v_st.id, 'participant_id', v_part_id), null
  );

  return v_part_id;
end;
$$;

-- Update event_head_update_event to persist Step 2 fields safely
create or replace function public.event_head_update_event(
  p_event_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_approved_count integer := 0;
  v_name text := trim(coalesce(p_payload->>'event_name', ''));
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You can only edit your own events.';
  end if;
  if char_length(v_name) < 3 then
    raise exception 'Event name must be at least 3 characters.';
  end if;

  select count(*) into v_approved_count
  from public.od_records
  where event_id = p_event_id and status = 'hod_approved';

  if v_approved_count > 0 and (
    (p_payload->>'start_date')::date is distinct from v_ev.start_date
    or (p_payload->>'end_date')::date is distinct from v_ev.end_date
    or (p_payload->>'start_time')::time is distinct from v_ev.start_time
    or (p_payload->>'end_time')::time is distinct from v_ev.end_time
  ) then
    raise exception 'Cannot modify event schedule dates/times because % participant(s) already have finalized HOD-approved OD passes.', v_approved_count;
  end if;

  update public.events
  set event_name = v_name,
      category = nullif(trim(coalesce(p_payload->>'category', '')), ''),
      event_type = coalesce(nullif(trim(coalesce(p_payload->>'category', '')), ''), v_ev.event_type),
      club_name = nullif(trim(coalesce(p_payload->>'club_name', '')), ''),
      organizer = nullif(trim(coalesce(p_payload->>'organizer', '')), ''),
      description = nullif(trim(coalesce(p_payload->>'description', '')), ''),
      venue = nullif(trim(coalesce(p_payload->>'venue', '')), ''),
      start_date = coalesce((p_payload->>'start_date')::date, v_ev.start_date),
      end_date = coalesce((p_payload->>'end_date')::date, v_ev.end_date),
      start_time = coalesce((p_payload->>'start_time')::time, v_ev.start_time),
      end_time = coalesce((p_payload->>'end_time')::time, v_ev.end_time),
      registration_mode = coalesce(nullif(p_payload->>'registration_mode', ''), v_ev.registration_mode),
      registration_open_date = (p_payload->>'registration_open_date')::date,
      registration_open_time = coalesce((p_payload->>'registration_open_time')::time, v_ev.registration_open_time),
      registration_deadline_date = (p_payload->>'registration_deadline_date')::date,
      registration_deadline_time = coalesce((p_payload->>'registration_deadline_time')::time, v_ev.registration_deadline_time),
      max_capacity = nullif(p_payload->>'max_capacity', '')::integer,
      eligible_years = case when p_payload ? 'eligible_years' then array(select jsonb_array_elements_text(p_payload->'eligible_years')::integer) else v_ev.eligible_years end,
      eligible_semesters = case when p_payload ? 'eligible_semesters' then array(select jsonb_array_elements_text(p_payload->'eligible_semesters')::integer) else v_ev.eligible_semesters end,
      eligible_sections = case when p_payload ? 'eligible_sections' then array(select upper(jsonb_array_elements_text(p_payload->'eligible_sections'))) else v_ev.eligible_sections end,
      additional_instructions = nullif(trim(coalesce(p_payload->>'additional_instructions', '')), ''),
      supporting_doc_path = case when p_payload ? 'supporting_doc_path' then nullif(p_payload->>'supporting_doc_path', '') else v_ev.supporting_doc_path end,
      poster_path = case when p_payload ? 'poster_path' then nullif(p_payload->>'poster_path', '') else v_ev.poster_path end,
      status = case
        when (p_payload->>'publish_now')::boolean = true and v_ev.status = 'draft' then 'registration_open'::public.event_status
        else v_ev.status
      end,
      updated_at = now()
  where id = p_event_id;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_head_update_event', 'events', p_event_id,
    jsonb_build_object('event_name', v_ev.event_name, 'start_date', v_ev.start_date, 'end_date', v_ev.end_date),
    p_payload,
    null
  );

  return jsonb_build_object('event_id', p_event_id, 'updated', true);
end;
$$;

-- ── 2. Strict Event OD Exclusion from CI & Mentor + Participant-Level Withdraw ─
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

  -- Priority 2: CI and Mentor are strictly excluded from Event Head-created Event ODs
  if v_od.od_type = 'event' and v_role in ('class_incharge', 'mentor') then
    raise exception 'Class Incharge and Mentor cannot withdraw or modify Event Head-created Event ODs.';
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

    if v_od.od_type = 'event' and v_od.event_id is not null then
      update public.event_participants
      set status = 'registered', od_record_id = null
      where od_record_id = v_od.id;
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

-- Trigger safety: prevent any CI or Mentor approval row on od_type = 'event'
create or replace function public.guard_event_od_from_ci_mentor()
returns trigger
language plpgsql
as $$
declare
  v_type text;
begin
  select od_type::text into v_type from public.od_records where id = new.od_record_id;
  if v_type = 'event' and new.actor_role::text in ('class_incharge', 'mentor') then
    raise exception 'Class Incharge and Mentor cannot act on Event Head-created Event ODs.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_event_od_ci_mentor on public.od_approvals;
create trigger trg_guard_event_od_ci_mentor
before insert on public.od_approvals
for each row execute function public.guard_event_od_from_ci_mentor();

notify pgrst, 'reload schema';

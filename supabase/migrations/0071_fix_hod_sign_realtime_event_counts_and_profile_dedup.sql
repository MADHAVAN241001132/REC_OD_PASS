-- Migration 0071:
-- 1) P1 & P2: Fix hod_sign_and_approve_od (use actual od_passes & hod_signatures columns, workflow-specific
--    precondition checks, generate_pass_code, generate_faculty_od_notifications) & enrich hod_bulk_decide_event_ods.
-- 2) P5: Add secure SECURITY DEFINER get_student_events_with_counts() RPC for accurate capacity/slot counts.
-- 3) P6: Fix get_student_academic_profile_details() to group Event Heads by unique faculty user_id with deduplicated events.
-- 4) P4: Enable Supabase Realtime publication across all required domain tables idempotently.

-- ── 1. Fix hod_sign_and_approve_od (P1 & P2 root cause) ───────────────────────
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
  v_pass_code text;
  v_token text;
  v_ref text;
  v_hash text;
  v_pass_uuid uuid;
  v_log_id uuid;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_hod_profile public.profiles%rowtype;
  v_ist_year integer := extract(year from (now() at time zone 'Asia/Kolkata'))::integer;
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'Your current role is not authorized to approve this request.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then
    raise exception 'OD application not found.';
  end if;

  if not public.is_dept_authority_for(v_od.department_id) and not public.is_admin() then
    raise exception 'Your current role is not authorized to approve this request.';
  end if;

  if v_od.status = 'hod_approved' then
    raise exception 'This application has already been processed.';
  end if;

  if v_od.status not in ('pending_hod', 'department_approved') then
    raise exception 'This application is not pending HOD approval (current status: %).', v_od.status;
  end if;

  -- Workflow-specific previous stage validation (1.3)
  if v_od.od_type = 'event' then
    if v_od.ahod_approved_at is null then
      raise exception 'Previous authority approval is no longer valid: Mandatory AHOD approval is required.';
    end if;
  elsif v_od.application_category = 'retrospective' then
    if v_od.event_head_verified_at is null or v_od.ahod_approved_at is null then
      raise exception 'Previous authority approval is no longer valid: Event Head verification and AHOD approval are required.';
    end if;
  else
    if v_od.class_incharge_approved_at is null or v_od.mentor_approved_at is null or v_od.ahod_approved_at is null then
      raise exception 'Previous authority approval is no longer valid: CI, Mentor, and AHOD approvals are required.';
    end if;
  end if;

  perform public.require_proof_reviewed(p_od_record_id);
  perform public.check_separation_of_duties(p_od_record_id, 'hod');

  select * into v_sig
  from public.hod_signatures
  where hod_user_id = auth.uid() and is_active = true
  order by version_number desc, created_at desc
  limit 1;

  if not found then
    raise exception 'HOD digital signature is unavailable. Configure your signature under Digital Signature first.';
  end if;

  select * into v_student from public.students where id = v_od.student_id;
  select * into v_dept from public.departments where id = v_od.department_id;
  select * into v_hod_profile from public.profiles where id = auth.uid();

  -- Idempotency: reuse non-revoked pass if one already exists for this OD record
  select * into v_existing_pass
  from public.od_passes
  where od_record_id = v_od.id and is_revoked = false
  order by created_at desc
  limit 1;

  if found then
    v_pass_uuid := v_existing_pass.id;
    v_pass_code := v_existing_pass.pass_id;
    v_token := v_existing_pass.verification_token;
    v_ref := coalesce(v_existing_pass.approval_reference, v_od.approval_reference, 'REC-SIGN-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD'));
    v_hash := coalesce(v_existing_pass.integrity_hash, v_od.integrity_hash);
  else
    v_pass_code := public.generate_pass_code(coalesce(v_dept.code, 'IT'), v_ist_year);
    v_token := encode(extensions.gen_random_bytes(24), 'hex');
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

    insert into public.od_passes (
      pass_id, verification_token, od_record_id, student_id, department_id, academic_year_id,
      od_type, application_category, event_or_activity_name, reason,
      start_date, end_date, start_time, end_time,
      hod_id, hod_name, hod_letter_path,
      hod_signature_id, hod_signature_version, hod_designation,
      approval_reference, integrity_hash
    ) values (
      v_pass_code, v_token,
      v_od.id, v_od.student_id, v_od.department_id, v_od.academic_year_id,
      v_od.od_type, v_od.application_category, v_od.event_or_activity_name, v_od.reason,
      v_od.start_date, v_od.end_date, v_od.start_time, v_od.end_time,
      auth.uid(), coalesce(v_hod_profile.full_name, 'Head of Department'),
      'digital-signature:' || v_sig.storage_path,
      v_sig.id, v_sig.version_number, coalesce(v_sig.designation, 'Head of Department'),
      v_ref, v_hash
    ) returning id into v_pass_uuid;
  end if;

  update public.od_records
  set status = 'hod_approved',
      hod_id = auth.uid(),
      hod_approved_at = now(),
      hod_signature_id = v_sig.id,
      hod_signature_version = v_sig.version_number,
      hod_designation = coalesce(v_sig.designation, 'Head of Department'),
      approval_reference = v_ref,
      integrity_hash = v_hash,
      updated_at = now()
  where id = v_od.id;

  insert into public.od_approvals (
    od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
  ) values (
    v_od.id, v_od.current_revision, auth.uid(), 'hod',
    v_od.status, 'hod_approved'::public.od_status,
    coalesce(nullif(trim(coalesce(p_remarks, '')), ''), 'Digitally signed by HOD (' || v_ref || ')')
  );

  if v_od.event_id is not null then
    update public.event_participants
    set od_pass_id = v_pass_uuid, status = 'approved'
    where event_id = v_od.event_id and student_id = v_od.student_id;

    if not exists (
      select 1 from public.od_records o
      where o.event_id = v_od.event_id and o.status in ('pending_ahod', 'pending_hod')
    ) then
      update public.events
      set status = 'hod_approved', hod_approved_at = now(), hod_approved_by = auth.uid()
      where id = v_od.event_id;
    end if;
  end if;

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
    'notification_log_id', v_log_id,
    'status', 'hod_approved'
  );
end;
$$;

-- ── 2. Enrich hod_bulk_decide_event_ods with per-participant pass & error details ─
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
  v_passes_issued jsonb := '[]'::jsonb;
  v_sig public.hod_signatures%rowtype;
  v_batch_id uuid := gen_random_uuid();
  v_target_status text;
  v_requested_count integer := coalesce(array_length(p_od_record_ids, 1), 0);
  v_seen_count integer := 0;
  v_sign_res jsonb;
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
    order by version_number desc, created_at desc limit 1;
    if not found then
      raise exception 'HOD digital signature is unavailable. Configure your signature under Digital Signature first.';
    end if;
  end if;

  v_target_status := case when v_decision = 'revoke' then 'hod_approved' else 'pending_hod' end;

  for v_od in
    select o.*, s.full_name as student_name, s.roll_no as student_roll_no
    from public.od_records o
    join public.students s on s.id = o.student_id
    where o.event_id = p_event_id
      and o.od_type = 'event'
      and o.status::text = v_target_status
      and (v_decision = 'revoke' or o.ahod_approved_at is not null)
      and (p_od_record_ids is null or o.id = any(p_od_record_ids))
    order by s.roll_no asc
    for update of o
  loop
    v_seen_count := v_seen_count + 1;
    begin
      if v_decision = 'approve' then
        v_sign_res := public.hod_sign_and_approve_od(
          v_od.id,
          coalesce(nullif(v_remarks, ''), 'Approved & Digitally Signed by HOD (Event Batch)')
        );
        v_passes_issued := v_passes_issued || jsonb_build_object(
          'od_record_id', v_od.id,
          'student_name', v_od.student_name,
          'roll_no', v_od.student_roll_no,
          'pass_id', v_sign_res->>'pass_id'
        );
      elsif v_decision = 'reject' then
        perform public.hod_reject_od(v_od.id, v_remarks);
      else
        perform public.revoke_od_record_authorized(v_od.id, v_remarks, 'hod');
      end if;
      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
      v_failure_reasons := v_failure_reasons || jsonb_build_object(
        'od_record_id', v_od.id,
        'id', v_od.id,
        'student_name', v_od.student_name,
        'roll_no', v_od.student_roll_no,
        'reason', SQLERRM
      );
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
    'total_selected', greatest(v_requested_count, v_seen_count),
    'succeeded', v_succeeded,
    'skipped', v_skipped,
    'failed', v_failed,
    'passes_issued', v_passes_issued,
    'failure_reasons', v_failure_reasons,
    'batch_id', v_batch_id
  );
end;
$$;

-- ── 3. P5: Secure Student Event Aggregate Counts RPC ──────────────────────────
create or replace function public.get_student_events_with_counts()
returns table (
  id uuid,
  event_name text,
  event_type text,
  category text,
  club_name text,
  organizer text,
  description text,
  venue text,
  start_date date,
  end_date date,
  start_time time,
  end_time time,
  registration_mode text,
  registration_open_date date,
  registration_open_time time,
  registration_deadline_date date,
  registration_deadline_time time,
  max_capacity integer,
  eligible_years integer[],
  eligible_semesters integer[],
  eligible_sections text[],
  additional_instructions text,
  poster_path text,
  status public.event_status,
  created_at timestamptz,
  event_head_name text,
  active_registered_count integer,
  other_registered_count integer,
  remaining_slots integer,
  my_registration_status text,
  my_registration_source text,
  my_participant_status text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_student_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select s.id into v_student_id
  from public.students s
  where s.user_id = auth.uid()
  limit 1;

  return query
  select
    e.id,
    e.event_name,
    e.event_type,
    e.category,
    e.club_name,
    e.organizer,
    e.description,
    e.venue,
    e.start_date,
    e.end_date,
    e.start_time,
    e.end_time,
    e.registration_mode,
    e.registration_open_date,
    e.registration_open_time,
    e.registration_deadline_date,
    e.registration_deadline_time,
    e.max_capacity,
    e.eligible_years,
    e.eligible_semesters,
    e.eligible_sections,
    e.additional_instructions,
    e.poster_path,
    e.status,
    e.created_at,
    coalesce(p.full_name, 'Event Head') as event_head_name,
    coalesce(agg.active_cnt, 0)::integer as active_registered_count,
    greatest(
      0,
      coalesce(agg.active_cnt, 0) - case when mine.registration_status = 'registered' then 1 else 0 end
    )::integer as other_registered_count,
    case
      when e.max_capacity is not null then greatest(0, e.max_capacity - coalesce(agg.active_cnt, 0))::integer
      else null::integer
    end as remaining_slots,
    mine.registration_status as my_registration_status,
    mine.registration_source as my_registration_source,
    mine.status as my_participant_status
  from public.events e
  left join public.profiles p on p.id = e.event_head_id
  left join lateral (
    select count(distinct ep.student_id) as active_cnt
    from public.event_participants ep
    where ep.event_id = e.id
      and ep.registration_status = 'registered'
  ) agg on true
  left join lateral (
    select ep.registration_status, ep.registration_source, ep.status
    from public.event_participants ep
    where ep.event_id = e.id
      and ep.student_id = v_student_id
    order by ep.registered_at desc nulls last
    limit 1
  ) mine on v_student_id is not null
  where e.status <> 'draft'
  order by e.start_date asc;
end;
$$;

grant execute on function public.get_student_events_with_counts() to authenticated;

-- ── 4. P6: Deduplicate Event Heads in get_student_academic_profile_details ────
create or replace function public.get_student_academic_profile_details(p_student_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_dept_name text;
  v_ay_label text;
  v_class_name text;
  v_class_sem_id uuid;
  v_sem_id uuid;
  v_sem_label text;
  v_sem_num integer;
  v_ci jsonb;
  v_mentor jsonb;
  v_ahod jsonb;
  v_hod jsonb;
  v_event_heads jsonb;
  v_subjects jsonb;
begin
  if p_student_id is null then
    select * into v_student from public.students where user_id = auth.uid() limit 1;
  else
    select * into v_student from public.students where id = p_student_id limit 1;
  end if;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  if v_student.user_id <> auth.uid()
     and not public.is_admin()
     and not public.is_dept_authority_for(v_student.department_id)
     and not public.is_class_admin_for(v_student.class_id)
     and not exists (
       select 1 from public.mentor_assignments ma
       where ma.student_id = v_student.id and ma.mentor_user_id = auth.uid() and ma.is_active = true
     ) then
    return jsonb_build_object('found', false);
  end if;

  select name into v_dept_name from public.departments where id = v_student.department_id;
  select label into v_ay_label from public.academic_years where id = v_student.academic_year_id;
  select display_name, semester_id into v_class_name, v_class_sem_id from public.classes where id = v_student.class_id;

  v_sem_id := coalesce(
    v_student.semester_id,
    v_class_sem_id,
    (select ssa.semester_id from public.student_subject_assignments ssa where ssa.student_id = v_student.id and ssa.is_active = true limit 1)
  );
  select label, semester_number into v_sem_label, v_sem_num from public.semesters where id = v_sem_id;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Class Incharge'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_ci
  from public.class_admin_assignments caa
  join public.profiles p on p.id = caa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where caa.class_id = v_student.class_id and caa.is_active = true
  order by caa.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Mentor'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_mentor
  from public.mentor_assignments ma
  join public.profiles p on p.id = ma.mentor_user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where ma.student_id = v_student.id and ma.is_active = true
  order by ma.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Assistant HOD'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_ahod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role in ('ahod', 'department_head')
    and daa.is_active = true
  order by daa.created_at desc limit 1;

  select jsonb_build_object(
    'name', coalesce(f.full_name, p.full_name),
    'designation', coalesce(f.designation, 'Head of Department'),
    'department', coalesce(d.name, v_dept_name),
    'email', p.email,
    'avatar_url', p.avatar_url
  ) into v_hod
  from public.department_authority_assignments daa
  join public.profiles p on p.id = daa.user_id
  left join public.faculty f on f.user_id = p.id
  left join public.departments d on d.id = f.department_id
  where daa.department_id = v_student.department_id
    and daa.authority_role = 'hod'
    and daa.is_active = true
  order by daa.created_at desc limit 1;

  -- P6: Group Event Heads strictly by unique faculty/user ID with deduplicated associated events
  with assoc_events as (
    select distinct e.id as event_id, e.event_name, e.event_head_id, e.start_date
    from public.events e
    where e.status <> 'draft'
      and e.event_head_id is not null
      and (
        exists (
          select 1 from public.event_participants ep
          where ep.event_id = e.id and ep.student_id = v_student.id and ep.registration_status = 'registered'
        )
        or exists (
          select 1 from public.od_records o
          where o.event_id = e.id and o.student_id = v_student.id and o.status <> 'cancelled'
        )
      )
  )
  select coalesce(jsonb_agg(eh_card), '[]'::jsonb) into v_event_heads
  from (
    select jsonb_build_object(
      'user_id', p.id,
      'staff_id', f.staff_id,
      'name', coalesce(f.full_name, p.full_name),
      'designation', coalesce(f.designation, 'Event Head'),
      'department', coalesce(d.name, v_dept_name),
      'email', p.email,
      'avatar_url', p.avatar_url,
      'event_name', string_agg(ae.event_name, ', ' order by ae.start_date desc, ae.event_name),
      'events', jsonb_agg(
        jsonb_build_object('id', ae.event_id, 'event_name', ae.event_name)
        order by ae.start_date desc, ae.event_name
      )
    ) as eh_card
    from assoc_events ae
    join public.profiles p on p.id = ae.event_head_id and p.is_active = true
    left join public.faculty f on f.user_id = p.id
    left join public.departments d on d.id = f.department_id
    group by p.id, f.staff_id, f.full_name, p.full_name, f.designation, d.name, p.email, p.avatar_url
    order by coalesce(f.full_name, p.full_name) asc
  ) grouped_eh;

  select coalesce(jsonb_agg(row_obj), '[]'::jsonb) into v_subjects
  from (
    select distinct on (sub.subject_code, fac.staff_id)
      jsonb_build_object(
        'code', sub.subject_code,
        'name', sub.subject_name,
        'facultyName', fac.full_name,
        'staffId', fac.staff_id,
        'designation', coalesce(fac.designation, 'Faculty'),
        'facultyEmail', coalesce(p.email, fac.email),
        'teachingGroup', coalesce(ssa.teaching_group, 'Common')
      ) as row_obj
    from public.student_subject_assignments ssa
    join public.subjects sub on sub.id = ssa.subject_id
    join public.faculty fac on fac.id = ssa.faculty_id
    left join public.profiles p on p.id = fac.user_id
    where ssa.student_id = v_student.id and ssa.is_active = true
    order by sub.subject_code, fac.staff_id
  ) subq;

  return jsonb_build_object(
    'found', true,
    'student', jsonb_build_object(
      'id', v_student.id,
      'full_name', v_student.full_name,
      'roll_no', v_student.roll_no,
      'register_no', coalesce(nullif(v_student.register_no, ''), v_student.roll_no),
      'year_of_study', v_student.year_of_study,
      'section', v_student.section,
      'department_name', v_dept_name,
      'academic_year', v_ay_label,
      'class_name', v_class_name,
      'semester_number', v_sem_num,
      'semester_label', v_sem_label
    ),
    'authorities', jsonb_build_object(
      'ci', coalesce(v_ci->>'name', 'Unassigned'),
      'mentor', coalesce(v_mentor->>'name', 'Unassigned'),
      'ahod', coalesce(v_ahod->>'name', 'Unassigned'),
      'hod', coalesce(v_hod->>'name', 'Unassigned'),
      'ciDetails', v_ci,
      'mentorDetails', v_mentor,
      'ahodDetails', v_ahod,
      'hodDetails', v_hod,
      'eventHeads', v_event_heads
    ),
    'subjectFaculty', v_subjects
  );
end;
$$;

-- ── 5. P4: Idempotent Supabase Realtime Publication Setup ─────────────────────
do $$
declare
  tbl text;
  tables_to_add text[] := array[
    'profiles', 'students', 'faculty', 'user_roles',
    'class_admin_assignments', 'mentor_assignments',
    'departments', 'academic_years', 'semesters', 'classes',
    'faculty_subject_assignments', 'student_subject_assignments', 'class_timetable',
    'od_records', 'od_approvals', 'od_passes', 'pass_revocations',
    'events', 'event_participants',
    'notifications', 'faculty_od_notifications',
    'support_tickets', 'support_ticket_messages', 'system_settings'
  ];
begin
  foreach tbl in array tables_to_add loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = tbl)
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
       ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';

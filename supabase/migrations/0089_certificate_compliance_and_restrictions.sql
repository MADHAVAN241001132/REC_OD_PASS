-- Migration 0089:
-- Q2: Mandatory Post-Event Certificate Compliance, OD Eligibility Restrictions,
--     Event Head Verification/Rejection (7-Day Penalty), Admin Control Centre & Policies

-- 1. Extend event_certificate_submissions for Q2 statuses, penalty & exemption tracking
alter table public.event_certificate_submissions
  drop constraint if exists event_certificate_submissions_status_check;

alter table public.event_certificate_submissions
  add constraint event_certificate_submissions_status_check
  check (status in (
    'awaiting_upload',
    'pending_upload',
    'pending_verification',
    'submitted',
    'verified',
    'rejected',
    'resubmission_required',
    'exempted_by_admin'
  ));

alter table public.event_certificate_submissions
  add column if not exists rejection_reason text,
  add column if not exists rejected_at timestamptz,
  add column if not exists penalty_until timestamptz,
  add column if not exists exemption_reason text,
  add column if not exists exempted_by uuid references public.profiles(id) on delete set null,
  add column if not exists exempted_at timestamptz,
  add column if not exists due_date date,
  add column if not exists is_mandatory boolean not null default true;

-- Normalize legacy status labels cleanly while keeping backward compatibility
update public.event_certificate_submissions
set status = 'awaiting_upload'
where status = 'pending_upload';

update public.event_certificate_submissions
set status = 'pending_verification'
where status = 'submitted';

alter table public.event_certificate_submissions
  alter column status set default 'awaiting_upload';

-- 2. Student OD Restrictions table (penalties, missing certificates, admin manual restrictions)
create table if not exists public.student_od_restrictions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  submission_id uuid references public.event_certificate_submissions(id) on delete set null,
  restriction_type text not null check (restriction_type in ('missing_certificate', 'rejection_penalty', 'admin_manual')),
  reason text not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_active boolean not null default true,
  cleared_by uuid references public.profiles(id) on delete set null,
  cleared_at timestamptz,
  clear_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sor_student_active on public.student_od_restrictions(student_id, is_active);
create index if not exists idx_sor_submission on public.student_od_restrictions(submission_id);

alter table public.student_od_restrictions enable row level security;

drop policy if exists sor_student_select on public.student_od_restrictions;
create policy sor_student_select on public.student_od_restrictions
  for select to authenticated
  using (
    exists (
      select 1 from public.students s
      where s.id = student_od_restrictions.student_id and s.user_id = auth.uid()
    )
  );

drop policy if exists sor_staff_admin_select on public.student_od_restrictions;
create policy sor_staff_admin_select on public.student_od_restrictions
  for select to authenticated
  using (
    public.has_role('admin')
    or public.has_role('event_head')
    or public.has_role('hod')
    or public.has_role('ahod')
    or public.has_role('class_incharge')
    or public.has_role('mentor')
  );

drop policy if exists sor_admin_all on public.student_od_restrictions;
create policy sor_admin_all on public.student_od_restrictions
  for all to authenticated
  using (public.has_role('admin'))
  with check (public.has_role('admin'));

-- Ensure Event Head and Admin can select all event_certificate_submissions
drop policy if exists ecs_event_head_admin_select on public.event_certificate_submissions;
create policy ecs_event_head_admin_select on public.event_certificate_submissions
  for select to authenticated
  using (
    public.has_role('admin')
    or public.has_role('event_head')
    or public.has_role('hod')
    or public.has_role('ahod')
  );

-- 3. Default Certificate Compliance & OD Eligibility Policy settings
insert into public.system_settings (key, value, description)
values
  ('cert_compliance_enabled', 'true'::jsonb, 'Enable mandatory post-OD certificate compliance checks'),
  ('cert_grace_period_days', '0'::jsonb, 'Days after OD end date before certificate upload becomes mandatory'),
  ('cert_rejection_penalty_days', '7'::jsonb, 'OD eligibility restriction duration (days) after certificate rejection'),
  ('cert_max_upload_files', '3'::jsonb, 'Maximum certificate files allowed per OD submission'),
  ('cert_block_event_registration', 'true'::jsonb, 'Block self-registration for new events when student has pending/restricted certificates'),
  ('cert_block_advance_od', 'true'::jsonb, 'Block individual Advance OD when student has pending/restricted certificates'),
  ('cert_block_retrospective_od', 'true'::jsonb, 'Block individual Retrospective OD when student has pending/restricted certificates'),
  ('cert_auto_exempt_categories', '[]'::jsonb, 'Event categories automatically exempted from certificate requirement')
on conflict (key) do nothing;

-- Helper: read integer setting safely
create or replace function public.get_setting_int(p_key text, p_default integer)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw text;
begin
  select trim(both '"' from value::text) into v_raw from public.system_settings where key = p_key;
  if v_raw is null or v_raw = '' then return p_default; end if;
  return greatest(0, v_raw::integer);
exception when others then
  return p_default;
end;
$$;

create or replace function public.get_setting_bool(p_key text, p_default boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw text;
begin
  select lower(trim(both '"' from value::text)) into v_raw from public.system_settings where key = p_key;
  if v_raw is null or v_raw = '' then return p_default; end if;
  return v_raw = 'true';
exception when others then
  return p_default;
end;
$$;

-- 4. Sync completed HOD-approved ODs into mandatory certificate submissions
create or replace function public.sync_completed_od_certificate_requirements(p_student_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_enabled boolean := public.get_setting_bool('cert_compliance_enabled', true);
  v_grace_days integer := public.get_setting_int('cert_grace_period_days', 0);
  v_today_ist date := (now() at time zone 'Asia/Kolkata')::date;
  v_cutoff date := v_today_ist - v_grace_days;
  v_exempt_cats text[] := array[]::text[];
  v_rec record;
  v_sub_id uuid;
  v_inserted integer := 0;
begin
  if not v_enabled then
    return 0;
  end if;

  select coalesce(array_agg(lower(x)), array[]::text[])
  into v_exempt_cats
  from (
    select jsonb_array_elements_text(value) as x
    from public.system_settings
    where key = 'cert_auto_exempt_categories'
      and jsonb_typeof(value) = 'array'
  ) t;

  for v_rec in
    select
      r.id as od_record_id,
      r.od_pass_id,
      r.student_id,
      r.event_id,
      r.event_or_activity_name as event_name,
      coalesce(r.event_category, 'individual') as event_category,
      r.end_date,
      s.user_id as student_user_id,
      ev.event_head_id as responsible_user_id
    from public.od_records r
    join public.students s on s.id = r.student_id and s.is_active = true
    left join public.events ev on ev.id = r.event_id
    where r.status = 'hod_approved'
      and r.end_date < v_cutoff
      and (p_student_id is null or r.student_id = p_student_id)
      and not (lower(coalesce(r.event_category, '')) = any(v_exempt_cats))
      and not exists (
        select 1 from public.event_certificate_submissions ecs
        where ecs.od_record_id = r.id
      )
  loop
    insert into public.event_certificate_submissions (
      od_record_id, od_pass_id, student_id, event_id, event_name, event_category,
      event_date, responsible_user_id, status, due_date, is_mandatory
    ) values (
      v_rec.od_record_id, v_rec.od_pass_id, v_rec.student_id, v_rec.event_id,
      v_rec.event_name, v_rec.event_category, v_rec.end_date, v_rec.responsible_user_id,
      'awaiting_upload', v_rec.end_date + 7, true
    )
    on conflict (od_record_id) do nothing
    returning id into v_sub_id;

    if v_sub_id is not null then
      v_inserted := v_inserted + 1;
      insert into public.event_certificate_history (
        submission_id, action, actor_name, remarks, metadata
      ) values (
        v_sub_id, 'Certificate Requirement Activated', 'System',
        'Completed OD pass requires post-event certificate upload.',
        jsonb_build_object('od_pass_id', v_rec.od_pass_id, 'event_date', v_rec.end_date)
      );

      if v_rec.student_user_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_rec.student_user_id,
          'event_status',
          'Certificate Upload Required',
          format('Please upload your post-event certificate for "%s" (%s) to maintain OD eligibility.', v_rec.event_name, coalesce(v_rec.od_pass_id, 'OD Pass')),
          '/student/certificates',
          'event_certificate_submissions',
          v_sub_id
        );
      end if;
    end if;
  end loop;

  return v_inserted;
end;
$$;

-- 5. Centralized OD Eligibility Check RPC
create or replace function public.get_student_od_eligibility(p_student_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_id uuid := p_student_id;
  v_enabled boolean := public.get_setting_bool('cert_compliance_enabled', true);
  v_blocking jsonb := '[]'::jsonb;
  v_restrictions jsonb := '[]'::jsonb;
  v_penalty_until timestamptz;
  v_reason_code text := 'OK';
  v_message text := 'Eligible to apply for new OD requests and events.';
  v_has_rejected boolean := false;
  v_has_awaiting boolean := false;
  v_has_pending_ver boolean := false;
  v_has_manual boolean := false;
  v_first_event text;
begin
  if v_student_id is null then
    select id into v_student_id from public.students where user_id = auth.uid() and is_active = true limit 1;
  end if;
  if v_student_id is null then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'NO_STUDENT',
      'message', 'No active student profile.',
      'blocking_submissions', '[]'::jsonb,
      'active_restrictions', '[]'::jsonb
    );
  end if;

  -- Automatically deactivate expired penalty/timed restrictions
  update public.student_od_restrictions
  set is_active = false, updated_at = now()
  where student_id = v_student_id
    and is_active = true
    and ends_at is not null
    and ends_at <= now();

  if not v_enabled then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'POLICY_DISABLED',
      'message', 'Certificate compliance restriction policy is currently disabled.',
      'blocking_submissions', '[]'::jsonb,
      'active_restrictions', '[]'::jsonb
    );
  end if;

  -- Sync any newly completed OD passes for this student
  perform public.sync_completed_od_certificate_requirements(v_student_id);

  -- Gather blocking mandatory submissions
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', ecs.id,
    'od_record_id', ecs.od_record_id,
    'od_pass_id', ecs.od_pass_id,
    'event_name', ecs.event_name,
    'event_date', ecs.event_date,
    'status', ecs.status,
    'remarks', ecs.remarks,
    'rejection_reason', ecs.rejection_reason,
    'penalty_until', ecs.penalty_until
  ) order by ecs.event_date desc), '[]'::jsonb)
  into v_blocking
  from public.event_certificate_submissions ecs
  where ecs.student_id = v_student_id
    and ecs.is_mandatory = true
    and (
      ecs.status in ('awaiting_upload', 'pending_upload', 'pending_verification', 'submitted', 'rejected', 'resubmission_required')
      or (ecs.penalty_until is not null and ecs.penalty_until > now())
    );

  -- Gather active restrictions
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sor.id,
    'restriction_type', sor.restriction_type,
    'reason', sor.reason,
    'starts_at', sor.starts_at,
    'ends_at', sor.ends_at,
    'submission_id', sor.submission_id
  ) order by sor.created_at desc), '[]'::jsonb)
  into v_restrictions
  from public.student_od_restrictions sor
  where sor.student_id = v_student_id
    and sor.is_active = true
    and (sor.ends_at is null or sor.ends_at > now());

  select max(penalty_until) into v_penalty_until
  from (
    select ecs.penalty_until from public.event_certificate_submissions ecs
    where ecs.student_id = v_student_id and ecs.penalty_until > now()
    union all
    select sor.ends_at from public.student_od_restrictions sor
    where sor.student_id = v_student_id and sor.is_active = true and sor.ends_at > now()
  ) p;

  if jsonb_array_length(v_blocking) = 0 and jsonb_array_length(v_restrictions) = 0 then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'OK',
      'message', v_message,
      'penalty_until', null,
      'blocking_submissions', '[]'::jsonb,
      'active_restrictions', '[]'::jsonb
    );
  end if;

  select
    bool_or(ecs.status in ('rejected', 'resubmission_required') or (ecs.penalty_until is not null and ecs.penalty_until > now())),
    bool_or(ecs.status in ('awaiting_upload', 'pending_upload')),
    bool_or(ecs.status in ('pending_verification', 'submitted')),
    min(ecs.event_name)
  into v_has_rejected, v_has_awaiting, v_has_pending_ver, v_first_event
  from public.event_certificate_submissions ecs
  where ecs.student_id = v_student_id
    and ecs.is_mandatory = true
    and (
      ecs.status in ('awaiting_upload', 'pending_upload', 'pending_verification', 'submitted', 'rejected', 'resubmission_required')
      or (ecs.penalty_until is not null and ecs.penalty_until > now())
    );

  select exists (
    select 1 from public.student_od_restrictions sor
    where sor.student_id = v_student_id and sor.is_active = true and sor.restriction_type = 'admin_manual'
      and (sor.ends_at is null or sor.ends_at > now())
  ) into v_has_manual;

  if v_has_manual then
    v_reason_code := 'ADMIN_RESTRICTION';
    v_message := 'Your OD eligibility is currently restricted by Administration. Contact Admin or check My Certificates for details.';
  elsif v_penalty_until is not null and v_penalty_until > now() then
    v_reason_code := 'REJECTION_PENALTY';
    v_message := format(
      'OD eligibility restricted due to rejected certificate for "%s". Penalty active until %s IST. You may still resubmit your certificate.',
      coalesce(v_first_event, 'completed OD'),
      to_char(v_penalty_until at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM')
    );
  elsif v_has_rejected then
    v_reason_code := 'CERTIFICATE_REJECTED';
    v_message := format('Your certificate for "%s" requires resubmission and verification before applying for new ODs.', coalesce(v_first_event, 'completed OD'));
  elsif v_has_awaiting then
    v_reason_code := 'MISSING_CERTIFICATE';
    v_message := format('Upload and verify your mandatory post-event certificate for "%s" in My Certificates before applying for a new OD.', coalesce(v_first_event, 'completed OD'));
  elsif v_has_pending_ver then
    v_reason_code := 'PENDING_VERIFICATION';
    v_message := format('Your uploaded certificate for "%s" is awaiting Event Head verification. New OD applications remain blocked until verified.', coalesce(v_first_event, 'completed OD'));
  else
    v_reason_code := 'RESTRICTED';
    v_message := 'OD eligibility is currently restricted.';
  end if;

  return jsonb_build_object(
    'eligible', false,
    'reason_code', v_reason_code,
    'message', v_message,
    'penalty_until', v_penalty_until,
    'blocking_submissions', v_blocking,
    'active_restrictions', v_restrictions
  );
end;
$$;

-- 6. Event Head / Admin Certificate Verification & Rejection RPC (with 7-day penalty)
create or replace function public.review_certificate_submission(
  p_submission_id uuid,
  p_decision text,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.event_certificate_submissions%rowtype;
  v_student public.students%rowtype;
  v_actor_name text;
  v_actor_role text;
  v_penalty_days integer := public.get_setting_int('cert_rejection_penalty_days', 7);
  v_penalty_until timestamptz;
  v_clean_remarks text := nullif(trim(coalesce(p_remarks, '')), '');
  v_before jsonb;
  v_after jsonb;
begin
  if not (public.has_role('event_head') or public.has_role('admin')) then
    raise exception 'Only Event Head or Admin can verify or reject certificates.';
  end if;

  if p_decision not in ('verify', 'reject', 'request_resubmission') then
    raise exception 'Invalid decision: %. Expected verify, reject, or request_resubmission.', p_decision;
  end if;

  select * into v_sub from public.event_certificate_submissions where id = p_submission_id for update;
  if not found then
    raise exception 'Certificate submission not found.';
  end if;

  select * into v_student from public.students where id = v_sub.student_id;
  select full_name into v_actor_name from public.profiles where id = auth.uid();
  v_actor_role := case when public.has_role('admin') and not public.has_role('event_head') then 'admin' else 'event_head' end;

  if p_decision in ('reject', 'request_resubmission') and v_clean_remarks is null then
    raise exception 'A rejection reason / remark is mandatory.';
  end if;

  v_before := jsonb_build_object('status', v_sub.status, 'penalty_until', v_sub.penalty_until, 'remarks', v_sub.remarks);

  if p_decision = 'verify' then
    update public.event_certificate_submissions
    set status = 'verified',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        remarks = coalesce(v_clean_remarks, 'Verified by Event Head.'),
        updated_at = now()
    where id = v_sub.id;

    -- Clear missing_certificate restrictions for this submission (do NOT clear unexpired rejection_penalty)
    update public.student_od_restrictions
    set is_active = false,
        cleared_by = auth.uid(),
        cleared_at = now(),
        clear_reason = 'Certificate verified',
        updated_at = now()
    where submission_id = v_sub.id
      and is_active = true
      and restriction_type = 'missing_certificate';

    insert into public.event_certificate_history (
      submission_id, action, actor_user_id, actor_name, remarks
    ) values (
      v_sub.id, 'Certificate Verified', auth.uid(), coalesce(v_actor_name, 'Event Head'),
      coalesce(v_clean_remarks, 'Approved & verified.')
    );

    if v_student.user_id is not null then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_student.user_id, 'event_status', 'Event Certificate Verified',
        format('Your certificate for "%s" (%s) has been verified by %s.', v_sub.event_name, coalesce(v_sub.od_pass_id, 'OD Pass'), coalesce(v_actor_name, 'Event Head')),
        '/student/certificates', 'event_certificate_submissions', v_sub.id
      );
    end if;

    v_after := jsonb_build_object('status', 'verified', 'penalty_until', v_sub.penalty_until);
  else
    -- Reject or Request Resubmission -> impose penalty if decision = 'reject'
    if p_decision = 'reject' then
      v_penalty_until := now() + make_interval(days => v_penalty_days);
      update public.event_certificate_submissions
      set status = 'rejected',
          reviewed_by = auth.uid(),
          reviewed_at = now(),
          remarks = v_clean_remarks,
          rejection_reason = v_clean_remarks,
          rejected_at = now(),
          penalty_until = v_penalty_until,
          updated_at = now()
      where id = v_sub.id;

      -- Deactivate previous penalty rows for this submission and insert fresh penalty row
      update public.student_od_restrictions
      set is_active = false, updated_at = now()
      where submission_id = v_sub.id and restriction_type = 'rejection_penalty' and is_active = true;

      insert into public.student_od_restrictions (
        student_id, submission_id, restriction_type, reason, starts_at, ends_at, is_active, created_by
      ) values (
        v_sub.student_id, v_sub.id, 'rejection_penalty',
        format('Certificate rejected for "%s": %s', v_sub.event_name, v_clean_remarks),
        now(), v_penalty_until, true, auth.uid()
      );
    else
      v_penalty_until := v_sub.penalty_until;
      update public.event_certificate_submissions
      set status = 'resubmission_required',
          reviewed_by = auth.uid(),
          reviewed_at = now(),
          remarks = v_clean_remarks,
          updated_at = now()
      where id = v_sub.id;
    end if;

    insert into public.event_certificate_history (
      submission_id, action, actor_user_id, actor_name, remarks, metadata
    ) values (
      v_sub.id,
      case when p_decision = 'reject' then 'Certificate Rejected (7-Day Penalty)' else 'Resubmission Requested' end,
      auth.uid(), coalesce(v_actor_name, 'Event Head'), v_clean_remarks,
      jsonb_build_object('penalty_until', v_penalty_until)
    );

    if v_student.user_id is not null then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_student.user_id, 'event_status',
        case when p_decision = 'reject' then 'Certificate Rejected — OD Eligibility Restricted' else 'Certificate Resubmission Required' end,
        case when p_decision = 'reject'
          then format('Your certificate for "%s" was rejected: %s. OD eligibility is restricted for %s days (until %s IST). You may resubmit a valid certificate.',
                      v_sub.event_name, v_clean_remarks, v_penalty_days, to_char(v_penalty_until at time zone 'Asia/Kolkata', 'DD Mon YYYY'))
          else format('Resubmission requested for "%s": %s', v_sub.event_name, v_clean_remarks)
        end,
        '/student/certificates', 'event_certificate_submissions', v_sub.id
      );
    end if;

    v_after := jsonb_build_object('status', case when p_decision = 'reject' then 'rejected' else 'resubmission_required' end, 'penalty_until', v_penalty_until, 'reason', v_clean_remarks);
  end if;

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id,
    before_state, after_state, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
  ) values (
    auth.uid(), v_actor_role, 'review_certificate_submission', 'event_certificate_submissions', v_sub.id,
    v_before, v_after, v_clean_remarks, v_actor_name, v_student.user_id, v_student.full_name,
    format('%s %s certificate for %s (%s)', coalesce(v_actor_name, 'Event Head'), p_decision, v_student.full_name, coalesce(v_sub.od_pass_id, v_sub.event_name))
  );

  return jsonb_build_object('ok', true, 'status', v_after->>'status', 'penalty_until', v_penalty_until);
end;
$$;

-- 7. Student Resubmit / Submit notification helper RPC
create or replace function public.notify_certificate_submitted(p_submission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.event_certificate_submissions%rowtype;
  v_student public.students%rowtype;
  v_eh_user uuid;
begin
  select * into v_sub from public.event_certificate_submissions where id = p_submission_id;
  if not found then return; end if;
  select * into v_student from public.students where id = v_sub.student_id;
  if v_student.user_id <> auth.uid() then return; end if;

  -- Notify responsible user or active department Event Head
  v_eh_user := v_sub.responsible_user_id;
  if v_eh_user is null then
    select eha.user_id into v_eh_user
    from public.event_head_assignments eha
    where eha.is_active = true
      and (eha.department_id = v_student.department_id or eha.department_id is null)
    order by (eha.department_id = v_student.department_id) desc, eha.created_at asc
    limit 1;
  end if;

  if v_eh_user is not null then
    insert into public.notifications (
      user_id, category, title, message, action_url, related_entity_type, related_entity_id
    ) values (
      v_eh_user, 'event_status', 'Post-Event Certificate Submitted',
      format('%s (%s) uploaded certificate for "%s" (%s).', v_student.full_name, v_student.register_no, v_sub.event_name, coalesce(v_sub.od_pass_id, 'OD Pass')),
      '/event-head/certificates', 'event_certificate_submissions', v_sub.id
    );
  end if;
end;
$$;

-- 8. Admin Control Centre RPC: manage restrictions, exemptions, penalty dates, bulk actions
create or replace function public.admin_manage_certificate_restriction(
  p_action text,
  p_student_id uuid default null,
  p_submission_id uuid default null,
  p_restriction_id uuid default null,
  p_submission_ids uuid[] default null,
  p_reason text default null,
  p_ends_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_name text;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_sub public.event_certificate_submissions%rowtype;
  v_student public.students%rowtype;
  v_id uuid;
  v_count integer := 0;
begin
  if not public.has_role('admin') then
    raise exception 'Admin role required.';
  end if;
  if v_reason is null then
    raise exception 'An administrative reason is mandatory for audit logging.';
  end if;

  select full_name into v_admin_name from public.profiles where id = auth.uid();

  if p_action = 'exempt_submission' then
    select * into v_sub from public.event_certificate_submissions where id = p_submission_id for update;
    if not found then raise exception 'Submission not found.'; end if;
    select * into v_student from public.students where id = v_sub.student_id;

    update public.event_certificate_submissions
    set status = 'exempted_by_admin',
        exemption_reason = v_reason,
        exempted_by = auth.uid(),
        exempted_at = now(),
        penalty_until = null,
        updated_at = now()
    where id = v_sub.id;

    update public.student_od_restrictions
    set is_active = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
    where submission_id = v_sub.id and is_active = true;

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, 'Exempted by Admin', auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);

    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (v_student.user_id, 'system', 'Certificate Requirement Exempted',
        format('Admin exempted your certificate requirement for "%s". Reason: %s', v_sub.event_name, v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

    insert into public.audit_logs (
      actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
    ) values (
      auth.uid(), 'admin', 'admin_exempt_certificate', 'event_certificate_submissions', v_sub.id,
      jsonb_build_object('status', v_sub.status, 'penalty_until', v_sub.penalty_until),
      jsonb_build_object('status', 'exempted_by_admin', 'penalty_until', null),
      v_reason, v_admin_name, v_student.user_id, v_student.full_name,
      format('Admin exempted certificate for %s (%s): %s', v_student.full_name, v_sub.event_name, v_reason)
    );
    v_count := 1;

  elsif p_action = 'clear_restriction' then
    if p_restriction_id is not null then
      update public.student_od_restrictions
      set is_active = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where id = p_restriction_id and is_active = true;
    end if;
    if p_submission_id is not null then
      update public.event_certificate_submissions
      set penalty_until = null, updated_at = now()
      where id = p_submission_id;
    elsif p_student_id is not null then
      update public.student_od_restrictions
      set is_active = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where student_id = p_student_id and is_active = true;
      update public.event_certificate_submissions
      set penalty_until = null, updated_at = now()
      where student_id = p_student_id and penalty_until is not null;
    end if;

    select * into v_student from public.students where id = coalesce(p_student_id, (select student_id from public.student_od_restrictions where id = p_restriction_id));
    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url)
      values (v_student.user_id, 'system', 'OD Restriction Lifted by Admin',
        format('Your OD eligibility restriction was cleared by Admin. Reason: %s', v_reason), '/student/dashboard');
    end if;

    insert into public.audit_logs (
      actor_id, actor_role, action, entity_type, entity_id, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
    ) values (
      auth.uid(), 'admin', 'admin_clear_restriction', 'student_od_restrictions', coalesce(p_restriction_id, p_submission_id, p_student_id),
      v_reason, v_admin_name, v_student.user_id, v_student.full_name,
      format('Admin cleared OD restriction for %s: %s', coalesce(v_student.full_name, 'student'), v_reason)
    );
    v_count := 1;

  elsif p_action = 'set_penalty_dates' then
    if p_submission_id is not null then
      update public.event_certificate_submissions
      set penalty_until = p_ends_at, updated_at = now()
      where id = p_submission_id;
      update public.student_od_restrictions
      set ends_at = p_ends_at, is_active = (p_ends_at is null or p_ends_at > now()), updated_at = now()
      where submission_id = p_submission_id and restriction_type = 'rejection_penalty';
    elsif p_restriction_id is not null then
      update public.student_od_restrictions
      set ends_at = p_ends_at, is_active = (p_ends_at is null or p_ends_at > now()), updated_at = now()
      where id = p_restriction_id;
    end if;

    select * into v_student from public.students where id = coalesce(p_student_id, (select student_id from public.event_certificate_submissions where id = p_submission_id));
    insert into public.audit_logs (
      actor_id, actor_role, action, entity_type, entity_id, after_state, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
    ) values (
      auth.uid(), 'admin', 'admin_set_penalty_dates', 'student_od_restrictions', coalesce(p_restriction_id, p_submission_id),
      jsonb_build_object('ends_at', p_ends_at), v_reason, v_admin_name, v_student.user_id, v_student.full_name,
      format('Admin updated penalty end date for %s: %s', coalesce(v_student.full_name, 'student'), v_reason)
    );
    v_count := 1;

  elsif p_action = 'apply_manual_restriction' then
    if p_student_id is null then raise exception 'Student is required.'; end if;
    select * into v_student from public.students where id = p_student_id;
    insert into public.student_od_restrictions (
      student_id, restriction_type, reason, starts_at, ends_at, is_active, created_by
    ) values (
      p_student_id, 'admin_manual', v_reason, now(), p_ends_at, true, auth.uid()
    );
    if v_student.user_id is not null then
      insert into public.notifications (user_id, category, title, message, action_url)
      values (v_student.user_id, 'system', 'OD Eligibility Restricted',
        format('Administration placed an OD eligibility restriction on your account: %s', v_reason), '/student/dashboard');
    end if;
    insert into public.audit_logs (
      actor_id, actor_role, action, entity_type, entity_id, after_state, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
    ) values (
      auth.uid(), 'admin', 'admin_apply_manual_restriction', 'student_od_restrictions', p_student_id,
      jsonb_build_object('ends_at', p_ends_at), v_reason, v_admin_name, v_student.user_id, v_student.full_name,
      format('Admin applied manual OD restriction to %s: %s', v_student.full_name, v_reason)
    );
    v_count := 1;

  elsif p_action = 'bulk_exempt' and p_submission_ids is not null then
    foreach v_id in array p_submission_ids loop
      perform public.admin_manage_certificate_restriction('exempt_submission', null, v_id, null, null, v_reason, null);
      v_count := v_count + 1;
    end loop;
  else
    raise exception 'Unsupported admin restriction action: %', p_action;
  end if;

  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;

-- 9. Enforce OD Eligibility inside student_register_for_event, submit_advance_od, and submit_retrospective_od
create or replace function public.assert_student_od_eligible(p_student_id uuid, p_setting_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_block boolean := public.get_setting_bool(p_setting_key, true);
  v_elig jsonb;
begin
  if not v_block then return; end if;
  v_elig := public.get_student_od_eligibility(p_student_id);
  if coalesce((v_elig->>'eligible')::boolean, true) = false then
    raise exception '%', coalesce(v_elig->>'message', 'OD eligibility restricted due to pending certificate compliance.');
  end if;
end;
$$;

-- Update student_register_for_event to enforce assert_student_od_eligible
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

  -- Q2: Mandatory certificate compliance & OD eligibility check
  perform public.assert_student_od_eligible(v_st.id, 'cert_block_event_registration');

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

-- Update submit_advance_od to enforce assert_student_od_eligible
create or replace function public.submit_advance_od(
  p_event_or_activity_name text,
  p_event_category text,
  p_organizer text,
  p_venue text,
  p_reason text,
  p_start_date date,
  p_end_date date,
  p_start_time time,
  p_end_time time,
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
  v_od_id uuid;
  v_ci_user uuid;
  v_mentor_user uuid;
begin
  if not public.has_role('student') then
    raise exception 'Only students can submit Advance OD applications';
  end if;

  select * into v_student from public.students where user_id = auth.uid() and is_active = true;
  if not found then
    raise exception 'Active student profile not found';
  end if;

  -- Q2: Mandatory certificate compliance & OD eligibility check
  perform public.assert_student_od_eligible(v_student.id, 'cert_block_advance_od');

  if p_end_date < p_start_date then
    raise exception 'End date cannot precede start date';
  end if;
  if p_end_time <= p_start_time then
    raise exception 'End time must be after start time';
  end if;
  if p_start_date < v_today then
    raise exception 'Advance OD must be for today or an upcoming date. Use Retrospective OD for past attended events.';
  end if;

  select caa.user_id into v_ci_user
  from public.class_admin_assignments caa
  where caa.class_id = v_student.class_id and caa.is_active = true
  limit 1;

  select ma.mentor_user_id into v_mentor_user
  from public.mentor_assignments ma
  where ma.student_id = v_student.id and ma.is_active = true
  limit 1;

  if exists (
    select 1 from public.od_records r
    where r.student_id = v_student.id
      and r.status not in ('rejected', 'revoked', 'cancelled')
      and r.start_date <= p_end_date
      and r.end_date >= p_start_date
      and r.start_time < p_end_time
      and r.end_time > p_start_time
  ) then
    raise exception 'Conflicting pending or approved OD exists for the selected date and time window';
  end if;

  insert into public.od_records (
    od_type, application_category, student_id, academic_year_id, semester_id, department_id, class_id,
    event_or_activity_name, event_category, organizer, venue, reason, remarks,
    start_date, end_date, start_time, end_time, status,
    class_incharge_id, mentor_id
  ) values (
    'individual', 'advance', v_student.id, v_student.academic_year_id, v_student.semester_id,
    v_student.department_id, v_student.class_id,
    trim(p_event_or_activity_name), nullif(trim(coalesce(p_event_category, '')), ''),
    nullif(trim(coalesce(p_organizer, '')), ''), nullif(trim(coalesce(p_venue, '')), ''),
    trim(p_reason), nullif(trim(coalesce(p_remarks, '')), ''),
    p_start_date, p_end_date, p_start_time, p_end_time, 'pending_class_incharge',
    v_ci_user, v_mentor_user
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

  if v_ci_user is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ci_user, 'submission', 'New Advance OD for Class Incharge Review',
      format('%s (%s) submitted Advance OD for "%s".', v_student.full_name, v_student.roll_no, p_event_or_activity_name),
      '/class-incharge/pending', 'od_records', v_od_id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), 'student', 'submit_advance_od', 'od_records', v_od_id,
    null, jsonb_build_object('category', 'advance', 'status', 'pending_class_incharge'), null
  );

  return v_od_id;
end;
$$;

-- Update submit_retrospective_od to enforce assert_student_od_eligible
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

  -- Q2: Mandatory certificate compliance & OD eligibility check
  perform public.assert_student_od_eligible(v_student.id, 'cert_block_retrospective_od');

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

-- 10. Realtime publication + Hourly pg_cron sync
do $$
begin
  alter publication supabase_realtime add table public.event_certificate_submissions;
exception when others then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.student_od_restrictions;
exception when others then null;
end $$;

do $$
begin
  perform cron.schedule(
    'sync-completed-od-certificates-hourly',
    '0 * * * *',
    $cmd$select public.sync_completed_od_certificate_requirements(null);$cmd$
  );
exception when others then null;
end $$;

grant execute on function public.sync_completed_od_certificate_requirements(uuid) to authenticated;
grant execute on function public.get_student_od_eligibility(uuid) to authenticated;
grant execute on function public.review_certificate_submission(uuid, text, text) to authenticated;
grant execute on function public.notify_certificate_submitted(uuid) to authenticated;
grant execute on function public.admin_manage_certificate_restriction(text, uuid, uuid, uuid, uuid[], text, timestamptz) to authenticated;
grant execute on function public.assert_student_od_eligible(uuid, text) to authenticated;

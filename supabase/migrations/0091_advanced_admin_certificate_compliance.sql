-- Migration 0091:
-- 1) Fix notifications_category_check ('system', 'certificate_compliance') + safe_insert_notification
-- 2) Student OD exemptions table, suspension/category scope on restrictions, extended submission exemption fields
-- 3) Comprehensive admin_manage_certificate_compliance RPC (single & bulk actions + atomic audit logging)
-- 4) Comprehensive Certificate Compliance & OD Eligibility Policy settings + impact preview & apply RPC

-- ── 1. Fix notifications category constraint & safe notification helper ───────
alter table public.notifications drop constraint if exists notifications_category_check;
alter table public.notifications add constraint notifications_category_check check (
  category in (
    'submission', 'dept_approval', 'dept_rejection', 'hod_approval',
    'hod_rejection', 'pass_issued', 'pass_revoked', 'event_status',
    'faculty_od', 'admin_validation', 'account', 'general',
    'support_ticket', 'od_update', 'event_update', 'od_approved',
    'system', 'certificate_compliance'
  )
);

create or replace function public.safe_insert_notification(
  p_user_id uuid,
  p_category text,
  p_title text,
  p_message text,
  p_action_url text default null,
  p_entity_type text default null,
  p_entity_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null then return; end if;
  insert into public.notifications (
    user_id, category, title, message, action_url, related_entity_type, related_entity_id
  ) values (
    p_user_id, coalesce(nullif(p_category, ''), 'system'), p_title, p_message,
    p_action_url, p_entity_type, p_entity_id
  );
exception when others then
  -- Notification delivery must never roll back an administrative override or exemption
  null;
end;
$$;

-- ── 2. Extend certificate submissions, restrictions & create student_od_exemptions ─
alter table public.event_certificate_submissions
  add column if not exists exemption_starts_at timestamptz,
  add column if not exists exemption_ends_at timestamptz,
  add column if not exists exemption_scope text,
  add column if not exists exemption_categories text[] default '{}',
  add column if not exists exemption_active boolean not null default false,
  add column if not exists additional_remarks text;

alter table public.student_od_restrictions
  add column if not exists is_suspended boolean not null default false,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_by uuid references public.profiles(id) on delete set null,
  add column if not exists suspend_reason text,
  add column if not exists applicable_categories text[] default '{}',
  add column if not exists updated_by uuid references public.profiles(id) on delete set null;

create table if not exists public.student_od_exemptions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  submission_id uuid references public.event_certificate_submissions(id) on delete set null,
  exemption_scope text not null default 'student_time_limited'
    check (exemption_scope in ('specific_od', 'student_time_limited', 'category', 'indefinite')),
  applicable_categories text[] not null default '{}',
  reason text not null,
  additional_remarks text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  until_revoked boolean not null default false,
  is_active boolean not null default true,
  revoked_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  revoke_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_soe_student_active on public.student_od_exemptions(student_id, is_active);

alter table public.student_od_exemptions enable row level security;

drop policy if exists soe_student_select on public.student_od_exemptions;
create policy soe_student_select on public.student_od_exemptions
  for select to authenticated
  using (
    exists (
      select 1 from public.students s
      where s.id = student_od_exemptions.student_id and s.user_id = auth.uid()
    )
  );

drop policy if exists soe_staff_admin_select on public.student_od_exemptions;
create policy soe_staff_admin_select on public.student_od_exemptions
  for select to authenticated
  using (
    public.has_role('admin')
    or public.has_role('event_head')
    or public.has_role('hod')
    or public.has_role('ahod')
  );

drop policy if exists soe_admin_all on public.student_od_exemptions;
create policy soe_admin_all on public.student_od_exemptions
  for all to authenticated
  using (public.has_role('admin'))
  with check (public.has_role('admin'));

do $$
begin
  alter publication supabase_realtime add table public.student_od_exemptions;
exception when others then null;
end $$;

-- ── 3. Extended Policy Defaults in system_settings ────────────────────────────
insert into public.system_settings (key, value, description)
values
  ('cert_auto_create_requirements', 'true'::jsonb, 'Automatically create certificate requirements after OD completion'),
  ('cert_auto_restrict_enabled', 'true'::jsonb, 'Automatically restrict OD eligibility for missing/unverified certificates'),
  ('cert_rejection_penalty_enabled', 'true'::jsonb, 'Impose penalty restriction when certificate is rejected'),
  ('cert_require_eh_verification', 'true'::jsonb, 'Require Event Head verification before restoring eligibility'),
  ('cert_allow_admin_override', 'true'::jsonb, 'Allow Admin to override certificate verification and restrictions'),
  ('cert_allow_resubmission', 'true'::jsonb, 'Allow students to resubmit after rejection or resubmission request'),
  ('cert_block_faculty_assigned_od', 'false'::jsonb, 'Block faculty-assigned Event OD participation for restricted students'),
  ('cert_allow_emergency_exemptions', 'true'::jsonb, 'Allow Admin to grant emergency/temporary exemptions'),
  ('cert_grace_unit', '"days"'::jsonb, 'Unit for upload grace period (hours or days)'),
  ('cert_min_manual_penalty_days', '1'::jsonb, 'Minimum manual penalty duration in days'),
  ('cert_max_manual_penalty_days', '60'::jsonb, 'Maximum manual penalty duration in days'),
  ('cert_resubmission_deadline_days', '7'::jsonb, 'Days allowed for certificate resubmission'),
  ('cert_default_temp_exemption_days', '7'::jsonb, 'Default temporary exemption duration in days'),
  ('cert_verification_reminder_hours', '24'::jsonb, 'Verification reminder interval in hours'),
  ('cert_max_file_size_mb', '10'::jsonb, 'Maximum file size per certificate in MB'),
  ('cert_allowed_formats', '["pdf","jpg","jpeg","png"]'::jsonb, 'Allowed certificate file formats'),
  ('cert_allow_replace_before_verify', 'true'::jsonb, 'Allow replacing uploaded files before verification'),
  ('cert_mandatory_rejection_remarks', 'true'::jsonb, 'Require mandatory remarks when rejecting a certificate'),
  ('cert_notify_upload_required', 'true'::jsonb, 'Notify students when certificate upload is required'),
  ('cert_notify_restriction_active', 'true'::jsonb, 'Notify students when OD restrictions activate'),
  ('cert_notify_eh_submitted', 'true'::jsonb, 'Notify Event Head when certificates are submitted'),
  ('cert_notify_verified_rejected', 'true'::jsonb, 'Notify students when certificates are verified or rejected'),
  ('cert_notify_before_exemption_expiry', 'true'::jsonb, 'Notify students before temporary exemption expires'),
  ('cert_notify_eligibility_restored', 'true'::jsonb, 'Notify students when OD eligibility is restored')
on conflict (key) do nothing;

-- ── 4. Update get_student_od_eligibility with exemptions, suspension & scope ──
create or replace function public.get_student_od_eligibility(p_student_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_id uuid := p_student_id;
  v_enabled boolean := public.get_setting_bool('cert_compliance_enabled', true);
  v_auto_restrict boolean := public.get_setting_bool('cert_auto_restrict_enabled', true);
  v_require_eh boolean := public.get_setting_bool('cert_require_eh_verification', true);
  v_blocking jsonb := '[]'::jsonb;
  v_restrictions jsonb := '[]'::jsonb;
  v_exemptions jsonb := '[]'::jsonb;
  v_penalty_until timestamptz;
  v_reason_code text := 'OK';
  v_message text := 'Eligible to apply for new OD requests and events.';
  v_has_rejected boolean := false;
  v_has_awaiting boolean := false;
  v_has_pending_ver boolean := false;
  v_has_manual boolean := false;
  v_first_event text;
  v_has_global_exemption boolean := false;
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
      'active_restrictions', '[]'::jsonb,
      'active_exemptions', '[]'::jsonb
    );
  end if;

  -- Expire timed restrictions
  update public.student_od_restrictions
  set is_active = false, updated_at = now()
  where student_id = v_student_id
    and is_active = true
    and ends_at is not null
    and ends_at <= now();

  -- Expire timed student exemptions
  update public.student_od_exemptions
  set is_active = false, updated_at = now()
  where student_id = v_student_id
    and is_active = true
    and until_revoked = false
    and ends_at is not null
    and ends_at <= now();

  -- Expire timed submission-level exemptions (restore to awaiting_upload if no files, else pending_verification)
  update public.event_certificate_submissions ecs
  set exemption_active = false,
      status = case
        when exists (select 1 from public.event_certificate_files f where f.submission_id = ecs.id) then 'pending_verification'
        else 'awaiting_upload'
      end,
      updated_at = now()
  where ecs.student_id = v_student_id
    and ecs.status = 'exempted_by_admin'
    and ecs.exemption_ends_at is not null
    and ecs.exemption_ends_at <= now();

  -- Active exemptions for student
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', soe.id,
    'exemption_scope', soe.exemption_scope,
    'applicable_categories', soe.applicable_categories,
    'reason', soe.reason,
    'starts_at', soe.starts_at,
    'ends_at', soe.ends_at,
    'until_revoked', soe.until_revoked
  ) order by soe.created_at desc), '[]'::jsonb)
  into v_exemptions
  from public.student_od_exemptions soe
  where soe.student_id = v_student_id
    and soe.is_active = true
    and soe.starts_at <= now()
    and (soe.until_revoked = true or soe.ends_at is null or soe.ends_at > now());

  select exists (
    select 1 from public.student_od_exemptions soe
    where soe.student_id = v_student_id
      and soe.is_active = true
      and soe.starts_at <= now()
      and (soe.until_revoked = true or soe.ends_at is null or soe.ends_at > now())
      and (soe.exemption_scope in ('student_time_limited', 'indefinite') or coalesce(array_length(soe.applicable_categories, 1), 0) = 0)
  ) into v_has_global_exemption;

  if not v_enabled then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'POLICY_DISABLED',
      'message', 'Certificate compliance restriction policy is currently disabled.',
      'blocking_submissions', '[]'::jsonb,
      'active_restrictions', '[]'::jsonb,
      'active_exemptions', v_exemptions
    );
  end if;

  perform public.sync_completed_od_certificate_requirements(v_student_id);

  -- Gather blocking mandatory submissions (respecting cert_auto_restrict_enabled & cert_require_eh_verification)
  if v_auto_restrict then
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
        ecs.status in ('awaiting_upload', 'pending_upload', 'rejected', 'resubmission_required')
        or (v_require_eh and ecs.status in ('pending_verification', 'submitted'))
        or (ecs.penalty_until is not null and ecs.penalty_until > now())
      );
  end if;

  -- Gather active, non-suspended restrictions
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
    and sor.is_suspended = false
    and sor.starts_at <= now()
    and (sor.ends_at is null or sor.ends_at > now());

  select max(penalty_until) into v_penalty_until
  from (
    select ecs.penalty_until from public.event_certificate_submissions ecs
    where ecs.student_id = v_student_id and ecs.penalty_until > now()
    union all
    select sor.ends_at from public.student_od_restrictions sor
    where sor.student_id = v_student_id and sor.is_active = true and sor.is_suspended = false and sor.ends_at > now()
  ) p;

  -- Global student-level Admin exemption overrides certificate blocking & non-manual restrictions
  select exists (
    select 1 from public.student_od_restrictions sor
    where sor.student_id = v_student_id and sor.is_active = true and sor.is_suspended = false
      and sor.restriction_type = 'admin_manual'
      and sor.starts_at <= now()
      and (sor.ends_at is null or sor.ends_at > now())
  ) into v_has_manual;

  if v_has_global_exemption and not v_has_manual then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'ADMIN_EXEMPTED',
      'message', 'OD eligibility active under an authorized Admin exemption.',
      'penalty_until', null,
      'blocking_submissions', v_blocking,
      'active_restrictions', v_restrictions,
      'active_exemptions', v_exemptions
    );
  end if;

  if jsonb_array_length(v_blocking) = 0 and jsonb_array_length(v_restrictions) = 0 then
    return jsonb_build_object(
      'eligible', true,
      'reason_code', 'OK',
      'message', v_message,
      'penalty_until', null,
      'blocking_submissions', '[]'::jsonb,
      'active_restrictions', '[]'::jsonb,
      'active_exemptions', v_exemptions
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
    'active_restrictions', v_restrictions,
    'active_exemptions', v_exemptions
  );
end;
$$;

-- ── 5. Comprehensive Admin Compliance Management RPC ──────────────────────────
create or replace function public.admin_manage_certificate_compliance(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text := coalesce(p_payload->>'action', '');
  v_reason text := nullif(trim(coalesce(p_payload->>'reason', '')), '');
  v_add_remarks text := nullif(trim(coalesce(p_payload->>'additional_remarks', '')), '');
  v_notify boolean := coalesce((p_payload->>'notify_student')::boolean, true);
  v_sub_id uuid := nullif(p_payload->>'submission_id', '')::uuid;
  v_student_id uuid := nullif(p_payload->>'student_id', '')::uuid;
  v_restr_id uuid := nullif(p_payload->>'restriction_id', '')::uuid;
  v_exemp_id uuid := nullif(p_payload->>'exemption_id', '')::uuid;
  v_starts_at timestamptz := coalesce(nullif(p_payload->>'starts_at', '')::timestamptz, now());
  v_ends_at timestamptz := nullif(p_payload->>'ends_at', '')::timestamptz;
  v_until_revoked boolean := coalesce((p_payload->>'until_revoked')::boolean, false);
  v_scope text := coalesce(nullif(p_payload->>'exemption_scope', ''), 'specific_od');
  v_cats text[] := coalesce(
    array(select jsonb_array_elements_text(coalesce(p_payload->'applicable_categories', '[]'::jsonb))),
    '{}'::text[]
  );
  v_sub_ids uuid[] := coalesce(
    array(select (jsonb_array_elements_text(coalesce(p_payload->'submission_ids', '[]'::jsonb)))::uuid),
    '{}'::uuid[]
  );
  v_penalty_days integer := coalesce(nullif(p_payload->>'duration_days', '')::integer, public.get_setting_int('cert_rejection_penalty_days', 7));
  v_admin_name text;
  v_sub public.event_certificate_submissions%rowtype;
  v_student public.students%rowtype;
  v_restr public.student_od_restrictions%rowtype;
  v_exemp public.student_od_exemptions%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_count integer := 0;
  v_elig jsonb;
begin
  if not public.has_role('admin') then
    raise exception 'Admin role required to perform compliance overrides.';
  end if;
  if v_action = '' then
    raise exception 'Administrative action is required.';
  end if;
  if v_reason is null then
    raise exception 'An administrative reason is mandatory for audit logging.';
  end if;

  select full_name into v_admin_name from public.profiles where id = auth.uid();

  -- Bulk dispatcher
  if v_action in ('bulk_exempt', 'bulk_remove_restrictions', 'bulk_revoke_exemptions', 'bulk_adjust_expiry', 'bulk_verify', 'bulk_request_resubmission', 'bulk_restore_eligibility') then
    if array_length(v_sub_ids, 1) is null then
      raise exception 'Select at least one record for bulk action.';
    end if;
    foreach v_id in array v_sub_ids loop
      perform public.admin_manage_certificate_compliance(
        p_payload || jsonb_build_object(
          'action',
          case v_action
            when 'bulk_exempt' then 'exempt_submission'
            when 'bulk_remove_restrictions' then 'remove_restriction'
            when 'bulk_revoke_exemptions' then 'restore_exempted_submission'
            when 'bulk_adjust_expiry' then 'edit_restriction'
            when 'bulk_verify' then 'verify_certificate'
            when 'bulk_request_resubmission' then 'request_resubmission'
            when 'bulk_restore_eligibility' then 'restore_eligibility'
          end,
          'submission_id', v_id,
          'submission_ids', '[]'::jsonb
        )
      );
      v_count := v_count + 1;
    end loop;
    return jsonb_build_object('ok', true, 'count', v_count);
  end if;

  -- Load submission & student if submission_id provided
  if v_sub_id is not null then
    select * into v_sub from public.event_certificate_submissions where id = v_sub_id for update;
    if not found then
      raise exception 'Certificate submission record not found.';
    end if;
    v_student_id := coalesce(v_student_id, v_sub.student_id);
  end if;

  if v_restr_id is not null then
    select * into v_restr from public.student_od_restrictions where id = v_restr_id for update;
    if found then
      v_student_id := coalesce(v_student_id, v_restr.student_id);
      v_sub_id := coalesce(v_sub_id, v_restr.submission_id);
    end if;
  end if;

  if v_exemp_id is not null then
    select * into v_exemp from public.student_od_exemptions where id = v_exemp_id for update;
    if found then
      v_student_id := coalesce(v_student_id, v_exemp.student_id);
    end if;
  end if;

  if v_student_id is not null then
    select * into v_student from public.students where id = v_student_id;
  end if;

  v_before := jsonb_build_object(
    'submission_status', v_sub.status,
    'penalty_until', v_sub.penalty_until,
    'restriction_id', v_restr.id,
    'restriction_active', v_restr.is_active,
    'restriction_suspended', v_restr.is_suspended,
    'restriction_ends_at', v_restr.ends_at
  );

  -- A. Certificate Management
  if v_action in ('verify_certificate', 'reverse_rejection') then
    update public.event_certificate_submissions
    set status = 'verified',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        remarks = coalesce(v_add_remarks, v_reason),
        penalty_until = null,
        updated_at = now()
    where id = v_sub.id;

    update public.student_od_restrictions
    set is_active = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
    where submission_id = v_sub.id and is_active = true;

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, case when v_action = 'reverse_rejection' then 'Admin Reversed Rejection & Verified' else 'Admin Verified Certificate' end, auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);

    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'Certificate Verified by Admin',
        format('Your certificate for "%s" was verified by Admin. Reason: %s', v_sub.event_name, v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

  elsif v_action in ('reject_certificate', 'reverse_verification') then
    if not v_until_revoked and v_ends_at is null then
      v_ends_at := now() + make_interval(days => greatest(1, v_penalty_days));
    end if;
    update public.event_certificate_submissions
    set status = 'rejected',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        remarks = coalesce(v_add_remarks, v_reason),
        rejection_reason = v_reason,
        rejected_at = now(),
        penalty_until = v_ends_at,
        exemption_active = false,
        updated_at = now()
    where id = v_sub.id;

    update public.student_od_restrictions
    set is_active = false, updated_at = now()
    where submission_id = v_sub.id and restriction_type = 'rejection_penalty' and is_active = true;

    insert into public.student_od_restrictions (
      student_id, submission_id, restriction_type, reason, starts_at, ends_at, is_active, created_by
    ) values (
      v_sub.student_id, v_sub.id, 'rejection_penalty', v_reason, v_starts_at, v_ends_at, true, auth.uid()
    );

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, case when v_action = 'reverse_verification' then 'Admin Reversed Verification & Rejected' else 'Admin Rejected Certificate' end, auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);

    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'Certificate Rejected — OD Restricted',
        format('Certificate for "%s" rejected by Admin: %s', v_sub.event_name, v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

  elsif v_action = 'request_resubmission' then
    update public.event_certificate_submissions
    set status = 'resubmission_required',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        remarks = coalesce(v_add_remarks, v_reason),
        updated_at = now()
    where id = v_sub.id;

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, 'Admin Requested Resubmission', auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);

    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'Certificate Resubmission Required',
        format('Admin requested resubmission for "%s": %s', v_sub.event_name, v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

  elsif v_action = 'mark_awaiting_upload' then
    update public.event_certificate_submissions
    set status = 'awaiting_upload',
        remarks = coalesce(v_add_remarks, v_reason),
        exemption_active = false,
        updated_at = now()
    where id = v_sub.id;

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, 'Admin Marked Awaiting Upload', auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);

  elsif v_action = 'edit_remarks' then
    update public.event_certificate_submissions
    set remarks = coalesce(v_add_remarks, v_reason),
        additional_remarks = v_add_remarks,
        updated_at = now()
    where id = v_sub.id;

    insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
    values (v_sub.id, 'Admin Updated Verification Remarks', auth.uid(), coalesce(v_admin_name, 'Admin'), coalesce(v_add_remarks, v_reason));

  -- C. Exemption Management
  elsif v_action in ('exempt_submission', 'grant_od_exemption', 'grant_student_exemption') then
    if v_sub.id is not null then
      update public.event_certificate_submissions
      set status = 'exempted_by_admin',
          exemption_reason = v_reason,
          additional_remarks = v_add_remarks,
          exempted_by = auth.uid(),
          exempted_at = now(),
          exemption_starts_at = v_starts_at,
          exemption_ends_at = case when v_until_revoked then null else v_ends_at end,
          exemption_scope = v_scope,
          exemption_categories = v_cats,
          exemption_active = true,
          penalty_until = null,
          updated_at = now()
      where id = v_sub.id;

      update public.student_od_restrictions
      set is_active = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where submission_id = v_sub.id and is_active = true;

      insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks, metadata)
      values (v_sub.id, 'Exempted by Admin', auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason,
        jsonb_build_object('scope', v_scope, 'ends_at', v_ends_at, 'until_revoked', v_until_revoked));
    end if;

    if v_student_id is not null and (v_action = 'grant_student_exemption' or v_scope in ('student_time_limited', 'category', 'indefinite')) then
      insert into public.student_od_exemptions (
        student_id, submission_id, exemption_scope, applicable_categories, reason, additional_remarks,
        starts_at, ends_at, until_revoked, is_active, created_by
      ) values (
        v_student_id, v_sub.id, v_scope, v_cats, v_reason, v_add_remarks,
        v_starts_at, case when v_until_revoked then null else v_ends_at end, v_until_revoked, true, auth.uid()
      );
    end if;

    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'Certificate Exemption Granted',
        format('Admin granted a certificate exemption%s. Reason: %s',
          case when v_sub.id is not null then format(' for "%s"', v_sub.event_name) else '' end,
          v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

  elsif v_action in ('restore_exempted_submission', 'revoke_exemption') then
    if v_sub.id is not null then
      update public.event_certificate_submissions
      set exemption_active = false,
          exemption_ends_at = now(),
          status = case
            when exists (select 1 from public.event_certificate_files f where f.submission_id = v_sub.id) then 'pending_verification'
            else 'awaiting_upload'
          end,
          updated_at = now()
      where id = v_sub.id;

      insert into public.event_certificate_history (submission_id, action, actor_user_id, actor_name, remarks)
      values (v_sub.id, 'Admin Revoked Exemption / Restored Requirement', auth.uid(), coalesce(v_admin_name, 'Admin'), v_reason);
    end if;

    if v_exemp_id is not null then
      update public.student_od_exemptions
      set is_active = false, revoked_by = auth.uid(), revoked_at = now(), revoke_reason = v_reason, updated_at = now()
      where id = v_exemp_id;
    elsif v_student_id is not null and v_sub.id is null then
      update public.student_od_exemptions
      set is_active = false, revoked_by = auth.uid(), revoked_at = now(), revoke_reason = v_reason, updated_at = now()
      where student_id = v_student_id and is_active = true;
    end if;

    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'Exemption Revoked by Admin',
        format('Your certificate exemption was revoked by Admin. Reason: %s', v_reason),
        '/student/certificates', 'event_certificate_submissions', v_sub.id);
    end if;

  elsif v_action = 'edit_exemption' then
    if v_exemp_id is not null then
      update public.student_od_exemptions
      set starts_at = v_starts_at,
          ends_at = case when v_until_revoked then null else v_ends_at end,
          until_revoked = v_until_revoked,
          applicable_categories = v_cats,
          reason = v_reason,
          additional_remarks = v_add_remarks,
          updated_at = now()
      where id = v_exemp_id;
    end if;
    if v_sub.id is not null then
      update public.event_certificate_submissions
      set exemption_starts_at = v_starts_at,
          exemption_ends_at = case when v_until_revoked then null else v_ends_at end,
          exemption_reason = v_reason,
          additional_remarks = v_add_remarks,
          exemption_categories = v_cats,
          updated_at = now()
      where id = v_sub.id;
    end if;

  -- B. Restriction Management
  elsif v_action = 'apply_manual_restriction' then
    if v_student_id is null then raise exception 'Student is required.'; end if;
    insert into public.student_od_restrictions (
      student_id, submission_id, restriction_type, reason, starts_at, ends_at, applicable_categories, is_active, created_by
    ) values (
      v_student_id, v_sub.id, 'admin_manual', v_reason, v_starts_at,
      case when v_until_revoked then null else v_ends_at end, v_cats, true, auth.uid()
    );
    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'OD Eligibility Restricted',
        format('Administration placed an OD eligibility restriction on your account: %s', v_reason),
        '/student/dashboard', 'students', v_student_id);
    end if;

  elsif v_action in ('remove_restriction', 'cancel_penalty', 'restore_eligibility') then
    if v_restr_id is not null then
      update public.student_od_restrictions
      set is_active = false, is_suspended = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where id = v_restr_id;
    end if;
    if v_sub.id is not null then
      update public.event_certificate_submissions
      set penalty_until = null, updated_at = now()
      where id = v_sub.id;
      update public.student_od_restrictions
      set is_active = false, is_suspended = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where submission_id = v_sub.id and is_active = true;
    elsif v_student_id is not null and v_restr_id is null then
      update public.student_od_restrictions
      set is_active = false, is_suspended = false, cleared_by = auth.uid(), cleared_at = now(), clear_reason = v_reason, updated_at = now()
      where student_id = v_student_id and is_active = true;
      update public.event_certificate_submissions
      set penalty_until = null, updated_at = now()
      where student_id = v_student_id and penalty_until is not null;
    end if;
    if v_notify and v_student.user_id is not null then
      perform public.safe_insert_notification(v_student.user_id, 'system', 'OD Restriction Lifted by Admin',
        format('Your OD eligibility restriction was cleared by Admin. Reason: %s', v_reason),
        '/student/dashboard', 'students', v_student_id);
    end if;

  elsif v_action = 'suspend_restriction' then
    update public.student_od_restrictions
    set is_suspended = true, suspended_at = now(), suspended_by = auth.uid(), suspend_reason = v_reason, updated_at = now()
    where id = v_restr_id;

  elsif v_action = 'reactivate_restriction' then
    update public.student_od_restrictions
    set is_suspended = false, is_active = true, updated_at = now()
    where id = v_restr_id;

  elsif v_action in ('edit_restriction', 'adjust_penalty_duration') then
    if v_ends_at is null and p_payload->>'duration_days' is not null then
      v_ends_at := coalesce(v_starts_at, now()) + make_interval(days => greatest(1, v_penalty_days));
    end if;
    if v_restr_id is not null then
      update public.student_od_restrictions
      set reason = v_reason,
          starts_at = v_starts_at,
          ends_at = case when v_until_revoked then null else v_ends_at end,
          is_active = (v_until_revoked or v_ends_at is null or v_ends_at > now()),
          updated_by = auth.uid(),
          updated_at = now()
      where id = v_restr_id;
    end if;
    if v_sub.id is not null then
      update public.event_certificate_submissions
      set penalty_until = case when v_until_revoked then null else v_ends_at end,
          updated_at = now()
      where id = v_sub.id;
      update public.student_od_restrictions
      set reason = v_reason,
          starts_at = v_starts_at,
          ends_at = case when v_until_revoked then null else v_ends_at end,
          is_active = (v_until_revoked or v_ends_at is null or v_ends_at > now()),
          updated_by = auth.uid(),
          updated_at = now()
      where submission_id = v_sub.id and restriction_type = 'rejection_penalty';
    end if;

  else
    raise exception 'Unsupported compliance action: %', v_action;
  end if;

  v_elig := case when v_student_id is not null then public.get_student_od_eligibility(v_student_id) else '{}'::jsonb end;
  v_after := jsonb_build_object(
    'action', v_action,
    'ends_at', v_ends_at,
    'until_revoked', v_until_revoked,
    'eligibility_after', v_elig->'eligible',
    'eligibility_reason', v_elig->'reason_code'
  );

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id,
    before_state, after_state, reason, actor_name_snapshot, target_user_id, target_name_snapshot, human_message
  ) values (
    auth.uid(), 'admin', 'admin_' || v_action,
    case when v_sub.id is not null then 'event_certificate_submissions' else 'student_od_restrictions' end,
    coalesce(v_sub.id, v_restr_id, v_exemp_id, v_student_id),
    v_before, v_after, v_reason, v_admin_name, v_student.user_id, v_student.full_name,
    format('Admin (%s) performed %s for %s: %s', coalesce(v_admin_name, 'Admin'), v_action, coalesce(v_student.full_name, 'student'), v_reason)
  );

  return jsonb_build_object('ok', true, 'count', 1, 'eligibility', v_elig);
end;
$$;

-- Keep legacy RPC signature forwarding cleanly to admin_manage_certificate_compliance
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
begin
  return public.admin_manage_certificate_compliance(
    jsonb_build_object(
      'action', case when p_action = 'clear_restriction' then 'remove_restriction' when p_action = 'set_penalty_dates' then 'edit_restriction' else p_action end,
      'student_id', p_student_id,
      'submission_id', p_submission_id,
      'restriction_id', p_restriction_id,
      'submission_ids', coalesce(to_jsonb(p_submission_ids), '[]'::jsonb),
      'reason', p_reason,
      'ends_at', p_ends_at
    )
  );
end;
$$;

-- ── 6. Policy Impact Preview & Scoped Apply RPC ───────────────────────────────
create or replace function public.admin_preview_certificate_policy_impact(p_updates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active_reqs integer;
  v_active_restrs integer;
  v_affected_students integer;
begin
  if not public.has_role('admin') then
    raise exception 'Admin role required.';
  end if;

  select count(*) into v_active_reqs
  from public.event_certificate_submissions
  where status in ('awaiting_upload', 'pending_upload', 'pending_verification', 'submitted', 'rejected', 'resubmission_required');

  select count(*) into v_active_restrs
  from public.student_od_restrictions
  where is_active = true and is_suspended = false;

  select count(distinct student_id) into v_affected_students
  from public.event_certificate_submissions
  where status in ('awaiting_upload', 'pending_upload', 'pending_verification', 'submitted', 'rejected', 'resubmission_required');

  return jsonb_build_object(
    'affected_students', coalesce(v_affected_students, 0),
    'affected_requirements', coalesce(v_active_reqs, 0),
    'affected_restrictions', coalesce(v_active_restrs, 0),
    'proposed_updates', p_updates
  );
end;
$$;

create or replace function public.admin_apply_certificate_policies(
  p_updates jsonb,
  p_apply_scope text default 'future_only',
  p_selected_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_val jsonb;
  v_admin_name text;
begin
  if not public.has_role('admin') then
    raise exception 'Admin role required.';
  end if;

  select full_name into v_admin_name from public.profiles where id = auth.uid();

  for v_key, v_val in select * from jsonb_each(p_updates) loop
    insert into public.system_settings (key, value, updated_by, updated_at)
    values (v_key, v_val, auth.uid(), now())
    on conflict (key) do update
      set value = excluded.value,
          updated_by = auth.uid(),
          updated_at = now();
  end loop;

  if p_apply_scope = 'active_requirements' then
    -- Only re-evaluate non-exempted active requirements safely without overwriting Admin exemptions
    perform public.sync_completed_od_certificate_requirements(null);
  elsif p_apply_scope = 'selected_records' and array_length(p_selected_ids, 1) > 0 then
    update public.event_certificate_submissions
    set updated_at = now()
    where id = any(p_selected_ids) and status <> 'exempted_by_admin';
  end if;

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, after_state, reason, actor_name_snapshot, human_message
  ) values (
    auth.uid(), 'admin', 'admin_update_certificate_policies', 'system_settings',
    jsonb_build_object('scope', p_apply_scope, 'updates', p_updates),
    format('Updated certificate compliance policies (scope: %s)', p_apply_scope),
    v_admin_name,
    format('Admin (%s) updated certificate compliance policies (%s)', coalesce(v_admin_name, 'Admin'), p_apply_scope)
  );

  return jsonb_build_object('ok', true, 'scope', p_apply_scope);
end;
$$;

grant execute on function public.safe_insert_notification(uuid, text, text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_manage_certificate_compliance(jsonb) to authenticated;
grant execute on function public.admin_preview_certificate_policy_impact(jsonb) to authenticated;
grant execute on function public.admin_apply_certificate_policies(jsonb, text, uuid[]) to authenticated;

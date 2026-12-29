-- Migration 0094:
-- Q3: Certificate Draft Privacy & Explicit Atomic Submission
-- Q5: Student-Wise Google Drive Folder Tracking
-- Q6: Faculty Enrolled Students Year/Semester metadata

-- ── 1. Q3: Draft Privacy & Explicit Submission ───────────────────────────────
alter table public.event_certificate_submissions
  drop constraint if exists event_certificate_submissions_status_check;

alter table public.event_certificate_submissions
  add constraint event_certificate_submissions_status_check
  check (status in (
    'awaiting_upload',
    'pending_upload',
    'pending_submission',
    'pending_verification',
    'submitted',
    'verified',
    'rejected',
    'resubmission_required',
    'exempted_by_admin'
  ));

alter table public.event_certificate_files
  add column if not exists is_draft boolean not null default true,
  add column if not exists submitted_version integer not null default 0;

-- Backfill existing submitted/verified/rejected/exempted files as non-draft
update public.event_certificate_files ecf
set is_draft = false,
    submitted_version = greatest(1, ecf.submitted_version)
from public.event_certificate_submissions ecs
where ecs.id = ecf.submission_id
  and ecs.status in ('pending_verification', 'submitted', 'verified', 'rejected', 'resubmission_required', 'exempted_by_admin');

-- Mark awaiting_upload submissions that already have draft files as pending_submission
update public.event_certificate_submissions ecs
set status = 'pending_submission',
    updated_at = now()
where ecs.status in ('awaiting_upload', 'pending_upload')
  and exists (select 1 from public.event_certificate_files ecf where ecf.submission_id = ecs.id);

-- Tighten RLS on event_certificate_files: Event Head/Admin/HOD/AHOD CANNOT see unsubmitted drafts
drop policy if exists ecf_select on public.event_certificate_files;
create policy ecf_select on public.event_certificate_files
for select to authenticated
using (
  exists (
    select 1 from public.event_certificate_submissions ecs
    left join public.students s on s.id = ecs.student_id
    where ecs.id = submission_id
      and (
        s.user_id = auth.uid()
        or (
          event_certificate_files.is_draft = false
          and ecs.status not in ('awaiting_upload', 'pending_upload', 'pending_submission')
          and (
            ecs.responsible_user_id = auth.uid()
            or public.is_admin()
            or public.has_role('event_head')
            or public.has_role('hod')
            or public.has_role('ahod')
          )
        )
      )
  )
);

-- Tighten private Storage RLS on bucket 'event-certificates': deny draft file downloads to non-owners
drop policy if exists event_certs_storage_select on storage.objects;
create policy event_certs_storage_select on storage.objects
for select to authenticated
using (
  bucket_id = 'event-certificates'
  and (
    owner = auth.uid()
    or exists (
      select 1
      from public.event_certificate_files ecf
      join public.event_certificate_submissions ecs on ecs.id = ecf.submission_id
      where ecf.storage_path = storage.objects.name
        and ecf.is_draft = false
        and ecs.status not in ('awaiting_upload', 'pending_upload', 'pending_submission')
        and (
          ecs.responsible_user_id = auth.uid()
          or public.is_admin()
          or public.has_role('event_head')
          or public.has_role('hod')
          or public.has_role('ahod')
        )
    )
  )
);

-- Atomic RPC for student explicit certificate submission
create or replace function public.submit_event_certificates(p_submission_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.event_certificate_submissions%rowtype;
  v_student public.students%rowtype;
  v_file_count integer := 0;
  v_next_ver integer := 1;
  v_eh_user uuid;
begin
  select * into v_sub
  from public.event_certificate_submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'Certificate submission record not found.';
  end if;

  select * into v_student
  from public.students
  where id = v_sub.student_id and is_active = true;

  if not found or v_student.user_id <> auth.uid() then
    raise exception 'You are not authorized to submit this certificate.';
  end if;

  if v_sub.status in ('verified', 'exempted_by_admin') then
    raise exception 'This certificate submission is already finalized.';
  end if;

  if v_sub.status = 'pending_verification' and not exists (
    select 1 from public.event_certificate_files where submission_id = v_sub.id and is_draft = true
  ) then
    return jsonb_build_object('ok', true, 'already_submitted', true, 'status', v_sub.status);
  end if;

  select count(*) into v_file_count
  from public.event_certificate_files
  where submission_id = v_sub.id;

  if v_file_count = 0 then
    raise exception 'Upload at least one certificate file before submitting.';
  end if;

  select coalesce(max(submitted_version), 0) + 1 into v_next_ver
  from public.event_certificate_files
  where submission_id = v_sub.id;

  update public.event_certificate_files
  set is_draft = false,
      submitted_version = v_next_ver,
      drive_sync_status = 'pending',
      updated_at = now()
  where submission_id = v_sub.id;

  update public.event_certificate_submissions
  set status = 'pending_verification',
      submitted_at = now(),
      drive_sync_status = 'pending',
      drive_sync_error = null,
      updated_at = now()
  where id = v_sub.id;

  insert into public.event_certificate_history (
    submission_id, action, actor_user_id, actor_name, remarks, metadata
  ) values (
    v_sub.id,
    'Submitted Certificates for Verification',
    auth.uid(),
    v_student.full_name,
    format('%s certificate file(s) submitted (v%s)', v_file_count, v_next_ver),
    jsonb_build_object('version', v_next_ver, 'file_count', v_file_count)
  );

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
    perform public.safe_insert_notification(
      v_eh_user,
      'event_status',
      'Post-Event Certificate Submitted',
      format('%s (%s) submitted certificate(s) for "%s" (%s).', v_student.full_name, v_student.register_no, v_sub.event_name, coalesce(v_sub.od_pass_id, 'OD Pass')),
      '/event-head/certificates',
      'event_certificate_submissions',
      v_sub.id
    );
  end if;

  return jsonb_build_object('ok', true, 'status', 'pending_verification', 'version', v_next_ver, 'file_count', v_file_count);
end;
$$;

grant execute on function public.submit_event_certificates(uuid) to authenticated;

-- Ensure pending_submission is also treated as blocking in get_student_od_eligibility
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

  update public.student_od_restrictions
  set is_active = false, updated_at = now()
  where student_id = v_student_id and is_active = true and ends_at is not null and ends_at <= now();

  update public.student_od_exemptions
  set is_active = false, updated_at = now()
  where student_id = v_student_id and is_active = true and until_revoked = false and ends_at is not null and ends_at <= now();

  update public.event_certificate_submissions ecs
  set exemption_active = false,
      status = case
        when exists (select 1 from public.event_certificate_files f where f.submission_id = ecs.id and f.is_draft = false) then 'pending_verification'
        when exists (select 1 from public.event_certificate_files f where f.submission_id = ecs.id) then 'pending_submission'
        else 'awaiting_upload'
      end,
      updated_at = now()
  where ecs.student_id = v_student_id
    and ecs.status = 'exempted_by_admin'
    and ecs.exemption_ends_at is not null
    and ecs.exemption_ends_at <= now();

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
        ecs.status in ('awaiting_upload', 'pending_upload', 'pending_submission', 'rejected', 'resubmission_required')
        or (v_require_eh and ecs.status in ('pending_verification', 'submitted'))
        or (ecs.penalty_until is not null and ecs.penalty_until > now())
      );
  end if;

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
    bool_or(ecs.status in ('awaiting_upload', 'pending_upload', 'pending_submission')),
    bool_or(ecs.status in ('pending_verification', 'submitted')),
    min(ecs.event_name)
  into v_has_rejected, v_has_awaiting, v_has_pending_ver, v_first_event
  from public.event_certificate_submissions ecs
  where ecs.student_id = v_student_id
    and ecs.is_mandatory = true
    and (
      ecs.status in ('awaiting_upload', 'pending_upload', 'pending_submission', 'pending_verification', 'submitted', 'rejected', 'resubmission_required')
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
    v_message := format('Upload and submit your mandatory post-event certificate for "%s" in My Certificates before applying for a new OD.', coalesce(v_first_event, 'completed OD'));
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

-- ── 2. Q5: Student-Wise Google Drive Folder Tracking ─────────────────────────
alter table public.google_drive_configs
  add column if not exists last_synced_at timestamptz;

create table if not exists public.google_drive_student_folders (
  id uuid primary key default gen_random_uuid(),
  config_id uuid not null references public.google_drive_configs(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  roll_no text not null,
  student_name text not null,
  drive_folder_id text not null,
  drive_folder_url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (config_id, student_id)
);

create index if not exists idx_gdsf_config on public.google_drive_student_folders(config_id);
alter table public.google_drive_student_folders enable row level security;

drop policy if exists gdsf_admin_eh_select on public.google_drive_student_folders;
create policy gdsf_admin_eh_select on public.google_drive_student_folders
  for select to authenticated
  using (public.has_role('admin') or public.has_role('event_head'));

-- ── 3. Q6: Enrich get_faculty_enrolled_subjects_and_students with year & semester ─
drop function if exists public.get_faculty_enrolled_subjects_and_students();
create or replace function public.get_faculty_enrolled_subjects_and_students()
returns table (
  subject_id uuid,
  subject_code text,
  subject_name text,
  subject_type text,
  schedule_key text,
  teaching_group text,
  student_group text,
  session_type text,
  student_id uuid,
  register_number text,
  roll_no text,
  full_name text,
  email text,
  department_name text,
  section text,
  class_name text,
  year_of_study integer,
  semester_label text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_faculty_id uuid;
begin
  select f.id into v_faculty_id
  from public.faculty f
  where f.user_id = auth.uid()
    and f.is_active = true
  limit 1;

  if v_faculty_id is null then
    return;
  end if;

  return query
  select distinct on (so.id, s.id, ct_info.session_type)
    sub.id as subject_id,
    sub.subject_code,
    sub.subject_name,
    sub.subject_type::text,
    coalesce(so.schedule_key, fsa.schedule_key, ssa.schedule_key) as schedule_key,
    coalesce(ct_info.teaching_group, nullif(split_part(coalesce(so.schedule_key, ssa.schedule_key, ''), '-', 3), ''), 'Group 1') as teaching_group,
    ssa.student_group,
    coalesce(ct_info.session_type, case when sub.subject_type = 'lab' then 'lab' else 'theory' end) as session_type,
    s.id as student_id,
    coalesce(s.register_no, s.roll_no) as register_number,
    s.roll_no,
    s.full_name,
    s.email,
    coalesce(d.name, 'Information Technology') as department_name,
    coalesce(s.section, cls.section, '') as section,
    coalesce(cls.display_name, 'Year 3 - Sec ' || coalesce(s.section, '')) as class_name,
    coalesce(s.year_of_study, 3) as year_of_study,
    coalesce(sem.label, 'Semester 6') as semester_label
  from public.faculty_subject_assignments fsa
  join public.subject_offerings so on so.id = fsa.subject_offering_id and so.is_active = true
  join public.subjects sub on sub.id = so.subject_id and sub.is_active = true
  join public.student_subject_assignments ssa
    on ssa.subject_offering_id = so.id
   and ssa.academic_year_id = fsa.academic_year_id
   and ssa.semester_id = fsa.semester_id
   and ssa.is_active = true
  join public.students s on s.id = ssa.student_id and s.is_active = true
  left join public.classes cls on cls.id = s.class_id
  left join public.departments d on d.id = s.department_id
  left join public.semesters sem on sem.id = s.semester_id
  left join lateral (
    select ct.teaching_group, ct.session_type
    from public.class_timetable ct
    join public.timetable_versions tv on tv.id = ct.timetable_version_id and tv.status = 'published'
    where ct.faculty_id = v_faculty_id
      and ct.subject_id = sub.id
      and (ct.allocation_id is null or so.schedule_key is null or ct.allocation_id = so.schedule_key)
      and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
    order by case when ct.student_group = ssa.student_group then 0 else 1 end
    limit 1
  ) ct_info on true
  where fsa.faculty_id = v_faculty_id
    and fsa.is_active = true
  order by so.id, s.id, ct_info.session_type, s.roll_no asc;
end;
$$;

revoke all on function public.get_faculty_enrolled_subjects_and_students() from public;
grant execute on function public.get_faculty_enrolled_subjects_and_students() to authenticated;

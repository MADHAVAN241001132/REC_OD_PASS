-- Migration 0031: P0 Bulk Import Commit + Auth Provisioning RPC, System Settings Audit & Enforcement, OD Categories, and Pass-ID Public QR Verification

-- 1. Account activation tracking on profiles
alter table public.profiles
  add column if not exists activated_at timestamptz;

-- 2. Centralized OD Categories table
create table if not exists public.od_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  is_active boolean not null default true,
  display_order integer not null default 100,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_od_categories_updated_at on public.od_categories;
create trigger trg_od_categories_updated_at
before update on public.od_categories
for each row execute function public.set_updated_at();

alter table public.od_categories enable row level security;

drop policy if exists "od_categories_read" on public.od_categories;
create policy "od_categories_read" on public.od_categories for select to authenticated
using (true);

drop policy if exists "od_categories_admin_write" on public.od_categories;
create policy "od_categories_admin_write" on public.od_categories for all to authenticated
using (public.is_admin()) with check (public.is_admin());

insert into public.od_categories (name, description, display_order, is_active) values
  ('Technical Symposium', 'Inter-college technical symposiums and tech fests', 10, true),
  ('Hackathon', '24-hour or multi-day coding hackathons', 20, true),
  ('Workshop', 'Hands-on technical or skill-development workshops', 30, true),
  ('Seminar', 'Academic seminars and guest lectures', 40, true),
  ('Conference', 'National and international academic conferences', 50, true),
  ('Paper Presentation', 'Research paper and poster presentations', 60, true),
  ('Project Competition', 'Innovation challenges and project expos', 70, true),
  ('Sports Event', 'University, zonal, state, or national sports events', 80, true),
  ('Cultural Event', 'Inter-collegiate cultural competitions', 90, true),
  ('Placement Drive', 'Campus recruitment and placement interviews', 100, true),
  ('Internship', 'Industry internship evaluations and visits', 110, true),
  ('Industrial Visit', 'Departmental or course-related industrial visits', 120, true),
  ('College Official Duty', 'Official institutional duties assigned by REC', 130, true),
  ('NSS Activities', 'National Service Scheme outreach and camps', 140, true),
  ('NCC Activities', 'National Cadet Corps parades and camps', 150, true),
  ('Other', 'Other authorized academic or institutional activity', 999, true)
on conflict (name) do nothing;

-- 3. System Settings Audit History & Enforcement
create table if not exists public.system_settings_audit (
  id uuid primary key default gen_random_uuid(),
  setting_key text not null,
  previous_value jsonb,
  new_value jsonb not null,
  modified_by uuid references public.profiles(id),
  modified_at timestamptz not null default now()
);

alter table public.system_settings_audit enable row level security;

drop policy if exists "system_settings_audit_admin_read" on public.system_settings_audit;
create policy "system_settings_audit_admin_read" on public.system_settings_audit for select to authenticated
using (public.is_admin() or public.has_role('hod'));

create or replace function public.log_system_setting_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.value is distinct from new.value then
    insert into public.system_settings_audit (setting_key, previous_value, new_value, modified_by)
    values (new.key, old.value, new.value, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_system_settings_audit on public.system_settings;
create trigger trg_system_settings_audit
after update on public.system_settings
for each row execute function public.log_system_setting_change();

-- Ensure all canonical system settings exist
insert into public.system_settings (key, value, description) values
  ('allow_past_date_od', 'true'::jsonb, 'Allow students to submit Retrospective OD applications for past/attended dates.'),
  ('enforce_separation_of_duties', 'false'::jsonb, 'Prevent the same multi-role staff member from approving multiple stages of the same OD request.'),
  ('hod_require_approval_letter', 'false'::jsonb, 'Obsolete legacy letter upload flag (replaced by mandatory HOD Digital Signature).'),
  ('hod_require_digital_signature', 'true'::jsonb, 'Require configured HOD Digital Signature for final OD approval.'),
  ('hod_require_proof_view', 'true'::jsonb, 'Require mandatory supporting proof review before approval or rejection.'),
  ('institutional_timezone', '"Asia/Kolkata"'::jsonb, 'Authoritative institutional timezone for dates, timetables, and QR validity.'),
  ('max_reapply_attempts', '2'::jsonb, 'Maximum number of reapplication attempts allowed after OD rejection.'),
  ('temp_password_policy', '"Rec@2026"'::jsonb, 'Default temporary onboarding password policy for bulk-imported accounts.')
on conflict (key) do nothing;

create or replace function public.admin_update_system_settings(p_updates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_val jsonb;
  v_old jsonb;
  v_updated integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Only Administrators can modify system settings.';
  end if;

  for v_key, v_val in select * from jsonb_each(p_updates)
  loop
    -- Enforce non-bypassable institutional security policies
    if v_key in ('hod_require_digital_signature', 'hod_require_proof_view') and v_val = 'false'::jsonb then
      raise exception 'Mandatory proof review and HOD digital signature cannot be disabled.';
    end if;

    if v_key = 'max_reapply_attempts' then
      if (v_val::text)::integer < 0 or (v_val::text)::integer > 10 then
        raise exception 'Max reapplication attempts must be between 0 and 10.';
      end if;
    end if;

    select value into v_old from public.system_settings where key = v_key;

    insert into public.system_settings (key, value, updated_by)
    values (v_key, v_val, auth.uid())
    on conflict (key) do update
    set value = excluded.value,
        updated_by = auth.uid(),
        updated_at = now();

    if v_old is distinct from v_val then
      v_updated := v_updated + 1;
      perform public.write_audit_log(
        auth.uid(), 'admin', 'update_system_setting', 'system_settings', null,
        jsonb_build_object('key', v_key, 'value', v_old),
        jsonb_build_object('key', v_key, 'value', v_val),
        null
      );
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'updated', v_updated);
end;
$$;

-- 4. Update verify_od_pass_public to accept Pass ID OR verification_token
create or replace function public.verify_od_pass_public(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_validity public.pass_validity_state;
  v_lookup text := trim(coalesce(p_token, ''));
begin
  if char_length(v_lookup) < 4 then
    return jsonb_build_object('found', false, 'validity', 'invalid');
  end if;

  select * into v_pass
  from public.od_passes
  where upper(pass_id) = upper(v_lookup)
     or verification_token = v_lookup
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'validity', 'invalid');
  end if;

  v_validity := public.compute_pass_validity(
    v_pass.start_date, v_pass.end_date, v_pass.start_time, v_pass.end_time, v_pass.is_revoked
  );

  select * into v_student from public.students where id = v_pass.student_id;
  select * into v_dept from public.departments where id = v_pass.department_id;

  return jsonb_build_object(
    'found', true,
    'validity', v_validity,
    'pass_id', v_pass.pass_id,
    'application_category', v_pass.application_category,
    'student_name', v_student.full_name,
    'roll_no', v_student.roll_no,
    'department', v_dept.name,
    'year_of_study', v_student.year_of_study,
    'section', v_student.section,
    'od_type', v_pass.od_type,
    'event_or_activity_name', v_pass.event_or_activity_name,
    'start_date', v_pass.start_date,
    'end_date', v_pass.end_date,
    'start_time', v_pass.start_time,
    'end_time', v_pass.end_time,
    'hod_name', v_pass.hod_name,
    'hod_designation', v_pass.hod_designation,
    'approval_reference', v_pass.approval_reference,
    'approved_at', v_pass.approved_at,
    'is_revoked', v_pass.is_revoked
  );
end;
$$;

-- 5. Phone normalization helper (+91XXXXXXXXXX)
create or replace function public.normalize_indian_phone(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  v_digits text;
begin
  if p_raw is null or char_length(trim(p_raw)) = 0 then
    return null;
  end if;
  v_digits := regexp_replace(trim(p_raw), '[^0-9]', '', 'g');
  if char_length(v_digits) = 12 and left(v_digits, 2) = '91' then
    v_digits := substr(v_digits, 3);
  elsif char_length(v_digits) = 11 and left(v_digits, 1) = '0' then
    v_digits := substr(v_digits, 2);
  end if;
  if char_length(v_digits) <> 10 then
    raise exception 'Mobile number must be exactly 10 digits (got %)', p_raw;
  end if;
  return '+91' || v_digits;
end;
$$;

-- 6. Internal helper to provision or link an Auth user safely (temp password Rec@2026, must_change_password=true)
create or replace function public.provision_auth_user_internal(
  p_email text,
  p_full_name text,
  p_role public.app_role,
  p_phone text default null,
  p_department_id uuid default null,
  p_class_id uuid default null,
  p_temp_password text default 'Rec@2026'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_email text := lower(trim(p_email));
  v_uid uuid;
  v_auth_created boolean := false;
  v_phone text;
  v_enc_pw text;
begin
  if v_email is null or position('@' in v_email) = 0 then
    raise exception 'Valid email address is required';
  end if;

  v_phone := public.normalize_indian_phone(p_phone);

  select id into v_uid from auth.users where lower(email) = v_email limit 1;

  if v_uid is null then
    v_uid := gen_random_uuid();
    v_enc_pw := extensions.crypt(coalesce(nullif(trim(p_temp_password), ''), 'Rec@2026'), extensions.gen_salt('bf'));

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000',
      v_uid, 'authenticated', 'authenticated', v_email, v_enc_pw,
      now(), '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', trim(p_full_name)),
      now(), now(), '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_uid,
      jsonb_build_object('sub', v_uid::text, 'email', v_email),
      'email', v_uid::text, now(), now(), now()
    );

    v_auth_created := true;

    insert into public.profiles (
      id, full_name, email, phone_number, is_active, must_change_password
    ) values (
      v_uid, trim(p_full_name), v_email, v_phone, true, true
    )
    on conflict (id) do update
    set full_name = excluded.full_name,
        phone_number = coalesce(excluded.phone_number, public.profiles.phone_number);
  else
    -- Existing auth user: DO NOT reset password; preserve existing credentials
    insert into public.profiles (
      id, full_name, email, phone_number, is_active, must_change_password
    ) values (
      v_uid, trim(p_full_name), v_email, v_phone, true, true
    )
    on conflict (id) do update
    set phone_number = coalesce(excluded.phone_number, public.profiles.phone_number);
  end if;

  insert into public.user_roles (user_id, role, department_id, class_id, is_primary, is_active)
  values (v_uid, p_role, p_department_id, p_class_id, v_auth_created, true)
  on conflict (user_id, role) do update
  set is_active = true,
      department_id = coalesce(excluded.department_id, public.user_roles.department_id),
      class_id = coalesce(excluded.class_id, public.user_roles.class_id);

  insert into public.login_identifiers (user_id, identifier_type, identifier_value)
  values (v_uid, 'email', v_email)
  on conflict (identifier_type, normalized_value) do nothing;

  insert into public.account_security_settings (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  return jsonb_build_object('user_id', v_uid, 'auth_created', v_auth_created);
end;
$$;

-- 7. Complete Server-Side Bulk Import Commit RPC (replaces failing Edge Function)
create or replace function public.admin_bulk_import_commit(
  p_dataset_type text,
  p_file_name text,
  p_file_sha256 text,
  p_idempotency_key text,
  p_duplicate_mode text default 'skip',
  p_rows jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_upload_id uuid;
  v_existing_upload public.academic_upload_history%rowtype;
  v_row jsonb;
  v_idx integer := 0;
  v_row_num integer;
  v_created_count integer := 0;
  v_auth_created_count integer := 0;
  v_existing_count integer := 0;
  v_failed_count integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_results jsonb := '[]'::jsonb;

  v_ay_id uuid;
  v_sem_id uuid;
  v_dept_id uuid;
  v_class_id uuid;
  v_year_num integer;
  v_section text;
  v_email text;
  v_roll_no text;
  v_staff_id text;
  v_full_name text;
  v_phone text;
  v_role public.app_role;
  v_prov jsonb;
  v_uid uuid;
  v_stu_id uuid;
  v_fac_id uuid;
  v_subj_id uuid;
  v_off_id uuid;
  v_err_msg text;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required for bulk import.';
  end if;

  select * into v_existing_upload
  from public.academic_upload_history
  where idempotency_key = p_idempotency_key;

  if found and v_existing_upload.status = 'committed' then
    return jsonb_build_object(
      'upload_id', v_existing_upload.id,
      'duplicate_batch', true,
      'error', 'This exact batch has already been committed. Upload a modified selection or file to commit new records.'
    );
  end if;

  insert into public.academic_upload_history (
    dataset_type, file_name, file_sha256, idempotency_key,
    duplicate_mode, total_rows, status, uploaded_by
  ) values (
    p_dataset_type, p_file_name, p_file_sha256, p_idempotency_key,
    coalesce(p_duplicate_mode, 'skip'), jsonb_array_length(p_rows), 'staged', auth.uid()
  )
  on conflict (idempotency_key) do update
  set total_rows = excluded.total_rows,
      duplicate_mode = excluded.duplicate_mode
  returning id into v_upload_id;

  -- Default active academic year & semester
  select id into v_ay_id from public.academic_years where is_current = true limit 1;
  select id into v_sem_id from public.semesters where is_current = true limit 1;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_idx := v_idx + 1;
    v_row_num := coalesce((v_row->>'_row_number')::integer, v_idx + 1);
    v_err_msg := null;

    begin
      if p_dataset_type = 'students' then
        v_roll_no := upper(trim(coalesce(v_row->>'roll_no', '')));
        v_full_name := trim(coalesce(v_row->>'full_name', ''));
        v_email := lower(trim(coalesce(v_row->>'email', v_roll_no || '@rajalakshmi.edu.in')));
        v_year_num := coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1);
        v_section := upper(trim(coalesce(v_row->>'section', 'A')));
        v_phone := nullif(trim(coalesce(v_row->>'phone_number', v_row->>'mobile', '')), '');

        if v_roll_no = '' or v_full_name = '' then
          raise exception 'roll_no and full_name are required';
        end if;

        select id into v_dept_id from public.departments
        where upper(code) = upper(trim(coalesce(v_row->>'department_code', '')))
           or lower(name) = lower(trim(coalesce(v_row->>'department_code', '')))
        limit 1;
        if v_dept_id is null then
          raise exception 'Department not found: %', coalesce(v_row->>'department_code', '');
        end if;

        if nullif(trim(coalesce(v_row->>'academic_year', '')), '') is not null then
          select id into v_ay_id from public.academic_years
          where label = trim(v_row->>'academic_year') limit 1;
        end if;
        if v_ay_id is null or v_sem_id is null then
          raise exception 'Active Academic Year and Semester must be configured first';
        end if;

        -- Ensure class exists
        insert into public.classes (department_id, academic_year_id, semester_id, year_of_study, section)
        values (v_dept_id, v_ay_id, v_sem_id, v_year_num, v_section)
        on conflict (department_id, academic_year_id, semester_id, year_of_study, section) do nothing;

        select id into v_class_id from public.classes
        where department_id = v_dept_id and academic_year_id = v_ay_id
          and semester_id = v_sem_id and year_of_study = v_year_num and section = v_section
        limit 1;

        select id into v_stu_id from public.students where upper(roll_no) = v_roll_no limit 1;
        if v_stu_id is not null then
          v_existing_count := v_existing_count + 1;
          if p_duplicate_mode = 'reject' then
            raise exception 'Duplicate roll_no already exists: %', v_roll_no;
          end if;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'existing', 'identifier', v_roll_no, 'message', 'Student already exists (preserved)');
        else
          v_prov := public.provision_auth_user_internal(v_email, v_full_name, 'student', v_phone, v_dept_id, v_class_id, 'Rec@2026');
          v_uid := (v_prov->>'user_id')::uuid;
          if (v_prov->>'auth_created')::boolean then
            v_auth_created_count := v_auth_created_count + 1;
          end if;

          insert into public.login_identifiers (user_id, identifier_type, identifier_value)
          values (v_uid, 'roll_no', v_roll_no)
          on conflict (identifier_type, normalized_value) do nothing;

          insert into public.students (
            user_id, roll_no, register_no, full_name, email,
            department_id, academic_year_id, semester_id, year_of_study, section, class_id, is_active
          ) values (
            v_uid, v_roll_no, nullif(trim(coalesce(v_row->>'register_no', '')), ''),
            v_full_name, v_email, v_dept_id, v_ay_id, v_sem_id, v_year_num, v_section, v_class_id, true
          ) returning id into v_stu_id;

          insert into public.student_enrollments (
            student_id, class_id, academic_year_id, semester_id, department_id, year_of_study, section
          ) values (
            v_stu_id, v_class_id, v_ay_id, v_sem_id, v_dept_id, v_year_num, v_section
          ) on conflict do nothing;

          v_created_count := v_created_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_roll_no, 'email', v_email, 'auth_created', (v_prov->>'auth_created')::boolean);
        end if;

      elsif p_dataset_type in ('faculty', 'bulk_users') then
        v_staff_id := upper(trim(coalesce(v_row->>'staff_id', v_row->>'identifier', '')));
        v_full_name := trim(coalesce(v_row->>'full_name', ''));
        v_email := lower(trim(coalesce(v_row->>'email', '')));
        v_phone := nullif(trim(coalesce(v_row->>'phone_number', v_row->>'mobile', '')), '');
        v_role := coalesce(nullif(lower(trim(coalesce(v_row->>'role', 'faculty'))), '')::public.app_role, 'faculty'::public.app_role);

        if v_full_name = '' or v_email = '' then
          raise exception 'full_name and valid email are required';
        end if;

        if nullif(trim(coalesce(v_row->>'department_code', '')), '') is not null then
          select id into v_dept_id from public.departments
          where upper(code) = upper(trim(v_row->>'department_code')) limit 1;
        end if;

        select id into v_uid from auth.users where lower(email) = v_email limit 1;
        if v_uid is not null and p_duplicate_mode = 'reject' then
          v_existing_count := v_existing_count + 1;
          raise exception 'Duplicate email already exists: %', v_email;
        end if;

        v_prov := public.provision_auth_user_internal(v_email, v_full_name, v_role, v_phone, v_dept_id, null, 'Rec@2026');
        v_uid := (v_prov->>'user_id')::uuid;
        if (v_prov->>'auth_created')::boolean then
          v_auth_created_count := v_auth_created_count + 1;
        else
          v_existing_count := v_existing_count + 1;
        end if;

        if v_staff_id <> '' then
          insert into public.login_identifiers (user_id, identifier_type, identifier_value)
          values (v_uid, 'staff_id', v_staff_id)
          on conflict (identifier_type, normalized_value) do nothing;

          if v_dept_id is not null and v_role in ('faculty', 'class_incharge', 'mentor', 'ahod', 'hod', 'event_head') then
            insert into public.faculty (user_id, staff_id, full_name, email, department_id, designation, is_active)
            values (v_uid, v_staff_id, v_full_name, v_email, v_dept_id, coalesce(nullif(trim(v_row->>'designation'), ''), 'Assistant Professor'), true)
            on conflict (staff_id) do nothing;
          end if;
        end if;

        if (v_prov->>'auth_created')::boolean then
          v_created_count := v_created_count + 1;
        end if;
        v_results := v_results || jsonb_build_object(
          'row', v_row_num,
          'status', case when (v_prov->>'auth_created')::boolean then 'created' else 'existing' end,
          'identifier', coalesce(nullif(v_staff_id, ''), v_email),
          'email', v_email,
          'auth_created', (v_prov->>'auth_created')::boolean
        );

      elsif p_dataset_type = 'subjects' then
        select id into v_dept_id from public.departments
        where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        if v_dept_id is null then
          raise exception 'Department not found: %', coalesce(v_row->>'department_code', '');
        end if;
        insert into public.subjects (
          subject_code, subject_name, department_id, academic_year_id, semester_id, year_of_study, subject_type
        ) values (
          upper(trim(v_row->>'subject_code')),
          trim(v_row->>'subject_name'),
          v_dept_id,
          v_ay_id,
          v_sem_id,
          coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1),
          coalesce(nullif(lower(trim(v_row->>'subject_type')), ''), 'core')
        )
        on conflict (subject_code, department_id, academic_year_id, semester_id) do nothing;
        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'subject_code');

      elsif p_dataset_type = 'faculty_subject_mapping' then
        select id into v_fac_id from public.faculty where upper(staff_id) = upper(trim(coalesce(v_row->>'staff_id', ''))) limit 1;
        select id into v_subj_id from public.subjects where upper(subject_code) = upper(trim(coalesce(v_row->>'subject_code', ''))) limit 1;
        select id into v_dept_id from public.departments where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        select id into v_class_id from public.classes
        where department_id = v_dept_id
          and year_of_study = coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1)
          and section = upper(trim(coalesce(v_row->>'section', 'A')))
        limit 1;

        if v_fac_id is null or v_subj_id is null or v_class_id is null then
          raise exception 'Faculty, Subject, or Class not found for mapping';
        end if;

        insert into public.subject_offerings (subject_id, class_id, student_group)
        values (v_subj_id, v_class_id, coalesce(nullif(trim(v_row->>'student_group'), ''), 'ALL'))
        on conflict (subject_id, class_id, student_group) do nothing;

        select id into v_off_id from public.subject_offerings
        where subject_id = v_subj_id and class_id = v_class_id
        limit 1;

        insert into public.faculty_subject_assignments (faculty_id, subject_offering_id, academic_year_id, semester_id)
        values (v_fac_id, v_off_id, v_ay_id, v_sem_id)
        on conflict do nothing;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');

      else
        -- Stage generic datasets cleanly
        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created');
      end if;

      insert into public.import_staging_records (
        upload_id, row_number, raw_payload, normalized_payload, is_valid, validation_errors
      ) values (
        v_upload_id, v_row_num, v_row, v_row, true, '[]'::jsonb
      );
    exception when others then
      v_err_msg := SQLERRM;
      v_failed_count := v_failed_count + 1;
      v_errors := v_errors || jsonb_build_object('row', v_row_num, 'message', v_err_msg);
      v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'failed', 'error', v_err_msg);

      insert into public.import_staging_records (
        upload_id, row_number, raw_payload, normalized_payload, is_valid, validation_errors
      ) values (
        v_upload_id, v_row_num, v_row, v_row, false, jsonb_build_array(v_err_msg)
      );

      insert into public.academic_import_errors (upload_id, row_number, field_name, error_message, raw_value)
      values (v_upload_id, v_row_num, 'row', v_err_msg, v_row::text);
    end;
  end loop;

  update public.academic_upload_history
  set valid_rows = v_created_count + v_existing_count,
      invalid_rows = v_failed_count,
      committed_rows = v_created_count,
      status = case when v_created_count > 0 or v_failed_count = 0 then 'committed' else 'failed' end,
      committed_at = case when v_created_count > 0 or v_failed_count = 0 then now() else null end
  where id = v_upload_id;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'bulk_import_commit', 'academic_upload_history', v_upload_id,
    null,
    jsonb_build_object(
      'dataset_type', p_dataset_type,
      'total', jsonb_array_length(p_rows),
      'created', v_created_count,
      'auth_created', v_auth_created_count,
      'existing', v_existing_count,
      'failed', v_failed_count
    ),
    null
  );

  return jsonb_build_object(
    'upload_id', v_upload_id,
    'total', jsonb_array_length(p_rows),
    'validCount', v_created_count,
    'createdCount', v_created_count,
    'authCreatedCount', v_auth_created_count,
    'existingCount', v_existing_count,
    'invalidCount', v_failed_count,
    'failedCount', v_failed_count,
    'errors', v_errors,
    'results', v_results
  );
end;
$$;

revoke all on function public.admin_update_system_settings(jsonb) from public;
grant execute on function public.admin_update_system_settings(jsonb) to authenticated;

revoke all on function public.admin_bulk_import_commit(text, text, text, text, text, jsonb) from public;
grant execute on function public.admin_bulk_import_commit(text, text, text, text, text, jsonb) to authenticated;

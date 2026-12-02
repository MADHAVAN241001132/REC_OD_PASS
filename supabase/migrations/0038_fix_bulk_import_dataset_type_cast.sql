-- Fix enum casts in admin_bulk_import_commit for dataset_type (public.import_dataset_type)
-- and status (public.import_status).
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

  if found and v_existing_upload.status = 'committed'::public.import_status then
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
    p_dataset_type::public.import_dataset_type, p_file_name, p_file_sha256, p_idempotency_key,
    coalesce(p_duplicate_mode, 'skip'), jsonb_array_length(p_rows), 'staged'::public.import_status, auth.uid()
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
      status = case when v_created_count > 0 or v_failed_count = 0 then 'committed'::public.import_status else 'failed'::public.import_status end,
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

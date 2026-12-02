-- Complete 12-dataset Bulk Academic Import, Dynamic Multi-Role Parsing,
-- Composite Timetable Validation, Conflict Detection, and Auto-Mapping Sync.

create or replace function public.parse_role_aliases(p_roles_text text)
returns public.app_role[]
language plpgsql
immutable
as $$
declare
  v_raw text := trim(coalesce(p_roles_text, ''));
  v_tok text;
  v_norm text;
  v_role public.app_role;
  v_out public.app_role[] := '{}';
begin
  if v_raw = '' then
    return array['faculty'::public.app_role];
  end if;

  for v_tok in select trim(x) from unnest(regexp_split_to_array(v_raw, '[,;|]+')) as x
  loop
    continue when v_tok = '';
    v_norm := lower(regexp_replace(v_tok, '[\s_-]+', ' ', 'g'));
    v_role := case v_norm
      when 'fac' then 'faculty'::public.app_role
      when 'faculty' then 'faculty'::public.app_role
      when 'ci' then 'class_incharge'::public.app_role
      when 'class incharge' then 'class_incharge'::public.app_role
      when 'class admin' then 'class_incharge'::public.app_role
      when 'men' then 'mentor'::public.app_role
      when 'mentor' then 'mentor'::public.app_role
      when 'ahod' then 'ahod'::public.app_role
      when 'dept head' then 'ahod'::public.app_role
      when 'department head' then 'ahod'::public.app_role
      when 'hod' then 'hod'::public.app_role
      when 'head of department' then 'hod'::public.app_role
      when 'eh' then 'event_head'::public.app_role
      when 'event head' then 'event_head'::public.app_role
      when 'admin' then 'admin'::public.app_role
      when 'administrator' then 'admin'::public.app_role
      else null
    end;

    if v_role is null then
      raise exception 'Unsupported role alias "%". Allowed: Faculty (FAC), Class Incharge (CI), Mentor (MEN), AHOD, HOD, Event Head (EH), Admin.', v_tok;
    end if;

    if not (v_role = any(v_out)) then
      v_out := array_append(v_out, v_role);
    end if;
  end loop;

  if array_length(v_out, 1) is null then
    return array['faculty'::public.app_role];
  end if;
  return v_out;
end;
$$;

create or replace function public.resolve_staff_user(p_staff_id text)
returns table(user_id uuid, faculty_id uuid, full_name text, email text, department_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(f.user_id, li.user_id) as user_id,
    f.id as faculty_id,
    coalesce(f.full_name, p.full_name) as full_name,
    coalesce(f.email, p.email) as email,
    f.department_id as department_id
  from (select upper(trim(coalesce(p_staff_id, ''))) as sid) inp
  left join public.faculty f on upper(f.staff_id) = inp.sid
  left join public.login_identifiers li on li.normalized_value = inp.sid and li.identifier_type = 'staff_id'
  left join public.profiles p on p.id = coalesce(f.user_id, li.user_id)
  where inp.sid <> '' and coalesce(f.user_id, li.user_id) is not null
  limit 1;
$$;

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
  v_updated_count integer := 0;
  v_auth_created_count integer := 0;
  v_existing_count integer := 0;
  v_failed_count integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_results jsonb := '[]'::jsonb;

  v_default_ay_id uuid;
  v_default_sem_id uuid;
  v_row_ay_id uuid;
  v_row_sem_id uuid;
  v_dept_id uuid;
  v_class_id uuid;
  v_year_num integer;
  v_section text;
  v_email text;
  v_roll_no text;
  v_staff_id text;
  v_full_name text;
  v_phone text;
  v_roles public.app_role[];
  v_role public.app_role;
  v_prov jsonb;
  v_uid uuid;
  v_stu_id uuid;
  v_fac_id uuid;
  v_subj_id uuid;
  v_off_id uuid;
  v_tt_ver_id uuid;
  v_tt_id uuid;
  v_day integer;
  v_period integer;
  v_start_time time;
  v_end_time time;
  v_group text;
  v_room text;
  v_conflict_msg text;
  v_mg_id uuid;
  v_ev_id uuid;
  v_staff_rec record;
  v_err_msg text;
  v_ay_input text;
  v_sem_input text;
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

  v_default_ay_id := public.resolve_academic_year_id(null);
  v_default_sem_id := public.resolve_semester_id(v_default_ay_id, null);

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_idx := v_idx + 1;
    v_row_num := coalesce((v_row->>'_row_number')::integer, v_idx + 1);
    v_err_msg := null;
    v_dept_id := null;
    v_class_id := null;
    v_uid := null;
    v_fac_id := null;
    v_stu_id := null;

    begin
      v_ay_input := nullif(trim(coalesce(v_row->>'academic_year', '')), '');
      v_sem_input := nullif(trim(coalesce(v_row->>'semester_number', v_row->>'semester', '')), '');

      if p_dataset_type in (
        'students', 'subjects', 'faculty_subject_mapping', 'student_subject_mapping',
        'class_timetable', 'class_incharge_assignment', 'mentor_mentee_assignment'
      ) then
        if v_ay_input is not null then
          v_row_ay_id := public.resolve_academic_year_id(v_ay_input);
          if v_row_ay_id is null then
            raise exception 'Academic Year "%" is not configured in Academic Management.', v_ay_input;
          end if;
        else
          v_row_ay_id := v_default_ay_id;
        end if;

        v_row_sem_id := public.resolve_semester_id(v_row_ay_id, v_sem_input);
        if v_row_ay_id is null or v_row_sem_id is null then
          raise exception 'Active Academic Year and Semester must be configured first in Academic Management.';
        end if;
      end if;

      -- 1. STUDENTS
      if p_dataset_type = 'students' then
        v_roll_no := upper(trim(coalesce(v_row->>'roll_no', '')));
        v_full_name := trim(coalesce(v_row->>'full_name', ''));
        v_email := lower(trim(coalesce(nullif(v_row->>'email', ''), v_roll_no || '@rajalakshmi.edu.in')));
        v_year_num := coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1);
        v_section := upper(trim(coalesce(nullif(v_row->>'section', ''), 'A')));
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

        insert into public.classes (department_id, academic_year_id, semester_id, year_of_study, section)
        values (v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_section)
        on conflict (department_id, academic_year_id, semester_id, year_of_study, section) do nothing;

        select id into v_class_id from public.classes
        where department_id = v_dept_id and academic_year_id = v_row_ay_id
          and semester_id = v_row_sem_id and year_of_study = v_year_num and section = v_section
        limit 1;

        select id into v_stu_id from public.students where upper(roll_no) = v_roll_no limit 1;
        if v_stu_id is not null then
          if p_duplicate_mode = 'reject' then
            raise exception 'Duplicate roll_no already exists: %', v_roll_no;
          elsif p_duplicate_mode = 'update_authorized' then
            update public.students
            set full_name = v_full_name,
                department_id = v_dept_id,
                academic_year_id = v_row_ay_id,
                semester_id = v_row_sem_id,
                year_of_study = v_year_num,
                section = v_section,
                class_id = v_class_id
            where id = v_stu_id;
            v_updated_count := v_updated_count + 1;
            v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'updated', 'identifier', v_roll_no, 'message', 'Student mapping updated (password preserved)');
          else
            v_existing_count := v_existing_count + 1;
            v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'existing', 'identifier', v_roll_no, 'message', 'Student already exists (preserved)');
          end if;
        else
          v_prov := public.provision_auth_user_internal(v_email, v_full_name, 'student', v_phone, v_dept_id, v_class_id, 'Rec@2026');
          v_uid := (v_prov->>'user_id')::uuid;
          if (v_prov->>'auth_created')::boolean then v_auth_created_count := v_auth_created_count + 1; end if;

          insert into public.login_identifiers (user_id, identifier_type, identifier_value)
          values (v_uid, 'roll_no', v_roll_no)
          on conflict (identifier_type, normalized_value) do nothing;

          insert into public.students (
            user_id, roll_no, register_no, full_name, email,
            department_id, academic_year_id, semester_id, year_of_study, section, class_id, is_active
          ) values (
            v_uid, v_roll_no, nullif(trim(coalesce(v_row->>'register_no', '')), ''),
            v_full_name, v_email, v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_section, v_class_id, true
          ) returning id into v_stu_id;

          insert into public.student_enrollments (
            student_id, class_id, academic_year_id, semester_id, department_id, year_of_study, section
          ) values (
            v_stu_id, v_class_id, v_row_ay_id, v_row_sem_id, v_dept_id, v_year_num, v_section
          ) on conflict do nothing;

          v_created_count := v_created_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_roll_no, 'email', v_email, 'auth_created', (v_prov->>'auth_created')::boolean);
        end if;

      -- 2 & 3. FACULTY / BULK MULTI-ROLE USERS
      elsif p_dataset_type in ('faculty', 'bulk_users') then
        v_staff_id := upper(trim(coalesce(v_row->>'staff_id', v_row->>'identifier', '')));
        v_full_name := trim(coalesce(v_row->>'full_name', ''));
        v_email := lower(trim(coalesce(v_row->>'email', '')));
        v_phone := nullif(trim(coalesce(v_row->>'phone_number', v_row->>'mobile', '')), '');
        v_roles := public.parse_role_aliases(coalesce(nullif(trim(coalesce(v_row->>'roles', '')), ''), v_row->>'role', 'faculty'));

        if v_full_name = '' or v_email = '' then
          raise exception 'full_name and valid email are required';
        end if;

        if nullif(trim(coalesce(v_row->>'department_code', '')), '') is not null then
          select id into v_dept_id from public.departments
          where upper(code) = upper(trim(v_row->>'department_code'))
             or lower(name) = lower(trim(v_row->>'department_code'))
          limit 1;
          if v_dept_id is null then
            raise exception 'Department not found: %', v_row->>'department_code';
          end if;
        end if;

        select id into v_uid from auth.users where lower(email) = v_email limit 1;
        if v_uid is not null and p_duplicate_mode = 'reject' then
          raise exception 'Duplicate email already exists: %', v_email;
        end if;

        v_prov := public.provision_auth_user_internal(v_email, v_full_name, v_roles[1], v_phone, v_dept_id, null, 'Rec@2026');
        v_uid := (v_prov->>'user_id')::uuid;
        if (v_prov->>'auth_created')::boolean then
          v_auth_created_count := v_auth_created_count + 1;
          v_created_count := v_created_count + 1;
        else
          -- Add any newly listed roles to existing account without resetting password
          v_updated_count := v_updated_count + 1;
        end if;

        -- Upsert every requested role in the comma-separated list
        foreach v_role in array v_roles
        loop
          insert into public.user_roles (user_id, role, department_id, is_primary, is_active)
          values (v_uid, v_role, v_dept_id, v_role = v_roles[1], true)
          on conflict (user_id, role) do update
          set is_active = true,
              department_id = coalesce(excluded.department_id, public.user_roles.department_id);

          if v_dept_id is not null and v_role in ('ahod', 'hod') then
            insert into public.department_authority_assignments (department_id, user_id, authority_role, is_active, assigned_by)
            values (v_dept_id, v_uid, v_role, true, auth.uid())
            on conflict (department_id, user_id, authority_role) do update set is_active = true;
          end if;
        end loop;

        if v_staff_id <> '' then
          insert into public.login_identifiers (user_id, identifier_type, identifier_value)
          values (v_uid, 'staff_id', v_staff_id)
          on conflict (identifier_type, normalized_value) do nothing;

          if v_dept_id is not null then
            insert into public.faculty (user_id, staff_id, full_name, email, department_id, designation, is_active)
            values (v_uid, v_staff_id, v_full_name, v_email, v_dept_id, coalesce(nullif(trim(v_row->>'designation'), ''), 'Assistant Professor'), true)
            on conflict (staff_id) do update
            set user_id = coalesce(public.faculty.user_id, excluded.user_id),
                department_id = excluded.department_id,
                designation = coalesce(nullif(trim(v_row->>'designation'), ''), public.faculty.designation);
          end if;
        end if;

        v_results := v_results || jsonb_build_object(
          'row', v_row_num,
          'status', case when (v_prov->>'auth_created')::boolean then 'created' else 'updated' end,
          'identifier', coalesce(nullif(v_staff_id, ''), v_email),
          'email', v_email,
          'roles', array_to_string(v_roles, ', '),
          'auth_created', (v_prov->>'auth_created')::boolean
        );

      -- 4. SUBJECTS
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
          v_row_ay_id,
          v_row_sem_id,
          coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1),
          coalesce(nullif(lower(trim(v_row->>'subject_type')), ''), 'core')
        )
        on conflict (subject_code, department_id, academic_year_id, semester_id) do nothing;
        if found then
          v_created_count := v_created_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'subject_code');
        else
          v_existing_count := v_existing_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'existing', 'identifier', v_row->>'subject_code');
        end if;

      -- 5. FACULTY-SUBJECT MAPPING
      elsif p_dataset_type = 'faculty_subject_mapping' then
        select id into v_fac_id from public.faculty where upper(staff_id) = upper(trim(coalesce(v_row->>'staff_id', ''))) limit 1;
        select id into v_subj_id from public.subjects where upper(subject_code) = upper(trim(coalesce(v_row->>'subject_code', ''))) limit 1;
        select id into v_dept_id from public.departments where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        v_year_num := coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1);
        v_section := upper(trim(coalesce(nullif(v_row->>'section', ''), 'A')));
        v_group := coalesce(nullif(upper(trim(coalesce(v_row->>'student_group', ''))), ''), 'ALL');

        if v_dept_id is null then raise exception 'Department not found'; end if;
        insert into public.classes (department_id, academic_year_id, semester_id, year_of_study, section)
        values (v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_section)
        on conflict (department_id, academic_year_id, semester_id, year_of_study, section) do nothing;

        select id into v_class_id from public.classes
        where department_id = v_dept_id and academic_year_id = v_row_ay_id
          and semester_id = v_row_sem_id and year_of_study = v_year_num and section = v_section
        limit 1;

        if v_fac_id is null or v_subj_id is null or v_class_id is null then
          raise exception 'Faculty (%), Subject (%), or Class not found for mapping', coalesce(v_row->>'staff_id', ''), coalesce(v_row->>'subject_code', '');
        end if;

        insert into public.subject_offerings (subject_id, class_id, student_group)
        values (v_subj_id, v_class_id, v_group)
        on conflict (subject_id, class_id, student_group) do nothing;

        select id into v_off_id from public.subject_offerings
        where subject_id = v_subj_id and class_id = v_class_id and student_group = v_group
        limit 1;

        insert into public.faculty_subject_assignments (faculty_id, subject_offering_id, academic_year_id, semester_id)
        values (v_fac_id, v_off_id, v_row_ay_id, v_row_sem_id)
        on conflict do nothing;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');

      -- 6. STUDENT-SUBJECT MAPPING
      elsif p_dataset_type = 'student_subject_mapping' then
        v_roll_no := upper(trim(coalesce(v_row->>'roll_no', '')));
        v_group := coalesce(nullif(upper(trim(coalesce(v_row->>'student_group', ''))), ''), 'ALL');
        select id, class_id into v_stu_id, v_class_id from public.students where upper(roll_no) = v_roll_no limit 1;
        select id into v_subj_id from public.subjects where upper(subject_code) = upper(trim(coalesce(v_row->>'subject_code', ''))) limit 1;

        if v_stu_id is null or v_subj_id is null or v_class_id is null then
          raise exception 'Student (%) or Subject (%) not found', v_roll_no, coalesce(v_row->>'subject_code', '');
        end if;

        insert into public.subject_offerings (subject_id, class_id, student_group)
        values (v_subj_id, v_class_id, v_group)
        on conflict (subject_id, class_id, student_group) do nothing;

        select id into v_off_id from public.subject_offerings
        where subject_id = v_subj_id and class_id = v_class_id and student_group = v_group
        limit 1;

        insert into public.student_subject_assignments (student_id, subject_offering_id, academic_year_id, semester_id)
        values (v_stu_id, v_off_id, v_row_ay_id, v_row_sem_id)
        on conflict do nothing;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_roll_no);

      -- 7. CLASS TIMETABLE (Composite Validation, Overlap Checks & Auto-Sync)
      elsif p_dataset_type = 'class_timetable' then
        select id into v_dept_id from public.departments
        where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        if v_dept_id is null then raise exception 'Department not found: %', coalesce(v_row->>'department_code', ''); end if;

        v_year_num := coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1);
        v_section := upper(trim(coalesce(nullif(v_row->>'section', ''), 'A')));
        v_day := (v_row->>'day_of_week')::integer;
        v_period := (v_row->>'period_number')::integer;
        v_start_time := (trim(v_row->>'start_time'))::time;
        v_end_time := (trim(v_row->>'end_time'))::time;
        v_group := coalesce(nullif(upper(trim(coalesce(v_row->>'student_group', ''))), ''), 'ALL');
        v_room := nullif(trim(coalesce(v_row->>'room_code', '')), '');

        if v_end_time <= v_start_time then
          raise exception 'end_time (%) must be after start_time (%)', v_end_time, v_start_time;
        end if;

        insert into public.classes (department_id, academic_year_id, semester_id, year_of_study, section)
        values (v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_section)
        on conflict (department_id, academic_year_id, semester_id, year_of_study, section) do nothing;

        select id into v_class_id from public.classes
        where department_id = v_dept_id and academic_year_id = v_row_ay_id
          and semester_id = v_row_sem_id and year_of_study = v_year_num and section = v_section
        limit 1;

        select id into v_subj_id from public.subjects
        where upper(subject_code) = upper(trim(coalesce(v_row->>'subject_code', '')))
        limit 1;
        if v_subj_id is null then raise exception 'Subject not found: %', coalesce(v_row->>'subject_code', ''); end if;

        select id into v_fac_id from public.faculty
        where upper(staff_id) = upper(trim(coalesce(v_row->>'staff_id', '')))
        limit 1;
        if v_fac_id is null then raise exception 'Faculty not found: %', coalesce(v_row->>'staff_id', ''); end if;

        -- Ensure published timetable version exists for class
        select id into v_tt_ver_id from public.timetable_versions
        where class_id = v_class_id and academic_year_id = v_row_ay_id
          and semester_id = v_row_sem_id and status = 'published'
        order by version_number desc limit 1;

        if v_tt_ver_id is null then
          insert into public.timetable_versions (
            department_id, academic_year_id, semester_id, year_of_study, class_id,
            version_number, version_label, effective_from, status, created_by
          ) values (
            v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_class_id,
            1, 'Bulk Import v1', current_date, 'published', auth.uid()
          ) returning id into v_tt_ver_id;
        end if;

        -- Check faculty overlap in another class/slot at the same time
        select format('Faculty scheduling conflict: %s already assigned to %s (P%s)', trim(v_row->>'staff_id'), c.display_name, ct.period_number)
        into v_conflict_msg
        from public.class_timetable ct
        join public.classes c on c.id = ct.class_id
        where ct.timetable_version_id in (select id from public.timetable_versions where status = 'published')
          and ct.academic_year_id = v_row_ay_id
          and ct.semester_id = v_row_sem_id
          and ct.faculty_id = v_fac_id
          and ct.day_of_week = v_day
          and not (ct.class_id = v_class_id and ct.period_number = v_period and ct.student_group = v_group)
          and ct.start_time < v_end_time and ct.end_time > v_start_time
        limit 1;
        if v_conflict_msg is not null then raise exception '%', v_conflict_msg; end if;

        -- Check classroom overlap
        if v_room is not null then
          select format('Classroom conflict: %s already booked by %s (P%s)', v_room, c.display_name, ct.period_number)
          into v_conflict_msg
          from public.class_timetable ct
          join public.classes c on c.id = ct.class_id
          where ct.timetable_version_id in (select id from public.timetable_versions where status = 'published')
            and ct.academic_year_id = v_row_ay_id
            and ct.semester_id = v_row_sem_id
            and upper(coalesce(ct.room_code, '')) = upper(v_room)
            and ct.day_of_week = v_day
            and not (ct.class_id = v_class_id and ct.period_number = v_period and ct.student_group = v_group)
            and ct.start_time < v_end_time and ct.end_time > v_start_time
          limit 1;
          if v_conflict_msg is not null then raise exception '%', v_conflict_msg; end if;
        end if;

        -- Auto-sync subject_offering + faculty_subject_assignment
        insert into public.subject_offerings (subject_id, class_id, student_group)
        values (v_subj_id, v_class_id, v_group)
        on conflict (subject_id, class_id, student_group) do nothing;

        select id into v_off_id from public.subject_offerings
        where subject_id = v_subj_id and class_id = v_class_id and student_group = v_group
        limit 1;

        insert into public.faculty_subject_assignments (faculty_id, subject_offering_id, academic_year_id, semester_id)
        values (v_fac_id, v_off_id, v_row_ay_id, v_row_sem_id)
        on conflict do nothing;

        -- Auto-derive student_subject_assignments for enrolled students in that class
        insert into public.student_subject_assignments (student_id, subject_offering_id, academic_year_id, semester_id)
        select s.id, v_off_id, v_row_ay_id, v_row_sem_id
        from public.students s
        where s.class_id = v_class_id and s.is_active = true
        on conflict do nothing;

        -- Check exact slot duplicate
        select id into v_tt_id from public.class_timetable
        where timetable_version_id = v_tt_ver_id
          and day_of_week = v_day
          and period_number = v_period
          and student_group = v_group
        limit 1;

        if v_tt_id is not null then
          if p_duplicate_mode = 'reject' then
            raise exception 'Duplicate timetable slot: Day % Period % (%) already exists', v_day, v_period, v_group;
          elsif p_duplicate_mode = 'update_authorized' then
            update public.class_timetable
            set start_time = v_start_time, end_time = v_end_time, subject_id = v_subj_id,
                subject_offering_id = v_off_id, faculty_id = v_fac_id, room_code = v_room
            where id = v_tt_id;
            v_updated_count := v_updated_count + 1;
            v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'updated', 'identifier', format('D%s-P%s', v_day, v_period));
          else
            v_existing_count := v_existing_count + 1;
            v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'existing', 'identifier', format('D%s-P%s', v_day, v_period));
          end if;
        else
          insert into public.class_timetable (
            timetable_version_id, department_id, academic_year_id, semester_id,
            year_of_study, class_id, day_of_week, period_number, start_time, end_time,
            subject_id, subject_offering_id, faculty_id, student_group, room_code
          ) values (
            v_tt_ver_id, v_dept_id, v_row_ay_id, v_row_sem_id,
            v_year_num, v_class_id, v_day, v_period, v_start_time, v_end_time,
            v_subj_id, v_off_id, v_fac_id, v_group, v_room
          );
          v_created_count := v_created_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', format('D%s-P%s (%s)', v_day, v_period, v_row->>'staff_id'));
        end if;

      -- 8. CLASS INCHARGE ASSIGNMENT
      elsif p_dataset_type = 'class_incharge_assignment' then
        select * into v_staff_rec from public.resolve_staff_user(v_row->>'staff_id');
        if v_staff_rec.user_id is null then raise exception 'Staff not found: %', coalesce(v_row->>'staff_id', ''); end if;

        select id into v_dept_id from public.departments where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        if v_dept_id is null then raise exception 'Department not found: %', coalesce(v_row->>'department_code', ''); end if;

        v_year_num := coalesce(nullif(trim(v_row->>'year_of_study'), '')::integer, 1);
        v_section := upper(trim(coalesce(nullif(v_row->>'section', ''), 'A')));

        insert into public.classes (department_id, academic_year_id, semester_id, year_of_study, section)
        values (v_dept_id, v_row_ay_id, v_row_sem_id, v_year_num, v_section)
        on conflict (department_id, academic_year_id, semester_id, year_of_study, section) do nothing;

        select id into v_class_id from public.classes
        where department_id = v_dept_id and academic_year_id = v_row_ay_id
          and semester_id = v_row_sem_id and year_of_study = v_year_num and section = v_section
        limit 1;

        insert into public.user_roles (user_id, role, department_id, is_active)
        values (v_staff_rec.user_id, 'class_incharge', v_dept_id, true)
        on conflict (user_id, role) do update set is_active = true;

        insert into public.class_admin_assignments (class_id, user_id, staff_id, is_active, assigned_by)
        values (v_class_id, v_staff_rec.user_id, upper(trim(v_row->>'staff_id')), true, auth.uid())
        on conflict (class_id, user_id) do update set is_active = true, staff_id = excluded.staff_id;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');

      -- 9. MENTOR-MENTEE ASSIGNMENT
      elsif p_dataset_type = 'mentor_mentee_assignment' then
        select * into v_staff_rec from public.resolve_staff_user(coalesce(v_row->>'mentor_staff_id', v_row->>'staff_id'));
        if v_staff_rec.user_id is null then raise exception 'Mentor staff not found: %', coalesce(v_row->>'mentor_staff_id', v_row->>'staff_id', ''); end if;

        v_roll_no := upper(trim(coalesce(v_row->>'student_roll_no', v_row->>'roll_no', '')));
        select id, department_id into v_stu_id, v_dept_id from public.students where upper(roll_no) = v_roll_no limit 1;
        if v_stu_id is null then raise exception 'Student not found: %', v_roll_no; end if;

        insert into public.user_roles (user_id, role, department_id, is_active)
        values (v_staff_rec.user_id, 'mentor', coalesce(v_staff_rec.department_id, v_dept_id), true)
        on conflict (user_id, role) do update set is_active = true;

        select id into v_mg_id from public.mentor_groups
        where mentor_user_id = v_staff_rec.user_id and academic_year_id = v_row_ay_id and is_active = true
        limit 1;
        if v_mg_id is null then
          insert into public.mentor_groups (group_name, department_id, academic_year_id, mentor_user_id, is_active, created_by)
          values (
            format('Mentor Batch (%s)', coalesce(v_staff_rec.full_name, 'Staff')),
            coalesce(v_staff_rec.department_id, v_dept_id),
            v_row_ay_id,
            v_staff_rec.user_id,
            true,
            auth.uid()
          ) returning id into v_mg_id;
        end if;

        if exists (
          select 1 from public.mentor_assignments
          where mentor_user_id = v_staff_rec.user_id and student_id = v_stu_id and is_active = true
        ) then
          v_existing_count := v_existing_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'existing', 'identifier', v_roll_no);
        else
          insert into public.mentor_assignments (mentor_group_id, mentor_user_id, student_id, is_active, assigned_by)
          values (v_mg_id, v_staff_rec.user_id, v_stu_id, true, auth.uid());
          v_created_count := v_created_count + 1;
          v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_roll_no);
        end if;

      -- 10. AHOD ASSIGNMENT
      elsif p_dataset_type = 'ahod_assignment' then
        select * into v_staff_rec from public.resolve_staff_user(v_row->>'staff_id');
        if v_staff_rec.user_id is null then raise exception 'Staff not found: %', coalesce(v_row->>'staff_id', ''); end if;
        select id into v_dept_id from public.departments where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        if v_dept_id is null then raise exception 'Department not found: %', coalesce(v_row->>'department_code', ''); end if;

        insert into public.user_roles (user_id, role, department_id, is_active)
        values (v_staff_rec.user_id, 'ahod', v_dept_id, true)
        on conflict (user_id, role) do update set is_active = true, department_id = v_dept_id;

        insert into public.department_authority_assignments (department_id, user_id, authority_role, is_active, assigned_by)
        values (v_dept_id, v_staff_rec.user_id, 'ahod', true, auth.uid())
        on conflict (department_id, user_id, authority_role) do update set is_active = true;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');

      -- 11. HOD ASSIGNMENT
      elsif p_dataset_type = 'hod_assignment' then
        select * into v_staff_rec from public.resolve_staff_user(v_row->>'staff_id');
        if v_staff_rec.user_id is null then raise exception 'Staff not found: %', coalesce(v_row->>'staff_id', ''); end if;
        select id into v_dept_id from public.departments where upper(code) = upper(trim(coalesce(v_row->>'department_code', ''))) limit 1;
        if v_dept_id is null then raise exception 'Department not found: %', coalesce(v_row->>'department_code', ''); end if;

        insert into public.user_roles (user_id, role, department_id, is_active)
        values (v_staff_rec.user_id, 'hod', v_dept_id, true)
        on conflict (user_id, role) do update set is_active = true, department_id = v_dept_id;

        insert into public.department_authority_assignments (department_id, user_id, authority_role, is_active, assigned_by)
        values (v_dept_id, v_staff_rec.user_id, 'hod', true, auth.uid())
        on conflict (department_id, user_id, authority_role) do update set is_active = true;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');

      -- 12. EVENT HEAD ASSIGNMENT
      elsif p_dataset_type = 'event_head_assignment' then
        select * into v_staff_rec from public.resolve_staff_user(v_row->>'staff_id');
        if v_staff_rec.user_id is null then raise exception 'Staff not found: %', coalesce(v_row->>'staff_id', ''); end if;

        select id into v_ev_id from public.events
        where id::text = trim(coalesce(v_row->>'event_id', ''))
           or lower(event_name) = lower(trim(coalesce(v_row->>'event_id', '')))
        limit 1;
        if v_ev_id is null then raise exception 'Event not found: %', coalesce(v_row->>'event_id', ''); end if;

        insert into public.user_roles (user_id, role, department_id, is_active)
        values (v_staff_rec.user_id, 'event_head', v_staff_rec.department_id, true)
        on conflict (user_id, role) do update set is_active = true;

        update public.events
        set event_head_id = v_staff_rec.user_id
        where id = v_ev_id;

        v_created_count := v_created_count + 1;
        v_results := v_results || jsonb_build_object('row', v_row_num, 'status', 'created', 'identifier', v_row->>'staff_id');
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
  set valid_rows = v_created_count + v_updated_count + v_existing_count,
      invalid_rows = v_failed_count,
      committed_rows = v_created_count + v_updated_count,
      status = case when (v_created_count + v_updated_count) > 0 or v_failed_count = 0 then 'committed'::public.import_status else 'failed'::public.import_status end,
      committed_at = case when (v_created_count + v_updated_count) > 0 or v_failed_count = 0 then now() else null end
  where id = v_upload_id;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'bulk_import_commit', 'academic_upload_history', v_upload_id,
    null,
    jsonb_build_object(
      'dataset_type', p_dataset_type,
      'total', jsonb_array_length(p_rows),
      'created', v_created_count,
      'updated', v_updated_count,
      'auth_created', v_auth_created_count,
      'existing', v_existing_count,
      'failed', v_failed_count
    ),
    null
  );

  return jsonb_build_object(
    'upload_id', v_upload_id,
    'total', jsonb_array_length(p_rows),
    'validCount', v_created_count + v_updated_count,
    'createdCount', v_created_count,
    'updatedCount', v_updated_count,
    'authCreatedCount', v_auth_created_count,
    'existingCount', v_existing_count,
    'skippedCount', v_existing_count,
    'invalidCount', v_failed_count,
    'failedCount', v_failed_count,
    'errors', v_errors,
    'results', v_results
  );
end;
$$;

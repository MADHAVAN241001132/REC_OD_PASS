-- Profile editing & role-scoped Student Details editing with audit history

alter table public.profiles
  add column if not exists address text;

alter table public.students
  add column if not exists phone_number text,
  add column if not exists guardian_phone text,
  add column if not exists address text,
  add column if not exists last_edited_by uuid references auth.users(id),
  add column if not exists last_edited_by_role text,
  add column if not exists last_edited_at timestamptz;

-- 1. Self-service Edit Profile RPC (all authenticated users)
create or replace function public.update_my_profile(
  p_full_name text,
  p_phone_number text default null,
  p_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_before public.profiles%rowtype;
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_phone text := nullif(trim(coalesce(p_phone_number, '')), '');
  v_clean_addr text := nullif(trim(coalesce(p_address, '')), '');
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if char_length(v_clean_name) < 2 then
    raise exception 'Full name must be at least 2 characters';
  end if;

  select * into v_before from public.profiles where id = v_uid for update;
  if not found then
    raise exception 'Profile not found';
  end if;

  update public.profiles
  set full_name = v_clean_name,
      phone_number = v_clean_phone,
      address = v_clean_addr,
      updated_at = now()
  where id = v_uid;

  -- Keep linked student/faculty contact info synchronized
  update public.students
  set phone_number = coalesce(v_clean_phone, phone_number),
      address = coalesce(v_clean_addr, address),
      updated_at = now()
  where user_id = v_uid;

  perform public.write_audit_log(
    v_uid,
    coalesce((select ur.role::text from public.user_roles ur where ur.user_id = v_uid and ur.is_active = true order by ur.is_primary desc limit 1), 'user'),
    'update_own_profile',
    'profiles',
    v_uid,
    jsonb_build_object('full_name', v_before.full_name, 'phone_number', v_before.phone_number, 'address', v_before.address),
    jsonb_build_object('full_name', v_clean_name, 'phone_number', v_clean_phone, 'address', v_clean_addr),
    'User self-service profile update'
  );

  return jsonb_build_object('ok', true, 'full_name', v_clean_name, 'phone_number', v_clean_phone, 'address', v_clean_addr);
end;
$$;

revoke all on function public.update_my_profile(text, text, text) from public;
grant execute on function public.update_my_profile(text, text, text) to authenticated;

-- 2. Role-scoped Student Details editing RPC (Admin, HOD, AHOD, Class Incharge, Mentor)
create or replace function public.update_student_details(
  p_student_id uuid,
  p_full_name text,
  p_email text default null,
  p_phone_number text default null,
  p_guardian_phone text default null,
  p_date_of_birth date default null,
  p_address text default null,
  p_year_of_study integer default null,
  p_section text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_stu public.students%rowtype;
  v_role text;
  v_is_admin boolean := public.is_admin();
  v_is_dept_auth boolean := false;
  v_is_ci boolean := false;
  v_is_mentor boolean := false;
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_clean_phone text := nullif(trim(coalesce(p_phone_number, '')), '');
  v_clean_guardian text := nullif(trim(coalesce(p_guardian_phone, '')), '');
  v_clean_addr text := nullif(trim(coalesce(p_address, '')), '');
  v_clean_sec text := nullif(upper(trim(coalesce(p_section, ''))), '');
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if char_length(v_clean_name) < 2 then
    raise exception 'Student name must be at least 2 characters';
  end if;

  select * into v_stu from public.students where id = p_student_id for update;
  if not found then
    raise exception 'Student record not found';
  end if;

  v_is_dept_auth := (public.has_role('hod') or public.has_role('ahod')) and public.is_dept_authority_for(v_stu.department_id);
  v_is_ci := public.has_role('class_incharge') and exists (
    select 1 from public.class_admin_assignments caa
    where caa.class_id = v_stu.class_id and caa.user_id = v_uid and caa.is_active = true
  );
  v_is_mentor := public.has_role('mentor') and exists (
    select 1 from public.mentor_assignments ma
    where ma.student_id = v_stu.id and ma.mentor_user_id = v_uid and ma.is_active = true
  );

  if not (v_is_admin or v_is_dept_auth or v_is_ci or v_is_mentor) then
    raise exception 'Unauthorized: you do not have permission to edit this student record.';
  end if;

  v_role := case
    when v_is_admin then 'admin'
    when public.has_role('hod') and v_is_dept_auth then 'hod'
    when public.has_role('ahod') and v_is_dept_auth then 'ahod'
    when v_is_ci then 'class_incharge'
    else 'mentor'
  end;

  update public.students
  set full_name = v_clean_name,
      email = case when (v_is_admin or v_is_dept_auth) and v_clean_email is not null then v_clean_email else email end,
      phone_number = v_clean_phone,
      guardian_phone = v_clean_guardian,
      date_of_birth = coalesce(p_date_of_birth, date_of_birth),
      address = v_clean_addr,
      year_of_study = case when v_is_admin and p_year_of_study between 1 and 4 then p_year_of_study else year_of_study end,
      section = case when (v_is_admin or v_is_dept_auth) and v_clean_sec is not null then v_clean_sec else section end,
      last_edited_by = v_uid,
      last_edited_by_role = v_role,
      last_edited_at = now(),
      updated_at = now()
  where id = v_stu.id;

  if v_stu.user_id is not null then
    update public.profiles
    set full_name = v_clean_name,
        phone_number = coalesce(v_clean_phone, phone_number),
        address = coalesce(v_clean_addr, address),
        updated_at = now()
    where id = v_stu.user_id;
  end if;

  perform public.write_audit_log(
    v_uid,
    v_role,
    'update_student_details',
    'students',
    v_stu.id,
    jsonb_build_object(
      'full_name', v_stu.full_name,
      'email', v_stu.email,
      'phone_number', v_stu.phone_number,
      'guardian_phone', v_stu.guardian_phone,
      'date_of_birth', v_stu.date_of_birth,
      'address', v_stu.address,
      'year_of_study', v_stu.year_of_study,
      'section', v_stu.section
    ),
    jsonb_build_object(
      'full_name', v_clean_name,
      'phone_number', v_clean_phone,
      'guardian_phone', v_clean_guardian,
      'date_of_birth', coalesce(p_date_of_birth, v_stu.date_of_birth),
      'address', v_clean_addr
    ),
    format('Student details updated by %s', v_role)
  );

  return jsonb_build_object('ok', true, 'student_id', v_stu.id, 'edited_by_role', v_role);
end;
$$;

revoke all on function public.update_student_details(uuid, text, text, text, text, date, text, integer, text) from public;
grant execute on function public.update_student_details(uuid, text, text, text, text, date, text, integer, text) to authenticated;

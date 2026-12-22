-- Migration 0063: Comprehensive backend & RLS enforcement for Requirements 1, 2, 7, 10, 12, 13

-- ── 1. Protect Admin accounts & enforce Admin-only profile / student editing ─
drop policy if exists "profiles_update_own_safe" on public.profiles;
create policy "profiles_update_own_safe"
on public.profiles for update to authenticated
using (public.is_admin())
with check (public.is_admin());

-- Restrict profile-avatars uploads/updates/deletes to Admin only
drop policy if exists "avatars_insert_own" on storage.objects;
drop policy if exists "avatars_update_own" on storage.objects;
drop policy if exists "avatars_delete_own" on storage.objects;
drop policy if exists "avatars_admin_write" on storage.objects;
drop policy if exists "avatars_admin_update" on storage.objects;
drop policy if exists "avatars_admin_delete" on storage.objects;

create policy "avatars_admin_write" on storage.objects for insert to authenticated
with check (bucket_id = 'profile-avatars' and public.is_admin());

create policy "avatars_admin_update" on storage.objects for update to authenticated
using (bucket_id = 'profile-avatars' and public.is_admin())
with check (bucket_id = 'profile-avatars' and public.is_admin());

create policy "avatars_admin_delete" on storage.objects for delete to authenticated
using (bucket_id = 'profile-avatars' and public.is_admin());

-- Safe SECURITY DEFINER RPC for first-login / password change completion (Req 13 exception)
create or replace function public.complete_first_login_password_change()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  update public.profiles
  set must_change_password = false,
      activated_at = coalesce(activated_at, now()),
      updated_at = now()
  where id = v_uid;

  insert into public.account_security_settings (user_id, last_password_changed_at)
  values (v_uid, now())
  on conflict (user_id) do update
  set last_password_changed_at = now();
end;
$$;

revoke all on function public.complete_first_login_password_change() from public;
grant execute on function public.complete_first_login_password_change() to authenticated;

-- Restrict update_my_profile to Admin only (non-Admins must contact Admin)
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
  if not public.is_admin() then
    raise exception 'Contact the administrator to update your profile information.';
  end if;
  if char_length(v_clean_name) < 2 then
    raise exception 'Full name must be at least 2 characters';
  end if;

  select * into v_before from public.profiles where id = v_uid for update;
  if not found then raise exception 'Profile not found'; end if;

  update public.profiles
  set full_name = v_clean_name,
      phone_number = v_clean_phone,
      address = v_clean_addr,
      updated_at = now()
  where id = v_uid;

  perform public.write_audit_log(
    v_uid, 'admin', 'update_own_profile', 'profiles', v_uid,
    jsonb_build_object('full_name', v_before.full_name, 'phone_number', v_before.phone_number, 'address', v_before.address),
    jsonb_build_object('full_name', v_clean_name, 'phone_number', v_clean_phone, 'address', v_clean_addr),
    'Admin profile update'
  );

  return jsonb_build_object('ok', true, 'full_name', v_clean_name);
end;
$$;

-- Admin-only user profile edit RPC (blocks modifying protected Admin accounts)
create or replace function public.admin_update_user_profile(
  p_user_id uuid,
  p_full_name text,
  p_email text default null,
  p_phone_number text default null,
  p_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before public.profiles%rowtype;
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_clean_phone text := nullif(trim(coalesce(p_phone_number, '')), '');
  v_clean_addr text := nullif(trim(coalesce(p_address, '')), '');
  v_is_target_admin boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can modify user profiles.';
  end if;
  if char_length(v_clean_name) < 2 then
    raise exception 'Full name must be at least 2 characters.';
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_user_id and ur.role = 'admin' and ur.is_active = true
  ) into v_is_target_admin;

  if v_is_target_admin and p_user_id <> auth.uid() then
    raise exception 'Protected Admin accounts cannot be modified through User Management.';
  end if;

  select * into v_before from public.profiles where id = p_user_id for update;
  if not found then raise exception 'User profile not found.'; end if;

  update public.profiles
  set full_name = v_clean_name,
      email = coalesce(v_clean_email, email),
      phone_number = v_clean_phone,
      address = v_clean_addr,
      updated_at = now()
  where id = p_user_id;

  update public.students
  set full_name = v_clean_name,
      email = coalesce(v_clean_email, email),
      phone_number = coalesce(v_clean_phone, phone_number),
      address = coalesce(v_clean_addr, address),
      last_edited_by = auth.uid(),
      last_edited_by_role = 'admin',
      last_edited_at = now(),
      updated_at = now()
  where user_id = p_user_id;

  update public.faculty
  set full_name = v_clean_name,
      email = coalesce(v_clean_email, email),
      updated_at = now()
  where user_id = p_user_id;

  if v_clean_email is not null and v_clean_email <> lower(v_before.email) then
    insert into public.login_identifiers (user_id, identifier_type, normalized_value)
    values (p_user_id, 'email', v_clean_email)
    on conflict (normalized_value) do update set user_id = p_user_id;
  end if;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'admin_update_user_profile', 'profiles', p_user_id,
    jsonb_build_object('full_name', v_before.full_name, 'email', v_before.email, 'phone_number', v_before.phone_number, 'address', v_before.address),
    jsonb_build_object('full_name', v_clean_name, 'email', coalesce(v_clean_email, v_before.email), 'phone_number', v_clean_phone, 'address', v_clean_addr),
    'Centralized Admin profile update'
  );

  return jsonb_build_object('ok', true, 'user_id', p_user_id);
end;
$$;

revoke all on function public.admin_update_user_profile(uuid, text, text, text, text) from public;
grant execute on function public.admin_update_user_profile(uuid, text, text, text, text) to authenticated;

-- Admin-only user active status toggle (protects Admin accounts from User Management deactivation)
create or replace function public.admin_set_user_active(p_user_id uuid, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_target_admin boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can change account status.';
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_user_id and ur.role = 'admin' and ur.is_active = true
  ) into v_is_target_admin;

  if v_is_target_admin then
    raise exception 'Protected Admin accounts cannot be deactivated or modified via User Management.';
  end if;

  update public.profiles
  set is_active = p_is_active, updated_at = now()
  where id = p_user_id;

  perform public.write_audit_log(
    auth.uid(), 'admin', case when p_is_active then 'reactivate_user' else 'deactivate_user' end,
    'profiles', p_user_id, null, jsonb_build_object('is_active', p_is_active), null
  );
end;
$$;

revoke all on function public.admin_set_user_active(uuid, boolean) from public;
grant execute on function public.admin_set_user_active(uuid, boolean) to authenticated;

-- Restrict update_student_details strictly to Admin (Req 12)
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
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_clean_phone text := nullif(trim(coalesce(p_phone_number, '')), '');
  v_clean_guardian text := nullif(trim(coalesce(p_guardian_phone, '')), '');
  v_clean_addr text := nullif(trim(coalesce(p_address, '')), '');
  v_clean_sec text := nullif(upper(trim(coalesce(p_section, ''))), '');
begin
  if not public.is_admin() then
    raise exception 'Unauthorized: only administrators can modify student details.';
  end if;
  if char_length(v_clean_name) < 2 then
    raise exception 'Student name must be at least 2 characters';
  end if;

  select * into v_stu from public.students where id = p_student_id for update;
  if not found then
    raise exception 'Student record not found';
  end if;

  update public.students
  set full_name = v_clean_name,
      email = coalesce(v_clean_email, email),
      phone_number = v_clean_phone,
      guardian_phone = v_clean_guardian,
      date_of_birth = coalesce(p_date_of_birth, date_of_birth),
      address = v_clean_addr,
      year_of_study = case when p_year_of_study between 1 and 4 then p_year_of_study else year_of_study end,
      section = coalesce(v_clean_sec, section),
      last_edited_by = v_uid,
      last_edited_by_role = 'admin',
      last_edited_at = now(),
      updated_at = now()
  where id = v_stu.id;

  if v_stu.user_id is not null then
    update public.profiles
    set full_name = v_clean_name,
        email = coalesce(v_clean_email, email),
        phone_number = coalesce(v_clean_phone, phone_number),
        address = coalesce(v_clean_addr, address),
        updated_at = now()
    where id = v_stu.user_id;
  end if;

  perform public.write_audit_log(
    v_uid, 'admin', 'update_student_details', 'students', v_stu.id,
    jsonb_build_object('full_name', v_stu.full_name, 'email', v_stu.email, 'phone_number', v_stu.phone_number, 'section', v_stu.section),
    jsonb_build_object('full_name', v_clean_name, 'phone_number', v_clean_phone, 'section', coalesce(v_clean_sec, v_stu.section)),
    'Admin student details update'
  );

  return jsonb_build_object('ok', true, 'student_id', v_stu.id, 'edited_by_role', 'admin');
end;
$$;

-- ── 2. Student OD Edit & Cancel before any approval (Req 2) ──────────────────
create or replace function public.student_edit_od_record(
  p_od_record_id uuid,
  p_event_name text,
  p_event_category text default null,
  p_organizer text default null,
  p_venue text default null,
  p_reason text default null,
  p_start_date date default null,
  p_end_date date default null,
  p_start_time time default null,
  p_end_time time default null,
  p_application_category text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_stu public.students%rowtype;
  v_new_start_date date;
  v_new_end_date date;
  v_new_start_time time;
  v_new_end_time time;
begin
  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;

  select * into v_stu from public.students where id = v_od.student_id;
  if not found or v_stu.user_id <> auth.uid() then
    raise exception 'Unauthorized: you can only edit your own OD applications.';
  end if;

  if v_od.od_type <> 'individual' then
    raise exception 'Event Head-assigned group OD applications cannot be edited by students.';
  end if;

  if v_od.status not in ('pending_class_incharge', 'pending_event_head')
     or v_od.class_incharge_approved_at is not null
     or v_od.mentor_approved_at is not null
     or v_od.event_head_verified_at is not null
     or v_od.ahod_approved_at is not null
     or v_od.hod_approved_at is not null
     or exists (select 1 from public.od_approvals a where a.od_record_id = v_od.id and a.revision_number = v_od.current_revision) then
    raise exception 'This OD application has already been reviewed and can no longer be edited.';
  end if;

  v_new_start_date := coalesce(p_start_date, v_od.start_date);
  v_new_end_date := coalesce(p_end_date, v_od.end_date);
  v_new_start_time := coalesce(p_start_time, v_od.start_time);
  v_new_end_time := coalesce(p_end_time, v_od.end_time);

  if (v_new_end_date < v_new_start_date) or (v_new_end_date = v_new_start_date and v_new_end_time <= v_new_start_time) then
    raise exception 'End date and time must be later than start date and time.';
  end if;

  update public.od_records
  set event_or_activity_name = coalesce(nullif(trim(p_event_name), ''), event_or_activity_name),
      event_category = coalesce(nullif(trim(p_event_category), ''), event_category),
      organizer = coalesce(nullif(trim(p_organizer), ''), organizer),
      venue = coalesce(nullif(trim(p_venue), ''), venue),
      reason = coalesce(nullif(trim(p_reason), ''), reason),
      start_date = v_new_start_date,
      end_date = v_new_end_date,
      start_time = v_new_start_time,
      end_time = v_new_end_time,
      application_category = case
        when p_application_category in ('advance', 'retrospective') then p_application_category::public.application_category
        else application_category
      end,
      updated_at = now()
  where id = v_od.id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'student_edit_od', 'od_records', v_od.id,
    jsonb_build_object('event_or_activity_name', v_od.event_or_activity_name, 'start_date', v_od.start_date, 'end_date', v_od.end_date, 'start_time', v_od.start_time, 'end_time', v_od.end_time),
    jsonb_build_object('event_or_activity_name', trim(p_event_name), 'start_date', v_new_start_date, 'end_date', v_new_end_date, 'start_time', v_new_start_time, 'end_time', v_new_end_time),
    'Student updated OD before review'
  );

  return jsonb_build_object('ok', true, 'od_record_id', v_od.id);
end;
$$;

revoke all on function public.student_edit_od_record(uuid, text, text, text, text, text, date, date, time, time, text) from public;
grant execute on function public.student_edit_od_record(uuid, text, text, text, text, text, date, date, time, time, text) to authenticated;

create or replace function public.student_cancel_od_record(
  p_od_record_id uuid,
  p_reason text default 'Cancelled by student before review'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_stu public.students%rowtype;
begin
  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;

  select * into v_stu from public.students where id = v_od.student_id;
  if not found or v_stu.user_id <> auth.uid() then
    raise exception 'Unauthorized: you can only cancel your own OD applications.';
  end if;

  if v_od.od_type <> 'individual' then
    raise exception 'Event Head-assigned group OD applications cannot be deleted by students.';
  end if;

  if v_od.status not in ('pending_class_incharge', 'pending_event_head')
     or v_od.class_incharge_approved_at is not null
     or v_od.mentor_approved_at is not null
     or v_od.event_head_verified_at is not null
     or v_od.ahod_approved_at is not null
     or v_od.hod_approved_at is not null
     or exists (select 1 from public.od_approvals a where a.od_record_id = v_od.id and a.revision_number = v_od.current_revision) then
    raise exception 'This OD application has already been reviewed and can no longer be deleted.';
  end if;

  update public.od_records
  set status = 'cancelled',
      updated_at = now()
  where id = v_od.id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'student_cancel_od', 'od_records', v_od.id,
    jsonb_build_object('status', v_od.status),
    jsonb_build_object('status', 'cancelled'),
    coalesce(nullif(trim(p_reason), ''), 'Cancelled by student before review')
  );

  return jsonb_build_object('ok', true, 'od_record_id', v_od.id, 'status', 'cancelled');
end;
$$;

revoke all on function public.student_cancel_od_record(uuid, text) from public;
grant execute on function public.student_cancel_od_record(uuid, text) to authenticated;

-- ── 3. Event-Wise Group OD Workflow: Event Head -> AHOD -> HOD (Req 7) ───────
-- Proof-viewing exception for Event Head-submitted group ODs ONLY
create or replace function public.require_proof_reviewed(p_od_record_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_has_proof boolean;
  v_viewed boolean;
  v_require_proof boolean := true;
begin
  select * into v_od from public.od_records where id = p_od_record_id;
  if found and v_od.od_type = 'event' and v_od.event_id is not null then
    -- Req 7: For Event Head-submitted group OD applications, proof viewing is optional
    return;
  end if;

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

-- Route newly submitted Event Head group ODs through AHOD -> HOD
create or replace function public.submit_event_od_to_hod(p_event_id uuid)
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
  v_ahod_user uuid;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;

  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You can only submit your own events.';
  end if;

  if v_ev.status in ('pending_ahod', 'pending_hod', 'hod_approved', 'passes_issued') then
    raise exception 'Event OD is already submitted or approved (status: %).', v_ev.status;
  end if;

  for v_part in
    select ep.id as part_id, s.*
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id
      and ep.registration_status = 'registered'
    order by s.roll_no asc
  loop
    v_count := v_count + 1;

    if exists (select 1 from public.event_participants where id = v_part.part_id and od_record_id is not null) then
      select od_record_id into v_od_id from public.event_participants where id = v_part.part_id;
      update public.od_records
      set status = 'pending_ahod',
          event_or_activity_name = v_ev.event_name,
          start_date = v_ev.start_date,
          end_date = v_ev.end_date,
          start_time = v_ev.start_time,
          end_time = v_ev.end_time,
          event_head_verified_by = auth.uid(),
          event_head_verified_at = now()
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
        coalesce(nullif(v_ev.description, ''), 'Official Event Participation: ' || v_ev.event_name),
        v_ev.start_date, v_ev.end_date, v_ev.start_time, v_ev.end_time,
        'pending_ahod', auth.uid(), now()
      ) returning id into v_od_id;

      insert into public.od_approvals (
        od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
      ) values (
        v_od_id, 1, auth.uid(), 'event_head', 'draft'::public.od_status, 'pending_ahod'::public.od_status,
        'Submitted by Event Head to AHOD for group OD review'
      );

      update public.event_participants
      set od_record_id = v_od_id, status = 'submitted'
      where id = v_part.part_id;
    end if;
  end loop;

  if v_count = 0 then
    raise exception 'Cannot submit Event OD with 0 active registered participants.';
  end if;

  update public.events
  set status = 'pending_ahod',
      submitted_at = now(),
      submission_version = submission_version + case when status = 'submission_revoked' then 1 else 0 end
  where id = p_event_id;

  for v_ahod_user in
    select distinct daa.user_id
    from public.department_authority_assignments daa
    where daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ahod_user, 'dept_approval', 'Event Group OD Awaiting AHOD Review',
      format('Event Head submitted "%s" with %s participant(s) for AHOD review & forwarding.', v_ev.event_name, v_count),
      '/ahod/pending', 'events', p_event_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_submit_group_od_to_ahod', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('status', 'pending_ahod', 'participant_count', v_count),
    null
  );

  return jsonb_build_object('event_id', p_event_id, 'participant_count', v_count, 'status', 'pending_ahod');
end;
$$;

-- ── 4. Faculty Teaching Assignments RPC (Req 10) ─────────────────────────────
create or replace function public.get_my_teaching_assignments()
returns table (
  subject_code text,
  subject_name text,
  department_name text,
  year_of_study integer,
  semester_number integer,
  semester_label text,
  class_name text,
  section text,
  teaching_group text,
  subject_type text,
  academic_year_label text
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct
    sub.subject_code,
    sub.subject_name,
    d.name as department_name,
    ct.year_of_study,
    sem.semester_number,
    sem.label as semester_label,
    cls.display_name as class_name,
    cls.section,
    coalesce(nullif(ct.teaching_group, ''), nullif(ct.student_group, ''), 'ALL') as teaching_group,
    coalesce(nullif(ct.session_type, ''), sub.subject_type::text, 'Theory') as subject_type,
    ay.label as academic_year_label
  from public.faculty fac
  join public.faculty_subject_assignments fsa
    on fsa.faculty_id = fac.id and fsa.is_active = true
  join public.subject_offerings so
    on so.id = fsa.subject_offering_id and so.is_active = true
  join public.subjects sub
    on sub.id = so.subject_id
  join public.departments d
    on d.id = sub.department_id
  join public.academic_years ay
    on ay.id = fsa.academic_year_id
  join public.semesters sem
    on sem.id = fsa.semester_id
  left join public.class_timetable ct
    on ct.subject_id = sub.id
   and ct.faculty_id = fac.id
   and ct.academic_year_id = fsa.academic_year_id
   and ct.semester_id = fsa.semester_id
  left join public.classes cls
    on cls.id = ct.class_id
  where fac.user_id = auth.uid()
  order by ay.label desc, sem.semester_number asc, sub.subject_code asc, teaching_group asc;
$$;

revoke all on function public.get_my_teaching_assignments() from public;
grant execute on function public.get_my_teaching_assignments() to authenticated;

notify pgrst, 'reload schema';

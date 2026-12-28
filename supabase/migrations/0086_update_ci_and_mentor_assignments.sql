-- Migration 0086: Update Class Incharge (Sections A & E) and Transfer Mentors (Padmini -> S. Kalaivani)
-- Department: Information Technology, Academic Year: 2026-2027, III Year, Semester VI

do $$
declare
  v_dept_id uuid := 'd7ed429e-db3f-4761-84cb-4009e4367a57';
  v_sec_a_id uuid := '899c3b65-0fa7-4e95-baab-4e31771fbe7d';
  v_sec_e_id uuid := 'e37b5df2-fd67-4729-91ac-b91cfc8ca3a0';

  v_padmini_uid uuid := '00b1c125-9f5a-404f-8c3f-0f62d264c6a8';  -- IT29
  v_kalaivani_uid uuid := 'e56d25d2-ca13-48ef-8a7b-c137640cab1c'; -- IT33
  v_vinoth_uid uuid := 'c952b634-7017-4dc8-9c44-283b7e309194';   -- IT27
  v_vimalan_uid uuid := 'e9fe76d3-9859-4ca4-a6ea-3f73a0972851';  -- IT25

  v_mg_id uuid := 'bfb1c600-2e39-4582-a831-54bb9ed939ee';
  v_transferred_count integer := 0;
begin
  -- 1. Update Section A Class Incharge: Mrs. S. Padmini -> Ms. S. Kalaivani (IT33)
  update public.class_admin_assignments
  set is_active = false
  where class_id = v_sec_a_id
    and is_active = true
    and user_id <> v_kalaivani_uid;

  if exists (
    select 1 from public.class_admin_assignments
    where class_id = v_sec_a_id and user_id = v_kalaivani_uid
  ) then
    update public.class_admin_assignments
    set is_active = true, staff_id = 'IT33'
    where class_id = v_sec_a_id and user_id = v_kalaivani_uid;
  else
    insert into public.class_admin_assignments (class_id, user_id, staff_id, is_active)
    values (v_sec_a_id, v_kalaivani_uid, 'IT33', true);
  end if;

  -- 2. Update Section E Class Incharge: Mr. R. Vinoth Kumar -> Mr. M. Vimalan (IT25)
  update public.class_admin_assignments
  set is_active = false
  where class_id = v_sec_e_id
    and is_active = true
    and user_id <> v_vimalan_uid;

  if exists (
    select 1 from public.class_admin_assignments
    where class_id = v_sec_e_id and user_id = v_vimalan_uid
  ) then
    update public.class_admin_assignments
    set is_active = true, staff_id = 'IT25'
    where class_id = v_sec_e_id and user_id = v_vimalan_uid;
  else
    insert into public.class_admin_assignments (class_id, user_id, staff_id, is_active)
    values (v_sec_e_id, v_vimalan_uid, 'IT25', true);
  end if;

  -- 3. Sync user_roles: Grant Class Incharge + Mentor to Ms. S. Kalaivani, Class Incharge to Mr. M. Vimalan
  insert into public.user_roles (user_id, role, department_id, class_id, is_active, is_primary)
  values (v_kalaivani_uid, 'class_incharge', v_dept_id, v_sec_a_id, true, false)
  on conflict (user_id, role) do update
    set is_active = true,
        department_id = v_dept_id,
        class_id = v_sec_a_id;

  insert into public.user_roles (user_id, role, department_id, is_active, is_primary)
  values (v_kalaivani_uid, 'mentor', v_dept_id, true, false)
  on conflict (user_id, role) do update
    set is_active = true,
        department_id = v_dept_id;

  insert into public.user_roles (user_id, role, department_id, class_id, is_active, is_primary)
  values (v_vimalan_uid, 'class_incharge', v_dept_id, v_sec_e_id, true, false)
  on conflict (user_id, role) do update
    set is_active = true,
        department_id = v_dept_id,
        class_id = v_sec_e_id;

  -- 4. Remove outdated CI / Mentor roles from Mrs. S. Padmini and Mr. R. Vinoth Kumar while preserving Faculty role
  update public.user_roles
  set is_active = false, is_primary = false
  where user_id = v_padmini_uid
    and role in ('class_incharge', 'mentor');

  update public.user_roles
  set is_primary = true
  where user_id = v_padmini_uid
    and role = 'faculty';

  update public.user_roles
  set is_active = false, is_primary = false
  where user_id = v_vinoth_uid
    and role = 'class_incharge';

  update public.user_roles
  set is_primary = true
  where user_id = v_vinoth_uid
    and role = 'faculty';

  -- 5. Transfer all existing mentees of Mrs. S. Padmini -> Ms. S. Kalaivani
  update public.mentor_groups
  set mentor_user_id = v_kalaivani_uid,
      group_name = 'IT33 - Ms.S.Kalaivani',
      updated_at = now()
  where id = v_mg_id
    and mentor_user_id = v_padmini_uid;

  update public.mentor_assignments
  set mentor_user_id = v_kalaivani_uid,
      updated_at = now()
  where mentor_user_id = v_padmini_uid
    and is_active = true;

  get diagnostics v_transferred_count = row_count;

  -- 6. Audit log entry
  insert into public.audit_logs (
    actor_role,
    action,
    entity_type,
    after_state,
    human_message
  ) values (
    'admin',
    'ci_and_mentor_reassignment',
    'class_admin_assignments',
    jsonb_build_object(
      'section_a_ci', 'Ms.S.Kalaivani (IT33)',
      'section_b_ci', 'Ms. D. Priyanka (IT32)',
      'section_c_ci', 'Ms.L.Leena Jenifer (IT23)',
      'section_d_ci', 'Ms.A.P.Aruna Jameela (IT28)',
      'section_e_ci', 'Mr. M. Vimalan (IT25)',
      'mentor_transfer', 'Mrs.S. Padmini -> Ms.S.Kalaivani',
      'transferred_mentees', v_transferred_count
    ),
    format('Updated Section A & E Class Incharges and transferred %s mentees from Mrs.S. Padmini to Ms.S.Kalaivani.', v_transferred_count)
  );
end;
$$;

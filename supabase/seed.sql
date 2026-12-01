-- PassProof 2.0 — Development-Only Seed Data
-- DO NOT run in production without sanitizing/removing demonstration fixtures.
-- Covers:
--   1. All 14 official REC departments
--   2. Academic Year 2026-27 & Odd Semester (Sem 5)
--   3. Classes (configurable sections A, B, C, D, E)
--   4. Representative auth.users + profiles + user_roles for all 7 roles
--   5. Mandatory Nov 30, 2026 IT001 timetable & faculty scenario (Faculty A..E)

-- Note: When running via Supabase SQL editor or `supabase db reset`, auth.users rows
-- below use pgcrypto's crypt() for local/dev testing ONLY.

begin;

-- 1. 14 Official REC Departments (preserved from legacy dept_dropdown.js)
insert into public.departments (code, name, short_name) values
  ('CSE', 'Computer Science', 'CSE'),
  ('IT', 'Information Technology', 'IT'),
  ('ECE', 'Electronics and Communication Engineering', 'ECE'),
  ('EEE', 'Electrical and Electronics Engineering', 'EEE'),
  ('MECH', 'Mechanical Engineering', 'MECH'),
  ('CIVIL', 'Civil Engineering', 'CIVIL'),
  ('AERO', 'Aeronautical Engineering', 'AERO'),
  ('BME', 'Biomedical Engineering', 'BME'),
  ('CHEM', 'Chemical Engineering', 'CHEM'),
  ('AIDS', 'Artificial Intelligence and Data Science', 'AI&DS'),
  ('AIML', 'Artificial Intelligence and Machine Learning', 'AI&ML'),
  ('CSBS', 'Computer Science and Business Systems', 'CSBS'),
  ('MBA', 'Masters of Business Administration', 'MBA'),
  ('MCA', 'Masters of Computer Applications', 'MCA')
on conflict (code) do nothing;

-- 2. Academic Year & Semester
insert into public.academic_years (id, label, start_date, end_date, is_current)
values (
  '10000000-0000-0000-0000-000000000001',
  '2026-27', '2026-06-01', '2027-05-31', true
) on conflict (label) do nothing;

insert into public.semesters (id, academic_year_id, semester_number, label, start_date, end_date, is_current)
values (
  '20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  5, 'Odd Semester (Sem 5)', '2026-07-01', '2026-12-20', true
) on conflict do nothing;

-- 3. Classes (including configurable sections A, B, C, D, E)
do $$
declare
  v_it_id uuid;
  v_cse_id uuid;
begin
  select id into v_it_id from public.departments where code = 'IT';
  select id into v_cse_id from public.departments where code = 'CSE';

  insert into public.classes (id, department_id, academic_year_id, semester_id, year_of_study, section) values
    ('30000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, 'A'),
    ('30000000-0000-0000-0000-000000000002', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, 'B'),
    ('30000000-0000-0000-0000-000000000003', v_cse_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, 'A'),
    ('30000000-0000-0000-0000-000000000004', v_cse_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, 'D'),
    ('30000000-0000-0000-0000-000000000005', v_cse_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, 'E')
  on conflict do nothing;
end $$;

-- 4. Representative Dev Accounts across all 7 Roles + Faculty A..E for Nov 30, 2026 Test
do $$
declare
  v_it_id uuid;
  v_users jsonb := '[
    {"id":"a0000000-0000-0000-0000-000000000001","email":"admin@rajalakshmi.edu.in","name":"System Administrator","role":"admin","ident_type":"staff_id","ident":"ADM001"},
    {"id":"a0000000-0000-0000-0000-000000000002","email":"hod.it@rajalakshmi.edu.in","name":"Dr. Revathi M (HOD IT)","role":"hod","ident_type":"staff_id","ident":"HOD-IT-01"},
    {"id":"a0000000-0000-0000-0000-000000000003","email":"dh.it@rajalakshmi.edu.in","name":"Prof. Venkatesh S (Dept Head IT)","role":"department_head","ident_type":"staff_id","ident":"DH-IT-01"},
    {"id":"a0000000-0000-0000-0000-000000000004","email":"eventhead@rajalakshmi.edu.in","name":"Prof. Arvind K (Event Head)","role":"event_head","ident_type":"staff_id","ident":"EH-01"},
    {"id":"a0000000-0000-0000-0000-000000000005","email":"classadmin.ita@rajalakshmi.edu.in","name":"Prof. Meena R (Class Admin IT-A)","role":"class_admin","ident_type":"staff_id","ident":"CA-IT-A"},
    {"id":"a0000000-0000-0000-0000-000000000011","email":"fac.a@rajalakshmi.edu.in","name":"Faculty A (Dr. Sundar)","role":"faculty","ident_type":"staff_id","ident":"FAC-A"},
    {"id":"a0000000-0000-0000-0000-000000000012","email":"fac.b@rajalakshmi.edu.in","name":"Faculty B (Prof. Kavitha)","role":"faculty","ident_type":"staff_id","ident":"FAC-B"},
    {"id":"a0000000-0000-0000-0000-000000000013","email":"fac.c@rajalakshmi.edu.in","name":"Faculty C (Dr. Balaji)","role":"faculty","ident_type":"staff_id","ident":"FAC-C"},
    {"id":"a0000000-0000-0000-0000-000000000014","email":"fac.d@rajalakshmi.edu.in","name":"Faculty D (Prof. Nithya)","role":"faculty","ident_type":"staff_id","ident":"FAC-D"},
    {"id":"a0000000-0000-0000-0000-000000000015","email":"fac.e@rajalakshmi.edu.in","name":"Faculty E (Dr. Prakash)","role":"faculty","ident_type":"staff_id","ident":"FAC-E"},
    {"id":"a0000000-0000-0000-0000-000000000021","email":"it001@rajalakshmi.edu.in","name":"Karthik R (IT001)","role":"student","ident_type":"roll_no","ident":"IT001"}
  ]'::jsonb;
  v_item jsonb;
  v_uid uuid;
begin
  select id into v_it_id from public.departments where code = 'IT';

  for v_item in select * from jsonb_array_elements(v_users) loop
    v_uid := (v_item->>'id')::uuid;
    insert into auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) values (
      v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      v_item->>'email', crypt('PassProof#Dev2026!', gen_salt('bf')),
      now(), '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_item->>'name'), now(), now()
    ) on conflict (id) do nothing;

    insert into public.profiles (id, full_name, email, is_active, must_change_password)
    values (v_uid, v_item->>'name', v_item->>'email', true, false)
    on conflict (id) do nothing;

    insert into public.user_roles (user_id, role, is_primary)
    values (v_uid, (v_item->>'role')::public.app_role, true)
    on conflict do nothing;

    insert into public.login_identifiers (user_id, identifier_type, identifier_value)
    values
      (v_uid, 'email', v_item->>'email'),
      (v_uid, v_item->>'ident_type', v_item->>'ident')
    on conflict do nothing;

    insert into public.account_security_settings (user_id) values (v_uid) on conflict do nothing;
  end loop;

  -- Authority & Class Admin bindings
  insert into public.department_authority_assignments (department_id, user_id, authority_role) values
    (v_it_id, 'a0000000-0000-0000-0000-000000000002', 'hod'),
    (v_it_id, 'a0000000-0000-0000-0000-000000000003', 'department_head')
  on conflict do nothing;

  insert into public.class_admin_assignments (class_id, user_id, staff_id) values
    ('30000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000005', 'CA-IT-A')
  on conflict do nothing;

  -- Faculty A..E records
  insert into public.faculty (id, user_id, staff_id, full_name, email, department_id, designation) values
    ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000011', 'FAC-A', 'Faculty A (Dr. Sundar)', 'fac.a@rajalakshmi.edu.in', v_it_id, 'Professor'),
    ('f0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000012', 'FAC-B', 'Faculty B (Prof. Kavitha)', 'fac.b@rajalakshmi.edu.in', v_it_id, 'Associate Professor'),
    ('f0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000013', 'FAC-C', 'Faculty C (Dr. Balaji)', 'fac.c@rajalakshmi.edu.in', v_it_id, 'Assistant Professor'),
    ('f0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000014', 'FAC-D', 'Faculty D (Prof. Nithya)', 'fac.d@rajalakshmi.edu.in', v_it_id, 'Assistant Professor'),
    ('f0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000015', 'FAC-E', 'Faculty E (Dr. Prakash)', 'fac.e@rajalakshmi.edu.in', v_it_id, 'Associate Professor')
  on conflict do nothing;

  -- Student IT001 in IT Section A
  insert into public.students (id, user_id, roll_no, register_no, full_name, email, department_id, academic_year_id, semester_id, year_of_study, section, class_id)
  values (
    'e0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000021',
    'IT001', '2116240801001', 'Karthik R (IT001)', 'it001@rajalakshmi.edu.in',
    v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
    3, 'A', '30000000-0000-0000-0000-000000000001'
  ) on conflict do nothing;

  insert into public.student_enrollments (student_id, class_id, academic_year_id, semester_id, department_id, year_of_study, section)
  values (
    'e0000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
    v_it_id, 3, 'A'
  ) on conflict do nothing;

  -- 5 Subjects & Timetable for IT Sec A (Monday = 1, covering Nov 30, 2026)
  insert into public.subjects (id, subject_code, subject_name, department_id, academic_year_id, semester_id, year_of_study) values
    ('50000000-0000-0000-0000-000000000001', 'IT3501', 'Full Stack Web Engineering', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3),
    ('50000000-0000-0000-0000-000000000002', 'IT3502', 'Computer Networks', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3),
    ('50000000-0000-0000-0000-000000000003', 'IT3503', 'Distributed Systems', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3),
    ('50000000-0000-0000-0000-000000000004', 'IT3504', 'Cloud Native Architecture', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3),
    ('50000000-0000-0000-0000-000000000005', 'IT3505', 'Information Security', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3)
  on conflict do nothing;

  insert into public.subject_offerings (id, subject_id, class_id, student_group) values
    ('51000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'ALL'),
    ('51000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'ALL'),
    ('51000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', 'ALL'),
    ('51000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000001', 'ALL'),
    ('51000000-0000-0000-0000-000000000005', '50000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000001', 'ALL')
  on conflict do nothing;

  insert into public.faculty_subject_assignments (faculty_id, subject_offering_id, academic_year_id, semester_id) values
    ('f0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('f0000000-0000-0000-0000-000000000002', '51000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('f0000000-0000-0000-0000-000000000003', '51000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('f0000000-0000-0000-0000-000000000004', '51000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('f0000000-0000-0000-0000-000000000005', '51000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001')
  on conflict do nothing;

  insert into public.student_subject_assignments (student_id, subject_offering_id, academic_year_id, semester_id) values
    ('e0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('e0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('e0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('e0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
    ('e0000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001')
  on conflict do nothing;

  insert into public.timetable_versions (id, class_id, academic_year_id, semester_id, version_number, version_label, effective_from, status, published_at)
  values (
    '60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
    1, 'IT-A Odd Sem 2026-27 v1', '2026-07-01', 'published', now()
  ) on conflict do nothing;

  -- Monday (day_of_week = 1, Nov 30, 2026 is Monday!) periods for Faculty A..E
  insert into public.class_timetable (
    timetable_version_id, department_id, academic_year_id, semester_id, year_of_study,
    class_id, day_of_week, period_number, start_time, end_time, subject_id, subject_offering_id, faculty_id
  ) values
    ('60000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, '30000000-0000-0000-0000-000000000001', 1, 1, '09:00', '09:40', '50000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001'),
    ('60000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, '30000000-0000-0000-0000-000000000001', 1, 2, '10:00', '10:40', '50000000-0000-0000-0000-000000000002', '51000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000002'),
    ('60000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, '30000000-0000-0000-0000-000000000001', 1, 3, '13:00', '13:50', '50000000-0000-0000-0000-000000000003', '51000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000003'),
    ('60000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, '30000000-0000-0000-0000-000000000001', 1, 4, '14:00', '14:50', '50000000-0000-0000-0000-000000000004', '51000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-000000000004'),
    ('60000000-0000-0000-0000-000000000001', v_it_id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 3, '30000000-0000-0000-0000-000000000001', 1, 5, '15:00', '15:50', '50000000-0000-0000-0000-000000000005', '51000000-0000-0000-0000-000000000005', 'f0000000-0000-0000-0000-000000000005')
  on conflict do nothing;
end $$;

commit;

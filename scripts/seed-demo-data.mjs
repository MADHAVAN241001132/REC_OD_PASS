/**
 * PassProof 2.0 — Idempotent Demo Account & Academic Data Provisioning Script
 * Uses Supabase Service Role Key from .env.server (never exposed to browser).
 * Run: node scripts/seed-demo-data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  const out = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const root = process.cwd();
const localEnv = loadEnvFile(path.join(root, '.env.local'));
const serverEnv = loadEnvFile(path.join(root, '.env.server'));

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || localEnv.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || serverEnv.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment / .env.server');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const REC_DEPARTMENTS = [
  { code: 'CSE', name: 'Computer Science', short_name: 'CSE' },
  { code: 'IT', name: 'Information Technology', short_name: 'IT' },
  { code: 'ECE', name: 'Electronics and Communication Engineering', short_name: 'ECE' },
  { code: 'EEE', name: 'Electrical and Electronics Engineering', short_name: 'EEE' },
  { code: 'MECH', name: 'Mechanical Engineering', short_name: 'MECH' },
  { code: 'CIVIL', name: 'Civil Engineering', short_name: 'CIVIL' },
  { code: 'AERO', name: 'Aeronautical Engineering', short_name: 'AERO' },
  { code: 'BME', name: 'Biomedical Engineering', short_name: 'BME' },
  { code: 'CHEM', name: 'Chemical Engineering', short_name: 'CHEM' },
  { code: 'AIDS', name: 'Artificial Intelligence and Data Science', short_name: 'AI&DS' },
  { code: 'AIML', name: 'Artificial Intelligence and Machine Learning', short_name: 'AI&ML' },
  { code: 'CSBS', name: 'Computer Science and Business Systems', short_name: 'CSBS' },
  { code: 'MBA', name: 'Masters of Business Administration', short_name: 'MBA' },
  { code: 'MCA', name: 'Masters of Computer Applications', short_name: 'MCA' },
];

function genStrongPassword(seedTag) {
  // Deterministic per-run if stored in .env.server, otherwise strong random
  const envKey = `DEMO_PW_${seedTag.replace(/[^A-Z0-9]/gi, '_').toUpperCase()}`;
  if (serverEnv[envKey]) return serverEnv[envKey];
  return `Rec!${crypto.randomBytes(6).toString('base64url')}9A`;
}

async function ensureAuthUser({ email, fullName, password, role, roles, identifiers }) {
  const { data: listData, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  if (listErr) throw listErr;

  let existing = listData.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  let uid;
  if (existing) {
    uid = existing.id;
    await supabase.auth.admin.updateUserById(uid, {
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
  } else {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: email.toLowerCase(),
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (createErr || !created.user) throw createErr ?? new Error(`Failed creating ${email}`);
    uid = created.user.id;
  }

  await supabase.from('profiles').upsert({
    id: uid,
    full_name: fullName,
    email: email.toLowerCase(),
    is_active: true,
    must_change_password: false,
  });

  const roleList = Array.isArray(roles) && roles.length > 0 ? roles : [role];
  for (let i = 0; i < roleList.length; i++) {
    await supabase.from('user_roles').upsert(
      { user_id: uid, role: roleList[i], is_primary: i === 0, is_active: true },
      { onConflict: 'user_id,role' },
    );
  }

  for (const ident of identifiers) {
    await supabase.from('login_identifiers').upsert(
      { user_id: uid, identifier_type: ident.type, identifier_value: ident.value },
      { onConflict: 'identifier_type,normalized_value' },
    );
  }

  await supabase.from('account_security_settings').upsert({ user_id: uid });
  return uid;
}

async function main() {
  console.log('1. Seeding 14 official REC departments...');
  for (const dept of REC_DEPARTMENTS) {
    await supabase.from('departments').upsert(dept, { onConflict: 'code' });
  }
  const { data: deptRows } = await supabase.from('departments').select('*');
  const deptByCode = Object.fromEntries((deptRows || []).map((d) => [d.code, d]));
  const cse = deptByCode.CSE;
  const it = deptByCode.IT;

  console.log('2. Seeding Academic Year 2026-27 & Odd Semester (Sem 5)...');
  await supabase.from('academic_years').upsert(
    { label: '2026-27', start_date: '2026-06-01', end_date: '2027-05-31', is_current: true },
    { onConflict: 'label' },
  );
  const { data: ay } = await supabase.from('academic_years').select('*').eq('label', '2026-27').single();

  await supabase.from('semesters').upsert(
    {
      academic_year_id: ay.id,
      semester_number: 5,
      label: 'Odd Semester (Sem 5)',
      start_date: '2026-07-01',
      end_date: '2026-12-20',
      is_current: true,
    },
    { onConflict: 'academic_year_id,semester_number' },
  );
  const { data: sem } = await supabase
    .from('semesters')
    .select('*')
    .eq('academic_year_id', ay.id)
    .eq('semester_number', 5)
    .single();

  console.log('3. Seeding Classes (CSE A/B, IT A/B/C/D/E)...');
  const classDefs = [
    { department_id: cse.id, year_of_study: 3, section: 'A' },
    { department_id: cse.id, year_of_study: 3, section: 'B' },
    { department_id: it.id, year_of_study: 3, section: 'A' },
    { department_id: it.id, year_of_study: 3, section: 'B' },
    { department_id: it.id, year_of_study: 3, section: 'C' },
    { department_id: it.id, year_of_study: 3, section: 'D' },
    { department_id: it.id, year_of_study: 3, section: 'E' },
  ];
  for (const c of classDefs) {
    await supabase.from('classes').upsert(
      { ...c, academic_year_id: ay.id, semester_id: sem.id },
      { onConflict: 'department_id,academic_year_id,semester_id,year_of_study,section' },
    );
  }
  const { data: classes } = await supabase.from('classes').select('*');
  const cseA = classes.find((c) => c.department_id === cse.id && c.section === 'A');
  const itA = classes.find((c) => c.department_id === it.id && c.section === 'A');

  console.log('4. Provisioning 8 Role Demo Accounts + 1 Multi-Role Staff Account + Extra Faculty...');
  const credentials = {};
  const accounts = [
    { key: 'ADMIN', email: 'admin@passproof.example', name: 'Dr. Anand Kumar (Admin)', roles: ['admin'], identifiers: [{ type: 'email', value: 'admin@passproof.example' }, { type: 'staff_id', value: 'DEMO-ADM-001' }] },
    { key: 'STUDENT', email: 'demo-stu-001@passproof.example', name: 'Karthik R (Demo Student)', roles: ['student'], identifiers: [{ type: 'email', value: 'demo-stu-001@passproof.example' }, { type: 'roll_no', value: 'DEMO-STU-001' }] },
    { key: 'FACULTY', email: 'demo-fac-001@passproof.example', name: 'Dr. Sundar S (Demo Faculty)', roles: ['faculty'], identifiers: [{ type: 'email', value: 'demo-fac-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-FAC-001' }] },
    { key: 'CLASS_INCHARGE', email: 'demo-ci-001@passproof.example', name: 'Prof. Meena R (Class Incharge)', roles: ['class_incharge'], identifiers: [{ type: 'email', value: 'demo-ci-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-CI-001' }] },
    { key: 'MENTOR', email: 'demo-men-001@passproof.example', name: 'Prof. Deepa L (Mentor)', roles: ['mentor'], identifiers: [{ type: 'email', value: 'demo-men-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-MEN-001' }] },
    { key: 'AHOD', email: 'demo-ahod-001@passproof.example', name: 'Prof. Venkatesh R (AHOD)', roles: ['ahod'], identifiers: [{ type: 'email', value: 'demo-ahod-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-AHOD-001' }] },
    { key: 'HOD', email: 'demo-hod-001@passproof.example', name: 'Dr. Revathi M (HOD)', roles: ['hod'], identifiers: [{ type: 'email', value: 'demo-hod-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-HOD-001' }] },
    { key: 'EVENT_HEAD', email: 'demo-eh-001@passproof.example', name: 'Prof. Arvind K (Event Head)', roles: ['event_head'], identifiers: [{ type: 'email', value: 'demo-eh-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-EH-001' }] },
    { key: 'MULTI_ROLE', email: 'demo-multi-001@passproof.example', name: 'Dr. Senthil K (Multi-Role Staff)', roles: ['faculty', 'class_incharge', 'mentor', 'ahod'], identifiers: [{ type: 'email', value: 'demo-multi-001@passproof.example' }, { type: 'staff_id', value: 'DEMO-MULTI-001' }] },
    // Extra accounts for realistic multi-student / unrelated-faculty isolation testing
    { key: 'FAC_B', email: 'demo-fac-002@passproof.example', name: 'Prof. Kavitha N (Faculty B)', roles: ['faculty'], identifiers: [{ type: 'email', value: 'demo-fac-002@passproof.example' }, { type: 'staff_id', value: 'DEMO-FAC-002' }] },
    { key: 'FAC_C', email: 'demo-fac-003@passproof.example', name: 'Dr. Balaji V (Unrelated Faculty)', roles: ['faculty'], identifiers: [{ type: 'email', value: 'demo-fac-003@passproof.example' }, { type: 'staff_id', value: 'DEMO-FAC-003' }] },
    { key: 'STU_2', email: 'demo-stu-002@passproof.example', name: 'Priya S (Demo Student 2)', roles: ['student'], identifiers: [{ type: 'email', value: 'demo-stu-002@passproof.example' }, { type: 'roll_no', value: 'DEMO-STU-002' }] },
  ];

  const uids = {};
  for (const acc of accounts) {
    const pw = genStrongPassword(acc.key);
    uids[acc.key] = await ensureAuthUser({
      email: acc.email,
      fullName: acc.name,
      password: pw,
      roles: acc.roles,
      identifiers: acc.identifiers,
    });
    credentials[acc.key] = {
      roles: acc.roles.join(', '),
      identifier: acc.identifiers[acc.identifiers.length - 1].value,
      email: acc.email,
      password: pw,
    };
  }

  // Persist generated passwords to .env.server (gitignored) so future runs stay idempotent
  const envServerLines = Object.entries(credentials).map(
    ([k, v]) => `DEMO_PW_${k}=${v.password}`,
  );
  fs.writeFileSync(
    path.join(root, '.env.server'),
    [`SUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}`, ...envServerLines].join('\n') + '\n',
    'utf8',
  );

  // Bind AHOD & HOD to CSE (and IT)
  await supabase.from('department_authority_assignments').upsert(
    [
      { department_id: cse.id, user_id: uids.AHOD, authority_role: 'ahod', is_active: true },
      { department_id: cse.id, user_id: uids.MULTI_ROLE, authority_role: 'ahod', is_active: true },
      { department_id: cse.id, user_id: uids.HOD, authority_role: 'hod', is_active: true },
      { department_id: it.id, user_id: uids.AHOD, authority_role: 'ahod', is_active: true },
      { department_id: it.id, user_id: uids.HOD, authority_role: 'hod', is_active: true },
    ],
    { onConflict: 'department_id,user_id,authority_role' },
  );

  await supabase.from('class_admin_assignments').upsert(
    [
      { class_id: cseA.id, user_id: uids.CLASS_INCHARGE, staff_id: 'DEMO-CI-001', is_active: true },
      { class_id: cseA.id, user_id: uids.MULTI_ROLE, staff_id: 'DEMO-MULTI-001', is_active: true },
    ],
    { onConflict: 'class_id,user_id' },
  );

  // Seed default active HOD Digital Signature PNG in private hod-signatures bucket
  const sampleSigPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC',
    'base64',
  );
  const hodSigPath = `${uids.HOD}/demo_hod_signature_v1.png`;
  await supabase.storage
    .from('hod-signatures')
    .upload(hodSigPath, sampleSigPng, { contentType: 'image/png', upsert: true });
  const { data: existingSig } = await supabase
    .from('hod_signatures')
    .select('id')
    .eq('hod_user_id', uids.HOD)
    .eq('is_active', true)
    .maybeSingle();
  let hodSigId = existingSig?.id;
  if (!hodSigId) {
    const { data: newSig } = await supabase
      .from('hod_signatures')
      .insert({
        hod_user_id: uids.HOD,
        department_id: cse.id,
        signature_method: 'drawn',
        storage_path: hodSigPath,
        designation: 'Professor & Head of Department - CSE',
        version_number: 1,
        is_active: true,
      })
      .select('id')
      .single();
    hodSigId = newSig?.id;
  }

  console.log('5. Seeding Faculty, Students, Subjects, Mappings & Weekly Timetables...');
  await supabase.from('faculty').upsert(
    [
      { user_id: uids.FACULTY, staff_id: 'DEMO-FAC-001', full_name: 'Dr. Sundar S', email: 'demo-fac-001@passproof.example', department_id: cse.id, designation: 'Professor', is_active: true },
      { user_id: uids.FAC_B, staff_id: 'DEMO-FAC-002', full_name: 'Prof. Kavitha N', email: 'demo-fac-002@passproof.example', department_id: cse.id, designation: 'Associate Professor', is_active: true },
      { user_id: uids.FAC_C, staff_id: 'DEMO-FAC-003', full_name: 'Dr. Balaji V', email: 'demo-fac-003@passproof.example', department_id: it.id, designation: 'Assistant Professor', is_active: true },
    ],
    { onConflict: 'staff_id' },
  );
  const { data: facRows } = await supabase.from('faculty').select('*');
  const fac1 = facRows.find((f) => f.staff_id === 'DEMO-FAC-001');
  const fac2 = facRows.find((f) => f.staff_id === 'DEMO-FAC-002');
  const fac3 = facRows.find((f) => f.staff_id === 'DEMO-FAC-003');

  await supabase.from('students').upsert(
    [
      { user_id: uids.STUDENT, roll_no: 'DEMO-STU-001', register_no: '2116240401001', full_name: 'Karthik R', email: 'demo-stu-001@passproof.example', department_id: cse.id, academic_year_id: ay.id, semester_id: sem.id, year_of_study: 3, section: 'A', class_id: cseA.id, is_active: true },
      { user_id: uids.STU_2, roll_no: 'DEMO-STU-002', register_no: '2116240401002', full_name: 'Priya S', email: 'demo-stu-002@passproof.example', department_id: cse.id, academic_year_id: ay.id, semester_id: sem.id, year_of_study: 3, section: 'A', class_id: cseA.id, is_active: true },
    ],
    { onConflict: 'roll_no' },
  );
  const { data: stuRows } = await supabase.from('students').select('*');
  const stu1 = stuRows.find((s) => s.roll_no === 'DEMO-STU-001');
  const stu2 = stuRows.find((s) => s.roll_no === 'DEMO-STU-002');

  await supabase.from('student_enrollments').upsert(
    [
      { student_id: stu1.id, class_id: cseA.id, academic_year_id: ay.id, semester_id: sem.id, department_id: cse.id, year_of_study: 3, section: 'A' },
      { student_id: stu2.id, class_id: cseA.id, academic_year_id: ay.id, semester_id: sem.id, department_id: cse.id, year_of_study: 3, section: 'A' },
    ],
    { onConflict: 'student_id,academic_year_id,semester_id,class_id' },
  );

  // Mentor Groups & Mentee Assignments
  const { data: existingGroup } = await supabase
    .from('mentor_groups')
    .select('id')
    .eq('mentor_user_id', uids.MENTOR)
    .eq('group_name', 'CSE-III-A Mentor Batch 1')
    .maybeSingle();
  let groupId = existingGroup?.id;
  if (!groupId) {
    const { data: createdGroup } = await supabase
      .from('mentor_groups')
      .insert({
        mentor_user_id: uids.MENTOR,
        department_id: cse.id,
        academic_year_id: ay.id,
        group_name: 'CSE-III-A Mentor Batch 1',
        is_active: true,
      })
      .select('id')
      .single();
    groupId = createdGroup?.id;
  }

  await supabase.from('mentor_assignments').update({ is_active: false }).in('student_id', [stu1.id, stu2.id]);
  await supabase.from('mentor_assignments').insert([
    {
      mentor_group_id: groupId ?? null,
      mentor_user_id: uids.MENTOR,
      student_id: stu1.id,
      academic_year_id: ay.id,
      is_active: true,
    },
    {
      mentor_user_id: uids.MULTI_ROLE,
      student_id: stu2.id,
      academic_year_id: ay.id,
      is_active: true,
    },
  ]);

  // Subjects for CSE 3-A
  await supabase.from('subjects').upsert(
    [
      { subject_code: 'CS3501', subject_name: 'Compiler Design', department_id: cse.id, academic_year_id: ay.id, semester_id: sem.id, year_of_study: 3, subject_type: 'core' },
      { subject_code: 'CS3502', subject_name: 'Computer Networks', department_id: cse.id, academic_year_id: ay.id, semester_id: sem.id, year_of_study: 3, subject_type: 'core' },
      { subject_code: 'CS3503', subject_name: 'Distributed Systems', department_id: cse.id, academic_year_id: ay.id, semester_id: sem.id, year_of_study: 3, subject_type: 'elective' },
    ],
    { onConflict: 'subject_code,department_id,academic_year_id,semester_id' },
  );
  const { data: subjRows } = await supabase.from('subjects').select('*').eq('department_id', cse.id);
  const cs1 = subjRows.find((s) => s.subject_code === 'CS3501');
  const cs2 = subjRows.find((s) => s.subject_code === 'CS3502');
  const cs3 = subjRows.find((s) => s.subject_code === 'CS3503');

  for (const s of [cs1, cs2, cs3]) {
    await supabase.from('subject_offerings').upsert(
      { subject_id: s.id, class_id: cseA.id, student_group: 'ALL' },
      { onConflict: 'subject_id,class_id,student_group' },
    );
  }
  const { data: offerings } = await supabase.from('subject_offerings').select('*').eq('class_id', cseA.id);
  const off1 = offerings.find((o) => o.subject_id === cs1.id);
  const off2 = offerings.find((o) => o.subject_id === cs2.id);
  const off3 = offerings.find((o) => o.subject_id === cs3.id);

  await supabase.from('faculty_subject_assignments').upsert(
    [
      { faculty_id: fac1.id, subject_offering_id: off1.id, academic_year_id: ay.id, semester_id: sem.id },
      { faculty_id: fac2.id, subject_offering_id: off2.id, academic_year_id: ay.id, semester_id: sem.id },
      { faculty_id: fac1.id, subject_offering_id: off3.id, academic_year_id: ay.id, semester_id: sem.id },
    ],
    { onConflict: 'faculty_id,subject_offering_id,academic_year_id,semester_id' },
  );

  // Student 1 takes cs1 & cs2 (NOT cs3 elective); Student 2 takes cs1, cs2 & cs3
  await supabase.from('student_subject_assignments').upsert(
    [
      { student_id: stu1.id, subject_offering_id: off1.id, academic_year_id: ay.id, semester_id: sem.id },
      { student_id: stu1.id, subject_offering_id: off2.id, academic_year_id: ay.id, semester_id: sem.id },
      { student_id: stu2.id, subject_offering_id: off1.id, academic_year_id: ay.id, semester_id: sem.id },
      { student_id: stu2.id, subject_offering_id: off2.id, academic_year_id: ay.id, semester_id: sem.id },
      { student_id: stu2.id, subject_offering_id: off3.id, academic_year_id: ay.id, semester_id: sem.id },
    ],
    { onConflict: 'student_id,subject_offering_id,academic_year_id,semester_id' },
  );

  // Published Timetable Version for CSE-A covering Mon..Sat
  await supabase.from('timetable_versions').upsert(
    {
      class_id: cseA.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      version_number: 1,
      version_label: 'CSE Year 3 Sec A - Odd 2026-27',
      effective_from: '2026-07-01',
      status: 'published',
      published_at: new Date().toISOString(),
    },
    { onConflict: 'class_id,academic_year_id,semester_id,version_number' },
  );
  const { data: tv } = await supabase
    .from('timetable_versions')
    .select('*')
    .eq('class_id', cseA.id)
    .eq('version_number', 1)
    .single();

  for (let dow = 1; dow <= 6; dow++) {
    const slots = [
      { period_number: 1, start_time: '09:00', end_time: '09:50', subject_id: cs1.id, subject_offering_id: off1.id, faculty_id: fac1.id },
      { period_number: 2, start_time: '10:00', end_time: '10:50', subject_id: cs2.id, subject_offering_id: off2.id, faculty_id: fac2.id },
      { period_number: 3, start_time: '11:00', end_time: '11:50', subject_id: cs1.id, subject_offering_id: off1.id, faculty_id: fac1.id },
      { period_number: 4, start_time: '14:00', end_time: '14:50', subject_id: cs3.id, subject_offering_id: off3.id, faculty_id: fac1.id },
    ];
    for (const s of slots) {
      await supabase.from('class_timetable').upsert(
        {
          timetable_version_id: tv.id,
          department_id: cse.id,
          academic_year_id: ay.id,
          semester_id: sem.id,
          year_of_study: 3,
          class_id: cseA.id,
          day_of_week: dow,
          ...s,
          student_group: 'ALL',
        },
        { onConflict: 'timetable_version_id,day_of_week,period_number,student_group' },
      );
    }
  }

  console.log('6. Uploading Sample Proof & HOD Letter PDFs to private storage...');
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const proofPath = `${uids.STUDENT}/demo-proof.pdf`;
  const letterPath = `demo-hod-letter.pdf`;
  await supabase.storage.from('od-proofs').upload(proofPath, samplePdf, { contentType: 'application/pdf', upsert: true });
  await supabase.storage.from('hod-letters').upload(letterPath, samplePdf, { contentType: 'application/pdf', upsert: true });

  console.log('7. Seeding Demo OD Records (all statuses & pass validity states relative to today)...');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const addDays = (base, delta) => {
    const d = new Date(`${base}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  };

  // Clear only prior demo OD records tagged with legacy_source_id starting with 'DEMO-' for idempotency
  const { data: existingDemoOds } = await supabase
    .from('od_records')
    .select('id, legacy_source_id')
    .like('legacy_source_id', 'DEMO-%');
  const existingTags = new Set((existingDemoOds || []).map((r) => r.legacy_source_id));

  const seedOd = async (tag, payload, options = {}) => {
    if (existingTags.has(tag)) return;
    const { data: od, error } = await supabase
      .from('od_records')
      .insert({ ...payload, legacy_source_id: tag })
      .select()
      .single();
    if (error) throw error;

    await supabase.from('od_attachments').insert({
      od_record_id: od.id,
      revision_number: 1,
      attachment_kind: 'supporting_proof',
      bucket_id: 'od-proofs',
      storage_path: proofPath,
      file_name: 'demo-proof.pdf',
      mime_type: 'application/pdf',
      file_size_bytes: samplePdf.length,
      uploaded_by: uids.STUDENT,
    });

    if (options.createPass) {
      const { data: passCode } = await supabase.rpc('generate_pass_code', {
        p_dept_code: 'CSE',
        p_year: 2026,
      });
      const { data: pass } = await supabase
        .from('od_passes')
        .insert({
          pass_id: passCode,
          od_record_id: od.id,
          student_id: od.student_id,
          department_id: od.department_id,
          academic_year_id: od.academic_year_id,
          od_type: od.od_type,
          event_or_activity_name: od.event_or_activity_name,
          reason: od.reason,
          start_date: od.start_date,
          end_date: od.end_date,
          start_time: od.start_time,
          end_time: od.end_time,
          hod_id: uids.HOD,
          hod_name: 'Dr. Revathi M (HOD)',
          hod_letter_path: letterPath,
          is_revoked: Boolean(options.revoked),
          revoked_at: options.revoked ? new Date().toISOString() : null,
          legacy_source_id: tag,
        })
        .select()
        .single();

      if (options.revoked && pass) {
        await supabase.from('pass_revocations').insert({
          od_pass_id: pass.id,
          od_record_id: od.id,
          revoked_by: uids.HOD,
          revocation_reason: 'Demo revocation: event schedule cancelled by organizer.',
        });
      } else if (od.status === 'hod_approved') {
        await supabase.rpc('generate_faculty_od_notifications', {
          p_od_record_id: od.id,
          p_triggered_by: uids.HOD,
        });
      }
    }
  };

  // a) Pending Class Incharge (Advance OD Level 1)
  await seedOd('DEMO-OD-PENDING-CI', {
    od_type: 'individual',
    application_category: 'advance',
    student_id: stu1.id,
    academic_year_id: ay.id,
    semester_id: sem.id,
    department_id: cse.id,
    class_id: cseA.id,
    event_or_activity_name: 'ACM ICPC Regional Qualifier',
    reason: 'Representing REC CSE at ACM ICPC regional contest',
    start_date: addDays(today, 2),
    end_date: addDays(today, 2),
    start_time: '09:00',
    end_time: '16:00',
    status: 'pending_class_incharge',
  });

  // a2) Pending Event Head Verification (Retrospective OD Level 1)
  await seedOd('DEMO-OD-PENDING-RETRO', {
    od_type: 'individual',
    application_category: 'retrospective',
    student_id: stu1.id,
    academic_year_id: ay.id,
    semester_id: sem.id,
    department_id: cse.id,
    class_id: cseA.id,
    event_or_activity_name: 'REC Cloud Hackathon (Attended)',
    reason: 'Participated in yesterday 24-hour institutional hackathon',
    start_date: addDays(today, -1),
    end_date: addDays(today, -1),
    start_time: '09:00',
    end_time: '16:00',
    status: 'pending_event_head',
  });

  // b) AHOD approved (Pending HOD Digital Signature)
  await seedOd('DEMO-OD-PENDING-HOD', {
    od_type: 'individual',
    application_category: 'advance',
    student_id: stu1.id,
    academic_year_id: ay.id,
    semester_id: sem.id,
    department_id: cse.id,
    class_id: cseA.id,
    event_or_activity_name: 'IIT Madras Shaastra Tech Symposium',
    reason: 'Paper presentation on distributed ML systems',
    start_date: addDays(today, 3),
    end_date: addDays(today, 3),
    start_time: '08:30',
    end_time: '15:30',
    status: 'pending_hod',
    ahod_id: uids.AHOD,
    ahod_approved_at: new Date().toISOString(),
  });

  // c) Active Today HOD-approved Multi-day Pass (triggers Smart Faculty Notifications!)
  await seedOd(
    'DEMO-OD-ACTIVE-TODAY',
    {
      od_type: 'individual',
      student_id: stu1.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      department_id: cse.id,
      class_id: cseA.id,
      event_or_activity_name: 'Smart India Hackathon Nodal Finals',
      reason: 'Selected finalist team software track',
      start_date: today,
      end_date: addDays(today, 1),
      start_time: '08:30',
      end_time: '17:30',
      status: 'hod_approved',
      ahod_id: uids.AHOD,
      ahod_approved_at: new Date().toISOString(),
      hod_id: uids.HOD,
      hod_approved_at: new Date().toISOString(),
      hod_signature_id: hodSigId,
      hod_signature_version: 1,
      hod_letter_path: letterPath,
    },
    { createPass: true },
  );

  // d) Upcoming Pass
  await seedOd(
    'DEMO-OD-UPCOMING',
    {
      od_type: 'individual',
      student_id: stu1.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      department_id: cse.id,
      class_id: cseA.id,
      event_or_activity_name: 'Anna University Zonal Sports Meet',
      reason: 'Badminton university selection trials',
      start_date: addDays(today, 5),
      end_date: addDays(today, 5),
      start_time: '09:30',
      end_time: '12:30',
      status: 'hod_approved',
      ahod_id: uids.AHOD,
      ahod_approved_at: new Date().toISOString(),
      hod_id: uids.HOD,
      hod_approved_at: new Date().toISOString(),
      hod_signature_id: hodSigId,
      hod_signature_version: 1,
      hod_letter_path: letterPath,
    },
    { createPass: true },
  );

  // e) Expired Pass
  await seedOd(
    'DEMO-OD-EXPIRED',
    {
      od_type: 'individual',
      student_id: stu2.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      department_id: cse.id,
      class_id: cseA.id,
      event_or_activity_name: 'TCS CodeVita Zonal Round',
      reason: 'On-site coding finalist interview',
      start_date: addDays(today, -6),
      end_date: addDays(today, -6),
      start_time: '09:00',
      end_time: '14:00',
      status: 'hod_approved',
      ahod_id: uids.AHOD,
      ahod_approved_at: new Date().toISOString(),
      hod_id: uids.HOD,
      hod_approved_at: new Date().toISOString(),
      hod_signature_id: hodSigId,
      hod_signature_version: 1,
      hod_letter_path: letterPath,
    },
    { createPass: true },
  );

  // f) Revoked Pass
  await seedOd(
    'DEMO-OD-REVOKED',
    {
      od_type: 'individual',
      student_id: stu1.id,
      academic_year_id: ay.id,
      semester_id: sem.id,
      department_id: cse.id,
      class_id: cseA.id,
      event_or_activity_name: 'Cancelled Workshop Visit',
      reason: 'Industry seminar cancelled by host',
      start_date: addDays(today, 1),
      end_date: addDays(today, 1),
      start_time: '10:00',
      end_time: '13:00',
      status: 'revoked',
      ahod_id: uids.AHOD,
      ahod_approved_at: new Date().toISOString(),
      hod_id: uids.HOD,
      hod_approved_at: new Date().toISOString(),
      hod_signature_id: hodSigId,
      hod_signature_version: 1,
    },
    { createPass: true, revoked: true },
  );

  // g) Rejected Application
  await seedOd('DEMO-OD-REJECTED', {
    od_type: 'individual',
    student_id: stu1.id,
    academic_year_id: ay.id,
    semester_id: sem.id,
    department_id: cse.id,
    class_id: cseA.id,
    event_or_activity_name: 'Incomplete Proof Submission',
    reason: 'Workshop attendance without invitation letter',
    start_date: addDays(today, 4),
    end_date: addDays(today, 4),
    start_time: '10:00',
    end_time: '13:00',
    status: 'rejected',
    ahod_id: uids.AHOD,
    rejection_reason: 'Official event invitation letter is missing; please attach and reapply.',
    rejected_by: uids.AHOD,
    rejected_role: 'ahod',
    rejected_at: new Date().toISOString(),
  });

  // h) Demo Event with participants
  const { data: existingEv } = await supabase
    .from('events')
    .select('id')
    .eq('legacy_source_id', 'DEMO-EVENT-1')
    .maybeSingle();
  if (!existingEv) {
    const { data: ev } = await supabase
      .from('events')
      .insert({
        event_name: 'REC National AI & Cloud Conclave 2026',
        event_type: 'symposium',
        description: 'Annual technical conclave organized by REC CSE & IT',
        venue: 'REC Main Auditorium',
        start_date: addDays(today, 7),
        end_date: addDays(today, 7),
        start_time: '09:00',
        end_time: '16:30',
        event_head_id: uids.EVENT_HEAD,
        department_id: cse.id,
        academic_year_id: ay.id,
        status: 'draft',
        legacy_source_id: 'DEMO-EVENT-1',
      })
      .select()
      .single();
    if (ev) {
      await supabase.from('event_participants').upsert(
        [
          { event_id: ev.id, student_id: stu1.id, status: 'draft' },
          { event_id: ev.id, student_id: stu2.id, status: 'draft' },
        ],
        { onConflict: 'event_id,student_id' },
      );
    }
  }

  console.log('\n=== DEMO CREDENTIALS PROVISIONED (saved to .env.server) ===');
  for (const [roleKey, info] of Object.entries(credentials)) {
    console.log(`${roleKey}: identifier=${info.identifier} | email=${info.email} | password=${info.password}`);
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});

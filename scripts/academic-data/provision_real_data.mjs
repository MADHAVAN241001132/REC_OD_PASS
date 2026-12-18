import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--execute-confirmed');
const master = JSON.parse(
  fs.readFileSync(path.resolve('scripts/academic-data/validated_master.json'), 'utf8'),
);

const serverEnv = Object.fromEntries(
  fs
    .readFileSync('.env.server', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);
const localEnv = Object.fromEntries(
  fs
    .readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const supabaseUrl = localEnv.VITE_SUPABASE_URL;
const serviceKey = serverEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  throw new Error('Missing VITE_SUPABASE_URL in .env.local or SUPABASE_SERVICE_ROLE_KEY in .env.server');
}

const sb = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

console.log(`Active Supabase URL: ${supabaseUrl}`);
console.log(`Mode: ${DRY_RUN ? 'DRY-RUN (no destructive writes)' : 'EXECUTE CONFIRMED'}`);

// Inspect current state
const { data: profiles } = await sb.from('profiles').select('id, email, full_name');
const adminProfile = (profiles ?? []).find((p) => p.email === 'admin@passproof.example');
if (!adminProfile) {
  throw new Error('Admin account admin@passproof.example not found! Aborting.');
}
const nonAdminProfiles = (profiles ?? []).filter((p) => p.id !== adminProfile.id);

const { count: odCount } = await sb.from('od_records').select('*', { count: 'exact', head: true });
const { count: passCount } = await sb.from('od_passes').select('*', { count: 'exact', head: true });
const { count: eventCount } = await sb.from('events').select('*', { count: 'exact', head: true });
const { count: stuCount } = await sb.from('students').select('*', { count: 'exact', head: true });
const { count: facCount } = await sb.from('faculty').select('*', { count: 'exact', head: true });

console.log('Preserved Admin:', { id: adminProfile.id, email: adminProfile.email, name: adminProfile.full_name });
console.log('Cleanup targets identified:', {
  non_admin_profiles_and_auth: nonAdminProfiles.length,
  students: stuCount ?? 0,
  faculty: facCount ?? 0,
  od_records: odCount ?? 0,
  od_passes: passCount ?? 0,
  events: eventCount ?? 0,
});
console.log('Real data ready to provision:', master.summary);

if (DRY_RUN) {
  console.log('DRY-RUN complete. Re-run with --execute-confirmed only after explicit user confirmation.');
  process.exit(0);
}

// ── CONFIRMED EXECUTION ──────────────────────────────────────────────────────
// 1. Clean demo records (never touching admin@passproof.example or departments)
const tablesToClean = [
  'faculty_od_notifications',
  'notifications',
  'od_approvals',
  'od_rejection_history',
  'od_attachments',
  'pass_revocations',
  'od_passes',
  'od_records',
  'event_participants',
  'events',
  'class_timetable',
  'timetable_versions',
  'student_subject_assignments',
  'faculty_subject_assignments',
  'subject_offerings',
  'subjects',
  'mentor_assignments',
  'mentor_groups',
  'class_admin_assignments',
  'department_authority_assignments',
  'students',
  'faculty',
  'classes',
];

for (const tbl of tablesToClean) {
  const { error } = await sb.from(tbl).delete().neq('id', '00000000-0000-0000-0000-000000000000');
  if (error) console.warn(`Cleanup warning on ${tbl}:`, error.message);
}

// Delete non-admin user_roles, login_identifiers, profiles, and auth.users
await sb.from('user_roles').delete().neq('user_id', adminProfile.id);
await sb.from('login_identifiers').delete().neq('user_id', adminProfile.id);
for (const p of nonAdminProfiles) {
  await sb.from('profiles').delete().eq('id', p.id);
  await sb.auth.admin.deleteUser(p.id);
}

// Helper to create or reuse Auth user idempotently (never resets existing admin)
const existingAuthByEmail = new Map();
let page = 1;
while (true) {
  const { data: listData } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
  const users = listData?.users ?? [];
  for (const u of users) {
    if (u.email) existingAuthByEmail.set(u.email.toLowerCase(), u.id);
  }
  if (users.length < 1000) break;
  page++;
}

async function ensureAuthUser(email, metadata) {
  const existingId = existingAuthByEmail.get(email.toLowerCase());
  if (existingId) return existingId;
  const { data: createdAuth, error: authErr } = await sb.auth.admin.createUser({
    email,
    password: TEMP_PW,
    email_confirm: true,
    user_metadata: metadata,
  });
  if (authErr) throw authErr;
  existingAuthByEmail.set(email.toLowerCase(), createdAuth.user.id);
  return createdAuth.user.id;
}

// 2. Ensure IT department, 2026-27 academic year, and Semester 5 exist
const { data: itDept } = await sb.from('departments').select('id').eq('code', 'IT').single();
const { data: ay } = await sb.from('academic_years').select('id').eq('is_current', true).limit(1).single();
const { data: sem } = await sb.from('semesters').select('id').eq('is_current', true).limit(1).single();
const deptId = itDept.id;
const ayId = ay.id;
const semId = sem.id;

// 3. Provision 23 unique staff Auth + profile + faculty + roles
const TEMP_PW = 'Rec@2026';
const staffUserMap = new Map(); // staff_id -> { userId, facultyId }

for (const f of master.faculty_master) {
  const uid = await ensureAuthUser(f.email, { full_name: f.full_name, staff_id: f.staff_id });

  await sb.from('profiles').upsert({
    id: uid,
    full_name: f.full_name,
    email: f.email,
    is_active: true,
    must_change_password: true,
  });

  const { data: facRow, error: facErr } = await sb
    .from('faculty')
    .insert({
      user_id: uid,
      staff_id: f.staff_id,
      full_name: f.full_name,
      email: f.email,
      department_id: deptId,
      designation: f.designation,
      is_active: true,
    })
    .select('id')
    .single();
  if (facErr) throw facErr;

  await sb.from('login_identifiers').insert({
    identifier: f.staff_id,
    user_id: uid,
    email: f.email,
  });

  for (let i = 0; i < f.roles.length; i++) {
    await sb.from('user_roles').insert({
      user_id: uid,
      role: f.roles[i],
      department_id: deptId,
      is_primary: i === 0,
      is_active: true,
    });
  }

  for (const alias of f.aliases) {
    await sb.from('faculty_aliases').upsert({ faculty_id: facRow.id, alias_name: alias }, { onConflict: 'alias_name' });
  }

  if (f.roles.includes('hod')) {
    await sb.from('department_authority_assignments').insert({
      department_id: deptId,
      user_id: uid,
      authority_role: 'hod',
      is_active: true,
    });
  }
  if (f.roles.includes('ahod')) {
    await sb.from('department_authority_assignments').insert({
      department_id: deptId,
      user_id: uid,
      authority_role: 'ahod',
      is_active: true,
    });
  }

  staffUserMap.set(f.staff_id, { userId: uid, facultyId: facRow.id, full_name: f.full_name, email: f.email });
}

// 4. Create 5 Class Incharge classes + assignments
const classIdMap = new Map(); // class_code -> classId
for (const ci of master.class_incharge_assignments) {
  const secLetter = ci.class_code.split('-').pop();
  const { data: clsRow, error: clsErr } = await sb
    .from('classes')
    .insert({
      department_id: deptId,
      academic_year_id: ayId,
      semester_id: semId,
      year_of_study: 3,
      section: secLetter,
      is_active: true,
    })
    .select('id')
    .single();
  if (clsErr) throw clsErr;
  classIdMap.set(ci.class_code, clsRow.id);

  const staffInfo = staffUserMap.get(ci.staff_id);
  await sb.from('class_admin_assignments').insert({
    class_id: clsRow.id,
    user_id: staffInfo.userId,
    is_active: true,
  });
}

// 5. Provision 319 students
const studentIdMap = new Map(); // roll_no -> studentId
for (const s of master.students) {
  const uid = await ensureAuthUser(s.email, { full_name: s.full_name, roll_no: s.roll_no });

  await sb.from('profiles').upsert({
    id: uid,
    full_name: s.full_name,
    email: s.email,
    is_active: true,
    must_change_password: true,
  });

  const clsId = classIdMap.get(s.class_code);
  const { data: stuRow, error: stuErr } = await sb
    .from('students')
    .insert({
      user_id: uid,
      roll_no: s.roll_no,
      full_name: s.full_name,
      email: s.email,
      department_id: deptId,
      academic_year_id: ayId,
      class_id: clsId,
      year_of_study: 3,
      section: s.class_code.split('-').pop(),
      is_active: true,
    })
    .select('id')
    .single();
  if (stuErr) throw stuErr;

  await sb.from('login_identifiers').insert({
    identifier: s.roll_no,
    user_id: uid,
    email: s.email,
  });
  await sb.from('user_roles').insert({
    user_id: uid,
    role: 'student',
    department_id: deptId,
    class_id: clsId,
    is_primary: true,
    is_active: true,
  });

  studentIdMap.set(s.roll_no, stuRow.id);
}

// 6. Mentor Groups (12) + 319 Mentor Assignments
const mentorGroupMap = new Map();
for (const s of master.students) {
  if (!mentorGroupMap.has(s.mentor_staff_id)) {
    const mInfo = staffUserMap.get(s.mentor_staff_id);
    const { data: mg } = await sb
      .from('mentor_groups')
      .insert({
        group_name: `IT III Year — ${mInfo.full_name}`,
        mentor_user_id: mInfo.userId,
        department_id: deptId,
        academic_year_id: ayId,
        is_active: true,
      })
      .select('id')
      .single();
    mentorGroupMap.set(s.mentor_staff_id, mg.id);
  }
  const mInfo = staffUserMap.get(s.mentor_staff_id);
  await sb.from('mentor_assignments').insert({
    mentor_group_id: mentorGroupMap.get(s.mentor_staff_id),
    mentor_user_id: mInfo.userId,
    student_id: studentIdMap.get(s.roll_no),
    academic_year_id: ayId,
    is_active: true,
  });
}

// 7. Subjects (5) + Subject Offerings + Faculty/Student Subject Assignments (1,595)
const subjectIdMap = new Map();
for (const sub of master.subjects) {
  const { data: sr } = await sb
    .from('subjects')
    .insert({
      subject_code: sub.code,
      subject_name: sub.name,
      department_id: deptId,
      academic_year_id: ayId,
      semester_id: semId,
      year_of_study: 3,
      subject_type: sub.type,
      is_active: true,
    })
    .select('id')
    .single();
  subjectIdMap.set(sub.code, sr.id);
}

const defaultClassId = classIdMap.get('IT-3-A');
const offeringMap = new Map(); // `${subject_code}::${staff_id}::${batch}` -> offeringId
for (const m of master.student_subject_mappings) {
  const key = `${m.subject_code}::${m.faculty_staff_id}::${m.lab_batch}`;
  if (!offeringMap.has(key)) {
    const groupTag = `${m.allocation_id}_${m.lab_batch}`;
    const { data: off } = await sb
      .from('subject_offerings')
      .insert({
        subject_id: subjectIdMap.get(m.subject_code),
        class_id: defaultClassId,
        student_group: groupTag,
        is_active: true,
      })
      .select('id')
      .single();
    offeringMap.set(key, off.id);

    await sb.from('faculty_subject_assignments').insert({
      faculty_id: staffUserMap.get(m.faculty_staff_id).facultyId,
      subject_offering_id: off.id,
      academic_year_id: ayId,
      semester_id: semId,
      is_active: true,
    });
  }

  await sb.from('student_subject_assignments').insert({
    student_id: studentIdMap.get(m.roll_no),
    subject_offering_id: offeringMap.get(key),
    academic_year_id: ayId,
    semester_id: semId,
    student_group: m.lab_batch,
    is_active: true,
  });
}

// 8. Timetable Version + 106 Sessions
const { data: tv } = await sb
  .from('timetable_versions')
  .insert({
    class_id: defaultClassId,
    academic_year_id: ayId,
    semester_id: semId,
    version_number: 1,
    version_label: 'IT Sem 5 2026-27 Official',
    effective_from: '2026-07-01',
    status: 'published',
    published_at: new Date().toISOString(),
  })
  .select('id')
  .single();

for (const ts of master.timetable_sessions) {
  await sb.from('class_timetable').insert({
    timetable_version_id: tv.id,
    department_id: deptId,
    academic_year_id: ayId,
    semester_id: semId,
    year_of_study: 3,
    class_id: defaultClassId,
    day_of_week: ts.day_of_week,
    period_number: ts.period_number,
    start_time: ts.start_time,
    end_time: ts.end_time,
    subject_id: subjectIdMap.get(ts.subject_code),
    faculty_id: staffUserMap.get(ts.faculty_staff_id).facultyId,
    student_group: ts.lab_batch,
    room_code: ts.room_code,
    session_type: ts.session_type,
    teaching_group: ts.teaching_group,
    allocation_id: ts.allocation_id,
    building_block: ts.building_block,
  });
}

console.log('Real data provisioning completed successfully!');

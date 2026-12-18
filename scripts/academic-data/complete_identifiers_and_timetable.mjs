import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const master = JSON.parse(
  fs.readFileSync(path.resolve('scripts/academic-data/validated_master.json'), 'utf8'),
);

const serverEnv = Object.fromEntries(
  fs.readFileSync('.env.server', 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }),
);
const localEnv = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }),
);

const sb = createClient(localEnv.VITE_SUPABASE_URL, serverEnv.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// 1. Populate login_identifiers for all 23 faculty + 319 students
const { data: facRows, error: fErr } = await sb.from('faculty').select('id, user_id, staff_id, email');
if (fErr) throw fErr;
const { data: stuRows, error: sErr } = await sb.from('students').select('id, user_id, roll_no, email');
if (sErr) throw sErr;

const liBatch = [];
for (const f of facRows) {
  liBatch.push({ user_id: f.user_id, identifier_type: 'staff_id', identifier_value: f.staff_id });
  if (f.email) liBatch.push({ user_id: f.user_id, identifier_type: 'email', identifier_value: f.email });
}
for (const s of stuRows) {
  liBatch.push({ user_id: s.user_id, identifier_type: 'roll_no', identifier_value: s.roll_no });
  if (s.email) liBatch.push({ user_id: s.user_id, identifier_type: 'email', identifier_value: s.email });
}

for (let i = 0; i < liBatch.length; i += 100) {
  const chunk = liBatch.slice(i, i + 100);
  const { error } = await sb.from('login_identifiers').upsert(chunk, {
    onConflict: 'identifier_type,normalized_value',
    ignoreDuplicates: true,
  });
  if (error) {
    // Fallback row-by-row if onConflict signature differs
    for (const row of chunk) {
      const { error: rErr } = await sb.from('login_identifiers').insert(row);
      if (rErr && rErr.code !== '23505') throw rErr;
    }
  }
}
console.log('Populated login_identifiers entries:', liBatch.length);

// 2. Replace partial class_timetable with all 106 validated sessions
const { data: tv, error: tvErr } = await sb.from('timetable_versions').select('id, class_id').limit(1).single();
if (tvErr) throw tvErr;
const { data: itDept } = await sb.from('departments').select('id').eq('code', 'IT').single();
const { data: ay } = await sb.from('academic_years').select('id').eq('is_current', true).limit(1).single();
const { data: sem } = await sb.from('semesters').select('id').eq('is_current', true).limit(1).single();
const { data: subs } = await sb.from('subjects').select('id, subject_code');
const subjectIdMap = new Map(subs.map((x) => [x.subject_code, x.id]));
const facultyIdMap = new Map(facRows.map((x) => [x.staff_id, x.id]));

await sb.from('class_timetable').delete().eq('timetable_version_id', tv.id);

const ttRows = master.timetable_sessions.map((ts) => ({
  timetable_version_id: tv.id,
  department_id: itDept.id,
  academic_year_id: ay.id,
  semester_id: sem.id,
  year_of_study: 3,
  class_id: tv.class_id,
  day_of_week: ts.day_of_week,
  period_number: ts.period_number,
  start_time: ts.start_time,
  end_time: ts.end_time,
  subject_id: subjectIdMap.get(ts.subject_code),
  faculty_id: facultyIdMap.get(ts.faculty_staff_id),
  student_group: ts.lab_batch,
  room_code: ts.room_code,
  session_type: ts.session_type,
  teaching_group: ts.teaching_group,
  allocation_id: ts.allocation_id,
  building_block: ts.building_block,
}));

const { error: ttErr } = await sb.from('class_timetable').insert(ttRows);
if (ttErr) throw ttErr;
console.log('Inserted class_timetable sessions:', ttRows.length);

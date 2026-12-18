import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  ACADEMIC_CONFIG,
  CLASS_INCHARGE_ASSIGNMENTS,
  FACULTY_MASTER,
  PERIOD_TIMINGS,
  SUBJECTS,
  TEACHING_GROUPS,
  TIMETABLE_SESSIONS,
  resolveFacultyStaffId,
} from './subjects_and_faculty.mjs';
import { STUDENT_SUBJECT_RAW } from './students_mapping_raw.mjs';
import { MENTOR_MENTEE_RAW } from './mentors_mapping_raw.mjs';

const facultyById = new Map(FACULTY_MASTER.map((f) => [f.staff_id, f]));

// 1. Parse 319 students & 1,595 subject mappings
const students = [];
const studentSubjectMappings = [];
const seenRolls = new Set();

for (const line of STUDENT_SUBJECT_RAW.trim().split(/\r?\n/)) {
  const [roll_no, full_name, wp, atcd, poai, cn, cv] = line.split('|').map((s) => s.trim());
  if (seenRolls.has(roll_no)) throw new Error(`Duplicate student roll_no: ${roll_no}`);
  seenRolls.add(roll_no);

  const last9 = Number(roll_no.slice(-9));
  const ci = CLASS_INCHARGE_ASSIGNMENTS.find((c) =>
    c.ranges.some(([lo, hi]) => last9 >= lo && last9 <= hi),
  );
  if (!ci) throw new Error(`No Class Incharge range matched for ${roll_no} (last9=${last9})`);

  students.push({
    roll_no,
    last9,
    full_name,
    email: `${roll_no}@internal.recpassproof.local`,
    department_code: ACADEMIC_CONFIG.department_code,
    academic_year: ACADEMIC_CONFIG.academic_year_label,
    year_of_study: ACADEMIC_CONFIG.year_of_study,
    semester_number: ACADEMIC_CONFIG.semester_number,
    class_code: ci.class_code,
    class_display_name: ci.display_name,
    class_incharge_staff_id: ci.staff_id,
    class_incharge_name: ci.faculty_name,
    gender: '',
    mentor_staff_id: '',
    mentor_name: '',
  });

  const pairs = [
    ['CS23531', 'WP', wp],
    ['IT23511', 'ATCD', atcd],
    ['AI23231', 'POAI', poai],
    ['CS23532', 'CN', cn],
    ['IT23531', 'CV', cv],
  ];

  for (const [subject_code, subject_abbr, rawFaculty] of pairs) {
    const staff_id = resolveFacultyStaffId(rawFaculty);
    const fac = facultyById.get(staff_id);
    studentSubjectMappings.push({
      roll_no,
      student_name: full_name,
      subject_code,
      subject_abbr,
      faculty_staff_id: staff_id,
      faculty_name: fac.full_name,
      allocation_id: '',
      teaching_group: '',
      lab_batch: 'ALL',
    });
  }
}

// 2. Parse 319 Mentor-Mentee mappings
const mentorMap = new Map();
let boysCount = 0;
let girlsCount = 0;
const mentorCounts = new Map();

for (const line of MENTOR_MENTEE_RAW.trim().split(/\r?\n/)) {
  const [roll_no, gender, rawMentor] = line.split('|').map((s) => s.trim());
  if (!seenRolls.has(roll_no)) throw new Error(`Mentor list student not in master: ${roll_no}`);
  if (mentorMap.has(roll_no)) throw new Error(`Duplicate mentor assignment for ${roll_no}`);
  const staff_id = resolveFacultyStaffId(rawMentor);
  mentorMap.set(roll_no, { gender, staff_id });
  if (gender === 'M') boysCount++;
  else if (gender === 'F') girlsCount++;
  mentorCounts.set(staff_id, (mentorCounts.get(staff_id) ?? 0) + 1);
}

for (const st of students) {
  const m = mentorMap.get(st.roll_no);
  if (!m) throw new Error(`Missing mentor for student ${st.roll_no}`);
  st.gender = m.gender;
  st.mentor_staff_id = m.staff_id;
  st.mentor_name = facultyById.get(m.staff_id).full_name;
}

// 3. Map (subject_code, faculty_staff_id) -> allocation_id & teaching_group from TIMETABLE_SESSIONS
const allocLookup = new Map();
const normalizedSessions = TIMETABLE_SESSIONS.map((s, idx) => {
  const staff_id = resolveFacultyStaffId(s.rawFaculty);
  const fac = facultyById.get(staff_id);
  const subj = SUBJECTS.find((x) => x.code === s.code);
  allocLookup.set(`${s.code}::${staff_id}`, { alloc: s.alloc, group: s.group });
  return {
    session_index: idx + 1,
    day_of_week: s.day,
    day_name: ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][s.day],
    start_time: s.start,
    end_time: s.end,
    session_type: s.type,
    period_number: s.period,
    subject_code: s.code,
    subject_abbr: subj.abbr,
    subject_name: subj.name,
    teaching_group: s.group,
    allocation_id: s.alloc,
    faculty_staff_id: staff_id,
    faculty_name: fac.full_name,
    raw_faculty: s.rawFaculty,
    room_code: s.room,
    building_block: s.block,
    lab_batch: s.batch,
  };
});

// Enrich studentSubjectMappings with allocation_id & teaching_group
for (const m of studentSubjectMappings) {
  const info = allocLookup.get(`${m.subject_code}::${m.faculty_staff_id}`);
  if (!info) {
    throw new Error(`No timetable allocation found for ${m.subject_code} + ${m.faculty_name}`);
  }
  m.allocation_id = info.alloc;
  m.teaching_group = info.group;
}

// 4. POAI Lab Batch Allocation for A. P. Aruna Jameela (IT016, alloc 668)
const arunaPoaiStudents = studentSubjectMappings
  .filter((m) => m.subject_code === 'AI23231' && m.faculty_staff_id === 'IT016')
  .sort((a, b) => a.roll_no.localeCompare(b.roll_no));

if (arunaPoaiStudents.length !== 70) {
  throw new Error(`Expected 70 Aruna Jameela POAI students, got ${arunaPoaiStudents.length}`);
}

const labBatchMappings = [];
arunaPoaiStudents.forEach((m, i) => {
  const batch = i < 35 ? 'BATCH_1' : 'BATCH_2';
  m.lab_batch = batch;
  labBatchMappings.push({
    roll_no: m.roll_no,
    student_name: m.student_name,
    subject_code: 'AI23231',
    allocation_id: '668',
    faculty_staff_id: 'IT016',
    faculty_name: 'Mrs. A. P. Aruna Jameela',
    batch_code: batch,
    day_name: batch === 'BATCH_1' ? 'Wednesday' : 'Friday',
    start_time: batch === 'BATCH_1' ? '08:00' : '13:20',
    end_time: batch === 'BATCH_1' ? '09:40' : '15:00',
    room_code: batch === 'BATCH_1' ? 'JR1' : 'KFL02',
    building_block: batch === 'BATCH_1' ? 'J Block' : 'K Block',
  });
});

// 5. Faculty-Subject Mapping Summary (21 teaching faculty * offerings)
const facultySubjectMap = new Map();
for (const s of normalizedSessions) {
  const key = `${s.faculty_staff_id}::${s.subject_code}::${s.allocation_id}`;
  if (!facultySubjectMap.has(key)) {
    const enrolledCount = studentSubjectMappings.filter(
      (m) => m.faculty_staff_id === s.faculty_staff_id && m.subject_code === s.subject_code,
    ).length;
    facultySubjectMap.set(key, {
      faculty_staff_id: s.faculty_staff_id,
      faculty_name: s.faculty_name,
      subject_code: s.subject_code,
      subject_abbr: s.subject_abbr,
      subject_name: s.subject_name,
      teaching_group: s.teaching_group,
      allocation_id: s.allocation_id,
      student_count: enrolledCount,
    });
  }
}

// 6. Conflict Detection (Faculty overlap, Room overlap, Student overlap)
const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const overlaps = (aStart, aEnd, bStart, bEnd) =>
  toMin(aStart) < toMin(bEnd) && toMin(bStart) < toMin(aEnd);

const facultyConflicts = [];
const roomConflicts = [];
for (let i = 0; i < normalizedSessions.length; i++) {
  for (let j = i + 1; j < normalizedSessions.length; j++) {
    const a = normalizedSessions[i];
    const b = normalizedSessions[j];
    if (a.day_of_week !== b.day_of_week) continue;
    if (!overlaps(a.start_time, a.end_time, b.start_time, b.end_time)) continue;
    if (a.faculty_staff_id === b.faculty_staff_id) {
      facultyConflicts.push({
        day: a.day_name,
        faculty: a.faculty_name,
        a: `${a.subject_code} ${a.start_time}-${a.end_time} (${a.room_code})`,
        b: `${b.subject_code} ${b.start_time}-${b.end_time} (${b.room_code})`,
      });
    }
    if (a.room_code === b.room_code) {
      roomConflicts.push({
        day: a.day_name,
        room: `${a.room_code} (${a.building_block})`,
        a: `${a.subject_code} ${a.faculty_name} ${a.start_time}-${a.end_time}`,
        b: `${b.subject_code} ${b.faculty_name} ${b.start_time}-${b.end_time}`,
      });
    }
  }
}

// Student overlap check
const sessionsBySubjFac = new Map();
for (const s of normalizedSessions) {
  const k = `${s.subject_code}::${s.faculty_staff_id}`;
  if (!sessionsBySubjFac.has(k)) sessionsBySubjFac.set(k, []);
  sessionsBySubjFac.get(k).push(s);
}
const mappingsByStudent = new Map();
for (const m of studentSubjectMappings) {
  if (!mappingsByStudent.has(m.roll_no)) mappingsByStudent.set(m.roll_no, []);
  mappingsByStudent.get(m.roll_no).push(m);
}

const studentConflicts = [];
for (const st of students) {
  const myMaps = mappingsByStudent.get(st.roll_no);
  const mySessions = [];
  for (const m of myMaps) {
    const list = sessionsBySubjFac.get(`${m.subject_code}::${m.faculty_staff_id}`) ?? [];
    for (const s of list) {
      if (s.lab_batch === 'ALL' || s.lab_batch === m.lab_batch) {
        mySessions.push(s);
      }
    }
  }
  for (let i = 0; i < mySessions.length; i++) {
    for (let j = i + 1; j < mySessions.length; j++) {
      const a = mySessions[i];
      const b = mySessions[j];
      if (a.day_of_week === b.day_of_week && overlaps(a.start_time, a.end_time, b.start_time, b.end_time)) {
        studentConflicts.push({
          roll_no: st.roll_no,
          student_name: st.full_name,
          day: a.day_name,
          a: `${a.subject_abbr} ${a.start_time}-${a.end_time} (${a.faculty_name})`,
          b: `${b.subject_abbr} ${b.start_time}-${b.end_time} (${b.faculty_name})`,
        });
      }
    }
  }
}

// Class Incharge counts
const ciCounts = CLASS_INCHARGE_ASSIGNMENTS.map((ci) => ({
  ...ci,
  actual_strength: students.filter((s) => s.class_code === ci.class_code).length,
}));

const summary = {
  students: students.length,
  teaching_faculty: FACULTY_MASTER.filter((f) => f.is_teaching).length,
  non_teaching_mentors: FACULTY_MASTER.filter((f) => !f.is_teaching).length,
  total_unique_staff: FACULTY_MASTER.length,
  existing_admin: 1,
  total_accounts: students.length + FACULTY_MASTER.length + 1,
  subjects: SUBJECTS.length,
  student_subject_mappings: studentSubjectMappings.length,
  timetable_sessions: normalizedSessions.length,
  theory_sessions: normalizedSessions.filter((s) => s.session_type === 'theory').length,
  lab_sessions: normalizedSessions.filter((s) => s.session_type === 'lab').length,
  poai_batch_1_count: labBatchMappings.filter((b) => b.batch_code === 'BATCH_1').length,
  poai_batch_2_count: labBatchMappings.filter((b) => b.batch_code === 'BATCH_2').length,
  mentors_total: mentorCounts.size,
  boys_count: boysCount,
  girls_count: girlsCount,
  class_incharge_strengths: ciCounts.map((c) => ({
    class_code: c.class_code,
    faculty: c.faculty_name,
    expected: c.expected_strength,
    actual: c.actual_strength,
  })),
  faculty_conflicts: facultyConflicts.length,
  room_conflicts: roomConflicts.length,
  student_conflicts: studentConflicts.length,
};

console.log('=== VALIDATION SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));
if (roomConflicts.length > 0) {
  console.log('Room Conflicts (reported, not silently altered):', roomConflicts);
}
if (studentConflicts.length > 0) {
  console.log(`Student Conflicts (${studentConflicts.length} total, sample 5):`, studentConflicts.slice(0, 5));
}

// Write validated JSON
fs.writeFileSync(
  path.resolve('scripts/academic-data/validated_master.json'),
  JSON.stringify(
    {
      academic_config: ACADEMIC_CONFIG,
      subjects: SUBJECTS,
      period_timings: PERIOD_TIMINGS,
      teaching_groups: TEACHING_GROUPS,
      faculty_master: FACULTY_MASTER,
      students,
      student_subject_mappings: studentSubjectMappings,
      faculty_subject_mappings: Array.from(facultySubjectMap.values()),
      timetable_sessions: normalizedSessions,
      lab_batch_mappings: labBatchMappings,
      class_incharge_assignments: ciCounts,
      conflicts: { facultyConflicts, roomConflicts, studentConflicts },
      summary,
    },
    null,
    2,
  ),
);

// 7. Generate 15-sheet REC_PassProof_Academic_Master_2026-27.xlsx
const wb = new ExcelJS.Workbook();
wb.creator = 'REC PassProof';
wb.created = new Date();

function addSheet(name, headers, rows) {
  const ws = wb.addWorksheet(name);
  ws.addRow(headers);
  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4C0070' } };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((col) => {
    let maxLen = 14;
    col.eachCell({ includeEmpty: true }, (cell) => {
      const len = String(cell.value ?? '').length;
      if (len > maxLen) maxLen = Math.min(len + 3, 45);
    });
    col.width = maxLen;
  });
}

// 1. Academic Configuration
addSheet(
  'Academic Configuration',
  ['department_code', 'department_name', 'academic_year', 'year_of_study', 'semester_number', 'semester_type', 'working_days'],
  [[
    ACADEMIC_CONFIG.department_code,
    ACADEMIC_CONFIG.department_name,
    ACADEMIC_CONFIG.academic_year_label,
    ACADEMIC_CONFIG.year_of_study,
    ACADEMIC_CONFIG.semester_number,
    ACADEMIC_CONFIG.semester_type,
    ACADEMIC_CONFIG.working_days.join(', '),
  ]],
);

// 2. Student Master
addSheet(
  'Student Master',
  ['roll_no', 'full_name', 'email', 'gender', 'department_code', 'academic_year', 'year_of_study', 'semester_number', 'class_code', 'class_incharge_staff_id', 'mentor_staff_id'],
  students.map((s) => [
    s.roll_no, s.full_name, s.email, s.gender, s.department_code,
    s.academic_year, s.year_of_study, s.semester_number, s.class_code,
    s.class_incharge_staff_id, s.mentor_staff_id,
  ]),
);

// 3. Faculty Master
addSheet(
  'Faculty Master',
  ['staff_id', 'full_name', 'email', 'department_code', 'designation', 'is_teaching', 'roles'],
  FACULTY_MASTER.map((f) => [
    f.staff_id, f.full_name, f.email, 'IT', f.designation, f.is_teaching ? 'YES' : 'NO', f.roles.join(','),
  ]),
);

// 4. Faculty Aliases
const aliasRows = [];
for (const f of FACULTY_MASTER) {
  for (const a of f.aliases) {
    aliasRows.push([f.staff_id, f.full_name, a]);
  }
}
addSheet('Faculty Aliases', ['staff_id', 'canonical_name', 'alias_name'], aliasRows);

// 5. Subject Master
addSheet(
  'Subject Master',
  ['subject_code', 'abbreviation', 'subject_name', 'department_code', 'year_of_study', 'semester_number', 'subject_type', 'group_range'],
  SUBJECTS.map((s) => [s.code, s.abbr, s.name, 'IT', 3, 5, s.type, s.group_range]),
);

// 6. Faculty Subject Mapping
addSheet(
  'Faculty Subject Mapping',
  ['faculty_staff_id', 'faculty_name', 'subject_code', 'subject_abbr', 'subject_name', 'teaching_group', 'allocation_id', 'student_count'],
  Array.from(facultySubjectMap.values()).map((r) => [
    r.faculty_staff_id, r.faculty_name, r.subject_code, r.subject_abbr, r.subject_name, r.teaching_group, r.allocation_id, r.student_count,
  ]),
);

// 7. Student Subject Faculty Mapping
addSheet(
  'Student Subject Faculty Mapping',
  ['roll_no', 'student_name', 'subject_code', 'subject_abbr', 'faculty_staff_id', 'faculty_name', 'allocation_id', 'teaching_group', 'lab_batch'],
  studentSubjectMappings.map((m) => [
    m.roll_no, m.student_name, m.subject_code, m.subject_abbr, m.faculty_staff_id, m.faculty_name, m.allocation_id, m.teaching_group, m.lab_batch,
  ]),
);

// 8. Teaching Groups
addSheet(
  'Teaching Groups',
  ['group_code', 'subject_code', 'subject_abbr', 'allocation_ids'],
  TEACHING_GROUPS.map((g) => [g.group_code, g.subject_code, g.subject_abbr, g.allocation_ids]),
);

// 9. Period Configuration
addSheet(
  'Period Configuration',
  ['slot_code', 'session_type', 'period_number', 'start_time', 'end_time'],
  PERIOD_TIMINGS.map((p) => [p.slot_code, p.session_type, p.period_number, p.start_time, p.end_time]),
);

// 10. Faculty Timetable
addSheet(
  'Faculty Timetable',
  ['session_index', 'day_of_week', 'day_name', 'start_time', 'end_time', 'session_type', 'period_number', 'subject_code', 'subject_abbr', 'teaching_group', 'allocation_id', 'faculty_staff_id', 'faculty_name', 'room_code', 'building_block', 'lab_batch'],
  normalizedSessions.map((s) => [
    s.session_index, s.day_of_week, s.day_name, s.start_time, s.end_time, s.session_type,
    s.period_number, s.subject_code, s.subject_abbr, s.teaching_group, s.allocation_id,
    s.faculty_staff_id, s.faculty_name, s.room_code, s.building_block, s.lab_batch,
  ]),
);

// 11. Lab Batch Mapping
addSheet(
  'Lab Batch Mapping',
  ['roll_no', 'student_name', 'subject_code', 'allocation_id', 'faculty_staff_id', 'faculty_name', 'batch_code', 'day_name', 'start_time', 'end_time', 'room_code', 'building_block'],
  labBatchMappings.map((b) => [
    b.roll_no, b.student_name, b.subject_code, b.allocation_id, b.faculty_staff_id, b.faculty_name,
    b.batch_code, b.day_name, b.start_time, b.end_time, b.room_code, b.building_block,
  ]),
);

// 12. Mentor Mentee Mapping
addSheet(
  'Mentor Mentee Mapping',
  ['roll_no', 'student_name', 'gender', 'mentor_staff_id', 'mentor_name'],
  students.map((s) => [s.roll_no, s.full_name, s.gender, s.mentor_staff_id, s.mentor_name]),
);

// 13. Class Incharge Mapping
addSheet(
  'Class Incharge Mapping',
  ['class_code', 'display_name', 'staff_id', 'faculty_name', 'roll_ranges', 'expected_strength', 'actual_strength'],
  ciCounts.map((c) => [
    c.class_code, c.display_name, c.staff_id, c.faculty_name,
    c.ranges.map(([lo, hi]) => `${lo}-${hi}`).join('; '), c.expected_strength, c.actual_strength,
  ]),
);

// 14. Staff Role Assignments
addSheet(
  'Staff Role Assignments',
  ['staff_id', 'full_name', 'email', 'department_code', 'roles', 'is_hod', 'is_ahod', 'is_class_incharge', 'is_mentor', 'is_faculty'],
  FACULTY_MASTER.map((f) => [
    f.staff_id, f.full_name, f.email, 'IT', f.roles.join(','),
    f.roles.includes('hod') ? 'YES' : 'NO',
    f.roles.includes('ahod') ? 'YES' : 'NO',
    f.roles.includes('class_incharge') ? 'YES' : 'NO',
    f.roles.includes('mentor') ? 'YES' : 'NO',
    f.roles.includes('faculty') ? 'YES' : 'NO',
  ]),
);

// 15. Data Validation Summary
const valRows = [
  ['Students', summary.students, '319 expected'],
  ['Teaching Faculty', summary.teaching_faculty, '21 expected'],
  ['Additional Non-Teaching Mentors', summary.non_teaching_mentors, '2 expected'],
  ['Total Unique Staff', summary.total_unique_staff, '23 expected'],
  ['Existing Admin', summary.existing_admin, '1 expected'],
  ['Total Accounts', summary.total_accounts, '343 expected'],
  ['Subjects', summary.subjects, '5 expected'],
  ['Student-Subject-Faculty Mappings', summary.student_subject_mappings, '1595 expected'],
  ['Timetable Sessions', summary.timetable_sessions, '106 expected (75 theory + 31 lab)'],
  ['POAI Batch 1 (Wed 08:00-09:40 JR1)', summary.poai_batch_1_count, '35 expected'],
  ['POAI Batch 2 (Fri 13:20-15:00 KFL02)', summary.poai_batch_2_count, '35 expected'],
  ['Mentors Active', summary.mentors_total, '12 expected'],
  ['Mentees Boys / Girls', `${summary.boys_count} / ${summary.girls_count}`, '196 / 123 expected'],
  ['Faculty Overlap Conflicts', summary.faculty_conflicts, '0 expected'],
  ['Room Overlap Conflicts', summary.room_conflicts, 'Reported if any'],
  ['Student Overlap Conflicts', summary.student_conflicts, 'Reported if any'],
];
addSheet('Data Validation Summary', ['metric', 'actual_value', 'expected_or_note'], valRows);

const outXlsx = path.resolve('REC_PassProof_Academic_Master_2026-27.xlsx');
await wb.xlsx.writeFile(outXlsx);
console.log('Generated workbook:', outXlsx);

// 8. Generate Role-Wise Login Identifiers Workbook (no plaintext passwords stored)
const idWb = new ExcelJS.Workbook();
idWb.creator = 'REC PassProof';
idWb.created = new Date();
const addIdSheet = (name, headers, rows) => {
  const ws = idWb.addWorksheet(name);
  ws.addRow(headers);
  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4C0070' } };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((col) => { col.width = 28; });
};

addIdSheet(
  'Staff Login Identifiers',
  ['Staff ID (Login Identifier)', 'Full Name', 'Designation', 'Roles', 'Internal Email', 'First Login Password Change'],
  FACULTY_MASTER.map((f) => [f.staff_id, f.full_name, f.designation, f.roles.join(', '), f.email, 'Required']),
);
addIdSheet(
  'Student Login Identifiers',
  ['Register Number (Login Identifier)', 'Student Name', 'Class', 'Class Incharge', 'Mentor', 'Internal Email', 'First Login Password Change'],
  students.map((s) => [s.roll_no, s.full_name, s.class_code, s.class_incharge_name, s.mentor_name, s.email, 'Required']),
);
const outIdXlsx = path.resolve('REC_PassProof_Role_Login_Identifiers_2026-27.xlsx');
await idWb.xlsx.writeFile(outIdXlsx);
console.log('Generated login identifiers workbook:', outIdXlsx);

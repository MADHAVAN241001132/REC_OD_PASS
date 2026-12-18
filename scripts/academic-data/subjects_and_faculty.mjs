export const ACADEMIC_CONFIG = {
  department_code: 'IT',
  department_name: 'Information Technology',
  academic_year_label: '2026-27',
  academic_year_display: '2026–2027',
  year_of_study: 3,
  year_roman: 'III Year',
  semester_number: 5,
  semester_type: 'Odd',
  working_days: ['Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  working_day_numbers: [2, 3, 4, 5, 6],
};

export const SUBJECTS = [
  { abbr: 'WP', code: 'CS23531', name: 'Web Programming', type: 'core', group_range: 'G1/G2 (663–667)' },
  { abbr: 'ATCD', code: 'IT23511', name: 'Automata Theory & Compiler Design', type: 'core', group_range: 'G1/G2 (595–599)' },
  { abbr: 'POAI', code: 'AI23231', name: 'Principles of Artificial Intelligence', type: 'core', group_range: 'G3 (668–672)' },
  { abbr: 'CN', code: 'CS23532', name: 'Computer Networks', type: 'core', group_range: 'G4 (673–677)' },
  { abbr: 'CV', code: 'IT23531', name: 'Computer Vision', type: 'core', group_range: 'G5 (257–261)' },
];

export const PERIOD_TIMINGS = [
  { slot_code: 'T1', session_type: 'theory', period_number: 1, start_time: '08:00', end_time: '08:50' },
  { slot_code: 'T2', session_type: 'theory', period_number: 2, start_time: '09:00', end_time: '09:50' },
  { slot_code: 'T3', session_type: 'theory', period_number: 3, start_time: '10:00', end_time: '10:50' },
  { slot_code: 'T4', session_type: 'theory', period_number: 4, start_time: '11:00', end_time: '11:50' },
  { slot_code: 'T5', session_type: 'theory', period_number: 5, start_time: '12:00', end_time: '12:50' },
  { slot_code: 'T6', session_type: 'theory', period_number: 6, start_time: '13:00', end_time: '13:50' },
  { slot_code: 'T7', session_type: 'theory', period_number: 7, start_time: '14:00', end_time: '14:50' },
  { slot_code: 'T8', session_type: 'theory', period_number: 8, start_time: '15:10', end_time: '16:00' },
  { slot_code: 'T9', session_type: 'theory', period_number: 9, start_time: '16:10', end_time: '17:00' },
  { slot_code: 'L1', session_type: 'lab', period_number: 1, start_time: '08:00', end_time: '09:40' },
  { slot_code: 'L2', session_type: 'lab', period_number: 3, start_time: '10:00', end_time: '11:40' },
  { slot_code: 'L3', session_type: 'lab', period_number: 6, start_time: '13:20', end_time: '15:00' },
  { slot_code: 'L4', session_type: 'lab', period_number: 8, start_time: '15:10', end_time: '16:50' },
];

export const TEACHING_GROUPS = [
  { group_code: 'G1', subject_code: 'CS23531', subject_abbr: 'WP', allocation_ids: '663, 664' },
  { group_code: 'G2', subject_code: 'CS23531', subject_abbr: 'WP', allocation_ids: '665, 666, 667' },
  { group_code: 'G1', subject_code: 'IT23511', subject_abbr: 'ATCD', allocation_ids: '595, 597, 598' },
  { group_code: 'G2', subject_code: 'IT23511', subject_abbr: 'ATCD', allocation_ids: '596, 599' },
  { group_code: 'G3', subject_code: 'AI23231', subject_abbr: 'POAI', allocation_ids: '668, 669, 670, 671, 672' },
  { group_code: 'G4', subject_code: 'CS23532', subject_abbr: 'CN', allocation_ids: '673, 674, 675, 676, 677' },
  { group_code: 'G5', subject_code: 'IT23531', subject_abbr: 'CV', allocation_ids: '257, 258, 259, 260, 261' },
];

// 23 unique IT staff accounts (IT001-IT021 teaching faculty from Faculty_IDs_and_Names.xlsx + IT022-IT023 mentors)
export const FACULTY_MASTER = [
  { staff_id: 'IT001', full_name: 'Dr. A. Kalaivani', designation: 'Associate Professor', email: 'it001@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.A.Kalaivani', 'A Kalaivani'] },
  { staff_id: 'IT002', full_name: 'Dr. B. Muthu Kumar', designation: 'Professor', email: 'it002@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.B.Muthu Kumar', 'Muthu Kumar B'] },
  { staff_id: 'IT003', full_name: 'Dr. Bennet Prabhu', designation: 'Associate Professor', email: 'it003@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.Bennet Prabhu', 'Bennet Prabhu'] },
  { staff_id: 'IT004', full_name: 'Dr. K. E. Narayana', designation: 'Professor', email: 'it004@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.K.E.Narayana', 'Narayana K E'] },
  { staff_id: 'IT005', full_name: 'Dr. M. Babu', designation: 'Associate Professor & AHOD', email: 'it005@internal.recpassproof.local', is_teaching: true, roles: ['ahod', 'faculty', 'mentor'], aliases: ['Dr.M.Babu', 'DR.M.BABU', 'M Babu'] },
  { staff_id: 'IT006', full_name: 'Dr. P. Neelaveni', designation: 'Professor & HOD', email: 'it006@internal.recpassproof.local', is_teaching: true, roles: ['hod', 'faculty'], aliases: ['Dr.P.Neelaveni', 'P Neelaveni'] },
  { staff_id: 'IT007', full_name: 'Dr. Priya Vijay', designation: 'Professor', email: 'it007@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.Priya Vijay', 'Priya Vijay'] },
  { staff_id: 'IT008', full_name: 'Dr. S. Nalini', designation: 'Associate Professor', email: 'it008@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Dr.S.Nalini', 'Nalini S'] },
  { staff_id: 'IT009', full_name: 'Dr. S. Subbiah', designation: 'Professor', email: 'it009@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Dr.S.Subbiah', 'DR.S.SUBBIAH', 'S Subbiah'] },
  { staff_id: 'IT010', full_name: 'Dr. S. Vidhya', designation: 'Associate Professor', email: 'it010@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Dr.S.Vidhya', 'DR.S.VIDHYA', 'S Vidhya', 'Shunmuganathan K L'] },
  { staff_id: 'IT011', full_name: 'Mr. K. Suresh Kumar', designation: 'Assistant Professor', email: 'it011@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Mr.K.Suresh Kumar', 'MR.K.SURESH KUMAR', 'Suresh Kumar K'] },
  { staff_id: 'IT012', full_name: 'Mr. M. Pragadeesh', designation: 'Assistant Professor', email: 'it012@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Mr.M.Pragadeesh', 'MR.M.PRAGADEESH', 'Pragadeesh M'] },
  { staff_id: 'IT013', full_name: 'Mr. M. Satheesh Kumar', designation: 'Assistant Professor', email: 'it013@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Mr.M.Satheesh Kumar', 'Satheesh Kumar N', 'M. Satheesh Kumar'] },
  { staff_id: 'IT014', full_name: 'Mr. M. Sathish', designation: 'Assistant Professor', email: 'it014@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Mr.M.Sathish', 'MR.M.SATHISH', 'M Sathish'] },
  { staff_id: 'IT015', full_name: 'Mr. R. Vinoth Kumar', designation: 'Assistant Professor', email: 'it015@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'class_incharge'], aliases: ['Mr.R.Vinoth Kumar', 'Mr.R.Vinothkumar', 'Vinothkumar R'] },
  { staff_id: 'IT016', full_name: 'Mrs. A. P. Aruna Jameela', designation: 'Assistant Professor', email: 'it016@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'class_incharge'], aliases: ['Mrs.A.P.Aruna Jameela', 'A P Aruna Jameela', 'Ms.A.P.Aruna Jameela'] },
  { staff_id: 'IT017', full_name: 'Mrs. D. Priyanka', designation: 'Assistant Professor', email: 'it017@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'class_incharge', 'mentor'], aliases: ['Mrs.D.Priyanka', 'MS.D.PRIYANKA', 'Ms.D.Priyanka', 'Priyanka D'] },
  { staff_id: 'IT018', full_name: 'Mrs. L. Leena Jenifer', designation: 'Assistant Professor', email: 'it018@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'class_incharge', 'mentor'], aliases: ['Mrs.L.Leena Jenifer', 'MS.L.LEENA JENIFER', 'Ms.L.Leena Jenifer', 'L Leena Jenifer'] },
  { staff_id: 'IT019', full_name: 'Mrs. R. Subashree', designation: 'Assistant Professor', email: 'it019@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'class_incharge', 'mentor'], aliases: ['Mrs.R.Subashree', 'Ms.R.Subashree', 'MS.R.SUBHASREE', 'Subashree R', 'Ms. R. Subhasree'] },
  { staff_id: 'IT020', full_name: 'Mrs. S. Padmini', designation: 'Assistant Professor', email: 'it020@internal.recpassproof.local', is_teaching: true, roles: ['faculty'], aliases: ['Mrs.S.Padmini', 'Padmini S'] },
  { staff_id: 'IT021', full_name: 'Ms. M. Janani', designation: 'Assistant Professor', email: 'it021@internal.recpassproof.local', is_teaching: true, roles: ['faculty', 'mentor'], aliases: ['Ms.M.Janani', 'MS.M.JANANI', 'Ms Janani M'] },
  { staff_id: 'IT022', full_name: 'Ms. K. Vijayalakshmi', designation: 'Mentor (IT)', email: 'it022@internal.recpassproof.local', is_teaching: false, roles: ['mentor'], aliases: ['MS.K.VIJATALAKSHMI', 'Ms. K. Vijayalakshmi'] },
  { staff_id: 'IT023', full_name: 'Ms. V. Balammal', designation: 'Mentor (IT)', email: 'it023@internal.recpassproof.local', is_teaching: false, roles: ['mentor'], aliases: ['MS.V.BALAMMAL', 'Ms. V. Balammal'] },
];

export const FACULTY_ALIAS_MAP = new Map();
for (const f of FACULTY_MASTER) {
  FACULTY_ALIAS_MAP.set(f.full_name.toLowerCase(), f.staff_id);
  for (const a of f.aliases) {
    FACULTY_ALIAS_MAP.set(a.toLowerCase(), f.staff_id);
  }
}

export function resolveFacultyStaffId(rawName) {
  const key = String(rawName || '').trim().toLowerCase();
  const id = FACULTY_ALIAS_MAP.get(key);
  if (!id) throw new Error(`Unknown faculty alias: "${rawName}"`);
  return id;
}

export const CLASS_INCHARGE_ASSIGNMENTS = [
  {
    class_code: 'IT-3-A',
    display_name: 'III Year IT — Batch A (Subashree)',
    staff_id: 'IT019',
    faculty_name: 'Mrs. R. Subashree',
    ranges: [[241001001, 241001063]],
    expected_strength: 62,
  },
  {
    class_code: 'IT-3-B',
    display_name: 'III Year IT — Batch B (Priyanka)',
    staff_id: 'IT017',
    faculty_name: 'Mrs. D. Priyanka',
    ranges: [[241001065, 241001128]],
    expected_strength: 63,
  },
  {
    class_code: 'IT-3-C',
    display_name: 'III Year IT — Batch C (Leena Jenifer)',
    staff_id: 'IT018',
    faculty_name: 'Mrs. L. Leena Jenifer',
    ranges: [[241001129, 241001194]],
    expected_strength: 64,
  },
  {
    class_code: 'IT-3-D',
    display_name: 'III Year IT — Batch D (Aruna Jameela)',
    staff_id: 'IT016',
    faculty_name: 'Mrs. A. P. Aruna Jameela',
    ranges: [[241001195, 241001258]],
    expected_strength: 64,
  },
  {
    class_code: 'IT-3-E',
    display_name: 'III Year IT — Batch E (Vinoth Kumar)',
    staff_id: 'IT015',
    faculty_name: 'Mr. R. Vinoth Kumar',
    ranges: [
      [241001259, 241001316],
      [241001501, 241001509],
      [241001702, 241001704],
    ],
    expected_strength: 66,
  },
];

// All 106 timetable sessions extracted from Pages 2-10 of University Timetable Scheduler PDF
// day_of_week: 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
export const TIMETABLE_SESSIONS = [
  // Theory 8:00 - 8:50 (P1)
  { day: 4, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'CS23532', group: 'G4', alloc: '674', rawFaculty: 'Vinothkumar R', room: 'TIFAC I03', block: 'ARC Block', batch: 'ALL' },
  { day: 5, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '668', rawFaculty: 'A P Aruna Jameela', room: 'C301', block: 'C Block', batch: 'ALL' },
  { day: 5, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '669', rawFaculty: 'Subashree R', room: 'A202', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '670', rawFaculty: 'Priyanka D', room: 'B426', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '671', rawFaculty: 'Suresh Kumar K', room: 'B222', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '672', rawFaculty: 'S Vidhya', room: 'C302', block: 'C Block', batch: 'ALL' },
  { day: 6, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '668', rawFaculty: 'A P Aruna Jameela', room: 'A204', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '669', rawFaculty: 'Subashree R', room: 'B222', block: 'B Block', batch: 'ALL' },
  { day: 6, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '670', rawFaculty: 'Priyanka D', room: 'B422', block: 'B Block', batch: 'ALL' },
  { day: 6, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '671', rawFaculty: 'Suresh Kumar K', room: 'B419', block: 'B Block', batch: 'ALL' },
  { day: 6, start: '08:00', end: '08:50', type: 'theory', period: 1, code: 'AI23231', group: 'G3', alloc: '672', rawFaculty: 'S Vidhya', room: 'B423', block: 'B Block', batch: 'ALL' },

  // Theory 9:00 - 9:50 (P2)
  { day: 4, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'CS23531', group: 'G1', alloc: '663', rawFaculty: 'Narayana K E', room: 'B412', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '257', rawFaculty: 'M Babu', room: 'A304', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '259', rawFaculty: 'A Kalaivani', room: 'A311', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '260', rawFaculty: 'L Leena Jenifer', room: 'B220', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '261', rawFaculty: 'Bennet Prabhu', room: 'B218', block: 'B Block', batch: 'ALL' },
  { day: 6, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '261', rawFaculty: 'Bennet Prabhu', room: 'A309', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '09:00', end: '09:50', type: 'theory', period: 2, code: 'IT23531', group: 'G5', alloc: '258', rawFaculty: 'Muthu Kumar B', room: 'A205', block: 'A Block', batch: 'ALL' },

  // Theory 10:00 - 10:50 (P3)
  { day: 2, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'CS23532', group: 'G4', alloc: '673', rawFaculty: 'Nalini S', room: 'B422', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'CS23532', group: 'G4', alloc: '674', rawFaculty: 'Vinothkumar R', room: 'A310', block: 'A Block', batch: 'ALL' },
  { day: 2, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'CS23532', group: 'G4', alloc: '675', rawFaculty: 'S Subbiah', room: 'A309', block: 'A Block', batch: 'ALL' },
  { day: 3, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'IT23511', group: 'G2', alloc: '599', rawFaculty: 'Priya Vijay', room: 'B302', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'CS23531', group: 'G1', alloc: '663', rawFaculty: 'Narayana K E', room: 'B412', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'CS23531', group: 'G1', alloc: '664', rawFaculty: 'Pragadeesh M', room: 'A310', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'IT23531', group: 'G5', alloc: '258', rawFaculty: 'Muthu Kumar B', room: 'A311', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'IT23531', group: 'G5', alloc: '260', rawFaculty: 'L Leena Jenifer', room: 'B220', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '10:00', end: '10:50', type: 'theory', period: 3, code: 'IT23531', group: 'G5', alloc: '261', rawFaculty: 'Bennet Prabhu', room: 'B218', block: 'B Block', batch: 'ALL' },

  // Theory 11:00 - 11:50 (P4)
  { day: 2, start: '11:00', end: '11:50', type: 'theory', period: 4, code: 'AI23231', group: 'G3', alloc: '668', rawFaculty: 'A P Aruna Jameela', room: 'A203', block: 'A Block', batch: 'ALL' },
  { day: 2, start: '11:00', end: '11:50', type: 'theory', period: 4, code: 'AI23231', group: 'G3', alloc: '669', rawFaculty: 'Subashree R', room: 'A204', block: 'A Block', batch: 'ALL' },
  { day: 2, start: '11:00', end: '11:50', type: 'theory', period: 4, code: 'AI23231', group: 'G3', alloc: '670', rawFaculty: 'Priyanka D', room: 'A305', block: 'A Block', batch: 'ALL' },
  { day: 3, start: '11:00', end: '11:50', type: 'theory', period: 4, code: 'IT23511', group: 'G2', alloc: '596', rawFaculty: 'P Neelaveni', room: 'A302', block: 'A Block', batch: 'ALL' },
  { day: 3, start: '11:00', end: '11:50', type: 'theory', period: 4, code: 'IT23511', group: 'G2', alloc: '599', rawFaculty: 'Priya Vijay', room: 'B302', block: 'B Block', batch: 'ALL' },

  // Theory 12:00 - 12:50 (P5)
  { day: 2, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'IT23511', group: 'G2', alloc: '596', rawFaculty: 'P Neelaveni', room: 'B221', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'IT23511', group: 'G2', alloc: '599', rawFaculty: 'Priya Vijay', room: 'B411', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '665', rawFaculty: 'Padmini S', room: 'B416', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '666', rawFaculty: 'Ms Janani M', room: 'B426', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '667', rawFaculty: 'Satheesh Kumar N', room: 'A202', block: 'A Block', batch: 'ALL' },
  { day: 4, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'IT23511', group: 'G2', alloc: '596', rawFaculty: 'P Neelaveni', room: 'B212', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '665', rawFaculty: 'Padmini S', room: 'A308', block: 'A Block', batch: 'ALL' },
  { day: 4, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '666', rawFaculty: 'Ms Janani M', room: 'A303', block: 'A Block', batch: 'ALL' },
  { day: 4, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23531', group: 'G2', alloc: '667', rawFaculty: 'Satheesh Kumar N', room: 'B417', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23532', group: 'G4', alloc: '673', rawFaculty: 'Nalini S', room: 'B416', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23532', group: 'G4', alloc: '674', rawFaculty: 'Vinothkumar R', room: 'B410', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23532', group: 'G4', alloc: '675', rawFaculty: 'S Subbiah', room: 'B422', block: 'B Block', batch: 'ALL' },
  { day: 5, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23532', group: 'G4', alloc: '676', rawFaculty: 'M Sathish', room: 'A304', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '12:00', end: '12:50', type: 'theory', period: 5, code: 'CS23532', group: 'G4', alloc: '677', rawFaculty: 'Shunmuganathan K L', room: 'A302', block: 'A Block', batch: 'ALL' },

  // Theory 13:00 - 13:50 (P6)
  { day: 3, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'CS23532', group: 'G4', alloc: '675', rawFaculty: 'S Subbiah', room: 'A309', block: 'A Block', batch: 'ALL' },
  { day: 3, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'CS23532', group: 'G4', alloc: '676', rawFaculty: 'M Sathish', room: 'B403', block: 'B Block', batch: 'ALL' },
  { day: 3, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'CS23532', group: 'G4', alloc: '677', rawFaculty: 'Shunmuganathan K L', room: 'B210', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'IT23511', group: 'G1', alloc: '595', rawFaculty: 'Suresh Kumar K', room: 'B416', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'IT23511', group: 'G1', alloc: '598', rawFaculty: 'Priya Vijay', room: 'A102', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'IT23511', group: 'G1', alloc: '595', rawFaculty: 'Suresh Kumar K', room: 'A308', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '13:00', end: '13:50', type: 'theory', period: 6, code: 'IT23511', group: 'G1', alloc: '597', rawFaculty: 'P Neelaveni', room: 'A304', block: 'A Block', batch: 'ALL' },

  // Theory 14:00 - 14:50 (P7)
  { day: 2, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'IT23511', group: 'G1', alloc: '598', rawFaculty: 'Priya Vijay', room: 'B422', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'CS23531', group: 'G1', alloc: '663', rawFaculty: 'Narayana K E', room: 'B409', block: 'B Block', batch: 'ALL' },
  { day: 2, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'CS23531', group: 'G1', alloc: '664', rawFaculty: 'Pragadeesh M', room: 'B222', block: 'B Block', batch: 'ALL' },
  { day: 3, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'CS23532', group: 'G4', alloc: '676', rawFaculty: 'M Sathish', room: 'B403', block: 'B Block', batch: 'ALL' },
  { day: 3, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'CS23532', group: 'G4', alloc: '677', rawFaculty: 'Shunmuganathan K L', room: 'B210', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'IT23511', group: 'G1', alloc: '597', rawFaculty: 'P Neelaveni', room: 'B401', block: 'B Block', batch: 'ALL' },
  { day: 4, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'IT23511', group: 'G1', alloc: '598', rawFaculty: 'Priya Vijay', room: 'A102', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'AI23231', group: 'G3', alloc: '671', rawFaculty: 'Suresh Kumar K', room: 'A308', block: 'A Block', batch: 'ALL' },
  { day: 5, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'AI23231', group: 'G3', alloc: '672', rawFaculty: 'S Vidhya', room: 'A309', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'IT23511', group: 'G1', alloc: '595', rawFaculty: 'Suresh Kumar K', room: 'A308', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '14:00', end: '14:50', type: 'theory', period: 7, code: 'IT23511', group: 'G1', alloc: '597', rawFaculty: 'P Neelaveni', room: 'A304', block: 'A Block', batch: 'ALL' },

  // Theory 15:10 - 16:00 (P8)
  { day: 2, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'CS23531', group: 'G2', alloc: '665', rawFaculty: 'Padmini S', room: 'A202', block: 'A Block', batch: 'ALL' },
  { day: 2, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'CS23531', group: 'G2', alloc: '666', rawFaculty: 'Ms Janani M', room: 'A205', block: 'A Block', batch: 'ALL' },
  { day: 2, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'CS23531', group: 'G2', alloc: '667', rawFaculty: 'Satheesh Kumar N', room: 'A203', block: 'A Block', batch: 'ALL' },
  { day: 4, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'CS23532', group: 'G4', alloc: '673', rawFaculty: 'Nalini S', room: 'A202', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'IT23531', group: 'G5', alloc: '257', rawFaculty: 'M Babu', room: 'A109', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'IT23531', group: 'G5', alloc: '258', rawFaculty: 'Muthu Kumar B', room: 'A108', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '15:10', end: '16:00', type: 'theory', period: 8, code: 'IT23531', group: 'G5', alloc: '259', rawFaculty: 'A Kalaivani', room: 'A309', block: 'A Block', batch: 'ALL' },

  // Theory 16:10 - 17:00 (P9)
  { day: 2, start: '16:10', end: '17:00', type: 'theory', period: 9, code: 'CS23531', group: 'G1', alloc: '664', rawFaculty: 'Pragadeesh M', room: 'A204', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '16:10', end: '17:00', type: 'theory', period: 9, code: 'IT23531', group: 'G5', alloc: '257', rawFaculty: 'M Babu', room: 'A109', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '16:10', end: '17:00', type: 'theory', period: 9, code: 'IT23531', group: 'G5', alloc: '259', rawFaculty: 'A Kalaivani', room: 'A309', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '16:10', end: '17:00', type: 'theory', period: 9, code: 'IT23531', group: 'G5', alloc: '260', rawFaculty: 'L Leena Jenifer', room: 'A205', block: 'A Block', batch: 'ALL' },

  // Lab 08:00 - 9:40 (L1)
  { day: 2, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'CS23531', group: 'G2', alloc: '665', rawFaculty: 'Padmini S', room: 'TLGL3/4', block: 'Techlounge', batch: 'ALL' },
  { day: 2, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'CS23531', group: 'G2', alloc: '666', rawFaculty: 'Ms Janani M', room: 'TLFR1/2', block: 'Techlounge', batch: 'ALL' },
  { day: 2, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'CS23531', group: 'G2', alloc: '667', rawFaculty: 'Satheesh Kumar N', room: 'TLGL1', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'AI23231', group: 'G3', alloc: '668', rawFaculty: 'A P Aruna Jameela', room: 'JR1', block: 'J Block', batch: 'BATCH_1' },
  { day: 3, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'AI23231', group: 'G3', alloc: '669', rawFaculty: 'Subashree R', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'AI23231', group: 'G3', alloc: '670', rawFaculty: 'Priyanka D', room: 'TLFL1/2', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'AI23231', group: 'G3', alloc: '671', rawFaculty: 'Suresh Kumar K', room: 'TLFL4/5', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '08:00', end: '09:40', type: 'lab', period: 1, code: 'AI23231', group: 'G3', alloc: '672', rawFaculty: 'S Vidhya', room: 'TLFR1/2', block: 'Techlounge', batch: 'ALL' },

  // Lab 10:00 - 11:40 (L2)
  { day: 3, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'CS23531', group: 'G2', alloc: '665', rawFaculty: 'Padmini S', room: 'KSL03-B', block: 'K Block', batch: 'ALL' },
  { day: 3, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'CS23531', group: 'G2', alloc: '666', rawFaculty: 'Ms Janani M', room: 'KSL03-B', block: 'K Block', batch: 'ALL' },
  { day: 3, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'CS23531', group: 'G2', alloc: '667', rawFaculty: 'Satheesh Kumar N', room: 'TLFL1/2', block: 'Techlounge', batch: 'ALL' },
  { day: 6, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'IT23531', group: 'G5', alloc: '257', rawFaculty: 'M Babu', room: 'TLFL1/2', block: 'Techlounge', batch: 'ALL' },
  { day: 6, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'IT23531', group: 'G5', alloc: '258', rawFaculty: 'Muthu Kumar B', room: 'TLFR1/2', block: 'Techlounge', batch: 'ALL' },
  { day: 6, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'IT23531', group: 'G5', alloc: '259', rawFaculty: 'A Kalaivani', room: 'KSL03-B', block: 'K Block', batch: 'ALL' },
  { day: 6, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'IT23531', group: 'G5', alloc: '260', rawFaculty: 'L Leena Jenifer', room: 'KSL03-B', block: 'K Block', batch: 'ALL' },
  { day: 6, start: '10:00', end: '11:40', type: 'lab', period: 3, code: 'IT23531', group: 'G5', alloc: '261', rawFaculty: 'Bennet Prabhu', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },

  // Lab 13:20 - 15:00 (L3)
  { day: 3, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23532', group: 'G4', alloc: '673', rawFaculty: 'Nalini S', room: 'TLGL3/4', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23532', group: 'G4', alloc: '674', rawFaculty: 'Vinothkumar R', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23531', group: 'G1', alloc: '663', rawFaculty: 'Narayana K E', room: 'TLGL1', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23531', group: 'G1', alloc: '664', rawFaculty: 'Pragadeesh M', room: 'TLGL3/4', block: 'Techlounge', batch: 'ALL' },
  { day: 5, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'AI23231', group: 'G3', alloc: '668', rawFaculty: 'A P Aruna Jameela', room: 'KFL02', block: 'K Block', batch: 'BATCH_2' },
  { day: 6, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23531', group: 'G1', alloc: '663', rawFaculty: 'Narayana K E', room: 'TIFAC I01', block: 'A Block', batch: 'ALL' },
  { day: 6, start: '13:20', end: '15:00', type: 'lab', period: 6, code: 'CS23531', group: 'G1', alloc: '664', rawFaculty: 'Pragadeesh M', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },

  // Lab 15:10 - 16:50 (L4)
  { day: 3, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '675', rawFaculty: 'S Subbiah', room: 'TLFL4/5', block: 'Techlounge', batch: 'ALL' },
  { day: 3, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '677', rawFaculty: 'Shunmuganathan K L', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '674', rawFaculty: 'Vinothkumar R', room: 'TLFL4/5', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '675', rawFaculty: 'S Subbiah', room: 'TLGL2', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '676', rawFaculty: 'M Sathish', room: 'TLFR4/5', block: 'Techlounge', batch: 'ALL' },
  { day: 4, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '677', rawFaculty: 'Shunmuganathan K L', room: 'TLGL1', block: 'Techlounge', batch: 'ALL' },
  { day: 5, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '673', rawFaculty: 'Nalini S', room: 'TLGL3/4', block: 'Techlounge', batch: 'ALL' },
  { day: 5, start: '15:10', end: '16:50', type: 'lab', period: 8, code: 'CS23532', group: 'G4', alloc: '676', rawFaculty: 'M Sathish', room: 'TLFL4/5', block: 'Techlounge', batch: 'ALL' },
];

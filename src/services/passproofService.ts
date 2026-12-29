import { supabase } from '@/integrations/supabase/client';
import { compareStudentAttendanceOrder } from '@/lib/utils';
import type {
  AcademicClass,
  AcademicYear,
  AppNotification,
  AuditLogEntry,
  Department,
  FacultyMember,
  FacultyOdNotification,
  HodSignature,
  MentorAssignment,
  MentorGroup,
  OdApplication,
  OdPass,
  PublicPassVerificationResult,
  Semester,
  StudentRecord,
  Subject,
  TimetablePeriod,
} from '@/types/domain';

// ── Academic Reference Queries ───────────────────────────────────────────────

export async function fetchDepartments(): Promise<Department[]> {
  const { data, error } = await supabase
    .from('departments')
    .select('*')
    .order('name', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Department[];
}

export async function fetchAcademicYears(): Promise<AcademicYear[]> {
  const { data, error } = await supabase
    .from('academic_years')
    .select('*')
    .order('start_date', { ascending: false });
  if (error) throw error;
  return (data ?? []) as AcademicYear[];
}

export async function fetchSemesters(academicYearId?: string): Promise<Semester[]> {
  let q = supabase.from('semesters').select('*').order('semester_number', { ascending: true });
  if (academicYearId) q = q.eq('academic_year_id', academicYearId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Semester[];
}

export async function fetchClasses(): Promise<AcademicClass[]> {
  const { data, error } = await supabase
    .from('classes')
    .select('*, departments(name)')
    .order('year_of_study', { ascending: true })
    .order('section', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    ...(row as AcademicClass),
    department_name: (row as { departments?: { name?: string } }).departments?.name,
  }));
}

export async function fetchFacultyList(): Promise<FacultyMember[]> {
  const { data, error } = await supabase
    .from('faculty')
    .select('*, departments(name)')
    .order('full_name', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    ...(row as FacultyMember),
    department_name: (row as { departments?: { name?: string } }).departments?.name,
  }));
}

export async function fetchStudentsList(departmentId?: string): Promise<StudentRecord[]> {
  let q = supabase
    .from('students')
    .select('*, departments(name), classes(display_name)')
    .order('roll_no', { ascending: true });
  if (departmentId) q = q.eq('department_id', departmentId);
  const { data, error } = await q;
  if (error) throw error;
  const list = (data ?? []).map((row) => ({
    ...(row as StudentRecord),
    department_name: (row as { departments?: { name?: string } }).departments?.name,
    class_name: (row as { classes?: { display_name?: string } }).classes?.display_name,
  }));
  return list.sort(compareStudentAttendanceOrder);
}

export interface FacultyTeachingAssignment {
  subject_code: string;
  subject_name: string;
  department_name: string;
  year_of_study: number | null;
  semester_number: number | null;
  semester_label: string;
  class_name: string | null;
  section: string | null;
  teaching_group: string;
  subject_type: string;
  academic_year_label: string;
}

export async function fetchMyTeachingAssignments(): Promise<FacultyTeachingAssignment[]> {
  const { data, error } = await supabase.rpc('get_my_teaching_assignments');
  if (error) throw error;
  return (data ?? []) as FacultyTeachingAssignment[];
}

export async function fetchSubjectsList(): Promise<Subject[]> {
  const { data, error } = await supabase
    .from('subjects')
    .select('*, departments(name)')
    .order('subject_code', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    ...(row as Subject),
    department_name: (row as { departments?: { name?: string } }).departments?.name,
  }));
}

// ── Timetable Queries ────────────────────────────────────────────────────────

export async function fetchTimetablePeriods(filters: {
  classId?: string;
  facultyId?: string;
  studentId?: string;
  dayOfWeek?: number;
}): Promise<TimetablePeriod[]> {
  if (filters.studentId) {
    const { data: stuData, error: stuErr } = await supabase.rpc('get_student_personal_timetable', {
      p_student_id: filters.studentId,
    });
    if (!stuErr && Array.isArray(stuData) && stuData.length > 0) {
      return stuData
        .filter((row: Record<string, unknown>) => !filters.dayOfWeek || Number(row.day_of_week) === filters.dayOfWeek)
        .map((row: Record<string, unknown>) => ({
          id: String(row.id),
          timetable_version_id: String(row.timetable_version_id),
          department_id: String(row.department_id),
          academic_year_id: String(row.academic_year_id),
          semester_id: String(row.semester_id),
          year_of_study: Number(row.year_of_study),
          class_id: String(row.class_id),
          class_name: row.class_name ? String(row.class_name) : undefined,
          day_of_week: Number(row.day_of_week),
          period_number: Number(row.period_number),
          start_time: String(row.start_time),
          end_time: String(row.end_time),
          subject_id: String(row.subject_id),
          subject_code: row.subject_code ? String(row.subject_code) : undefined,
          subject_name: row.subject_name ? String(row.subject_name) : undefined,
          faculty_id: row.faculty_id ? String(row.faculty_id) : null,
          faculty_name: row.faculty_name ? String(row.faculty_name) : null,
          student_group: String(row.student_group || 'ALL'),
          room_code: row.room_code ? String(row.room_code) : null,
          session_type: row.session_type ? String(row.session_type) : null,
          teaching_group: row.teaching_group ? String(row.teaching_group) : null,
          schedule_key: row.allocation_id ? String(row.allocation_id) : null,
          schedule_keys: row.allocation_id ? [String(row.allocation_id)] : [],
          merged_period_ids: [String(row.id)],
        }));
    }
  }

  let q = supabase
    .from('v_faculty_timetable')
    .select('*')
    .eq('version_status', 'published')
    .order('day_of_week', { ascending: true })
    .order('start_time', { ascending: true });

  if (filters.classId) q = q.eq('class_id', filters.classId);
  if (filters.facultyId) q = q.eq('faculty_id', filters.facultyId);
  if (filters.dayOfWeek) q = q.eq('day_of_week', filters.dayOfWeek);

  const { data, error } = await q;
  if (error) throw error;
  const rawPeriods: TimetablePeriod[] = (data ?? []).map((row) => ({
    id: String(row.class_timetable_id),
    timetable_version_id: String(row.timetable_version_id),
    department_id: String(row.department_id),
    department_name: row.department_name ? String(row.department_name) : undefined,
    academic_year_id: String(row.academic_year_id),
    semester_id: String(row.semester_id),
    year_of_study: Number(row.year_of_study),
    section: row.section ? String(row.section) : undefined,
    class_id: row.class_id ? String(row.class_id) : '',
    class_name: row.class_name ? String(row.class_name) : undefined,
    day_of_week: Number(row.day_of_week),
    period_number: Number(row.period_number),
    start_time: String(row.start_time),
    end_time: String(row.end_time),
    subject_id: String(row.subject_id),
    subject_code: row.subject_code ? String(row.subject_code) : undefined,
    subject_name: row.subject_name ? String(row.subject_name) : undefined,
    faculty_id: row.faculty_id ? String(row.faculty_id) : null,
    faculty_name: row.faculty_name ? String(row.faculty_name) : null,
    student_group: String(row.student_group || 'ALL'),
    room_code: row.room_code ? String(row.room_code) : null,
    session_type: row.session_type ? String(row.session_type) : null,
    teaching_group: row.teaching_group ? String(row.teaching_group) : null,
    schedule_key: row.schedule_key ? String(row.schedule_key) : null,
    schedule_keys: row.schedule_key ? [String(row.schedule_key)] : [],
    merged_period_ids: [String(row.class_timetable_id)],
  }));

  if (!filters.facultyId) return rawPeriods;

  // Combine shared faculty timetable slots (e.g. IT36 Schedule A + B) without duplicating students
  const combined = new Map<string, TimetablePeriod>();
  for (const p of rawPeriods) {
    const slotKey = `${p.day_of_week}::${p.start_time}::${p.end_time}::${p.subject_id}`;
    const existing = combined.get(slotKey);
    if (!existing) {
      combined.set(slotKey, { ...p });
    } else {
      const keys = new Set([...(existing.schedule_keys ?? []), ...(p.schedule_keys ?? [])]);
      const ids = new Set([...(existing.merged_period_ids ?? [existing.id]), ...(p.merged_period_ids ?? [p.id])]);
      existing.schedule_keys = Array.from(keys);
      existing.merged_period_ids = Array.from(ids);
      if (p.teaching_group && existing.teaching_group && !existing.teaching_group.includes(p.teaching_group)) {
        existing.teaching_group = `${existing.teaching_group}, ${p.teaching_group}`;
      }
    }
  }
  return Array.from(combined.values());
}

export interface TimetableSessionStudent {
  student_id: string;
  register_number: string;
  roll_no: string;
  full_name: string;
  section: string | null;
  class_name: string | null;
  student_group: string;
  schedule_key: string;
}

export async function fetchTimetableSessionStudents(
  scheduleKeys: string[],
  studentGroup = 'ALL',
): Promise<TimetableSessionStudent[]> {
  if (!scheduleKeys.length) return [];
  const { data, error } = await supabase.rpc('get_timetable_session_students', {
    p_schedule_keys: scheduleKeys,
    p_student_group: studentGroup || 'ALL',
  });
  if (error) throw error;
  return (data ?? []) as TimetableSessionStudent[];
}

// ── OD Records & Passes ──────────────────────────────────────────────────────

export async function fetchOdApplications(options?: {
  statuses?: string[];
  departmentId?: string;
  studentId?: string;
}): Promise<OdApplication[]> {
  let q = supabase
    .from('od_records')
    .select(`
      *,
      students(full_name, roll_no, year_of_study, section),
      departments(name),
      classes(display_name),
      od_passes(*, hod_signatures(storage_path)),
      od_attachments(*),
      events(id, category, event_type, creator_name, creator_designation, profiles!events_event_head_id_fkey(full_name)),
      od_approvals(id, actor_id, actor_role, previous_status, new_status, remarks, created_at, profiles(full_name))
    `)
    .order('created_at', { ascending: false });

  if (options?.statuses && options.statuses.length > 0) {
    q = q.in('status', options.statuses);
  }
  if (options?.departmentId) q = q.eq('department_id', options.departmentId);
  if (options?.studentId) q = q.eq('student_id', options.studentId);

  const { data, error } = await q;
  if (error) throw error;

  const rows = (data ?? []) as Array<Record<string, unknown>>;

  // Batch-resolve signed HOD signature URLs once per unique storage_path
  const sigPaths = Array.from(
    new Set(
      rows
        .flatMap((r) => {
          const passes = r.od_passes as Array<Record<string, unknown>> | Record<string, unknown> | null;
          const p = Array.isArray(passes) ? passes[0] : passes;
          const hs = p?.hod_signatures as { storage_path?: string } | null;
          return hs?.storage_path ? [hs.storage_path] : [];
        }),
    ),
  );
  const sigUrlMap = new Map<string, string>();
  await Promise.all(
    sigPaths.map(async (sp) => {
      const url = await createSignedHodSignatureUrl(sp).catch(() => null);
      if (url) sigUrlMap.set(sp, url);
    }),
  );

  // Resolve actual staff names & designations across all OD approvals via SECURITY DEFINER RPC
  const odIds = rows.map((r) => String(r.id)).filter(Boolean);
  const approvalsByOd = new Map<string, NonNullable<OdApplication['approvals']>>();
  if (odIds.length > 0) {
    const { data: histRows } = await supabase.rpc('get_od_approval_history_batch', {
      p_od_ids: odIds,
    });
    if (Array.isArray(histRows)) {
      for (const h of histRows as Array<Record<string, unknown>>) {
        const oid = String(h.od_record_id);
        const arr = approvalsByOd.get(oid) ?? [];
        arr.push({
          id: String(h.id),
          actor_id: String(h.actor_id),
          actor_name: h.actor_name ? String(h.actor_name) : null,
          actor_designation: h.actor_designation ? String(h.actor_designation) : null,
          actor_role: String(h.actor_role),
          previous_status: String(h.previous_status),
          new_status: String(h.new_status),
          remarks: h.remarks ? String(h.remarks) : null,
          created_at: String(h.created_at),
        });
        approvalsByOd.set(oid, arr);
      }
    }
  }

  return rows.map((row) => {
    const r = row;
    const st = r.students as { full_name?: string; roll_no?: string; year_of_study?: number } | null;
    const dept = r.departments as { name?: string } | null;
    const cls = r.classes as { display_name?: string } | null;
    const passes = r.od_passes as Array<Record<string, unknown>> | Record<string, unknown> | null;
    const passRaw = Array.isArray(passes) ? passes[0] ?? null : passes;
    const sigStoragePath = (passRaw?.hod_signatures as { storage_path?: string } | null)?.storage_path;
    const passObj = passRaw as OdPass | null;

    const evObj = r.events as {
      creator_name?: string | null;
      creator_designation?: string | null;
      profiles?: { full_name?: string } | null;
    } | null;

    return {
      ...(r as unknown as OdApplication),
      event_creator_name: evObj?.creator_name || evObj?.profiles?.full_name || null,
      event_creator_designation: evObj?.creator_designation || null,
      student_name: st?.full_name,
      roll_no: st?.roll_no,
      year_of_study: st?.year_of_study,
      department_name: dept?.name,
      class_name: cls?.display_name,
      pass: passObj
        ? {
            ...passObj,
            student_name: st?.full_name,
            roll_no: st?.roll_no,
            department_name: dept?.name,
            year_of_study: st?.year_of_study,
            hod_signature_url:
              passObj.hod_signature_url ??
              (sigStoragePath ? sigUrlMap.get(sigStoragePath) ?? null : null),
          }
        : null,
      attachments: (r.od_attachments as OdApplication['attachments']) ?? [],
      approvals:
        approvalsByOd.get(String(r.id)) ??
        (Array.isArray(r.od_approvals)
          ? (r.od_approvals as Array<Record<string, unknown>>)
              .map((a) => ({
                id: String(a.id),
                actor_id: String(a.actor_id),
                actor_name: ((a.profiles as { full_name?: string } | null)?.full_name) ?? null,
                actor_designation: null,
                actor_role: String(a.actor_role),
                previous_status: String(a.previous_status),
                new_status: String(a.new_status),
                remarks: a.remarks ? String(a.remarks) : null,
                created_at: String(a.created_at),
              }))
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
          : []),
    };
  });
}

export async function createSignedProofUrl(bucket: string, storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, 120);
  if (error || !data?.signedUrl) {
    throw error ?? new Error('Unable to generate signed document URL');
  }
  return data.signedUrl;
}

// ── Verification ─────────────────────────────────────────────────────────────

export async function verifyPassByTokenPublic(
  token: string,
): Promise<PublicPassVerificationResult> {
  const { data, error } = await supabase.rpc('verify_od_pass_public', { p_token: token });
  if (error) throw error;
  return data as PublicPassVerificationResult;
}

export async function verifyPassByCodeManual(
  passId: string,
): Promise<PublicPassVerificationResult> {
  const { data, error } = await supabase.rpc('verify_od_pass_by_code', { p_pass_id: passId });
  if (error) throw error;
  return data as PublicPassVerificationResult;
}

// ── Notifications ────────────────────────────────────────────────────────────

export async function fetchMyNotifications(userId: string): Promise<AppNotification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []) as AppNotification[];
}

export interface FacultyTimetableApprovedOd {
  class_timetable_id: string;
  day_of_week: number;
  period_number: number;
  session_start_time: string;
  session_end_time: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  class_id: string | null;
  class_name: string;
  section?: string;
  teaching_group?: string | null;
  student_group?: string;
  student_id: string;
  student_name: string;
  register_number?: string;
  roll_no: string;
  od_record_id: string;
  event_or_reason: string;
  od_type: string;
  application_category: string;
  od_start_date: string;
  od_end_date: string;
  od_start_time: string;
  od_end_time: string;
  pass_id: string;
  pass_record_id: string;
  verification_token: string;
  hod_approved_at: string | null;
}

export interface FacultyEnrolledStudentRow {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  subject_type: string;
  schedule_key: string;
  teaching_group: string;
  student_group: string;
  session_type: string;
  student_id: string;
  register_number: string;
  roll_no: string;
  full_name: string;
  email: string | null;
  department_name: string;
  section: string;
  class_name: string;
  year_of_study?: number;
  semester_label?: string;
}

export async function fetchFacultyEnrolledSubjectsAndStudents(): Promise<
  FacultyEnrolledStudentRow[]
> {
  const { data, error } = await supabase.rpc('get_faculty_enrolled_subjects_and_students');
  if (error) throw error;
  return (data ?? []) as FacultyEnrolledStudentRow[];
}

export async function fetchFacultyTimetableApprovedOds(
  facultyId?: string,
): Promise<FacultyTimetableApprovedOd[]> {
  const { data, error } = await supabase.rpc('get_faculty_timetable_approved_ods', {
    p_faculty_id: facultyId ?? null,
  });
  if (error) throw error;
  return (data ?? []) as FacultyTimetableApprovedOd[];
}

export async function fetchFacultyOdNotifications(): Promise<FacultyOdNotification[]> {
  const { data, error } = await supabase
    .from('faculty_od_notifications')
    .select(`
      *,
      students(full_name, roll_no, year_of_study),
      departments(name),
      classes(display_name),
      subjects(subject_code, subject_name),
      od_passes(pass_id, start_date, end_date, start_time, end_time, is_revoked),
      od_records(reason)
    `)
    .order('od_date', { ascending: false })
    .order('period_number', { ascending: true });

  if (error) throw error;
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    const st = r.students as { full_name?: string; roll_no?: string; year_of_study?: number } | null;
    const dept = r.departments as { name?: string } | null;
    const cls = r.classes as { display_name?: string } | null;
    const subj = r.subjects as { subject_code?: string; subject_name?: string } | null;
    const pass = r.od_passes as {
      pass_id?: string;
      start_date?: string;
      end_date?: string;
      start_time?: string;
      end_time?: string;
      is_revoked?: boolean;
    } | null;
    const od = r.od_records as { reason?: string } | null;

    return {
      ...(r as unknown as FacultyOdNotification),
      student_name: st?.full_name,
      roll_no: st?.roll_no,
      year_of_study: st?.year_of_study,
      department_name: dept?.name,
      class_name: cls?.display_name,
      subject_code: subj?.subject_code,
      subject_name: subj?.subject_name,
      pass_code: pass?.pass_id,
      pass_start_date: pass?.start_date,
      pass_end_date: pass?.end_date,
      pass_start_time: pass?.start_time,
      pass_end_time: pass?.end_time,
      pass_is_revoked: pass?.is_revoked,
      od_reason: od?.reason,
    };
  });
}

export async function fetchAuditLogs(limit = 50): Promise<AuditLogEntry[]> {
  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AuditLogEntry[];
}

export async function createSignedHodSignatureUrl(storagePath: string): Promise<string | null> {
  if (!storagePath) return null;
  const { data, error } = await supabase.storage
    .from('hod-signatures')
    .createSignedUrl(storagePath, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function fetchActiveHodSignature(hodUserId?: string): Promise<HodSignature | null> {
  let q = supabase
    .from('hod_signatures')
    .select('*')
    .eq('is_active', true)
    .order('version_number', { ascending: false })
    .limit(1);

  if (hodUserId) {
    q = q.eq('hod_user_id', hodUserId);
  }

  const { data, error } = await q.maybeSingle();
  if (error || !data) return null;
  const sig = data as HodSignature;
  const signedUrl = await createSignedHodSignatureUrl(sig.storage_path).catch(() => null);
  return { ...sig, signed_url: signedUrl };
}

export async function fetchMentorGroups(): Promise<MentorGroup[]> {
  const { data, error } = await supabase
    .from('mentor_groups')
    .select(`
      *,
      profiles!mentor_groups_mentor_user_id_fkey(full_name),
      departments(name),
      academic_years(label)
    `)
    .eq('is_active', true)
    .order('group_name');
  if (error) throw error;
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      ...(r as unknown as MentorGroup),
      mentor_name: (r.profiles as { full_name?: string } | null)?.full_name,
      department_name: (r.departments as { name?: string } | null)?.name,
      academic_year_label: (r.academic_years as { label?: string } | null)?.label,
    };
  });
}

export async function fetchMentorAssignments(): Promise<MentorAssignment[]> {
  const { data, error } = await supabase
    .from('mentor_assignments')
    .select(`
      *,
      profiles!mentor_assignments_mentor_user_id_fkey(full_name),
      mentor_groups(group_name),
      academic_years(label),
      students(full_name, roll_no, departments(name), classes(display_name))
    `)
    .eq('is_active', true)
    .order('assigned_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    const st = r.students as {
      full_name?: string;
      roll_no?: string;
      departments?: { name?: string } | null;
      classes?: { display_name?: string } | null;
    } | null;
    return {
      ...(r as unknown as MentorAssignment),
      mentor_name: (r.profiles as { full_name?: string } | null)?.full_name,
      group_name: (r.mentor_groups as { group_name?: string } | null)?.group_name,
      academic_year_label: (r.academic_years as { label?: string } | null)?.label,
      student_name: st?.full_name,
      roll_no: st?.roll_no,
      department_name: st?.departments?.name,
      class_name: st?.classes?.display_name,
    };
  });
}

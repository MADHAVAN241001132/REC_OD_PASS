export type AppRole =
  | 'admin'
  | 'student'
  | 'faculty'
  | 'class_incharge'
  | 'mentor'
  | 'ahod'
  | 'hod'
  | 'event_head';

export type OdType = 'individual' | 'event';

export type ApplicationCategory = 'advance' | 'retrospective';

export type OdStatus =
  | 'draft'
  | 'pending_class_incharge'
  | 'pending_mentor'
  | 'pending_event_head'
  | 'pending_ahod'
  | 'pending_hod'
  | 'pending_department'
  | 'department_approved'
  | 'hod_approved'
  | 'rejected'
  | 'revoked'
  | 'cancelled';

export type PassValidityState =
  | 'upcoming'
  | 'active_today_in_window'
  | 'active_today_outside_window'
  | 'expired'
  | 'revoked';

export type EventStatus =
  | 'draft'
  | 'submitted'
  | 'partially_processed'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type ImportDatasetType =
  | 'faculty'
  | 'students'
  | 'subjects'
  | 'faculty_subject_mapping'
  | 'student_subject_mapping'
  | 'class_timetable'
  | 'bulk_users'
  | 'class_incharge_assignment'
  | 'mentor_mentee_assignment'
  | 'ahod_assignment'
  | 'hod_assignment'
  | 'event_head_assignment';

export interface UserRoleAssignment {
  role: AppRole;
  display_name: string;
  department_id: string | null;
  department_name?: string | null;
  class_id: string | null;
  class_name?: string | null;
  is_primary: boolean;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  phone_number: string | null;
  phone_verified: boolean;
  address?: string | null;
  avatar_url?: string | null;
  is_active: boolean;
  must_change_password: boolean;
  role: AppRole;
  roles: UserRoleAssignment[];
  created_at: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  short_name: string;
  is_active: boolean;
  ahod_name?: string;
  hod_name?: string;
  student_count?: number;
  faculty_count?: number;
  class_count?: number;
}

export interface AcademicYear {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  is_archived: boolean;
}

export interface Semester {
  id: string;
  academic_year_id: string;
  semester_number: number;
  label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
}

export interface AcademicClass {
  id: string;
  department_id: string;
  department_name?: string;
  academic_year_id: string;
  semester_id: string;
  year_of_study: number;
  section: string;
  display_name: string;
  is_active: boolean;
  class_incharge_name?: string;
  student_count?: number;
  subject_count?: number;
  has_published_timetable?: boolean;
}

export interface FacultyMember {
  id: string;
  user_id: string | null;
  staff_id: string;
  full_name: string;
  email: string;
  department_id: string;
  department_name?: string;
  designation: string;
  is_active: boolean;
}

export interface StudentRecord {
  id: string;
  user_id: string | null;
  roll_no: string;
  register_no?: string | null;
  full_name: string;
  email: string | null;
  department_id: string;
  department_name?: string;
  academic_year_id: string;
  semester_id: string | null;
  year_of_study: number;
  section: string;
  class_id: string | null;
  class_name?: string;
  is_active: boolean;
}

export interface Subject {
  id: string;
  subject_code: string;
  subject_name: string;
  department_id: string;
  department_name?: string;
  academic_year_id: string;
  semester_id: string;
  year_of_study: number;
  subject_type: 'core' | 'elective' | 'lab';
  is_active: boolean;
}

export interface TimetablePeriod {
  id: string;
  timetable_version_id: string;
  department_id: string;
  academic_year_id: string;
  semester_id: string;
  year_of_study: number;
  section?: string;
  class_id: string;
  class_name?: string;
  department_name?: string;
  day_of_week: number;
  period_number: number;
  start_time: string;
  end_time: string;
  subject_id: string;
  subject_code?: string;
  subject_name?: string;
  faculty_id: string | null;
  faculty_name?: string | null;
  student_group: string;
  room_code?: string | null;
  session_type?: string | null;
  teaching_group?: string | null;
  schedule_key?: string | null;
  schedule_keys?: string[];
  merged_period_ids?: string[];
}

export interface OdAttachment {
  id: string;
  od_record_id: string;
  revision_number: number;
  attachment_kind: 'supporting_proof' | 'hod_letter' | 'event_document';
  bucket_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  is_current: boolean;
  created_at: string;
}

export interface HodSignature {
  id: string;
  hod_user_id: string;
  department_id: string | null;
  signature_method: 'drawn' | 'uploaded';
  storage_path: string;
  designation: string;
  version_number: number;
  is_active: boolean;
  created_at: string;
  signed_url?: string | null;
}

export interface MentorGroup {
  id: string;
  mentor_user_id: string;
  mentor_name?: string;
  department_id: string;
  department_name?: string;
  academic_year_id: string;
  academic_year_label?: string;
  group_name: string;
  is_active: boolean;
  student_count?: number;
}

export interface MentorAssignment {
  id: string;
  mentor_group_id: string | null;
  group_name?: string;
  mentor_user_id: string;
  mentor_name?: string;
  student_id: string;
  student_name?: string;
  roll_no?: string;
  department_name?: string;
  class_name?: string;
  academic_year_id: string | null;
  academic_year_label?: string;
  is_active: boolean;
  assigned_at: string;
}

export interface OdApplication {
  id: string;
  od_type: OdType;
  application_category: ApplicationCategory;
  student_id: string;
  student_name?: string;
  roll_no?: string;
  department_id: string;
  department_name?: string;
  class_id: string | null;
  class_name?: string;
  year_of_study?: number;
  event_id: string | null;
  event_creator_name?: string | null;
  event_creator_designation?: string | null;
  event_or_activity_name: string;
  event_category?: string | null;
  organizer?: string | null;
  venue?: string | null;
  reason: string;
  remarks?: string | null;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  status: OdStatus;
  current_revision: number;
  reapply_count: number;
  parent_od_record_id: string | null;
  root_od_record_id: string | null;
  class_incharge_id?: string | null;
  class_incharge_approved_at?: string | null;
  class_incharge_remarks?: string | null;
  mentor_id?: string | null;
  mentor_approved_at?: string | null;
  mentor_remarks?: string | null;
  event_head_id?: string | null;
  event_head_verified_by?: string | null;
  event_head_verified_at?: string | null;
  event_head_remarks?: string | null;
  ahod_id?: string | null;
  ahod_approved_at?: string | null;
  ahod_remarks?: string | null;
  department_head_id: string | null;
  department_approved_at: string | null;
  hod_id: string | null;
  hod_approved_at: string | null;
  hod_remarks?: string | null;
  hod_signature_id?: string | null;
  hod_signature_version?: number | null;
  hod_letter_path: string | null;
  rejection_reason: string | null;
  rejected_by?: string | null;
  rejected_role: AppRole | null;
  rejected_at: string | null;
  created_at: string;
  pass?: OdPass | null;
  attachments?: OdAttachment[];
  approvals?: Array<{
    id: string;
    actor_id: string;
    actor_name?: string | null;
    actor_designation?: string | null;
    actor_role: string;
    previous_status: string;
    new_status: string;
    remarks?: string | null;
    created_at: string;
  }>;
  proof_viewed_by_me?: boolean;
}

export interface OdPass {
  id: string;
  pass_id: string;
  verification_token: string;
  od_record_id: string;
  student_id: string;
  student_name?: string;
  roll_no?: string;
  department_name?: string;
  year_of_study?: number;
  section?: string;
  od_type: OdType;
  application_category: ApplicationCategory;
  event_or_activity_name: string;
  reason: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  hod_name: string;
  hod_designation?: string | null;
  hod_signature_id?: string | null;
  hod_signature_path?: string | null;
  hod_signature_url?: string | null;
  hod_signature_version?: number | null;
  approval_reference?: string | null;
  integrity_hash?: string | null;
  approved_at: string;
  is_revoked: boolean;
  revoked_at: string | null;
}

export interface FacultyOdNotification {
  id: string;
  od_record_id: string;
  od_pass_id: string;
  pass_code?: string;
  student_id: string;
  student_name?: string;
  roll_no?: string;
  department_name?: string;
  academic_year_label?: string;
  year_of_study?: number;
  class_id: string;
  class_name?: string;
  subject_name?: string;
  subject_code?: string;
  od_reason?: string;
  application_category?: ApplicationCategory;
  period_number: number;
  od_date: string;
  period_start: string;
  period_end: string;
  overlap_start: string;
  overlap_end: string;
  is_viewed: boolean;
  viewed_at: string | null;
  is_valid: boolean;
  invalidation_reason: string | null;
  pass_start_date?: string;
  pass_end_date?: string;
  pass_start_time?: string;
  pass_end_time?: string;
  pass_is_revoked?: boolean;
}

export interface AppNotification {
  id: string;
  user_id: string;
  category: string;
  title: string;
  message: string;
  action_url: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_role: string;
  actor_name?: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}

export interface PublicPassVerificationResult {
  found: boolean;
  validity: PassValidityState | 'invalid';
  pass_id?: string;
  student_name?: string;
  roll_no?: string;
  department?: string;
  year_of_study?: number;
  section?: string;
  od_type?: OdType;
  application_category?: ApplicationCategory;
  event_or_activity_name?: string;
  start_date?: string;
  end_date?: string;
  start_time?: string;
  end_time?: string;
  hod_name?: string;
  hod_designation?: string | null;
  approval_reference?: string | null;
  approved_at?: string;
  is_revoked?: boolean;
}

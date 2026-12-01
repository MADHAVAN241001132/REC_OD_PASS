import type { AppRole, OdStatus, PassValidityState } from '@/types/domain';

export const INSTITUTION_NAME = 'Rajalakshmi Engineering College';
export const INSTITUTION_SHORT = 'REC';
export const INSTITUTION_TIMEZONE = 'Asia/Kolkata';
export const MAX_REAPPLY_ATTEMPTS = 2;
export const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_SIGNATURE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

// Preserved official 14 departments from legacy dept_dropdown.js
export const REC_DEPARTMENTS: ReadonlyArray<{ code: string; name: string; short: string }> = [
  { code: 'CSE', name: 'Computer Science', short: 'CSE' },
  { code: 'IT', name: 'Information Technology', short: 'IT' },
  { code: 'ECE', name: 'Electronics and Communication Engineering', short: 'ECE' },
  { code: 'EEE', name: 'Electrical and Electronics Engineering', short: 'EEE' },
  { code: 'MECH', name: 'Mechanical Engineering', short: 'MECH' },
  { code: 'CIVIL', name: 'Civil Engineering', short: 'CIVIL' },
  { code: 'AERO', name: 'Aeronautical Engineering', short: 'AERO' },
  { code: 'BME', name: 'Biomedical Engineering', short: 'BME' },
  { code: 'CHEM', name: 'Chemical Engineering', short: 'CHEM' },
  { code: 'AIDS', name: 'Artificial Intelligence and Data Science', short: 'AI&DS' },
  { code: 'AIML', name: 'Artificial Intelligence and Machine Learning', short: 'AI&ML' },
  { code: 'CSBS', name: 'Computer Science and Business Systems', short: 'CSBS' },
  { code: 'MBA', name: 'Masters of Business Administration', short: 'MBA' },
  { code: 'MCA', name: 'Masters of Computer Applications', short: 'MCA' },
];

export const DEFAULT_CLASS_SECTIONS = ['A', 'B', 'C', 'D', 'E'] as const;

export const DAYS_OF_WEEK = [
  { value: 1, label: 'Monday', short: 'Mon' },
  { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' },
  { value: 6, label: 'Saturday', short: 'Sat' },
] as const;

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Administrator',
  student: 'Student',
  faculty: 'Faculty',
  class_incharge: 'Class Incharge',
  mentor: 'Mentor',
  ahod: 'AHOD (Assistant HOD)',
  hod: 'Head of Department (HOD)',
  event_head: 'Event Head',
};

export const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  admin: 'Manage users, multi-role staff assignments, academic structure, timetables, and system settings.',
  student: 'Submit Advance or Retrospective OD applications, track approval stages, and download digital passes.',
  faculty: 'View timetable-matched OD notifications, inspect student proofs, and verify active passes.',
  class_incharge: 'Review 1st-level Advance OD applications and monitor class attendance impact.',
  mentor: 'Guide assigned mentees and perform 2nd-level Advance OD verification.',
  ahod: 'Review Advance and Retrospective OD applications prior to final HOD digital signature.',
  hod: 'Manage your digital signature and grant final signed approval for OD passes.',
  event_head: 'Create institutional events, verify Retrospective OD attendance, and submit participant lists.',
};

export const ROLE_HOME_ROUTES: Record<AppRole, string> = {
  admin: '/admin/dashboard',
  student: '/student/dashboard',
  faculty: '/faculty/dashboard',
  class_incharge: '/class-incharge/dashboard',
  mentor: '/mentor/dashboard',
  ahod: '/ahod/dashboard',
  hod: '/hod/dashboard',
  event_head: '/event-head/dashboard',
};

export const OD_STATUS_META: Record<
  OdStatus,
  { label: string; badgeClass: string }
> = {
  draft: {
    label: 'Draft',
    badgeClass: 'bg-surface-container text-text-muted border border-border-subtle',
  },
  pending_class_incharge: {
    label: 'Pending Class Incharge',
    badgeClass: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
  },
  pending_mentor: {
    label: 'Pending Mentor',
    badgeClass: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
  },
  pending_event_head: {
    label: 'Pending Event Head Verification',
    badgeClass: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
  },
  pending_ahod: {
    label: 'Pending AHOD',
    badgeClass: 'bg-[#F3E8FA] text-[#681B91] border border-[#E7B4FF]',
  },
  pending_hod: {
    label: 'Pending HOD Signature',
    badgeClass: 'bg-[#F3E8FA] text-[#681B91] border border-[#E7B4FF]',
  },
  pending_department: {
    label: 'Pending AHOD (Legacy)',
    badgeClass: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
  },
  department_approved: {
    label: 'AHOD Approved (Awaiting HOD)',
    badgeClass: 'bg-[#F3E8FA] text-[#681B91] border border-[#E7B4FF]',
  },
  hod_approved: {
    label: 'HOD Signed & Approved',
    badgeClass: 'bg-[#E8F5E9] text-[#1E7E34] border border-[#C8E6C9]',
  },
  rejected: {
    label: 'Rejected',
    badgeClass: 'bg-[#FFEBEE] text-[#D32F2F] border border-[#FFCDD2]',
  },
  revoked: {
    label: 'Revoked',
    badgeClass: 'bg-[#FFEBEE] text-[#D32F2F] border border-[#FFCDD2]',
  },
  cancelled: {
    label: 'Cancelled',
    badgeClass: 'bg-surface-container text-text-muted border border-border-subtle',
  },
};

export const PASS_VALIDITY_META: Record<
  PassValidityState | 'invalid',
  { label: string; shortLabel: string; badgeClass: string; bannerClass: string }
> = {
  active_today_in_window: {
    label: 'Active Today • Within Approved Timing',
    shortLabel: 'Active Today',
    badgeClass: 'bg-[#E8F5E9] text-[#1E7E34] border border-[#C8E6C9]',
    bannerClass: 'bg-[#1E7E34] text-white',
  },
  active_today_outside_window: {
    label: 'Active Today • Outside Daily Timing Window',
    shortLabel: 'Outside Window',
    badgeClass: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
    bannerClass: 'bg-[#B78103] text-white',
  },
  upcoming: {
    label: 'Upcoming OD Pass',
    shortLabel: 'Upcoming',
    badgeClass: 'bg-[#F3E8FA] text-[#681B91] border border-[#E7B4FF]',
    bannerClass: 'bg-[#681B91] text-white',
  },
  expired: {
    label: 'Expired OD Pass',
    shortLabel: 'Expired',
    badgeClass: 'bg-surface-container text-text-muted border border-border-subtle',
    bannerClass: 'bg-[#4d4351] text-white',
  },
  revoked: {
    label: 'Pass Revoked',
    shortLabel: 'Revoked',
    badgeClass: 'bg-[#FFEBEE] text-[#D32F2F] border border-[#FFCDD2]',
    bannerClass: 'bg-[#D32F2F] text-white',
  },
  invalid: {
    label: 'Invalid Pass',
    shortLabel: 'Invalid',
    badgeClass: 'bg-[#FFEBEE] text-[#D32F2F] border border-[#FFCDD2]',
    bannerClass: 'bg-[#D32F2F] text-white',
  },
};

import {
  Activity,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CheckSquare,
  ClipboardList,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Home,
  LayoutDashboard,
  LifeBuoy,
  PenTool,
  QrCode,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
  UserCheck,
  Users,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { ROLE_LABELS } from '@/lib/constants';
import type { AppRole } from '@/types/domain';

export interface RouteHeaderMeta {
  title: string;
  description: string;
  roleLabel: string;
  icon: LucideIcon;
}

const EXACT_ROUTE_HEADERS: Record<string, Omit<RouteHeaderMeta, 'roleLabel'>> = {
  // Admin
  '/admin/dashboard': {
    title: 'IT Department System Control Centre',
    description: 'Centralized institutional overview for users, academic mappings, OD workflows, support, and audit logs.',
    icon: LayoutDashboard,
  },
  '/admin/users': {
    title: 'IT Department User Management',
    description: 'Provision, search, filter, and manage student and staff accounts, designations, and active status.',
    icon: Users,
  },
  '/admin/assignments': {
    title: 'Role & Mentor Assignments',
    description: 'Manage Class Incharges, Mentor–Mentee allocations, AHOD/HOD authorities, and multi-role staff assignments.',
    icon: UserCheck,
  },
  '/admin/academic': {
    title: 'Department of Information Technology — Academic Management',
    description: 'Configure IT academic periods, classes, students, faculty designations, flexible timetables, and data integrity.',
    icon: GraduationCap,
  },
  '/admin/academic/departments': {
    title: 'Department Management',
    description: 'Configure institutional departments, codes, and department-level authority structures.',
    icon: Building2,
  },
  '/admin/academic/periods': {
    title: 'Academic Years & Semesters',
    description: 'Manage active academic years, odd/even semesters, and term date boundaries.',
    icon: Calendar,
  },
  '/admin/academic/classes': {
    title: 'Class & Section Management',
    description: 'Manage IT year-of-study classes, sections, and Class Incharge administrative mappings.',
    icon: Users,
  },
  '/admin/academic/faculty': {
    title: 'Faculty Management',
    description: 'Manage IT faculty profiles, Staff IDs, institutional designations, and department mappings.',
    icon: UserCheck,
  },
  '/admin/academic/students': {
    title: 'Student Management',
    description: 'View and manage IT student records, register numbers, roll numbers, classes, and academic status.',
    icon: GraduationCap,
  },
  '/admin/academic/subjects': {
    title: 'Subjects, Teaching Groups & Mappings',
    description: 'Configure subjects, offerings, faculty teaching assignments, and student enrollments.',
    icon: BookOpen,
  },
  '/admin/academic/timetable': {
    title: 'Flexible IT Timetable Engine',
    description: 'Manage subject-enrollment, teaching-group, and lab-batch timetable sessions with conflict detection.',
    icon: CalendarClock,
  },
  '/admin/academic/import': {
    title: 'Bulk Academic Excel & CSV Import',
    description: 'Download institutional templates, stage and validate datasets, and commit records safely.',
    icon: Upload,
  },
  '/admin/od-records': {
    title: 'IT Department OD Records Register',
    description: 'Monitor, filter, and audit all student and event OD applications across Information Technology.',
    icon: ClipboardList,
  },
  '/admin/events': {
    title: 'Institutional Event Records',
    description: 'Overview of all department and institutional events, registration windows, and group OD submissions.',
    icon: Sparkles,
  },
  '/admin/notification-logs': {
    title: 'Faculty OD Notification Logs',
    description: 'Inspect automated faculty OD alerts generated after HOD approvals and retry failed deliveries.',
    icon: Bell,
  },
  '/admin/audit-logs': {
    title: 'System Activity & Audit Control Centre',
    description: 'Monitor user activities, approval decisions, role switches, and administrative changes in real time.',
    icon: Activity,
  },
  '/admin/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Generate official A4 PDFs, formatted Excel workbooks, and CSV registers from live Supabase data.',
    icon: FileSpreadsheet,
  },
  '/admin/support': {
    title: 'IT Department Support Management Centre',
    description: 'Process user support tickets, review private attachments, communicate with requesters, and track resolution.',
    icon: LifeBuoy,
  },
  '/admin/password-resets': {
    title: 'Password Reset Requests',
    description: 'Review, approve, reject, and audit all institutional password recovery requests.',
    icon: Settings,
  },
  '/admin/settings': {
    title: 'System Settings & Institutional Policies',
    description: 'Configure timezone, OD revocation policies, proof-view enforcement, and security defaults.',
    icon: Settings,
  },

  // Student
  '/student/dashboard': {
    title: 'Student OD & Pass Portal',
    description: 'Apply for OD, monitor real-time approval progress, access digital passes, and view your timetable.',
    icon: Home,
  },
  '/student/apply': {
    title: 'Apply for On-Duty (OD)',
    description: 'Submit Advance or Retrospective OD applications with schedule timings and supporting proof.',
    icon: FilePlus2,
  },
  '/student/events': {
    title: 'Available Institutional Events',
    description: 'Browse upcoming workshops, symposiums, and department events and register for OD-eligible participation.',
    icon: Sparkles,
  },
  '/student/records': {
    title: 'My OD Records',
    description: 'Track all submitted OD applications, stage-by-stage approvals, and edit or cancel unapproved requests.',
    icon: ClipboardList,
  },
  '/student/passes': {
    title: 'My Digital OD Passes',
    description: 'Access your HOD-approved digital OD passes, QR verification tokens, and downloadable PDFs.',
    icon: QrCode,
  },
  '/student/timetable': {
    title: 'My Personal Timetable',
    description: 'Dynamic schedule generated from your subject enrollments, teaching groups, and lab batches with OD overlays.',
    icon: Calendar,
  },
  '/student/certificates': {
    title: 'My Event Certificates',
    description: 'Upload, preview, and submit post-event certificates for completed approved OD events.',
    icon: Award,
  },
  '/student/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Export your personal OD history and approved passes as PDF, Excel, or CSV.',
    icon: FileText,
  },

  // Faculty
  '/faculty/dashboard': {
    title: 'Faculty Teaching & OD Portal',
    description: 'View today’s classes, weekly timetable, students on approved OD, and verify digital OD passes.',
    icon: Home,
  },
  '/faculty/timetable/today': {
    title: "Today's Teaching Timetable",
    description: 'View today’s scheduled sessions, teaching groups, rooms, and students on approved OD.',
    icon: CalendarClock,
  },
  '/faculty/timetable/weekly': {
    title: 'My Weekly Timetable',
    description: 'View teaching schedules, subject groups, lab batches, and approved student ODs across the week.',
    icon: Calendar,
  },
  '/faculty/notifications': {
    title: 'My OD Notifications',
    description: 'Review automated OD attendance alerts for students enrolled in your teaching sessions.',
    icon: Bell,
  },
  '/faculty/class-summary': {
    title: 'Class Summary & Student Search',
    description: 'Search enrolled students in your teaching groups and review approved OD attendance.',
    icon: Users,
  },
  '/faculty/enrolled-students': {
    title: 'Enrolled Students by Group & Batch',
    description: 'Inspect your assigned theory groups and laboratory batches with attendance-ordered student lists and exports.',
    icon: Users,
  },
  '/faculty/verify': {
    title: 'Verify Digital OD Pass',
    description: 'Scan or enter an OD Pass ID / QR token to verify live institutional authenticity.',
    icon: QrCode,
  },
  '/faculty/events/create': {
    title: 'Create Institutional Event',
    description: 'Create and publish faculty-organized events for student registration and Event OD submission.',
    icon: FilePlus2,
  },
  '/faculty/events': {
    title: 'My Event Management',
    description: 'Manage your created events, participant rosters, and Event OD submissions to AHOD & HOD.',
    icon: Sparkles,
  },
  '/faculty/events/tracking': {
    title: 'Event-Wise OD Approval Tracking',
    description: 'Monitor participant counts across Pending AHOD, Pending HOD, Approved, Rejected, and Revoked stages.',
    icon: ClipboardList,
  },
  '/faculty/certificates': {
    title: 'Event Certificates & Google Drive',
    description: 'Verify submitted student event certificates and configure Google Drive auto-sync.',
    icon: Award,
  },
  '/faculty/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Export subject-wise and period-wise approved OD attendance reports in PDF, Excel, or CSV.',
    icon: FileText,
  },

  // Class Incharge
  '/class-incharge/dashboard': {
    title: 'Class Incharge Workspace',
    description: 'Review Advance OD requests from your assigned class, manage class students, and monitor OD analytics.',
    icon: LayoutDashboard,
  },
  '/class-incharge/pending': {
    title: 'Advance OD Approval Queue',
    description: 'Review, process, and forward pending student OD applications from your assigned class.',
    icon: CheckSquare,
  },
  '/class-incharge/approved': {
    title: 'Approved Class OD Records',
    description: 'Review applications accepted and forwarded by you, including stage withdrawal eligibility.',
    icon: ShieldCheck,
  },
  '/class-incharge/rejected': {
    title: 'Rejected Class OD Records',
    description: 'Inspect rejected OD applications and recorded remarks for your assigned class.',
    icon: XCircle,
  },
  '/class-incharge/revoked': {
    title: 'Revoked Class OD Records',
    description: 'Review withdrawn approvals and revoked OD passes within your class scope.',
    icon: ShieldAlert,
  },
  '/class-incharge/students': {
    title: 'Class Students Directory',
    description: 'View enrolled students in your assigned class ordered in institutional attendance sequence.',
    icon: GraduationCap,
  },
  '/class-incharge/analytics': {
    title: 'Class OD Analytics',
    description: 'Monitor class OD applications, approval trends, and student records.',
    icon: BarChart3,
  },
  '/class-incharge/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Generate class-level OD reports and official exports in PDF, Excel, and CSV.',
    icon: FileText,
  },

  // Mentor
  '/mentor/dashboard': {
    title: 'Mentor Workspace',
    description: 'Review mentee OD requests, track mentee attendance history, and forward eligible applications to AHOD.',
    icon: LayoutDashboard,
  },
  '/mentor/pending': {
    title: 'Pending Mentor OD Approvals',
    description: 'Review CI-forwarded OD applications for your assigned mentees and forward to AHOD.',
    icon: CheckSquare,
  },
  '/mentor/approved': {
    title: 'Approved Mentee OD Records',
    description: 'View mentee applications accepted by you and manage eligible stage withdrawals.',
    icon: ShieldCheck,
  },
  '/mentor/rejected': {
    title: 'Rejected Mentee OD Records',
    description: 'Review rejected OD requests and remarks for your assigned mentees.',
    icon: XCircle,
  },
  '/mentor/revoked': {
    title: 'Revoked Mentee OD Records',
    description: 'Track withdrawn approvals and revoked passes for your assigned mentees.',
    icon: ShieldAlert,
  },
  '/mentor/mentees': {
    title: 'My Mentees',
    description: 'Manage assigned mentees in attendance order and monitor their OD activities.',
    icon: UserCheck,
  },
  '/mentor/history': {
    title: 'Mentee OD History',
    description: 'Inspect complete chronological OD records across all your assigned mentees.',
    icon: ClipboardList,
  },
  '/mentor/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Export mentor–mentee OD dossiers in PDF, Excel, and CSV.',
    icon: FileText,
  },

  // AHOD
  '/ahod/dashboard': {
    title: 'AHOD Department Review Centre',
    description: 'Review individual and event-wise OD requests across Information Technology and forward to HOD.',
    icon: LayoutDashboard,
  },
  '/ahod/pending': {
    title: 'Individual OD Requests — AHOD Review',
    description: 'Review Advance and Retrospective individual OD applications before forwarding to HOD.',
    icon: CheckSquare,
  },
  '/ahod/event-ods': {
    title: 'Event OD Requests — AHOD Bulk Review',
    description: 'Review Event Head-submitted group OD batches and forward eligible participants to HOD.',
    icon: Sparkles,
  },
  '/ahod/approved': {
    title: 'Approved Department OD Records',
    description: 'Review applications forwarded by AHOD and withdraw pending HOD items where eligible.',
    icon: ShieldCheck,
  },
  '/ahod/rejected': {
    title: 'Rejected Department OD Records',
    description: 'Inspect rejected OD applications and department remarks.',
    icon: XCircle,
  },
  '/ahod/revoked': {
    title: 'Revoked Department OD Records',
    description: 'Track withdrawn approvals and revoked OD passes across the department.',
    icon: ShieldAlert,
  },
  '/ahod/students': {
    title: 'IT Department Student Records',
    description: 'Browse and filter Department of Information Technology students in attendance order.',
    icon: GraduationCap,
  },
  '/ahod/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Generate department-level AHOD OD reports and official exports.',
    icon: FileText,
  },

  // HOD
  '/hod/dashboard': {
    title: 'HOD Final Approval & Oversight Centre',
    description: 'Sign and issue digital OD passes, monitor event-wise submissions, and oversee IT department analytics.',
    icon: LayoutDashboard,
  },
  '/hod/pending': {
    title: 'Individual OD Requests — HOD Final Signature',
    description: 'Digitally sign and approve AHOD-forwarded individual OD applications.',
    icon: Award,
  },
  '/hod/event-ods': {
    title: 'Event OD Requests — HOD Bulk Signature',
    description: 'Digitally sign AHOD-approved event participant batches and issue individual QR OD passes.',
    icon: Sparkles,
  },
  '/hod/signature': {
    title: 'HOD Digital Signature Management',
    description: 'Draw or upload your official transparent signature for embedding on digital OD passes and PDFs.',
    icon: PenTool,
  },
  '/hod/approved': {
    title: 'HOD Approved OD Passes',
    description: 'Inspect issued digital OD passes and execute deadline-governed revocations when required.',
    icon: ShieldCheck,
  },
  '/hod/rejected': {
    title: 'Rejected Department OD Records',
    description: 'Review rejected OD requests across the Department of Information Technology.',
    icon: XCircle,
  },
  '/hod/revoked': {
    title: 'Revoked Digital OD Passes',
    description: 'Audit revoked OD passes with timestamps and mandatory revocation reasons.',
    icon: ShieldAlert,
  },
  '/hod/analytics': {
    title: 'Department OD Analytics',
    description: 'Analyze OD trends, event participation, and student distribution across Information Technology.',
    icon: BarChart3,
  },
  '/hod/reports': {
    title: 'Official REC PassProof Reports & Exports',
    description: 'Full 12-report HOD Control Centre with PDF, Excel, and CSV exports.',
    icon: FileText,
  },

  // Event Head
  '/event-head/dashboard': {
    title: 'Event Head Management Workspace',
    description: 'Create and publish events, manage participants, verify retrospective ODs, and track AHOD/HOD approvals.',
    icon: LayoutDashboard,
  },
  '/event-head/retrospective': {
    title: 'Retrospective OD Verification',
    description: 'Verify student attendance for completed events and forward eligible requests to AHOD.',
    icon: CheckSquare,
  },
  '/event-head/create': {
    title: 'Create Institutional Event',
    description: 'Configure event details, schedule, registration settings, poster, and publish for students.',
    icon: FilePlus2,
  },
  '/event-head/events': {
    title: 'My Event Management',
    description: 'Manage events, lifecycle statuses, participant registrations, and OD approval progress.',
    icon: Sparkles,
  },
  '/event-head/tracking': {
    title: 'Event-Wise OD Approval Tracking',
    description: 'Monitor participant counts across Pending AHOD, Pending HOD, Approved, Rejected, and Revoked stages.',
    icon: ClipboardList,
  },
  '/event-head/certificates': {
    title: 'Event Certificates & Google Drive',
    description: 'Verify submitted student event certificates and configure Google Drive auto-sync.',
    icon: Award,
  },
  '/event-head/approved': {
    title: 'Approved Event OD Records',
    description: 'Review approved event participant OD records and digital passes.',
    icon: ShieldCheck,
  },
  '/event-head/rejected': {
    title: 'Rejected Event OD Records',
    description: 'Inspect rejected event OD records and authority remarks.',
    icon: XCircle,
  },
  '/event-head/revoked': {
    title: 'Revoked Event OD Records',
    description: 'View withdrawn submissions and revoked event OD passes.',
    icon: ShieldAlert,
  },

  // Common
  '/profile': {
    title: 'My Institutional Profile',
    description: 'View your institutional details, assigned academic authorities, and security settings.',
    icon: User,
  },
  '/notifications': {
    title: 'Notification Centre',
    description: 'Real-time updates on OD approvals, event submissions, digital passes, and support replies.',
    icon: Bell,
  },
  '/support': {
    title: 'Help & Support Centre',
    description: 'Raise queries, report issues with optional proof, and track Admin resolution.',
    icon: LifeBuoy,
  },
};

export function resolveRouteHeaderMeta(
  pathname: string,
  activeRole: AppRole,
  fallbackTitle: string,
): RouteHeaderMeta {
  const roleName = ROLE_LABELS[activeRole] ?? activeRole;
  const exact = EXACT_ROUTE_HEADERS[pathname];
  if (exact) {
    return {
      ...exact,
      roleLabel: `${roleName} • Information Technology`,
    };
  }

  if (pathname.startsWith('/event-head/events/') && pathname.endsWith('/edit')) {
    return {
      title: 'Edit Institutional Event',
      description: 'Update event details, schedule, registration settings, and optional event poster.',
      roleLabel: `${roleName} • Edit Event`,
      icon: FilePlus2,
    };
  }

  if (pathname.startsWith('/event-head/events/')) {
    return {
      title: 'Event Details & Participant Management',
      description: 'Manage registered and assigned participants, detect conflicts, and submit group OD to AHOD.',
      roleLabel: `${roleName} • Event Roster`,
      icon: Users,
    };
  }

  if (pathname.startsWith('/mentor/mentees/')) {
    return {
      title: 'Individual Mentee OD History',
      description: 'Inspect complete OD applications, approval stages, and pass statuses for this mentee.',
      roleLabel: `${roleName} • Mentee Dossier`,
      icon: UserCheck,
    };
  }

  return {
    title: fallbackTitle,
    description: `Department of Information Technology — ${roleName} workspace.`,
    roleLabel: `${roleName} • Information Technology`,
    icon: LayoutDashboard,
  };
}

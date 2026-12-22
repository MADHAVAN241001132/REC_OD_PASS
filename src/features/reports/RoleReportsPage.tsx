import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  GraduationCap,
  Layers,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  StatCard,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  applyOdFilters,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { fetchOdApplications } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import {
  exportUnifiedReportExcel,
  exportUnifiedReportPdf,
  type RoleReportHeaderContext,
  type UnifiedExportColumn,
} from '@/utils/exportEngine';
import { ROLE_LABELS } from '@/lib/constants';
import { extractErrorMessage, getISTParts } from '@/lib/utils';
import type { AppRole, OdApplication, OdStatus } from '@/types/domain';

type PeriodPreset = 'daily' | 'weekly' | 'monthly' | 'semester' | 'yearly' | 'custom' | 'all';

interface ReportTemplate {
  key: string;
  category: 'Applications & Passes' | 'Academic & Cohort Reports' | 'Outcomes & Audit Reports';
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  filterFn: (od: OdApplication) => boolean;
}

function getTemplatesForRole(role: AppRole): ReportTemplate[] {
  if (role === 'student') {
    return [
      { key: 'all', category: 'Applications & Passes', title: 'Personal OD History', description: 'Complete record of your OD applications.', icon: FolderKanban, filterFn: () => true },
      { key: 'approved', category: 'Applications & Passes', title: 'Approved OD Passes', description: 'HOD-approved digital OD passes.', icon: CheckCircle2, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'pending', category: 'Outcomes & Audit Reports', title: 'Pending Applications', description: 'Applications currently in review.', icon: Clock, filterFn: (o) => o.status.startsWith('pending_') || o.status === 'department_approved' },
      { key: 'rej_rev', category: 'Outcomes & Audit Reports', title: 'Rejected / Revoked History', description: 'Applications rejected or passes revoked.', icon: XCircle, filterFn: (o) => o.status === 'rejected' || o.status === 'revoked' },
    ];
  }
  if (role === 'faculty') {
    return [
      { key: 'all', category: 'Applications & Passes', title: 'Subject-Wise OD Attendance', description: 'Students on approved OD overlapping your teaching sessions.', icon: GraduationCap, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'daily', category: 'Academic & Cohort Reports', title: 'Daily OD Attendance', description: 'Active approved ODs for the selected reporting date.', icon: CalendarCheck, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'event', category: 'Academic & Cohort Reports', title: 'Event OD Participants', description: 'Event-based approved ODs affecting your classes.', icon: Award, filterFn: (o) => o.status === 'hod_approved' && o.od_type === 'event' },
    ];
  }
  if (role === 'class_incharge') {
    return [
      { key: 'all', category: 'Applications & Passes', title: 'Complete Class OD Report', description: 'All OD applications submitted by your assigned class.', icon: Users, filterFn: () => true },
      { key: 'forwarded', category: 'Applications & Passes', title: 'Accepted & Forwarded to Mentor', description: 'Applications accepted and forwarded by Class Incharge.', icon: CheckCircle2, filterFn: (o) => Boolean(o.class_incharge_approved_at) },
      { key: 'approved', category: 'Academic & Cohort Reports', title: 'HOD Approved Class Passes', description: 'Final digitally signed OD passes for your class.', icon: ShieldCheck, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'rej_rev', category: 'Outcomes & Audit Reports', title: 'Pending / Rejected / Revoked', description: 'Exceptions and pending reviews in your class.', icon: ShieldAlert, filterFn: (o) => o.status !== 'hod_approved' },
    ];
  }
  if (role === 'mentor') {
    return [
      { key: 'all', category: 'Applications & Passes', title: 'Mentor–Mentee OD Report', description: 'Complete OD history for all assigned mentees.', icon: Users, filterFn: () => true },
      { key: 'forwarded', category: 'Applications & Passes', title: 'Accepted & Forwarded to AHOD', description: 'Applications accepted and forwarded by Mentor.', icon: CheckCircle2, filterFn: (o) => Boolean(o.mentor_approved_at) },
      { key: 'approved', category: 'Academic & Cohort Reports', title: 'Approved Mentee Passes', description: 'Final HOD-approved passes for your mentees.', icon: ShieldCheck, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'rej_rev', category: 'Outcomes & Audit Reports', title: 'Rejected & Revoked Mentee ODs', description: 'Rejected applications and revoked passes.', icon: XCircle, filterFn: (o) => o.status === 'rejected' || o.status === 'revoked' },
    ];
  }
  if (role === 'ahod') {
    return [
      { key: 'all', category: 'Applications & Passes', title: 'Department OD Summary', description: 'All authorized department OD applications.', icon: Building2, filterFn: () => true },
      { key: 'forwarded', category: 'Applications & Passes', title: 'Accepted & Forwarded to HOD', description: 'Applications forwarded to HOD for digital signature.', icon: CheckCircle2, filterFn: (o) => Boolean(o.ahod_approved_at) },
      { key: 'approved', category: 'Academic & Cohort Reports', title: 'Approved Department Passes', description: 'Issued digital OD passes in your department.', icon: ShieldCheck, filterFn: (o) => o.status === 'hod_approved' },
      { key: 'event', category: 'Academic & Cohort Reports', title: 'Event-Wise Department Report', description: 'Event OD participation across your department.', icon: Award, filterFn: (o) => o.od_type === 'event' },
    ];
  }
  // HOD & Admin: Full 12-report Control Centre
  return [
    { key: 'all', category: 'Applications & Passes', title: 'Complete OD Applications Dossier', description: 'Full authorized register of all individual and event OD applications.', icon: FolderKanban, filterFn: () => true },
    { key: 'approved', category: 'Applications & Passes', title: 'HOD Approved Passes Register', description: 'Issued digital OD passes with pass IDs and final approval status.', icon: ShieldCheck, filterFn: (o) => o.status === 'hod_approved' },
    { key: 'individual_student', category: 'Applications & Passes', title: 'Individual Student OD Report', description: 'Student-level OD dossier filtered by register number or name.', icon: UserCheck, filterFn: () => true },
    { key: 'class_wise', category: 'Academic & Cohort Reports', title: 'Class-Wise OD Report', description: 'Class and section breakdown across department cohorts.', icon: Users, filterFn: () => true },
    { key: 'year_wise', category: 'Academic & Cohort Reports', title: 'Year-Wise OD Report', description: 'Year of study breakdown (I–IV Year) across academic terms.', icon: GraduationCap, filterFn: () => true },
    { key: 'semester_wise', category: 'Academic & Cohort Reports', title: 'Semester-Wise OD Report', description: 'Odd & Even semester OD activity and attendance impact.', icon: Layers, filterFn: () => true },
    { key: 'event_wise', category: 'Academic & Cohort Reports', title: 'Event-Wise OD Report', description: 'Event-based and club-sponsored OD participation register.', icon: Award, filterFn: (o) => o.od_type === 'event' },
    { key: 'date_attendance', category: 'Academic & Cohort Reports', title: 'Date-Wise OD Attendance Report', description: 'Active HOD-approved OD attendance across selected dates.', icon: CalendarCheck, filterFn: (o) => o.status === 'hod_approved' },
    { key: 'mentor_wise', category: 'Academic & Cohort Reports', title: 'Mentor-Wise OD Report', description: 'OD applications routed and reviewed by assigned faculty mentors.', icon: UserCheck, filterFn: (o) => Boolean(o.mentor_approved_at || o.status === 'pending_mentor') },
    { key: 'ci_wise', category: 'Academic & Cohort Reports', title: 'Class Incharge-Wise OD Report', description: 'OD applications reviewed and forwarded by Class Incharges.', icon: Building2, filterFn: (o) => Boolean(o.class_incharge_approved_at || o.status === 'pending_class_incharge') },
    { key: 'dept_summary', category: 'Outcomes & Audit Reports', title: 'Department OD Summary', description: 'Consolidated departmental statistics and status overview.', icon: FileSpreadsheet, filterFn: () => true },
    { key: 'rejected', category: 'Outcomes & Audit Reports', title: 'Rejected OD Report', description: 'Applications rejected at CI, Mentor, Event Head, AHOD, or HOD.', icon: XCircle, filterFn: (o) => o.status === 'rejected' },
    { key: 'revoked', category: 'Outcomes & Audit Reports', title: 'Revoked Passes Report', description: 'Revoked OD passes with revocation authority and audit reasons.', icon: ShieldAlert, filterFn: (o) => o.status === 'revoked' || Boolean(o.pass?.is_revoked) },
  ];
}

const REPORT_EXPORT_COLUMNS: UnifiedExportColumn[] = [
  { key: 'sno', header: 'S.No', width: 8 },
  { key: 'roll_no', header: 'Register No', isTextId: true, width: 18 },
  { key: 'student_name', header: 'Student Name', width: 24 },
  { key: 'department', header: 'Department', width: 20 },
  { key: 'class_name', header: 'Class / Sec', width: 16 },
  { key: 'od_type', header: 'OD Type', width: 12 },
  { key: 'category', header: 'Category', width: 14 },
  { key: 'activity', header: 'Event / Purpose', width: 30 },
  { key: 'dates', header: 'Dates', width: 22 },
  { key: 'window', header: 'Timing', width: 18 },
  { key: 'status', header: 'Status', width: 18 },
  { key: 'pass_id', header: 'Pass ID', isTextId: true, width: 20 },
];

export function RoleReportsPage({
  role,
  basePath,
}: {
  role: AppRole;
  basePath: string;
}) {
  const { user } = useAuth();
  const { dateStr: todayIST } = getISTParts();
  const [period, setPeriod] = useState<PeriodPreset>('all');
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [previewOpen, setPreviewOpen] = useState(false);

  const roleAssignment = user?.roles.find((r) => r.role === role);
  const lockedDeptName =
    ['class_incharge', 'mentor', 'ahod', 'hod'].includes(role)
      ? roleAssignment?.department_name ?? undefined
      : undefined;

  const dateBounds = useMemo(() => {
    if (period === 'daily') return { from: todayIST, to: todayIST };
    if (period === 'weekly') {
      const d = new Date(`${todayIST}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 7);
      return { from: d.toISOString().slice(0, 10), to: todayIST };
    }
    if (period === 'monthly') {
      return { from: `${todayIST.slice(0, 7)}-01`, to: todayIST };
    }
    if (period === 'semester') {
      return { from: '2026-07-01', to: '2026-12-31' };
    }
    if (period === 'yearly') {
      return { from: '2026-06-01', to: '2027-05-31' };
    }
    if (period === 'custom') {
      return { from: filters.fromDate || undefined, to: filters.toDate || undefined };
    }
    return { from: undefined, to: undefined };
  }, [period, todayIST, filters.fromDate, filters.toDate]);

  // Dynamic role-specific header metadata from Supabase
  const metaQuery = useQuery({
    queryKey: ['report-role-meta', role, user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      if (role === 'student') {
        const { data } = await supabase
          .from('students')
          .select('roll_no, year_of_study, section, departments(name), classes(display_name), academic_years(label), semesters(label)')
          .eq('user_id', user!.id)
          .maybeSingle();
        return { kind: 'student' as const, data };
      }
      const { data: fac } = await supabase
        .from('faculty')
        .select('staff_id, designation, departments(name)')
        .eq('user_id', user!.id)
        .maybeSingle();

      if (role === 'class_incharge') {
        const { data: ciAssign } = await supabase
          .from('class_admin_assignments')
          .select('classes(id, display_name, year_of_study, section, departments(name))')
          .eq('user_id', user!.id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        const cls = (ciAssign?.classes as unknown) as { id?: string; display_name?: string; year_of_study?: number; section?: string; departments?: { name?: string } } | null;
        let strength: number | undefined;
        if (cls?.id) {
          const { count } = await supabase
            .from('students')
            .select('id', { count: 'exact', head: true })
            .eq('class_id', cls.id);
          strength = count ?? undefined;
        }
        return { kind: 'ci' as const, fac, cls, strength };
      }
      if (role === 'mentor') {
        const [{ data: groups }, { count: menteeCount }] = await Promise.all([
          supabase.from('mentor_groups').select('group_name').eq('mentor_user_id', user!.id).eq('is_active', true),
          supabase.from('mentor_assignments').select('id', { count: 'exact', head: true }).eq('mentor_user_id', user!.id).eq('is_active', true),
        ]);
        return {
          kind: 'mentor' as const,
          fac,
          mentorGroup: (groups ?? []).map((g) => g.group_name).join(', ') || undefined,
          menteeCount: menteeCount ?? undefined,
        };
      }
      return { kind: 'staff' as const, fac };
    },
  });

  const reportQuery = useQuery({
    queryKey: ['role-reports', role, user?.id, dateBounds.from, dateBounds.to],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_role_scoped_report_records', {
        p_role: role,
        p_from_date: dateBounds.from ?? null,
        p_to_date: dateBounds.to ?? null,
      });
      if (!rpcErr && Array.isArray(rpcData)) {
        return rpcData.map((r: Record<string, unknown>) => ({
          id: String(r.od_id),
          student_id: String(r.student_id),
          roll_no: (r.roll_no as string) ?? '',
          student_name: (r.student_name as string) ?? '',
          department_id: String(r.department_id ?? ''),
          department_name: (r.department_name as string) ?? '',
          class_id: String(r.class_id ?? ''),
          class_name: (r.class_name as string) ?? '',
          year_of_study: Number(r.year_of_study ?? 0),
          academic_year_id: '',
          semester_id: '',
          od_type: (r.od_type as OdApplication['od_type']) ?? 'individual',
          application_category: (r.application_category as OdApplication['application_category']) ?? 'advance',
          event_id: null,
          event_or_activity_name: String(r.event_or_activity_name ?? ''),
          event_category: (r.event_category as string) ?? '',
          organizer: '',
          venue: '',
          reason: '',
          start_date: String(r.start_date ?? ''),
          end_date: String(r.end_date ?? ''),
          start_time: String(r.start_time ?? ''),
          end_time: String(r.end_time ?? ''),
          status: (r.status as OdStatus) ?? 'pending_class_incharge',
          current_revision: 1,
          reapply_count: 0,
          parent_od_record_id: null,
          root_od_record_id: null,
          department_head_id: null,
          department_approved_at: null,
          hod_id: null,
          hod_approved_at: null,
          hod_letter_path: null,
          rejection_reason: null,
          rejected_role: null,
          rejected_at: null,
          created_at: String(r.created_at ?? ''),
          pass: r.pass_id
            ? {
                id: String(r.od_id),
                pass_id: String(r.pass_id),
                verification_token: '',
                od_record_id: String(r.od_id),
                student_id: String(r.student_id),
                od_type: (r.od_type as OdApplication['od_type']) ?? 'individual',
                application_category: (r.application_category as OdApplication['application_category']) ?? 'advance',
                event_or_activity_name: String(r.event_or_activity_name ?? ''),
                reason: '',
                start_date: String(r.start_date ?? ''),
                end_date: String(r.end_date ?? ''),
                start_time: String(r.start_time ?? ''),
                end_time: String(r.end_time ?? ''),
                approved_at: String(r.created_at ?? ''),
                is_revoked: Boolean(r.is_revoked),
                revoked_at: null,
              }
            : null,
        })) as OdApplication[];
      }
      return fetchOdApplications();
    },
  });

  const templates = useMemo(() => getTemplatesForRole(role), [role]);
  const activeTemplate = templates.find((t) => t.key === selectedTemplate) ?? templates[0]!;

  // Base filtered by reporting period + global search/filters (used to compute live count per report card)
  const periodAndFilterRows = useMemo(() => {
    const base = (reportQuery.data ?? []).filter((r) => {
      if (dateBounds.from && r.end_date < dateBounds.from) return false;
      if (dateBounds.to && r.start_date > dateBounds.to) return false;
      return true;
    });
    return applyOdFilters(base, filters);
  }, [reportQuery.data, dateBounds, filters]);

  const rows = useMemo(
    () => periodAndFilterRows.filter((r) => activeTemplate.filterFn(r)),
    [periodAndFilterRows, activeTemplate],
  );

  // Global live statistics across the filtered scope
  const stats = useMemo(() => {
    const total = periodAndFilterRows.length;
    const approved = periodAndFilterRows.filter((r) => r.status === 'hod_approved').length;
    const pending = periodAndFilterRows.filter(
      (r) => r.status.startsWith('pending_') || r.status === 'department_approved',
    ).length;
    const rejected = periodAndFilterRows.filter((r) => r.status === 'rejected').length;
    const revoked = periodAndFilterRows.filter((r) => r.status === 'revoked' || r.pass?.is_revoked).length;
    return { total, approved, pending, rejected, revoked };
  }, [periodAndFilterRows]);

  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIds[r.id]),
    [rows, selectedIds],
  );

  const buildHeaderContext = (tpl: ReportTemplate, targetCount: number): RoleReportHeaderContext => {
    const m = metaQuery.data;
    const appliedParts: string[] = [];
    if (filters.search) appliedParts.push(`Search="${filters.search}"`);
    if (filters.yearOfStudy) appliedParts.push(`Year ${filters.yearOfStudy}`);
    if (filters.semesterNumber) appliedParts.push(`Sem ${filters.semesterNumber}`);
    else if (filters.semesterType) appliedParts.push(`${filters.semesterType.toUpperCase()} Sem`);
    if (filters.section) appliedParts.push(`Sec ${filters.section}`);
    if (filters.odType) appliedParts.push(`Type=${filters.odType}`);
    if (filters.statuses.length) appliedParts.push(`Status=${filters.statuses.join(',')}`);

    const baseCtx: RoleReportHeaderContext = {
      role,
      generatedBy: user?.full_name || ROLE_LABELS[role],
      department: lockedDeptName || filters.department || 'Information Technology',
      academicYear: filters.academicYear || '2026–2027',
      reportingPeriod:
        period === 'custom' && (dateBounds.from || dateBounds.to)
          ? `${dateBounds.from || 'Start'} to ${dateBounds.to || 'Present'}`
          : period.toUpperCase(),
      appliedFilters: appliedParts.join(' | ') || 'All Authorized Records',
      totalRecords: targetCount,
      summaryMetrics: [
        { label: 'Total OD', value: stats.total },
        { label: 'Approved', value: stats.approved },
        { label: 'Pending', value: stats.pending },
        { label: 'Rejected', value: stats.rejected },
        { label: 'Revoked', value: stats.revoked },
      ],
    };

    if (m?.kind === 'student' && m.data) {
      const stu = m.data as unknown as {
        roll_no?: string;
        year_of_study?: number;
        section?: string;
        departments?: { name?: string };
        academic_years?: { label?: string };
        semesters?: { label?: string };
      };
      baseCtx.staffOrRollId = stu.roll_no;
      baseCtx.department = stu.departments?.name || baseCtx.department;
      baseCtx.academicYear = stu.academic_years?.label || baseCtx.academicYear;
      baseCtx.year = stu.year_of_study ? `Year ${stu.year_of_study}` : undefined;
      baseCtx.semester = stu.semesters?.label;
      baseCtx.section = stu.section;
    } else if (m?.kind === 'ci') {
      baseCtx.staffOrRollId = m.fac?.staff_id;
      baseCtx.className = m.cls?.display_name;
      baseCtx.year = m.cls?.year_of_study ? `Year ${m.cls.year_of_study}` : undefined;
      baseCtx.section = m.cls?.section;
      baseCtx.studentStrength = m.strength;
      baseCtx.department = m.cls?.departments?.name || (m.fac?.departments as { name?: string } | null)?.name || baseCtx.department;
    } else if (m?.kind === 'mentor') {
      baseCtx.staffOrRollId = m.fac?.staff_id;
      baseCtx.mentorGroup = m.mentorGroup;
      baseCtx.menteeCount = m.menteeCount;
      baseCtx.department = (m.fac?.departments as { name?: string } | null)?.name || baseCtx.department;
    } else if (m?.kind === 'staff') {
      baseCtx.staffOrRollId = m.fac?.staff_id;
      baseCtx.department = (m.fac?.departments as { name?: string } | null)?.name || baseCtx.department;
      if (filters.yearOfStudy) baseCtx.year = `Year ${filters.yearOfStudy}`;
      if (filters.semesterNumber) baseCtx.semester = `Sem ${filters.semesterNumber}`;
      if (filters.section) baseCtx.section = `Sec ${filters.section}`;
    }
    return { ...baseCtx, ...(tpl.key === 'event_wise' ? { eventName: filters.search || 'Event OD' } : {}) };
  };

  const toExportRows = (list: OdApplication[]) =>
    list.map((r, idx) => ({
      sno: idx + 1,
      roll_no: r.roll_no || '-',
      student_name: r.student_name || '-',
      department: r.department_name || '-',
      class_name: r.class_name || '-',
      od_type: r.od_type,
      category: r.application_category,
      activity: r.event_or_activity_name,
      dates: r.start_date === r.end_date ? r.start_date : `${r.start_date} to ${r.end_date}`,
      window: `${r.start_time} - ${r.end_time}`,
      status: r.status.replace(/_/g, ' '),
      pass_id: r.pass?.pass_id || '-',
    }));

  const runExport = async (
    tpl: ReportTemplate,
    format: 'pdf' | 'excel' | 'csv',
    explicitRows?: OdApplication[],
  ) => {
    const targetList =
      explicitRows ?? periodAndFilterRows.filter((r) => tpl.filterFn(r));
    const slug = `${role}_${tpl.key}_${period}`;
    const exportRows = toExportRows(targetList);

    if (format === 'csv') {
      exportRecordsToCsv(`${slug}.csv`, exportRows);
      return;
    }
    const ctx = buildHeaderContext(tpl, targetList.length);
    if (format === 'excel') {
      await exportUnifiedReportExcel({
        reportTitle: tpl.title,
        sheetName: tpl.title,
        filename: `${slug}.xlsx`,
        context: ctx,
        columns: REPORT_EXPORT_COLUMNS,
        rows: exportRows,
      });
      return;
    }
    await exportUnifiedReportPdf({
      reportTitle: tpl.title,
      filename: `${slug}.pdf`,
      context: ctx,
      columns: REPORT_EXPORT_COLUMNS,
      rows: exportRows,
    });
  };

  const exportTargetRows = selectedRows.length > 0 ? selectedRows : rows;
  const flatRows = useMemo(() => toExportRows(exportTargetRows), [exportTargetRows]);

  const categories: Array<ReportTemplate['category']> = [
    'Applications & Passes',
    'Academic & Cohort Reports',
    'Outcomes & Audit Reports',
  ];

  return (
    <AppShell
      title="Reports & Official Exports"
      hideAutoHeader
      breadcrumbs={[
        { label: role.replace(/_/g, ' ').toUpperCase(), to: `${basePath}/dashboard` },
        { label: 'Reports & Exports' },
      ]}
    >
      <div className="space-y-5">
        {/* Purple-and-Gold Header Banner */}
        <div className="rounded-2xl bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0059] p-5 text-white shadow-rec-card border border-[#E9B949]/40">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-[#F9D67A]">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{ROLE_LABELS[role]} Reports Control Centre</span>
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight">
                Official REC PassProof Reports &amp; Exports
              </h2>
              <p className="text-xs text-white/80">
                {lockedDeptName
                  ? `Authorized Scope: ${lockedDeptName} • All exports enforce role-based access & live database filters.`
                  : 'Generate official A4 PDFs, formatted Excel workbooks, and CSV registers from live Supabase data.'}
              </p>
            </div>
            <div className="text-right text-xs">
              <span className="block text-[#F9D67A] font-bold">Active Scope</span>
              <span className="font-semibold">
                {stats.total} Matching Application(s)
              </span>
            </div>
          </div>
        </div>

        {/* Dynamic Statistics Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatCard label="Total OD" value={stats.total} icon={Layers} />
          <StatCard label="Approved" value={stats.approved} icon={CheckCircle2} accentTone="green" />
          <StatCard label="Pending" value={stats.pending} icon={Clock} accentTone="gold" />
          <StatCard label="Rejected" value={stats.rejected} icon={XCircle} accentTone="red" />
          <StatCard label="Revoked" value={stats.revoked} icon={ShieldAlert} accentTone="red" />
        </div>

        {/* Reporting Period Presets */}
        <div className="rounded-2xl border border-[#E7B4FF]/70 bg-surface-white p-4 shadow-rec-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-primary">
              <Calendar className="h-4 w-4 text-[#B78103]" />
              Reporting Period
            </div>
            {lockedDeptName && (
              <Badge variant="muted">{lockedDeptName} (Authorized Scope)</Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['daily', 'Daily'],
                ['weekly', 'Weekly'],
                ['monthly', 'Monthly'],
                ['semester', 'Semester-wise'],
                ['yearly', 'Yearly'],
                ['custom', 'Custom Range'],
                ['all', 'All Records'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPeriod(k)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold transition-all ${
                  period === k
                    ? 'bg-gradient-to-r from-[#681B91] to-[#4C0070] text-white shadow-sm'
                    : 'bg-surface-container-low text-text-muted hover:bg-[#F3E8FA] hover:text-[#681B91]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Global Search & Filters */}
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={rows.length}
          showDepartment={role === 'admin'}
          lockedDepartmentName={lockedDeptName}
          showStatus
          showAcademicFilters={role !== 'student'}
        />

        {/* Categorized 3-Column Report Cards Grid */}
        {categories.map((cat) => {
          const catTemplates = templates.filter((t) => t.category === cat);
          if (catTemplates.length === 0) return null;
          return (
            <section key={cat} className="space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-primary flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#B78103]" />
                {cat}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {catTemplates.map((tpl) => {
                  const Icon = tpl.icon;
                  const active = activeTemplate.key === tpl.key;
                  const tplCount = periodAndFilterRows.filter((r) => tpl.filterFn(r)).length;
                  return (
                    <div
                      key={tpl.key}
                      onClick={() => {
                        setSelectedTemplate(tpl.key);
                        setSelectedIds({});
                      }}
                      className={`cursor-pointer rounded-xl border p-4 transition-all flex flex-col justify-between gap-3 ${
                        active
                          ? 'border-[#681B91] bg-[#FBF7FE] ring-2 ring-[#681B91]/20 shadow-rec-card'
                          : 'border-border-subtle bg-surface-white hover:border-[#E7B4FF]'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F3E8FA] text-[#681B91]">
                              <Icon className="h-4 w-4" />
                            </div>
                            <span className="text-sm font-extrabold text-primary leading-tight">
                              {tpl.title}
                            </span>
                          </div>
                          <Badge variant={tplCount > 0 ? 'gold' : 'muted'}>{tplCount}</Badge>
                        </div>
                        <p className="text-xs text-text-muted">{tpl.description}</p>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-surface-container"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => {
                            setSelectedTemplate(tpl.key);
                            setPreviewOpen(true);
                          }}
                        >
                          <Eye className="h-3 w-3" />
                          Preview
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => void runExport(tpl, 'pdf')}
                        >
                          <FileText className="h-3 w-3 text-[#681B91]" />
                          PDF
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => void runExport(tpl, 'excel')}
                        >
                          <FileSpreadsheet className="h-3 w-3 text-[#1E7E34]" />
                          Excel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => void runExport(tpl, 'csv')}
                        >
                          CSV
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}

        {/* Selected Template Export Bar */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <span className="font-extrabold text-primary">{activeTemplate.title}</span>
            <span className="ml-2 text-text-muted">
              ({exportTargetRows.length} {selectedRows.length > 0 ? 'selected' : 'filtered'} record(s))
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPreviewOpen(true)}
            >
              <Eye className="mr-1.5 h-4 w-4" />
              Preview Export
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void runExport(activeTemplate, 'csv', exportTargetRows)}
            >
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void runExport(activeTemplate, 'excel', exportTargetRows)}
            >
              <FileSpreadsheet className="mr-1.5 h-4 w-4 text-[#1E7E34]" />
              Excel (.xlsx)
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void runExport(activeTemplate, 'pdf', exportTargetRows)}
            >
              <Download className="mr-1.5 h-4 w-4" />
              Official PDF
            </Button>
          </div>
        </div>

        {/* Selectable Table */}
        {reportQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : reportQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(reportQuery.error)}
            onRetry={() => reportQuery.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyStateCard
            title="No matching report records"
            description="All report options remain available above. Adjust the reporting period or filters to view matching records."
          />
        ) : (
          <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-card overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FBF7FE] border-b border-border-subtle text-primary">
                <tr>
                  <th className="p-3">
                    <input
                      type="checkbox"
                      aria-label="Select all rows"
                      checked={rows.length > 0 && rows.every((r) => selectedIds[r.id])}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const next: Record<string, boolean> = {};
                        if (checked) {
                          for (const r of rows) next[r.id] = true;
                        }
                        setSelectedIds(next);
                      }}
                      className="h-4 w-4 accent-[#681B91]"
                    />
                  </th>
                  <th className="p-3 font-bold">Reg No</th>
                  <th className="p-3 font-bold">Student</th>
                  <th className="p-3 font-bold">Class</th>
                  <th className="p-3 font-bold">Activity / Event</th>
                  <th className="p-3 font-bold">Dates</th>
                  <th className="p-3 font-bold">Status</th>
                  <th className="p-3 font-bold">Pass ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {rows.slice(0, 100).map((r) => (
                  <tr key={r.id} className="hover:bg-surface-container-low/60">
                    <td className="p-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.roll_no}`}
                        checked={Boolean(selectedIds[r.id])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [r.id]: e.target.checked }))
                        }
                        className="h-4 w-4 accent-[#681B91]"
                      />
                    </td>
                    <td className="p-3 font-mono font-semibold text-primary-container">{r.roll_no || '-'}</td>
                    <td className="p-3 font-semibold text-text-primary">{r.student_name || '-'}</td>
                    <td className="p-3 text-text-muted">{r.class_name || '-'}</td>
                    <td className="p-3">{r.event_or_activity_name}</td>
                    <td className="p-3 whitespace-nowrap">
                      {r.start_date} – {r.end_date}
                    </td>
                    <td className="p-3">
                      <Badge variant={r.status === 'hod_approved' ? 'approved' : r.status === 'rejected' || r.status === 'revoked' ? 'rejected' : 'pending'}>
                        {r.status.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="p-3 font-mono">{r.pass?.pass_id || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Export Preview Modal */}
        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent className="max-w-4xl">
            <DialogHeader>
              <DialogTitle>{activeTemplate.title} — Export Preview</DialogTitle>
              <DialogDescription>
                Generated by {user?.full_name} • {exportTargetRows.length} record(s) • Period: {period}
              </DialogDescription>
            </DialogHeader>
            {flatRows.length === 0 ? (
              <p className="text-xs text-text-muted py-6 text-center">
                No matching records for this report template and filter combination.
              </p>
            ) : (
              <div className="max-h-96 overflow-auto rounded-lg border border-border-subtle">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#4C0070] text-white sticky top-0">
                    <tr>
                      <th className="p-2">S.No</th>
                      <th className="p-2">Reg No</th>
                      <th className="p-2">Student</th>
                      <th className="p-2">Activity</th>
                      <th className="p-2">Dates</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Pass ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container">
                    {flatRows.slice(0, 50).map((row) => (
                      <tr key={row.sno}>
                        <td className="p-2">{row.sno}</td>
                        <td className="p-2 font-mono">{row.roll_no}</td>
                        <td className="p-2">{row.student_name}</td>
                        <td className="p-2">{row.activity}</td>
                        <td className="p-2">{row.dates}</td>
                        <td className="p-2">{row.status}</td>
                        <td className="p-2 font-mono">{row.pass_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

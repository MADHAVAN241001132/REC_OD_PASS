import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  ShieldCheck,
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
  ResponsiveCardGrid,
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
import { exportRecordsToCsv, exportRecordsToExcel } from '@/utils/spreadsheet';
import { generateOdReportPdf } from '@/utils/pdfPass';
import { extractErrorMessage, getISTParts } from '@/lib/utils';
import type { AppRole, OdApplication, OdStatus } from '@/types/domain';

type PeriodPreset = 'daily' | 'weekly' | 'monthly' | 'semester' | 'yearly' | 'custom' | 'all';

interface ReportTemplate {
  key: string;
  title: string;
  description: string;
  filterFn: (od: OdApplication) => boolean;
}

function getTemplatesForRole(role: AppRole): ReportTemplate[] {
  if (role === 'student') {
    return [
      { key: 'all', title: 'Personal OD History', description: 'Complete record of your OD applications.', filterFn: () => true },
      { key: 'approved', title: 'Approved OD Passes', description: 'HOD-approved digital OD passes.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'pending', title: 'Pending Applications', description: 'Applications currently in review.', filterFn: (o) => o.status.startsWith('pending_') || o.status === 'department_approved' },
      { key: 'rej_rev', title: 'Rejected / Revoked History', description: 'Applications rejected or passes revoked.', filterFn: (o) => o.status === 'rejected' || o.status === 'revoked' },
    ];
  }
  if (role === 'faculty') {
    return [
      { key: 'all', title: 'Subject-Wise OD Attendance', description: 'Students on approved OD overlapping your teaching sessions.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'daily', title: 'Daily OD Attendance', description: 'Active approved ODs for the selected date.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'event', title: 'Event OD Participants', description: 'Event-based approved ODs affecting your classes.', filterFn: (o) => o.status === 'hod_approved' && o.od_type === 'event' },
    ];
  }
  if (role === 'class_incharge') {
    return [
      { key: 'all', title: 'Complete Class OD Report', description: 'All OD applications submitted by your assigned class.', filterFn: () => true },
      { key: 'forwarded', title: 'Accepted & Forwarded to Mentor', description: 'Applications accepted and forwarded by Class Incharge.', filterFn: (o) => Boolean(o.class_incharge_approved_at) },
      { key: 'approved', title: 'HOD Approved Class Passes', description: 'Final digitally signed OD passes for your class.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'rej_rev', title: 'Pending / Rejected / Revoked', description: 'Exceptions and pending reviews in your class.', filterFn: (o) => o.status !== 'hod_approved' },
    ];
  }
  if (role === 'mentor') {
    return [
      { key: 'all', title: 'Mentor–Mentee OD Report', description: 'Complete OD history for all assigned mentees.', filterFn: () => true },
      { key: 'forwarded', title: 'Accepted & Forwarded to AHOD', description: 'Applications accepted and forwarded by Mentor.', filterFn: (o) => Boolean(o.mentor_approved_at) },
      { key: 'approved', title: 'Approved Mentee Passes', description: 'Final HOD-approved passes for your mentees.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'rej_rev', title: 'Rejected & Revoked Mentee ODs', description: 'Rejected applications and revoked passes.', filterFn: (o) => o.status === 'rejected' || o.status === 'revoked' },
    ];
  }
  if (role === 'ahod') {
    return [
      { key: 'all', title: 'Department OD Summary', description: 'All authorized department OD applications.', filterFn: () => true },
      { key: 'forwarded', title: 'Accepted & Forwarded to HOD', description: 'Applications forwarded to HOD for digital signature.', filterFn: (o) => Boolean(o.ahod_approved_at) },
      { key: 'approved', title: 'Approved Department Passes', description: 'Issued digital OD passes in your department.', filterFn: (o) => o.status === 'hod_approved' },
      { key: 'event', title: 'Event-Wise Department Report', description: 'Event OD participation across your department.', filterFn: (o) => o.od_type === 'event' },
    ];
  }
  return [
    { key: 'all', title: 'Complete OD Applications Dossier', description: 'All authorized OD records.', filterFn: () => true },
    { key: 'approved', title: 'HOD Approved Passes Register', description: 'Issued digital OD passes.', filterFn: (o) => o.status === 'hod_approved' },
    { key: 'rejected', title: 'Rejected OD Report', description: 'Applications rejected at any stage.', filterFn: (o) => o.status === 'rejected' },
    { key: 'revoked', title: 'Revoked Passes Report', description: 'Revoked passes with audit reasons.', filterFn: (o) => o.status === 'revoked' },
  ];
}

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

  const reportQuery = useQuery({
    queryKey: ['role-reports', role, user?.id, dateBounds.from, dateBounds.to],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      // Try database-enforced RPC first (migration 0047), fallback to authorized RLS query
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

  const rows = useMemo(() => {
    const base = (reportQuery.data ?? []).filter((r) => {
      if (dateBounds.from && r.end_date < dateBounds.from) return false;
      if (dateBounds.to && r.start_date > dateBounds.to) return false;
      return activeTemplate.filterFn(r);
    });
    return applyOdFilters(base, filters);
  }, [reportQuery.data, dateBounds, activeTemplate, filters]);

  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIds[r.id]),
    [rows, selectedIds],
  );
  const exportTargetRows = selectedRows.length > 0 ? selectedRows : rows;

  const flatRows = useMemo(
    () =>
      exportTargetRows.map((r, idx) => ({
        'S.No': idx + 1,
        'Register No': r.roll_no || '-',
        'Student Name': r.student_name || '-',
        Department: r.department_name || '-',
        Class: r.class_name || '-',
        'OD Type': r.od_type,
        Mode: r.application_category,
        'Event / Activity': r.event_or_activity_name,
        'Start Date': r.start_date,
        'End Date': r.end_date,
        Window: `${r.start_time}-${r.end_time}`,
        Status: r.status,
        'Pass ID': r.pass?.pass_id || '-',
      })),
    [exportTargetRows],
  );

  const exportSlug = `${role}_${activeTemplate.key}_${period}`;

  return (
    <AppShell
      title="Reports & Official Exports"
      breadcrumbs={[
        { label: role.replace(/_/g, ' ').toUpperCase(), to: `${basePath}/dashboard` },
        { label: 'Reports & Exports' },
      ]}
    >
      <div className="space-y-5">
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

        {/* Role-Specific Report Templates */}
        <ResponsiveCardGrid variant="metrics">
          {templates.map((tpl) => {
            const active = activeTemplate.key === tpl.key;
            return (
              <button
                key={tpl.key}
                type="button"
                onClick={() => {
                  setSelectedTemplate(tpl.key);
                  setSelectedIds({});
                }}
                className={`text-left rounded-xl border p-4 transition-all ${
                  active
                    ? 'border-[#681B91] bg-[#FBF7FE] ring-2 ring-[#681B91]/20 shadow-rec-card'
                    : 'border-border-subtle bg-surface-white hover:border-[#E7B4FF]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-primary">{tpl.title}</span>
                  {active && <ShieldCheck className="h-4 w-4 text-[#B78103] shrink-0" />}
                </div>
                <p className="mt-1 text-xs text-text-muted">{tpl.description}</p>
              </button>
            );
          })}
        </ResponsiveCardGrid>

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

        {/* Summary Metrics */}
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Matching Records" value={rows.length} icon={Layers} />
          <StatCard
            label="Selected for Export"
            value={selectedRows.length}
            icon={Download}
            accentTone="gold"
          />
          <StatCard
            label="HOD Approved"
            value={rows.filter((r) => r.status === 'hod_approved').length}
            icon={ShieldCheck}
            accentTone="green"
          />
        </ResponsiveCardGrid>

        {/* Export Action Bar */}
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
              disabled={exportTargetRows.length === 0}
              onClick={() => setPreviewOpen(true)}
            >
              <Eye className="mr-1.5 h-4 w-4" />
              Preview Export
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exportTargetRows.length === 0}
              onClick={() => exportRecordsToCsv(`${exportSlug}.csv`, flatRows)}
            >
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exportTargetRows.length === 0}
              onClick={() => void exportRecordsToExcel(`${exportSlug}.xlsx`, 'Report', flatRows)}
            >
              <FileSpreadsheet className="mr-1.5 h-4 w-4 text-[#1E7E34]" />
              Excel (.xlsx)
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={exportTargetRows.length === 0}
              onClick={() =>
                void generateOdReportPdf(
                  `${activeTemplate.title} (${period.toUpperCase()})`,
                  ['Reg No', 'Student', 'Class', 'Type', 'Activity', 'Dates', 'Status', 'Pass ID'],
                  exportTargetRows.map((r) => [
                    r.roll_no || '-',
                    r.student_name || '-',
                    r.class_name || r.department_name || '-',
                    r.od_type,
                    r.event_or_activity_name,
                    `${r.start_date}..${r.end_date}`,
                    r.status,
                    r.pass?.pass_id || '-',
                  ]),
                  `${exportSlug}.pdf`,
                )
              }
            >
              <FileText className="mr-1.5 h-4 w-4" />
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
            description="Adjust the reporting period or filters to view authorized records."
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
                    <tr key={row['S.No']}>
                      <td className="p-2">{row['S.No']}</td>
                      <td className="p-2 font-mono">{row['Register No']}</td>
                      <td className="p-2">{row['Student Name']}</td>
                      <td className="p-2">{row['Event / Activity']}</td>
                      <td className="p-2">{row['Start Date']}..{row['End Date']}</td>
                      <td className="p-2">{row.Status}</td>
                      <td className="p-2 font-mono">{row['Pass ID']}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

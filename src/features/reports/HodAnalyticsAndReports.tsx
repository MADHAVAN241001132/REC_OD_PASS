import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { useAuth } from '@/contexts/AuthContext';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '@/layouts/AppShell';
import {
  CardSkeleton,
  ErrorStateCard,
  ReportCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import { fetchOdApplications } from '@/services/passproofService';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { exportRecordsToCsv, exportRecordsToExcel } from '@/utils/spreadsheet';
import { generateOdReportPdf } from '@/utils/pdfPass';
import { extractErrorMessage } from '@/lib/utils';

const CHART_COLORS = ['#681B91', '#E9B949', '#1E7E34', '#D32F2F', '#4C0070'];

export function HodAnalyticsPage({ basePath = '/hod' }: { basePath?: '/hod' | '/admin' }) {
  const { user } = useAuth();
  const hodRole = user?.roles.find((r) => r.role === 'hod');
  const hodDeptId = hodRole?.department_id ?? null;
  const hodDeptName = hodRole?.department_name ?? undefined;
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const odQuery = useQuery({
    queryKey: ['analytics-ods', basePath, hodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const analytics = useMemo(() => {
    const scoped = (odQuery.data ?? []).filter(
      (r) => basePath !== '/hod' || !hodDeptId || r.department_id === hodDeptId,
    );
    const rows = applyOdFilters(scoped, filters);
    const byDeptMap = new Map<string, number>();
    const byStatusMap = new Map<string, number>();
    const byStudentMap = new Map<string, { name: string; rollNo: string; count: number }>();
    let individual = 0;
    let event = 0;

    for (const r of rows) {
      const dept = r.department_name || 'Unassigned';
      byDeptMap.set(dept, (byDeptMap.get(dept) ?? 0) + 1);
      byStatusMap.set(r.status, (byStatusMap.get(r.status) ?? 0) + 1);
      if (r.od_type === 'individual') individual++;
      else event++;
      const key = r.roll_no || r.student_id;
      const cur = byStudentMap.get(key) ?? {
        name: r.student_name || 'Student',
        rollNo: r.roll_no || '-',
        count: 0,
      };
      cur.count += 1;
      byStudentMap.set(key, cur);
    }

    return {
      totalCount: rows.length,
      byDept: Array.from(byDeptMap.entries()).map(([name, count]) => ({ name, count })),
      byType: [
        { name: 'Individual OD', value: individual },
        { name: 'Event OD', value: event },
      ],
      byStatus: Array.from(byStatusMap.entries()).map(([status, count]) => ({ status, count })),
      topStudents: Array.from(byStudentMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    };
  }, [odQuery.data, basePath, hodDeptId, filters]);

  return (
    <AppShell
      title="OD Analytics"
      breadcrumbs={[
        { label: basePath === '/hod' ? 'HOD' : 'Admin', to: `${basePath}/dashboard` },
        { label: 'Analytics' },
      ]}
    >
      <div className="mb-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={analytics.totalCount}
          showDepartment={basePath === '/admin'}
          lockedDepartmentName={basePath === '/hod' ? hodDeptName : undefined}
          showStatus
          showAcademicFilters
        />
      </div>
      {odQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : odQuery.isError ? (
        <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card">
            <h3 className="text-sm font-bold text-primary mb-4">Department-Wise OD Distribution</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.byDept}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#681B91" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card">
            <h3 className="text-sm font-bold text-primary mb-4">Individual vs Event OD</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={analytics.byType}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={85}
                    label
                  >
                    {analytics.byType.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card">
            <h3 className="text-sm font-bold text-primary mb-4">Approval Status Breakdown</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.byStatus}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E5E5" />
                  <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#E9B949" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
            <h3 className="text-sm font-bold text-primary">Frequent OD Applicants (Top 5)</h3>
            {analytics.topStudents.length === 0 ? (
              <p className="text-xs text-text-muted">No OD records yet.</p>
            ) : (
              <div className="divide-y divide-surface-container">
                {analytics.topStudents.map((st, idx) => (
                  <div key={idx} className="py-2.5 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-bold text-text-primary">{st.name}</span>
                      <span className="ml-2 text-xs text-text-muted">{st.rollNo}</span>
                    </div>
                    <span className="font-inter font-bold text-primary-container">
                      {st.count} ODs
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}

export function HodReportsPage({ basePath = '/hod' }: { basePath?: '/hod' | '/admin' }) {
  const { user } = useAuth();
  const hodRole = user?.roles.find((r) => r.role === 'hod');
  const hodDeptId = hodRole?.department_id ?? null;
  const hodDeptName = hodRole?.department_name ?? undefined;
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const odQuery = useQuery({
    queryKey: ['reports-ods', basePath, hodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const rows = useMemo(() => {
    const scoped = (odQuery.data ?? []).filter(
      (r) => basePath !== '/hod' || !hodDeptId || r.department_id === hodDeptId,
    );
    return applyOdFilters(scoped, filters);
  }, [odQuery.data, filters, basePath, hodDeptId]);
  const flatRows = rows.map((r) => ({
    Roll_No: r.roll_no || '-',
    Student_Name: r.student_name || '-',
    Department: r.department_name || '-',
    Type: r.od_type,
    Event_or_Activity: r.event_or_activity_name,
    Start_Date: r.start_date,
    End_Date: r.end_date,
    Time_Window: `${r.start_time} - ${r.end_time}`,
    Status: r.status,
    Pass_ID: r.pass?.pass_id || '-',
  }));

  const approvedOnly = flatRows.filter((r) => r.Status === 'hod_approved');

  return (
    <AppShell
      title="Reports & Official Exports"
      breadcrumbs={[
        { label: basePath === '/hod' ? 'HOD' : 'Admin', to: `${basePath}/dashboard` },
        { label: 'Reports' },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={rows.length}
          showDepartment={basePath === '/admin'}
          lockedDepartmentName={basePath === '/hod' ? hodDeptName : undefined}
          showStatus
          showAcademicFilters
        />
      <ResponsiveCardGrid variant="detail">
        <ReportCard
          title="Complete OD Applications Dossier"
          description={`Export all ${flatRows.length} authorized OD records with formula-sanitized Excel, CSV, or signed PDF layout.`}
          onExportExcel={() => void exportRecordsToExcel('passproof_all_od_report.xlsx', 'All ODs', flatRows)}
          onExportCsv={() => exportRecordsToCsv('passproof_all_od_report.csv', flatRows)}
          onExportPdf={() =>
            generateOdReportPdf(
              'All OD Applications Report',
              ['Roll No', 'Student', 'Department', 'Type', 'Activity', 'Dates', 'Status', 'Pass ID'],
              rows.map((r) => [
                r.roll_no || '-',
                r.student_name || '-',
                r.department_name || '-',
                r.od_type,
                r.event_or_activity_name,
                `${r.start_date}..${r.end_date}`,
                r.status,
                r.pass?.pass_id || '-',
              ]),
              'passproof_all_od_report.pdf',
            )
          }
        />

        <ReportCard
          title="HOD Approved Passes Register"
          description={`Export ${approvedOnly.length} issued digital OD passes for attendance and ERP reconciliation.`}
          onExportExcel={() =>
            void exportRecordsToExcel('passproof_approved_passes.xlsx', 'Approved Passes', approvedOnly)
          }
          onExportCsv={() => exportRecordsToCsv('passproof_approved_passes.csv', approvedOnly)}
          onExportPdf={() =>
            generateOdReportPdf(
              'HOD Approved OD Passes Register',
              ['Roll No', 'Student', 'Department', 'Activity', 'Dates', 'Window', 'Pass ID'],
              rows
                .filter((r) => r.status === 'hod_approved')
                .map((r) => [
                  r.roll_no || '-',
                  r.student_name || '-',
                  r.department_name || '-',
                  r.event_or_activity_name,
                  `${r.start_date}..${r.end_date}`,
                  `${r.start_time}-${r.end_time}`,
                  r.pass?.pass_id || '-',
                ]),
              'passproof_approved_passes.pdf',
            )
          }
        />
      </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

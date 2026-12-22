import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import {
  ErrorStateCard,
  FeatureCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';

interface IntegrityCheckRow {
  key: string;
  category?: string;
  label: string;
  count: number;
  severity: string;
  status: 'pass' | 'warn' | 'fail' | 'fail_exec';
  reason?: string;
  suggestion: string;
  route?: string;
}

interface ItAcademicStats {
  department_id: string;
  department_code: string;
  department_name: string;
  hod_name: string | null;
  hod_assigned: boolean;
  ahod_name: string | null;
  ahod_assigned: boolean;
  missing_it_authorities: number;
  total_students: number;
  active_students: number;
  total_faculty: number;
  active_faculty: number;
  classes_count: number;
  sections_count: number;
  total_subjects: number;
  active_subjects: number;
  teaching_groups_count: number;
  lab_batches_count: number;
  subject_enrollments_count: number;
  faculty_assignments_count: number;
  timetable_entries_count: number;
  students_missing_enrollments: number;
  students_missing_mentor: number;
  classes_missing_ci: number;
  teaching_groups_missing_timetable: number;
  periods_missing_faculty: number;
  faculty_timetable_conflicts: number;
  student_timetable_conflicts: number;
  active_academic_year: string;
  active_semesters: string;
}

interface IntegrityReport {
  counts: ItAcademicStats;
  checks: IntegrityCheckRow[];
  summary: {
    total_checks: number;
    passed: number;
    warnings: number;
    critical: number;
    failed_to_execute: number;
    total_affected: number;
    duration_ms: number;
  };
  verified_at: string;
}

export function AcademicManagementHub() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  const [checkFilter, setCheckFilter] = useState<'all' | 'pass' | 'warn' | 'fail' | 'fail_exec'>('all');
  const [verifying, setVerifying] = useState(false);
  const [newDesig, setNewDesig] = useState('');
  const [desigSearch, setDesigSearch] = useState('');

  const statsQuery = useQuery({
    queryKey: ['it-academic-overview-stats'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_it_academic_overview_stats');
      if (error) throw error;
      return data as ItAcademicStats;
    },
  });

  const designationsQuery = useQuery({
    queryKey: ['admin-staff-designations'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const [{ data: desigs, error }, { data: fac }] = await Promise.all([
        supabase.from('staff_designations').select('*').order('sort_order').order('name'),
        supabase.from('faculty').select('designation'),
      ]);
      if (error) throw error;
      const counts = new Map<string, number>();
      for (const f of fac ?? []) {
        if (f.designation) counts.set(f.designation, (counts.get(f.designation) ?? 0) + 1);
      }
      return (desigs ?? []).map((d) => ({
        ...d,
        staff_count: counts.get(d.name) ?? 0,
      }));
    },
  });

  const handleRunVerification = async () => {
    setVerifying(true);
    try {
      const { data, error } = await supabase.rpc('run_it_academic_data_verification');
      if (error) throw error;
      setIntegrityReport(data as IntegrityReport);
      await queryClient.invalidateQueries({ queryKey: ['it-academic-overview-stats'] });
      toast.success('IT Department academic data integrity verification completed.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleAddDesignation = async () => {
    if (newDesig.trim().length < 2) return;
    try {
      const { error } = await supabase.rpc('admin_upsert_staff_designation', {
        p_name: newDesig.trim(),
        p_is_active: true,
      });
      if (error) throw error;
      setNewDesig('');
      toast.success('Staff designation added.');
      await queryClient.invalidateQueries({ queryKey: ['admin-staff-designations'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const s = statsQuery.data;
  const statVal = (val: number | undefined): string | number =>
    statsQuery.isError ? 'Unable to retrieve' : statsQuery.isLoading ? '...' : (val ?? 0);

  const filteredChecks = (integrityReport?.checks ?? []).filter((c) =>
    checkFilter === 'all' ? true : c.status === checkFilter,
  );

  const filteredDesignations = (designationsQuery.data ?? []).filter((d) =>
    d.name.toLowerCase().includes(desigSearch.trim().toLowerCase()),
  );

  const exportVerification = (fmt: 'pdf' | 'excel') => {
    if (!integrityReport) return;
    const cols = [
      { key: 'category', header: 'Category' },
      { key: 'label', header: 'Verification Check' },
      { key: 'status', header: 'Status' },
      { key: 'count', header: 'Affected' },
      { key: 'reason', header: 'Details' },
      { key: 'suggestion', header: 'Recommended Action' },
    ];
    const rows = integrityReport.checks.map((c) => ({
      category: c.category || 'General',
      label: c.label,
      status: c.status.toUpperCase(),
      count: c.count,
      reason: c.reason || '',
      suggestion: c.suggestion,
    }));
    const common = {
      reportTitle: 'IT Department Academic Data Integrity Verification Report',
      filename: 'rec_it_academic_integrity_report',
      context: {
        role: 'admin' as const,
        generatedBy: user?.full_name || 'Admin',
        department: 'Information Technology',
        academicYear: integrityReport.counts.active_academic_year,
        semester: integrityReport.counts.active_semesters,
        reportingPeriod: formatDateTimeIST(integrityReport.verified_at),
        appliedFilters: `Checks: ${integrityReport.summary.total_checks}, Passed: ${integrityReport.summary.passed}`,
        totalRecords: rows.length,
      },
      columns: cols,
      rows,
    };
    if (fmt === 'pdf') void exportUnifiedReportPdf(common);
    else void exportUnifiedReportExcel(common);
  };

  return (
    <AppShell
      title="Academic Management"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic Management' },
      ]}
    >
      <div className="space-y-6">
        <PageHeaderBanner
          title="Department of Information Technology — Academic Management"
          description="IT-scoped academic configuration, flexible teaching-group timetable oversight, staff designations, and live data integrity verification."
          roleLabel="Admin IT Scope"
          icon={GraduationCap}
          actions={
            <Button
              type="button"
              onClick={handleRunVerification}
              disabled={verifying}
              className="bg-[#E9B949] text-[#2A083C] hover:bg-[#F9D67A] font-bold"
            >
              <RefreshCw className={`h-4 w-4 ${verifying ? 'animate-spin' : ''}`} />
              {verifying ? 'Verifying...' : 'Run Complete Data Verification'}
            </Button>
          }
        />

        {statsQuery.isError && (
          <ErrorStateCard
            message={`Unable to retrieve IT academic statistics: ${extractErrorMessage(statsQuery.error)}`}
            onRetry={() => statsQuery.refetch()}
          />
        )}

        {/* Academic Overview */}
        <div className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-text-muted">
            IT Academic Overview ({s?.active_academic_year ?? '2026-27'} • {s?.active_semesters ?? 'Odd Semester'})
          </h3>
          <ResponsiveCardGrid variant="metrics">
            <StatCard label="Total IT Students" value={statVal(s?.total_students)} icon={GraduationCap} accentTone="purple" />
            <StatCard label="Total IT Faculty" value={statVal(s?.total_faculty)} icon={UserCheck} accentTone="purple" />
            <StatCard label="Active Subjects" value={statVal(s?.active_subjects)} icon={BookOpen} accentTone="green" />
            <StatCard label="Teaching Groups" value={statVal(s?.teaching_groups_count)} icon={Layers} accentTone="gold" />
          </ResponsiveCardGrid>
        </div>

        {/* Data Integrity Overview (Flexible Timetable + IT Authorities) */}
        <div className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-text-muted">
            IT Data Integrity & Flexible Timetable Status
          </h3>
          <ResponsiveCardGrid variant="metrics">
            <StatCard
              label="Missing IT Authorities"
              value={statVal(s?.missing_it_authorities)}
              icon={ShieldCheck}
              accentTone={(s?.missing_it_authorities ?? 0) > 0 ? 'red' : 'green'}
            />
            <StatCard
              label="Teaching Groups Missing Timetable"
              value={statVal(s?.teaching_groups_missing_timetable)}
              icon={CalendarClock}
              accentTone={(s?.teaching_groups_missing_timetable ?? 0) > 0 ? 'gold' : 'green'}
            />
            <StatCard
              label="Scheduled Periods Missing Faculty"
              value={statVal(s?.periods_missing_faculty)}
              icon={Users}
              accentTone={(s?.periods_missing_faculty ?? 0) > 0 ? 'red' : 'green'}
            />
            <StatCard
              label="Students Missing Mentor"
              value={statVal(s?.students_missing_mentor)}
              icon={ShieldAlert}
              accentTone={(s?.students_missing_mentor ?? 0) > 0 ? 'gold' : 'green'}
            />
          </ResponsiveCardGrid>
        </div>

        {/* Academic Data Integrity Verification Results */}
        {integrityReport && (
          <div className="rounded-2xl border border-[#E9B949]/50 bg-white p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-primary flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" />
                  IT Department Academic Data Integrity Report
                </h3>
                <p className="text-xs text-text-muted">
                  Verified: {formatDateTimeIST(integrityReport.verified_at)} • Duration: {integrityReport.summary.duration_ms} ms
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => exportVerification('pdf')}>
                  <FileText className="h-3.5 w-3.5" />
                  Export PDF
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => exportVerification('excel')}>
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Excel
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center text-xs">
              <div className="rounded-xl bg-surface-subtle p-2.5 border border-border/50">
                <span className="text-[10px] text-text-muted block">Total Checks</span>
                <span className="font-extrabold text-sm">{integrityReport.summary.total_checks}</span>
              </div>
              <div className="rounded-xl bg-emerald-50 p-2.5 border border-emerald-200">
                <span className="text-[10px] text-emerald-700 block">Passed</span>
                <span className="font-extrabold text-sm text-emerald-800">{integrityReport.summary.passed}</span>
              </div>
              <div className="rounded-xl bg-amber-50 p-2.5 border border-amber-200">
                <span className="text-[10px] text-amber-700 block">Warnings</span>
                <span className="font-extrabold text-sm text-amber-800">{integrityReport.summary.warnings}</span>
              </div>
              <div className="rounded-xl bg-red-50 p-2.5 border border-red-200">
                <span className="text-[10px] text-red-700 block">Critical</span>
                <span className="font-extrabold text-sm text-red-800">{integrityReport.summary.critical}</span>
              </div>
              <div className="rounded-xl bg-rose-50 p-2.5 border border-rose-200">
                <span className="text-[10px] text-rose-700 block">Failed Exec</span>
                <span className="font-extrabold text-sm text-rose-800">{integrityReport.summary.failed_to_execute}</span>
              </div>
              <div className="rounded-xl bg-primary-50 p-2.5 border border-primary/20">
                <span className="text-[10px] text-primary block">Affected</span>
                <span className="font-extrabold text-sm text-primary">{integrityReport.summary.total_affected}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['all', 'pass', 'warn', 'fail', 'fail_exec'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setCheckFilter(tab)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    checkFilter === tab ? 'bg-primary text-white' : 'bg-surface-subtle text-text-muted'
                  }`}
                >
                  {tab === 'all'
                    ? 'All Checks'
                    : tab === 'pass'
                      ? 'Passed'
                      : tab === 'warn'
                        ? 'Warnings'
                        : tab === 'fail'
                          ? 'Critical'
                          : 'Failed to Execute'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredChecks.map((chk) => (
                <div
                  key={chk.key}
                  className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                    chk.status === 'pass'
                      ? 'border-emerald-200 bg-emerald-50/50'
                      : chk.status === 'warn'
                        ? 'border-amber-200 bg-amber-50/60'
                        : 'border-red-200 bg-red-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                        {chk.category || 'Integrity Check'}
                      </span>
                      <span className="font-bold text-text-primary flex items-center gap-1.5">
                        {chk.status === 'pass' ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        )}
                        {chk.label}
                      </span>
                    </div>
                    <Badge variant={chk.status === 'pass' ? 'approved' : 'rejected'}>
                      {chk.status === 'fail_exec' ? 'Exec Error' : `${chk.count} affected`}
                    </Badge>
                  </div>
                  {chk.reason && <p className="text-[11px] text-text-primary">{chk.reason}</p>}
                  <p className="text-[11px] text-text-muted">{chk.suggestion}</p>
                  {chk.route && (
                    <Link
                      to={chk.route}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline pt-0.5"
                    >
                      Open Module <ArrowRight className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="IT Department Configuration"
            description="View Information Technology authorities, cohort totals, and active term configuration."
            icon={Building2}
            to="/admin/academic/departments"
          />
          <FeatureCard
            title="Academic Years & Semesters"
            description="Manage current term, odd/even semesters, start/end dates and historical archives."
            icon={Calendar}
            to="/admin/academic/periods"
          />
          <FeatureCard
            title="Class & Section Management"
            description="Configure IT sections (A–E+) and Class Incharge administrative mappings."
            icon={Users}
            to="/admin/academic/classes"
          />
          <FeatureCard
            title="IT Faculty Management"
            description="Manage IT faculty Staff IDs, institutional designations and assignments."
            icon={UserCheck}
            to="/admin/academic/faculty"
          />
          <FeatureCard
            title="IT Student Management"
            description="Manage register numbers, class enrollments and attendance-ordered rosters."
            icon={GraduationCap}
            to="/admin/academic/students"
          />
          <FeatureCard
            title="Subjects & Mappings"
            description="Core/elective/lab subjects, faculty and student enrollments."
            icon={BookOpen}
            to="/admin/academic/subjects"
          />
          <FeatureCard
            title="Flexible Timetable Engine"
            description="Teaching-group & lab-batch timetables, conflict detection & holidays."
            icon={CalendarClock}
            to="/admin/academic/timetable"
            primaryEmphasis
          />
          <FeatureCard
            title="Bulk Excel & CSV Import"
            description="Download templates and validate/commit IT academic datasets."
            icon={Upload}
            to="/admin/academic/import"
          />
        </ResponsiveCardGrid>

        {/* Staff Designations Configuration */}
        <div className="rounded-2xl border border-border/70 bg-white p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-text-primary flex items-center gap-2">
                <Award className="h-5 w-5 text-primary" />
                Staff Designations Configuration
              </h3>
              <p className="text-xs text-text-muted">
                Manage institutional staff designations independently from application roles.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Input
                value={desigSearch}
                onChange={(e) => setDesigSearch(e.target.value)}
                placeholder="Search designations..."
                className="w-48 h-9 text-xs"
              />
              <Input
                value={newDesig}
                onChange={(e) => setNewDesig(e.target.value)}
                placeholder="New designation..."
                className="w-48 h-9 text-xs"
              />
              <Button type="button" size="sm" onClick={handleAddDesignation}>
                <Plus className="h-3.5 w-3.5" />
                Add
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredDesignations.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface-subtle px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-text-primary truncate">{d.name}</p>
                  <p className="text-[11px] text-text-muted">{d.staff_count} assigned staff</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={async () => {
                      const { error } = await supabase.rpc('admin_upsert_staff_designation', {
                        p_id: d.id,
                        p_name: d.name,
                        p_is_active: !d.is_active,
                      });
                      if (error) return toast.error(extractErrorMessage(error));
                      await queryClient.invalidateQueries({ queryKey: ['admin-staff-designations'] });
                    }}
                  >
                    {d.is_active ? 'Active' : 'Inactive'}
                  </Button>
                  {d.staff_count === 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-red-600"
                      onClick={async () => {
                        const { error } = await supabase.rpc('admin_delete_staff_designation', {
                          p_id: d.id,
                        });
                        if (error) return toast.error(extractErrorMessage(error));
                        toast.success('Designation deleted.');
                        await queryClient.invalidateQueries({ queryKey: ['admin-staff-designations'] });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

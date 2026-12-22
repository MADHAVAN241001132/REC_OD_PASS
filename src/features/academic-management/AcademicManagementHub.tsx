import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  GraduationCap,
  Plus,
  RefreshCw,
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
  FeatureCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

interface IntegrityCheckRow {
  key: string;
  label: string;
  count: number;
  severity: string;
  status: 'pass' | 'warn' | 'fail';
  suggestion: string;
}

interface IntegrityReport {
  counts: Record<string, number | string>;
  checks: IntegrityCheckRow[];
  verified_at: string;
}

export function AcademicManagementHub() {
  const queryClient = useQueryClient();
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [newDesig, setNewDesig] = useState('');
  const [desigSearch, setDesigSearch] = useState('');

  const readinessQuery = useQuery({
    queryKey: ['academic-readiness'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('validate_academic_data_readiness');
      if (error) throw error;
      return (data as Record<string, number>) ?? {};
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

  const r = readinessQuery.data ?? {};
  const filteredDesignations = (designationsQuery.data ?? []).filter((d) =>
    d.name.toLowerCase().includes(desigSearch.trim().toLowerCase()),
  );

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
          description="Configure IT academic periods, classes, students, faculty designations, flexible timetables, and run complete data integrity checks."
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

        <ResponsiveCardGrid variant="metrics">
          <StatCard
            label="Classes Missing Timetable"
            value={r.classes_without_timetable ?? 0}
            icon={CalendarClock}
            accentTone={(r.classes_without_timetable ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Periods Missing Faculty"
            value={r.periods_without_faculty ?? 0}
            icon={UserCheck}
            accentTone={(r.periods_without_faculty ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Unassigned Students"
            value={r.students_without_class ?? 0}
            icon={GraduationCap}
            accentTone={(r.students_without_class ?? 0) > 0 ? 'gold' : 'green'}
          />
          <StatCard
            label="Departments Missing Authorities"
            value={(r.departments_without_dept_head ?? 0) + (r.departments_without_hod ?? 0)}
            icon={CheckCircle2}
            accentTone={
              (r.departments_without_dept_head ?? 0) + (r.departments_without_hod ?? 0) > 0
                ? 'gold'
                : 'green'
            }
          />
        </ResponsiveCardGrid>

        {/* Academic Data Integrity Centre (Req 8.6) */}
        {integrityReport && (
          <div className="rounded-2xl border border-[#E9B949]/50 bg-white p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-primary flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" />
                  IT Department Academic Data Integrity Report
                </h3>
                <p className="text-xs text-text-muted">
                  Last verified: {formatDateTimeIST(integrityReport.verified_at)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <Badge variant="lavender">Students: {integrityReport.counts.unique_students}</Badge>
                <Badge variant="lavender">Faculty: {integrityReport.counts.unique_faculty}</Badge>
                <Badge variant="lavender">Classes: {integrityReport.counts.classes}</Badge>
                <Badge variant="lavender">Subjects: {integrityReport.counts.subjects}</Badge>
                <Badge variant="lavender">Timetable: {integrityReport.counts.timetable_entries}</Badge>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {integrityReport.checks.map((chk) => (
                <div
                  key={chk.key}
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    chk.status === 'pass'
                      ? 'border-emerald-200 bg-emerald-50/50'
                      : chk.status === 'warn'
                        ? 'border-amber-200 bg-amber-50/60'
                        : 'border-red-200 bg-red-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-text-primary flex items-center gap-1.5">
                      {chk.status === 'pass' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                      )}
                      {chk.label}
                    </span>
                    <Badge variant={chk.status === 'pass' ? 'approved' : 'rejected'}>
                      {chk.count} affected
                    </Badge>
                  </div>
                  <p className="text-[11px] text-text-muted">{chk.suggestion}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Department Management"
            description="Configure REC departments, codes, Dept Heads and HODs."
            icon={Building2}
            to="/admin/academic/departments"
          />
          <FeatureCard
            title="Academic Years & Semesters"
            description="Manage current term, start/end dates and historical archives."
            icon={Calendar}
            to="/admin/academic/periods"
          />
          <FeatureCard
            title="Class & Section Management"
            description="Configure sections (A–E+) and assign Class Admins."
            icon={Users}
            to="/admin/academic/classes"
          />
          <FeatureCard
            title="Faculty Management"
            description="Manage faculty staff IDs, designations and assignments."
            icon={UserCheck}
            to="/admin/academic/faculty"
          />
          <FeatureCard
            title="Student Management"
            description="Manage roll numbers, class enrollments and transfers."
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
            title="Timetable Engine"
            description="Flexible teaching-group & lab-batch timetables, conflict detection & holidays."
            icon={CalendarClock}
            to="/admin/academic/timetable"
            primaryEmphasis
          />
          <FeatureCard
            title="Bulk Excel & CSV Import"
            description="Download templates and validate/commit academic datasets."
            icon={Upload}
            to="/admin/academic/import"
          />
        </ResponsiveCardGrid>

        {/* Staff Designations Configuration (Req 7.4) */}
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

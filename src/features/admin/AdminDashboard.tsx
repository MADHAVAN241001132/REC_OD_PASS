import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Award,
  Ban,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Database,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import {
  CardSkeleton,
  ErrorStateCard,
  FeatureCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import { Input } from '@/components/ui/input';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';

export function AdminDashboard() {
  const [directoryQuery, setDirectoryQuery] = useState('');

  const statsQuery = useQuery({
    queryKey: ['admin-dashboard-stats'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const [
        usersRes,
        studentsRes,
        facultyRes,
        deptsRes,
        classesRes,
        subjectsRes,
        pendingOdRes,
        approvedOdRes,
        rejectedOdRes,
        activePassRes,
        revokedPassRes,
        notifLogsRes,
        readinessRes,
        pendingResetRes,
      ] = await Promise.all([
        supabase.from('profiles').select('id', { count: 'exact', head: true }),
        supabase.from('students').select('id', { count: 'exact', head: true }),
        supabase.from('faculty').select('id', { count: 'exact', head: true }),
        supabase.from('departments').select('id', { count: 'exact', head: true }),
        supabase.from('classes').select('id', { count: 'exact', head: true }),
        supabase.from('subjects').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase
          .from('od_records')
          .select('id', { count: 'exact', head: true })
          .in('status', [
            'pending_class_incharge',
            'pending_mentor',
            'pending_event_head',
            'pending_ahod',
            'pending_hod',
            'pending_department',
            'department_approved',
          ]),
        supabase
          .from('od_records')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'hod_approved'),
        supabase
          .from('od_records')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'rejected'),
        supabase
          .from('od_passes')
          .select('id', { count: 'exact', head: true })
          .eq('is_revoked', false),
        supabase
          .from('od_passes')
          .select('id', { count: 'exact', head: true })
          .eq('is_revoked', true),
        supabase
          .from('notification_generation_logs')
          .select('id, processing_status', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(50),
        supabase.rpc('validate_academic_data_readiness'),
        supabase
          .from('password_reset_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending_approval'),
      ]);

      return {
        totalUsers: usersRes.count ?? 0,
        totalStudents: studentsRes.count ?? 0,
        totalFaculty: facultyRes.count ?? 0,
        totalDepartments: deptsRes.count ?? 0,
        totalClasses: classesRes.count ?? 0,
        activeSubjects: subjectsRes.count ?? 0,
        pendingOd: pendingOdRes.count ?? 0,
        approvedOd: approvedOdRes.count ?? 0,
        rejectedOd: rejectedOdRes.count ?? 0,
        activePasses: activePassRes.count ?? 0,
        revokedPasses: revokedPassRes.count ?? 0,
        notifTotal: notifLogsRes.count ?? 0,
        notifWarnings: (notifLogsRes.data ?? []).filter(
          (l) => l.processing_status === 'partial_warning' || l.processing_status === 'failed',
        ).length,
        readiness: (readinessRes.data as Record<string, number> | null) ?? {},
        pendingResets: pendingResetRes.count ?? 0,
      };
    },
  });

  const s = statsQuery.data;
  const q = directoryQuery.trim().toLowerCase();
  const match = (title: string, desc: string) =>
    !q || title.toLowerCase().includes(q) || desc.toLowerCase().includes(q);

  const missingAssignmentsTotal = s
    ? (s.readiness.classes_without_timetable ?? 0) +
      (s.readiness.periods_without_faculty ?? 0) +
      (s.readiness.students_without_class ?? 0)
    : 0;

  return (
    <AppShell title="Admin Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title="Institution Administration"
          description="Manage users, academic configurations, timetables, and institutional operations."
          roleLabel="Administrator Control Centre"
          icon={ShieldCheck}
          variant="dashboard"
          metrics={[{ label: 'Active Users', value: s?.totalUsers ?? 0 }]}
        />
        {/* Top Metrics */}
        {statsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : statsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(statsQuery.error)}
            onRetry={() => statsQuery.refetch()}
          />
        ) : (
          <ResponsiveCardGrid variant="metrics">
            <StatCard
              label="Total Accounts"
              value={s?.totalUsers ?? 0}
              icon={Users}
              badgeText={`${s?.totalStudents ?? 0} Students`}
            />
            <StatCard
              label="Departments & Classes"
              value={`${s?.totalDepartments ?? 0} / ${s?.totalClasses ?? 0}`}
              icon={Building2}
              badgeText={`${s?.activeSubjects ?? 0} Subjects`}
            />
            <StatCard
              label="OD Requests (Pending / Approved)"
              value={`${s?.pendingOd ?? 0} / ${s?.approvedOd ?? 0}`}
              icon={ClipboardList}
              badgeText={`${s?.activePasses ?? 0} Active Passes`}
              accentTone="green"
            />
            <StatCard
              label="Academic Readiness Gaps"
              value={missingAssignmentsTotal}
              icon={AlertTriangle}
              badgeText={missingAssignmentsTotal > 0 ? 'Needs Attention' : 'Healthy'}
              badgeVariant={missingAssignmentsTotal > 0 ? 'pending' : 'approved'}
              accentTone={missingAssignmentsTotal > 0 ? 'gold' : 'green'}
            />
          </ResponsiveCardGrid>
        )}

        {/* Searchable Feature Directory */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card flex items-center gap-3">
          <Search className="h-4 w-4 text-primary-container shrink-0" />
          <Input
            aria-label="Search admin modules"
            placeholder="Filter administrative modules (e.g. Timetable, Bulk Import, Audit, Faculty)..."
            value={directoryQuery}
            onChange={(e) => setDirectoryQuery(e.target.value)}
            className="border-0 bg-transparent h-9 px-0 focus:ring-0"
          />
        </div>

        {/* Section 1: User Administration */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            User Administration
          </h2>
          <ResponsiveCardGrid variant="feature">
            {match('User Management', 'Search, edit, deactivate and reset user accounts') && (
              <FeatureCard
                title="User Management"
                description="Manage accounts across all 8 institutional roles."
                icon={Users}
                to="/admin/users"
                count={s?.totalUsers ?? 0}
                countLabel="accounts"
                primaryEmphasis
              />
            )}
            {match('Create User', 'Provision new student, faculty, or authority account') && (
              <FeatureCard
                title="Create User"
                description="Role-aware provisioning with temporary credentials."
                icon={UserPlus}
                to="/admin/users?action=create"
                actionLabel="Provision user"
              />
            )}
            {match('Bulk User Import', 'Import student and staff accounts via Excel/CSV') && (
              <FeatureCard
                title="Bulk User Import"
                description="Upload XLSX or CSV batches with row validation."
                icon={Upload}
                to="/admin/academic/import?dataset=bulk_users"
                actionLabel="Upload batch"
              />
            )}
            {match('Password Reset Requests', 'Review and approve user password recovery requests') && (
              <FeatureCard
                title="Password Reset Requests"
                description="Approve, reject, or issue temporary credentials for recovery requests."
                icon={KeyRound}
                to="/admin/password-resets"
                count={s?.pendingResets ?? 0}
                countLabel="pending"
                actionLabel="Review requests"
                primaryEmphasis={(s?.pendingResets ?? 0) > 0}
              />
            )}
            {match('Account Security', 'Password policies, lockouts and security settings') && (
              <FeatureCard
                title="Account Security"
                description="Configure password rules and institutional defaults."
                icon={UserCog}
                to="/admin/settings"
                actionLabel="Security settings"
              />
            )}
          </ResponsiveCardGrid>
        </section>

        {/* Section 2: Academic Management */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            Academic Management
          </h2>
          <ResponsiveCardGrid variant="feature">
            {match('Academic Hub', 'Central workspace for all 10 academic modules') && (
              <FeatureCard
                title="Academic Hub"
                description="Complete directory of academic administration tools."
                icon={GraduationCap}
                to="/admin/academic"
                actionLabel="Open hub"
              />
            )}
            {match('Department Management', 'Manage 14 REC departments and HOD/AHOD assignments') && (
              <FeatureCard
                title="Department Management"
                description="Departments, codes, AHODs and HOD bindings."
                icon={Building2}
                to="/admin/academic/departments"
                count={s?.totalDepartments ?? 0}
                countLabel="departments"
              />
            )}
            {match('Role & Mentor Assignments', 'Multi-role staff matrix, Class Incharges, and Mentor-Student mappings') && (
              <FeatureCard
                title="Role & Mentor Assignments"
                description="Assign multiple staff roles, Mentor groups, and student mentees."
                icon={UserCog}
                to="/admin/assignments"
              />
            )}
            {match('Class & Section Management', 'Configure Year 1-4 and sections A through E+') && (
              <FeatureCard
                title="Class Management"
                description="Configurable sections (A–E+) and Class Incharges."
                icon={Users}
                to="/admin/academic/classes"
                count={s?.totalClasses ?? 0}
                countLabel="classes"
              />
            )}
            {match('Faculty Management', 'Faculty profiles, designations and status') && (
              <FeatureCard
                title="Faculty Management"
                description="Staff IDs, department assignments and status."
                icon={UserCheck}
                to="/admin/academic/faculty"
                count={s?.totalFaculty ?? 0}
                countLabel="faculty"
              />
            )}
            {match('Student Management', 'Student roll numbers, class enrollments and transfers') && (
              <FeatureCard
                title="Student Management"
                description="Enrollments, roll numbers, transfers and promotions."
                icon={GraduationCap}
                to="/admin/academic/students"
                count={s?.totalStudents ?? 0}
                countLabel="students"
              />
            )}
            {match('Subjects & Mappings', 'Core/elective/lab subjects and faculty-student mappings') && (
              <FeatureCard
                title="Subjects & Mappings"
                description="Offerings, electives, lab batches and faculty links."
                icon={BookOpen}
                to="/admin/academic/subjects"
                count={s?.activeSubjects ?? 0}
                countLabel="subjects"
              />
            )}
            {match('Timetable Engine', 'Centralized versioned timetables, conflicts & calendar') && (
              <FeatureCard
                title="Timetable Management"
                description="Mon–Sat periods, conflict detection and calendar."
                icon={CalendarClock}
                to="/admin/academic/timetable"
                pendingCount={s?.readiness.classes_without_timetable}
              />
            )}
            {match('Bulk Data Upload', 'Centralized XLSX/XLS/CSV academic importer') && (
              <FeatureCard
                title="Bulk Data Upload"
                description="Download templates and stage validated imports."
                icon={Database}
                to="/admin/academic/import"
                actionLabel="Import data"
              />
            )}
          </ResponsiveCardGrid>
        </section>

        {/* Section 3: OD & Notification Management */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            OD, Pass &amp; Notification Governance
          </h2>
          <ResponsiveCardGrid variant="feature">
            {match('All OD Records', 'System-wide individual and event OD oversight') && (
              <FeatureCard
                title="All OD Records"
                description="Inspect pending, approved, rejected and revoked ODs."
                icon={ClipboardList}
                to="/admin/od-records"
                count={(s?.pendingOd ?? 0) + (s?.approvedOd ?? 0) + (s?.rejectedOd ?? 0)}
                countLabel="total ODs"
              />
            )}
            {match('Event Records', 'Institutional events and participant OD batches') && (
              <FeatureCard
                title="Event Records"
                description="Monitor event-head submissions and approvals."
                icon={Sparkles}
                to="/admin/events"
                actionLabel="View events"
              />
            )}
            {match('Digital Pass Records', 'Active and revoked passes') && (
              <FeatureCard
                title="Digital Passes"
                description="Track active passes and revocations."
                icon={Award}
                to="/admin/od-records?status=hod_approved"
                count={s?.activePasses ?? 0}
                countLabel="active"
              />
            )}
            {match('Notification Logs', 'Smart timetable notification generation & reconciliation') && (
              <FeatureCard
                title="Notification Logs"
                description="Audit matched periods, missing data and retries."
                icon={Bell}
                to="/admin/notification-logs"
                count={s?.notifTotal ?? 0}
                pendingCount={s?.notifWarnings}
              />
            )}
          </ResponsiveCardGrid>
        </section>

        {/* Section 4: System Administration */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            System Administration
          </h2>
          <ResponsiveCardGrid variant="feature">
            {match('Academic Years & Semesters', 'Manage current and archived academic periods') && (
              <FeatureCard
                title="Academic Years & Semesters"
                description="Configure current term and historical archives."
                icon={Calendar}
                to="/admin/academic/periods"
              />
            )}
            {match('Reports & Analytics', 'Institutional PDF and Excel exports') && (
              <FeatureCard
                title="Reports & Analytics"
                description="Generate sanitized Excel, CSV and PDF reports."
                icon={FileSpreadsheet}
                to="/admin/reports"
              />
            )}
            {match('Audit Logs', 'Append-only security and approval trail') && (
              <FeatureCard
                title="Audit Logs"
                description="Immutable actor, timestamp and action trail."
                icon={Activity}
                to="/admin/audit-logs"
              />
            )}
            {match('System Settings', 'Timezone, reapplication cap and approval rules') && (
              <FeatureCard
                title="System Settings"
                description="Global institutional policies and health checks."
                icon={Settings}
                to="/admin/settings"
              />
            )}
            {match('Revoked Passes', 'Passes revoked by HOD or Admin') && (
              <FeatureCard
                title="Revoked Passes"
                description="Inspect pass revocation history and reasons."
                icon={Ban}
                to="/admin/od-records?status=revoked"
                count={s?.revokedPasses ?? 0}
                countLabel="revoked"
              />
            )}
            {match('Verify Pass', 'Verify digital pass token or ID') && (
              <FeatureCard
                title="Verify Pass"
                description="Manual Pass ID and QR verification lookup."
                icon={ShieldCheck}
                to="/faculty/verify"
              />
            )}
            {match('Approved Applications', 'HOD approved ODs') && (
              <FeatureCard
                title="Approved ODs"
                description="Final HOD approved applications."
                icon={CheckCircle2}
                to="/admin/od-records?status=hod_approved"
                count={s?.approvedOd ?? 0}
                countLabel="approved"
              />
            )}
            {match('Rejected Applications', 'Rejected ODs') && (
              <FeatureCard
                title="Rejected ODs"
                description="Department and HOD rejection records."
                icon={XCircle}
                to="/admin/od-records?status=rejected"
                count={s?.rejectedOd ?? 0}
                countLabel="rejected"
              />
            )}
          </ResponsiveCardGrid>
        </section>
      </div>
    </AppShell>
  );
}

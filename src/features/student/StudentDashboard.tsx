import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  FilePlus2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import {
  CardSkeleton,
  DigitalPassCard,
  EmptyStateCard,
  ErrorStateCard,
  FeatureCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fetchOdApplications } from '@/services/passproofService';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useStudentOdEligibility } from '@/hooks/useStudentOdEligibility';
import { OdEligibilityRestrictionModal } from '@/components/shared/OdEligibilityRestrictionModal';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { computePassValidity } from '@/utils/passValidity';
import { generateDigitalPassPdf } from '@/utils/pdfPass';
import { extractErrorMessage } from '@/lib/utils';

export function StudentDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, departments(name), classes(display_name), academic_years(label)')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const odQuery = useQuery({
    queryKey: ['student-ods', studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ studentId: studentQuery.data!.id }),
  });
  const eligibilityQuery = useStudentOdEligibility(studentQuery.data?.id);
  const [eligModalOpen, setEligModalOpen] = useState(false);

  const advisorQuery = useQuery({
    queryKey: ['student-advisors', studentQuery.data?.id, studentQuery.data?.class_id],
    enabled: Boolean(studentQuery.data?.id && isSupabaseConfigured),
    queryFn: async () => {
      const [mentorRes, ciRes] = await Promise.all([
        supabase
          .from('mentor_assignments')
          .select('profiles!mentor_assignments_mentor_user_id_fkey(full_name), mentor_groups(group_name)')
          .eq('student_id', studentQuery.data!.id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        studentQuery.data?.class_id
          ? supabase
              .from('class_admin_assignments')
              .select('profiles!class_admin_assignments_user_id_fkey(full_name)')
              .eq('class_id', studentQuery.data.class_id)
              .eq('is_active', true)
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const m = mentorRes.data as { profiles?: { full_name?: string } | null; mentor_groups?: { group_name?: string } | null } | null;
      const c = ciRes.data as { profiles?: { full_name?: string } | null } | null;
      return {
        mentorName: m?.profiles?.full_name ?? null,
        mentorGroup: m?.mentor_groups?.group_name ?? null,
        classInchargeName: c?.profiles?.full_name ?? null,
      };
    },
  });

  const st = studentQuery.data;
  const records = odQuery.data ?? [];
  const pending = records.filter(
        (r) =>
      [
        'pending_class_incharge',
        'pending_mentor',
        'pending_event_head',
        'pending_ahod',
        'pending_hod',
        'pending_department',
        'department_approved',
      ].includes(r.status),
  );
  const approved = records.filter((r) => r.status === 'hod_approved');
  const rejected = records.filter((r) => r.status === 'rejected');
  const passes = approved.map((r) => r.pass).filter((p): p is NonNullable<typeof p> => Boolean(p));

  const activePasses = passes.filter((p) => {
    const v = computePassValidity({
      startDate: p.start_date,
      endDate: p.end_date,
      startTime: p.start_time,
      endTime: p.end_time,
      isRevoked: p.is_revoked,
    });
    return v === 'active_today_in_window' || v === 'active_today_outside_window';
  });

  const upcomingPasses = passes.filter(
    (p) =>
      computePassValidity({
        startDate: p.start_date,
        endDate: p.end_date,
        startTime: p.start_time,
        endTime: p.end_time,
        isRevoked: p.is_revoked,
      }) === 'upcoming',
  );

  const livePass = activePasses[0] ?? upcomingPasses[0];

  return (
    <AppShell title="Student Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title={`Welcome Back, ${st?.full_name || user?.full_name || 'Student'}`}
          description="Manage your OD applications, digital passes, timetables, and upcoming institutional events."
          roleLabel="Student Portal"
          icon={ShieldCheck}
          variant="dashboard"
          metrics={[{ label: 'Approved OD Passes', value: passes.length }]}
        />
        {/* Stitch Student Profile Header Card */}
        {st && (
          <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-card overflow-hidden">
            <div className="h-1.5 bg-primary-container" />
            <div className="h-0.5 bg-secondary-container" />
            <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-rec-lavender text-primary-container font-bold text-base">
                  {st.full_name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-text-primary">{st.full_name}</h2>
                    <Badge variant="lavender">{st.roll_no}</Badge>
                  </div>
                  <p className="text-xs text-text-muted">
                    {(st.departments as { name?: string } | null)?.name} • Year {st.year_of_study} •
                    Section {st.section}
                  </p>
                  {(advisorQuery.data?.mentorName || advisorQuery.data?.classInchargeName) && (
                    <p className="text-[11px] text-primary-container font-medium mt-0.5">
                      {advisorQuery.data.classInchargeName ? `Class Incharge: ${advisorQuery.data.classInchargeName}` : ''}
                      {advisorQuery.data.classInchargeName && advisorQuery.data.mentorName ? ' • ' : ''}
                      {advisorQuery.data.mentorName
                        ? `Mentor: ${advisorQuery.data.mentorName}${advisorQuery.data.mentorGroup ? ` (${advisorQuery.data.mentorGroup})` : ''}`
                        : ''}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="gold">
                  {(st.academic_years as { label?: string } | null)?.label || 'Current AY'}
                </Badge>
                <Link to="/student/apply">
                  <Button size="sm">
                    <FilePlus2 className="h-4 w-4" />
                    Request New OD Pass
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* OD Eligibility Status Card */}
        {eligibilityQuery.data && (
          <div
            className={`rounded-2xl border p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3 ${
              eligibilityQuery.data.eligible
                ? 'border-emerald-200 bg-emerald-50/70'
                : 'border-red-300 bg-red-50/80'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                  eligibilityQuery.data.eligible
                    ? 'bg-emerald-600 text-white'
                    : 'bg-red-600 text-white'
                }`}
              >
                {eligibilityQuery.data.eligible ? (
                  <ShieldCheck className="h-5 w-5" />
                ) : (
                  <ShieldAlert className="h-5 w-5" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-extrabold text-text-primary">
                    OD Eligibility:{' '}
                    {eligibilityQuery.data.eligible ? 'Eligible' : 'Restricted'}
                  </h3>
                  <Badge variant={eligibilityQuery.data.eligible ? 'approved' : 'rejected'}>
                    {eligibilityQuery.data.reason_code.replace(/_/g, ' ')}
                  </Badge>
                </div>
                <p className="text-xs text-text-secondary mt-0.5">
                  {eligibilityQuery.data.message}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!eligibilityQuery.data.eligible && (
                <Button size="sm" variant="outline" onClick={() => setEligModalOpen(true)}>
                  View Restriction Details
                </Button>
              )}
              <Button size="sm" onClick={() => navigate('/student/certificates')}>
                My Certificates
              </Button>
            </div>
          </div>
        )}

        {eligibilityQuery.data && (
          <OdEligibilityRestrictionModal
            open={eligModalOpen}
            onOpenChange={setEligModalOpen}
            eligibility={eligibilityQuery.data}
          />
        )}

        {/* Metrics */}
        {odQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : odQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
        ) : (
          <ResponsiveCardGrid variant="metrics">
            <StatCard label="Total Applications" value={records.length} icon={ClipboardList} />
            <StatCard
              label="Pending Review"
              value={pending.length}
              icon={Clock}
              accentTone="gold"
              badgeText={pending.length > 0 ? 'In Pipeline' : undefined}
              badgeVariant="pending"
            />
            <StatCard
              label="Approved ODs"
              value={approved.length}
              icon={CheckCircle2}
              accentTone="green"
              badgeText="HOD Signed"
              badgeVariant="approved"
            />
            <StatCard
              label="Active / Upcoming Passes"
              value={`${activePasses.length} / ${upcomingPasses.length}`}
              icon={QrCode}
              accentTone="purple"
            />
          </ResponsiveCardGrid>
        )}

        {/* Featured Live Digital Pass */}
        {livePass && (
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
              Featured Digital Pass
            </h2>
            <div className="max-w-md">
              <DigitalPassCard
                pass={livePass}
                compact
                onDownloadPdf={() => void generateDigitalPassPdf(livePass)}
              />
            </div>
          </section>
        )}

        {/* Section 55.4 Student Feature Cards */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            Student Services
          </h2>
          <ResponsiveCardGrid variant="feature">
            <FeatureCard
              title="Apply for Individual OD"
              description="Submit single-day or multi-day OD request with supporting proof."
              icon={FilePlus2}
              to="/student/apply"
              primaryEmphasis
            />
            <FeatureCard
              title="My OD Applications"
              description="View complete history, filters and approval status."
              icon={ClipboardList}
              to="/student/records"
              count={records.length}
              countLabel="total"
            />
            <FeatureCard
              title="Pending Applications"
              description="Track applications with Dept Head or HOD."
              icon={Clock}
              to="/student/records?status=pending"
              count={pending.length}
              countLabel="pending"
            />
            <FeatureCard
              title="Approved Applications"
              description="HOD-approved requests and pass records."
              icon={CheckCircle2}
              to="/student/records?status=hod_approved"
              count={approved.length}
              countLabel="approved"
            />
            <FeatureCard
              title="Rejected & Reapply"
              description="Review rejection reasons and submit up to 2 reapplications."
              icon={RefreshCw}
              to="/student/records?status=rejected"
              count={rejected.length}
              countLabel="rejected"
            />
            <FeatureCard
              title="My Digital OD Passes"
              description="Present QR passes and download official REC PDFs."
              icon={QrCode}
              to="/student/passes"
              count={passes.length}
              countLabel="issued"
            />
            <FeatureCard
              title="Active Today Passes"
              description="Passes valid for today's date window."
              icon={ShieldCheck}
              to="/student/passes?filter=active"
              count={activePasses.length}
              countLabel="active"
            />
            <FeatureCard
              title="Upcoming OD Passes"
              description="Approved passes scheduled for future dates."
              icon={Calendar}
              to="/student/passes?filter=upcoming"
              count={upcomingPasses.length}
              countLabel="upcoming"
            />
            <FeatureCard
              title="Available Events"
              description="Browse published college events and register for consolidated Event OD."
              icon={Calendar}
              to="/student/events"
            />
            <FeatureCard
              title="My Timetable"
              description="Daily and weekly schedule with OD-exempted periods."
              icon={Calendar}
              to="/student/timetable"
            />
            <FeatureCard
              title="Notifications"
              description="Approval, pass issuance and rejection alerts."
              icon={Bell}
              to="/notifications"
            />
            <FeatureCard
              title="My Profile"
              description="Account security, password and notification preferences."
              icon={User}
              to="/profile"
            />
          </ResponsiveCardGrid>
        </section>

        {/* Recent Applications */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
              Recent Applications
            </h2>
            <Link to="/student/records" className="text-xs font-semibold text-primary-container hover:underline">
              View All
            </Link>
          </div>
          {records.length === 0 ? (
            <EmptyStateCard
              title="No OD applications yet"
              description="Submit your first On-Duty application to track approvals and generate a digital QR pass."
              actionLabel="Apply for OD"
              onAction={() => (window.location.href = '/student/apply')}
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {records.slice(0, 4).map((od) => (
                <ODApplicationCard key={od.id} od={od} />
              ))}
            </ResponsiveCardGrid>
          )}
        </section>
      </div>
    </AppShell>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  QrCode,
  Search,
  User,
  Users,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  FeatureCard,
  NotificationCard,
  ResponsiveCardGrid,
  StatCard,
  TimetablePeriodCard,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  SearchableSelect,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { QrScannerCard } from '@/features/verification/QrScannerCard';
import { WeeklyTimetableGrid } from '@/components/shared/WeeklyTimetableGrid';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';
import {
  fetchFacultyOdNotifications,
  fetchFacultyTimetableApprovedOds,
  fetchTimetablePeriods,
} from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { buildVerificationUrl } from '@/utils/pdfPass';
import { extractErrorMessage, formatTime12h, getISTParts, toMinutes } from '@/lib/utils';

function useFacultyProfile(userId?: string) {
  return useQuery({
    queryKey: ['faculty-me', userId],
    enabled: Boolean(userId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('faculty')
        .select('*, departments(name)')
        .eq('user_id', userId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function FacultyDashboard() {
  const { user } = useAuth();
  const { dateStr: todayIST, dayOfWeek, timeStr } = getISTParts();
  const nowMinutes = toMinutes(timeStr);

  const facQuery = useFacultyProfile(user?.id);
  const facultyId = facQuery.data?.id;

  const ttQuery = useQuery({
    queryKey: ['faculty-tt', facultyId],
    enabled: Boolean(facultyId && isSupabaseConfigured),
    queryFn: () => fetchTimetablePeriods({ facultyId: facultyId! }),
  });

  const notifsQuery = useQuery({
    queryKey: ['faculty-od-notifs', facultyId],
    enabled: Boolean(facultyId && isSupabaseConfigured),
    queryFn: fetchFacultyOdNotifications,
  });

  const approvedOdsQuery = useQuery({
    queryKey: ['faculty-timetable-approved-ods', facultyId],
    enabled: Boolean(facultyId && isSupabaseConfigured),
    queryFn: () => fetchFacultyTimetableApprovedOds(facultyId!),
  });

  const todayPeriods = (ttQuery.data ?? []).filter((p) => p.day_of_week === dayOfWeek);
  const currentPeriod = todayPeriods.find(
    (p) => nowMinutes >= toMinutes(p.start_time) && nowMinutes <= toMinutes(p.end_time),
  );
  const todayApprovedOds = (approvedOdsQuery.data ?? []).filter(
    (o) => o.od_start_date <= todayIST && o.od_end_date >= todayIST,
  );
  const unreadNotifs = (notifsQuery.data ?? []).filter((n) => !n.is_viewed && n.is_valid);
  const uniqueStudentsOnOdToday = new Set(todayApprovedOds.map((o) => o.student_id)).size;

  // Accurate per-period unique student count from HOD-approved, non-revoked timetable overlap
  const countStudentsForPeriod = (period: {
    id: string;
    merged_period_ids?: string[];
    start_time: string;
    end_time: string;
  }) => {
    const ids = period.merged_period_ids ?? [period.id];
    return new Set(
      todayApprovedOds
        .filter(
          (o) =>
            ids.includes(o.class_timetable_id) &&
            toMinutes(o.od_start_time) < toMinutes(period.end_time) &&
            toMinutes(o.od_end_time) > toMinutes(period.start_time),
        )
        .map((o) => o.student_id),
    ).size;
  };

  return (
    <AppShell title="Faculty Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title="Academic and Teaching Overview"
          description="Manage teaching schedules, view period-specific approved OD students, and monitor class attendance."
          roleLabel="Faculty Portal"
          icon={CalendarClock}
          variant="dashboard"
          metrics={[{ label: "Today's Classes", value: todayPeriods.length }]}
        />
        {facQuery.data && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-text-primary">
                {facQuery.data.full_name}
              </h2>
              <p className="text-xs text-text-muted">
                Staff ID: {facQuery.data.staff_id} •{' '}
                {(facQuery.data.departments as { name?: string } | null)?.name}
              </p>
            </div>
            <Badge variant="gold">
              {currentPeriod
                ? `Current: ${formatTime12h(currentPeriod.start_time)} – ${formatTime12h(currentPeriod.end_time)} (${currentPeriod.subject_code})`
                : `Today: ${todayIST} IST`}
            </Badge>
          </div>
        )}

        <ResponsiveCardGrid variant="metrics">
          <StatCard
            label="Today's Assigned Classes"
            value={todayPeriods.length}
            icon={CalendarClock}
          />
          <StatCard
            label="My Students on OD Today"
            value={uniqueStudentsOnOdToday}
            icon={Users}
            accentTone="gold"
          />
          <StatCard
            label="New OD Notifications"
            value={unreadNotifs.length}
            icon={Bell}
            accentTone={unreadNotifs.length > 0 ? 'gold' : 'green'}
            badgeText={unreadNotifs.length > 0 ? 'Unread' : 'All Read'}
            badgeVariant={unreadNotifs.length > 0 ? 'pending' : 'approved'}
          />
          <StatCard
            label="Current Session"
            value={currentPeriod ? `${formatTime12h(currentPeriod.start_time)}` : 'None'}
            icon={Clock}
          />
        </ResponsiveCardGrid>

        {/* Section 55.5 Faculty Feature Cards */}
        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Today's Timetable"
            description="View today's classes with live period-specific OD student counts."
            icon={CalendarClock}
            to="/faculty/timetable/today"
            count={todayPeriods.length}
            countLabel="periods"
            primaryEmphasis
          />
          <FeatureCard
            title="Weekly Timetable"
            description="Full Mon–Sat authoritative teaching schedule."
            icon={Calendar}
            to="/faculty/timetable/weekly"
          />
          <FeatureCard
            title="My OD Notifications"
            description="Period-exact OD alerts filtered strictly to your classes."
            icon={Bell}
            to="/faculty/notifications"
            count={unreadNotifs.length}
            pendingCount={unreadNotifs.length}
          />
          <FeatureCard
            title="Class Summary & Student Search"
            description="Search assigned students, filter OD records by date, period and subject, and export reports."
            icon={Users}
            to="/faculty/class-summary"
            count={uniqueStudentsOnOdToday}
            countLabel="today"
          />
          <FeatureCard
            title="Scan QR / Verify Pass"
            description="Optical QR scanner and manual Pass ID verification."
            icon={QrCode}
            to="/faculty/verify"
          />
          <FeatureCard
            title="My Profile"
            description="Password, Phone OTP and Web Push settings."
            icon={User}
            to="/profile"
          />
        </ResponsiveCardGrid>

        {/* Today's Period Cards */}
        {todayPeriods.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
              Today&apos;s Teaching Periods ({todayIST})
            </h2>
            <ResponsiveCardGrid variant="detail">
              {todayPeriods.map((period) => {
                const isCur =
                  nowMinutes >= toMinutes(period.start_time) &&
                  nowMinutes <= toMinutes(period.end_time);
                const odCnt = countStudentsForPeriod(period);
                return (
                  <TimetablePeriodCard
                    key={period.id}
                    period={period}
                    isCurrent={isCur}
                    odCount={odCnt}
                    onViewOdList={() =>
                      (window.location.href = `/faculty/class-summary?period=${period.period_number}`)
                    }
                  />
                );
              })}
            </ResponsiveCardGrid>
          </section>
        )}
      </div>
    </AppShell>
  );
}

const DAY_LABELS: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday',
};

export function FacultyTimetablePage({ mode }: { mode: 'today' | 'weekly' }) {
  const { user } = useAuth();
  const { dateStr: todayIST, dayOfWeek, timeStr } = getISTParts();
  const nowMinutes = toMinutes(timeStr);
  const [selectedPeriod, setSelectedPeriod] = useState<{
    id: string;
    merged_period_ids?: string[];
    start_time: string;
    end_time: string;
    period_number: number;
    class_id: string;
    subject_code?: string;
    subject_name?: string;
    class_name?: string;
  } | null>(null);

  const facQuery = useFacultyProfile(user?.id);
  const ttQuery = useQuery({
    queryKey: ['faculty-tt', facQuery.data?.id],
    enabled: Boolean(facQuery.data?.id && isSupabaseConfigured),
    queryFn: () => fetchTimetablePeriods({ facultyId: facQuery.data!.id }),
  });

  const notifsQuery = useQuery({
    queryKey: ['faculty-od-notifications', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: fetchFacultyOdNotifications,
  });

  const approvedOdsQuery = useQuery({
    queryKey: ['faculty-timetable-approved-ods', facQuery.data?.id],
    enabled: Boolean(facQuery.data?.id && isSupabaseConfigured),
    queryFn: () => fetchFacultyTimetableApprovedOds(facQuery.data!.id),
  });

  const todayPeriods = useMemo(
    () =>
      (ttQuery.data ?? [])
        .filter((p) => p.day_of_week === dayOfWeek)
        .sort((a, b) => a.period_number - b.period_number),
    [ttQuery.data, dayOfWeek],
  );

  const todayApprovedOds = useMemo(
    () =>
      (approvedOdsQuery.data ?? []).filter(
        (o) => o.od_start_date <= todayIST && o.od_end_date >= todayIST,
      ),
    [approvedOdsQuery.data, todayIST],
  );

  const selectedPeriodApprovedOds = useMemo(() => {
    if (!selectedPeriod) return [];
    const ids = selectedPeriod.merged_period_ids ?? [selectedPeriod.id];
    const seen = new Set<string>();
    return todayApprovedOds.filter((o) => {
      if (!ids.includes(o.class_timetable_id)) return false;
      if (
        toMinutes(o.od_start_time) >= toMinutes(selectedPeriod.end_time) ||
        toMinutes(o.od_end_time) <= toMinutes(selectedPeriod.start_time)
      ) {
        return false;
      }
      if (seen.has(o.student_id)) return false;
      seen.add(o.student_id);
      return true;
    });
  }, [todayApprovedOds, selectedPeriod]);

  if (mode === 'today') {
    return (
      <AppShell
        title="Today's Timetable"
        breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: "Today's Timetable" }]}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-primary-container">
                {DAY_LABELS[dayOfWeek] ?? 'Today'} • {todayIST} IST
              </span>
              <h2 className="text-base font-extrabold text-text-primary">
                {facQuery.data?.full_name || user?.full_name} — Today&apos;s Classes ({todayPeriods.length})
              </h2>
            </div>
            <Link to="/faculty/timetable/weekly">
              <Button variant="outline" size="sm">
                <Calendar className="mr-1.5 h-4 w-4" />
                View Full Weekly Timetable
              </Button>
            </Link>
          </div>

          {ttQuery.isLoading ? (
            <CardSkeleton count={4} />
          ) : todayPeriods.length === 0 ? (
            <EmptyStateCard
              title="No classes scheduled today"
              description={`You have no timetable periods assigned for ${DAY_LABELS[dayOfWeek] ?? 'today'}.`}
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {todayPeriods.map((period) => {
                const isCur =
                  nowMinutes >= toMinutes(period.start_time) &&
                  nowMinutes <= toMinutes(period.end_time);
                const ids = period.merged_period_ids ?? [period.id];
                const odCnt = new Set(
                  todayApprovedOds
                    .filter(
                      (o) =>
                        ids.includes(o.class_timetable_id) &&
                        toMinutes(o.od_start_time) < toMinutes(period.end_time) &&
                        toMinutes(o.od_end_time) > toMinutes(period.start_time),
                    )
                    .map((o) => o.student_id),
                ).size;
                return (
                  <TimetablePeriodCard
                    key={period.id}
                    period={period}
                    isCurrent={isCur}
                    odCount={odCnt}
                    onViewOdList={() =>
                      setSelectedPeriod({
                        id: period.id,
                        merged_period_ids: period.merged_period_ids,
                        start_time: period.start_time,
                        end_time: period.end_time,
                        period_number: period.period_number,
                        class_id: period.class_id,
                        subject_code: period.subject_code,
                        subject_name: period.subject_name,
                        class_name: period.class_name,
                      })
                    }
                  />
                );
              })}
            </ResponsiveCardGrid>
          )}

          <Dialog open={Boolean(selectedPeriod)} onOpenChange={(o) => !o && setSelectedPeriod(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  Period {selectedPeriod?.period_number} — {selectedPeriod?.subject_code}{' '}
                  {selectedPeriod?.class_name ? `(${selectedPeriod.class_name})` : ''}
                </DialogTitle>
                <DialogDescription>
                  Students with valid HOD-approved OD overlapping this period on {todayIST}.
                </DialogDescription>
              </DialogHeader>
              {selectedPeriodApprovedOds.length === 0 ? (
                <p className="text-sm text-text-muted py-4">No students on approved OD for this period today.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container">
                    Approved OD Students ({selectedPeriodApprovedOds.length})
                  </p>
                  {selectedPeriodApprovedOds.map((o) => (
                    <div
                      key={`${o.od_record_id}-${o.student_id}`}
                      className="rounded-lg border border-border-subtle bg-surface-container-low p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-text-primary">
                            {o.student_name} ({o.roll_no})
                          </span>
                          <Badge variant="approved">{o.pass_id || 'Approved'}</Badge>
                        </div>
                        <p className="text-text-muted">
                          Section: <strong>{o.class_name}</strong> • Event: {o.event_or_reason}
                        </p>
                        <p className="text-text-muted">
                          OD Duration:{' '}
                          {o.od_start_date !== o.od_end_date
                            ? `${o.od_start_date} to ${o.od_end_date}, `
                            : `${o.od_start_date}, `}
                          {formatTime12h(o.od_start_time)} – {formatTime12h(o.od_end_time)}
                        </p>
                      </div>
                      {o.pass_id && (
                        <a
                          href={buildVerificationUrl(o.pass_id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold shrink-0"
                        >
                          View Pass
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </DialogContent>
          </Dialog>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Weekly Teaching Timetable"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'Weekly Timetable' }]}
    >
      <div className="space-y-4">
        {ttQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : (
          <WeeklyTimetableGrid
            mode="faculty"
            initialViewLayout="weekly"
            periods={ttQuery.data ?? []}
            facultyNotifications={notifsQuery.data ?? []}
            facultyApprovedOds={approvedOdsQuery.data ?? []}
            facultyNameOverride={facQuery.data?.full_name || user?.full_name}
          />
        )}
      </div>
    </AppShell>
  );
}

export function FacultyOdNotificationsPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [tab, setTab] = useState<'all' | 'new' | 'viewed' | 'revoked'>('all');
  const [dateFilter, setDateFilter] = useState('');

  const facQuery = useFacultyProfile(user?.id);
  const notifsQuery = useQuery({
    queryKey: ['faculty-od-notifs', facQuery.data?.id],
    enabled: Boolean(facQuery.data?.id && isSupabaseConfigured),
    queryFn: fetchFacultyOdNotifications,
  });

  // Live Supabase Realtime subscription scoped to this faculty member
  useEffect(() => {
    if (!facQuery.data?.id || !isSupabaseConfigured) return;
    const channel = supabase
      .channel(`faculty-od-${facQuery.data.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'faculty_od_notifications',
          filter: `faculty_id=eq.${facQuery.data.id}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['faculty-od-notifs'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [facQuery.data?.id, queryClient]);

  const handleMarkViewed = async (id: string) => {
    try {
      const { error } = await supabase
        .from('faculty_od_notifications')
        .update({ is_viewed: true, viewed_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['faculty-od-notifs'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const rows = (notifsQuery.data ?? []).filter((n) => {
    if (tab === 'new' && (n.is_viewed || !n.is_valid)) return false;
    if (tab === 'viewed' && !n.is_viewed) return false;
    if (tab === 'revoked' && n.is_valid && !n.pass_is_revoked) return false;
    if (dateFilter && n.od_date !== dateFilter) return false;
    return true;
  });

  return (
    <AppShell
      title="My OD Notifications (Timetable-Matched)"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'My OD Notifications' }]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(['all', 'new', 'viewed', 'revoked'] as const).map((t) => (
              <Button
                key={t}
                size="sm"
                variant={tab === t ? 'default' : 'outline'}
                onClick={() => setTab(t)}
              >
                {t.toUpperCase()}
              </Button>
            ))}
          </div>
          <Input
            type="date"
            aria-label="Filter by OD date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="w-44 h-10"
          />
        </div>

        {notifsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : notifsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(notifsQuery.error)} onRetry={() => notifsQuery.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyStateCard
            title="No timetable-matched OD notifications"
            description="Only students enrolled in your periods whose HOD-approved OD overlaps your class time appear here."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {rows.map((item) => (
              <NotificationCard
                key={item.id}
                item={item}
                onMarkViewed={() => void handleMarkViewed(item.id)}
                onViewPass={() => (window.location.href = `/faculty/verify?passId=${item.pass_code || ''}`)}
              />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function FacultyClassSummaryPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const { dateStr: todayIST } = getISTParts();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [date, setDate] = useState(todayIST);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [periodNum, setPeriodNum] = useState(searchParams.get('period') ?? '');

  const facQuery = useFacultyProfile(user?.id);
  const facultyId = facQuery.data?.id;

  const ttQuery = useQuery({
    queryKey: ['faculty-tt-subjects', facultyId],
    enabled: Boolean(facultyId && isSupabaseConfigured),
    queryFn: () => fetchTimetablePeriods({ facultyId: facultyId! }),
  });

  const approvedOdsQuery = useQuery({
    queryKey: ['faculty-timetable-approved-ods', facultyId],
    enabled: Boolean(facultyId && isSupabaseConfigured),
    queryFn: () => fetchFacultyTimetableApprovedOds(facultyId!),
  });

  const assignedSubjects = useMemo(() => {
    const map = new Map<string, { code: string; name: string }>();
    for (const p of ttQuery.data ?? []) {
      if (p.subject_code && !map.has(p.subject_code)) {
        map.set(p.subject_code, { code: p.subject_code, name: p.subject_name || p.subject_code });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [ttQuery.data]);

  const targetDayOfWeek = useMemo(() => {
    if (!date) return null;
    const d = new Date(`${date}T12:00:00+05:30`);
    if (Number.isNaN(d.getTime())) return null;
    const jsDay = d.getDay();
    return jsDay === 0 ? 7 : jsDay;
  }, [date]);

  const dateMatchedRows = useMemo(() => {
    const rows = approvedOdsQuery.data ?? [];
    return rows.filter((o) => {
      if (date && (o.od_start_date > date || o.od_end_date < date)) return false;
      if (targetDayOfWeek !== null && o.day_of_week !== targetDayOfWeek) return false;
      if (periodNum && o.period_number !== Number(periodNum)) return false;
      return true;
    });
  }, [approvedOdsQuery.data, date, targetDayOfWeek, periodNum]);

  const classOptions = useMemo(
    () =>
      Array.from(
        new Set(dateMatchedRows.map((r) => r.class_name || `Sec ${r.section}`).filter(Boolean)),
      ).sort(),
    [dateMatchedRows],
  );

  const filteredRows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return dateMatchedRows
      .filter((r) => {
        if (subjectFilter && r.subject_code !== subjectFilter) return false;
        const clsLabel = r.class_name || `Sec ${r.section}`;
        if (classFilter && clsLabel !== classFilter) return false;
        if (
          q &&
          !r.student_name.toLowerCase().includes(q) &&
          !(r.register_number || '').toLowerCase().includes(q) &&
          !(r.roll_no || '').toLowerCase().includes(q) &&
          !r.subject_code.toLowerCase().includes(q) &&
          !r.subject_name.toLowerCase().includes(q) &&
          !(r.pass_id || '').toLowerCase().includes(q) &&
          !(r.event_or_reason || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.period_number - b.period_number || (a.roll_no || '').localeCompare(b.roll_no || ''));
  }, [dateMatchedRows, filters.search, subjectFilter, classFilter]);

  const uniqueStudents = useMemo(
    () => new Set(filteredRows.map((r) => r.student_id)).size,
    [filteredRows],
  );

  const handleFiltersChange = (next: FilterState) => {
    setFilters(next);
    const isCleared =
      !next.search &&
      !next.department &&
      !next.odType &&
      next.statuses.length === 0 &&
      !next.fromDate &&
      !next.toDate;
    if (isCleared && filters.search) {
      setSubjectFilter('');
      setClassFilter('');
      setPeriodNum('');
    }
  };

  const handleExport = async (kind: 'csv' | 'excel' | 'pdf') => {
    if (filteredRows.length === 0) return;
    if (kind === 'csv') {
      exportRecordsToCsv(
        `faculty_class_summary_${date}.csv`,
        filteredRows.map((r) => ({
          register_number: r.register_number,
          roll_no: r.roll_no,
          student_name: r.student_name,
          section: r.section,
          group_batch: r.teaching_group,
          period: `P${r.period_number} (${formatTime12h(r.session_start_time)} - ${formatTime12h(r.session_end_time)})`,
          subject: `${r.subject_code} - ${r.subject_name}`,
          od_reason: r.event_or_reason,
          pass_id: r.pass_id,
          status: 'HOD Approved',
        })),
      );
      return;
    }

    const columns = [
      { key: 'reg', header: 'Register No', isTextId: true },
      { key: 'name', header: 'Student Name' },
      { key: 'sec', header: 'Section' },
      { key: 'grp', header: 'Group / Batch' },
      { key: 'sub', header: 'Subject' },
      { key: 'timing', header: 'Session Timing' },
      { key: 'reason', header: 'OD Reason / Event' },
      { key: 'pass', header: 'OD Pass ID', isTextId: true },
      { key: 'status', header: 'Approval Status' },
    ];
    const rows = filteredRows.map((r) => ({
      reg: r.register_number || r.roll_no,
      name: r.student_name,
      sec: r.section || r.class_name,
      grp: r.teaching_group || 'ALL',
      sub: `${r.subject_code} — ${r.subject_name}`,
      timing: `P${r.period_number} (${formatTime12h(r.session_start_time)} – ${formatTime12h(r.session_end_time)})`,
      reason: r.event_or_reason,
      pass: r.pass_id,
      status: 'HOD Approved',
    }));

    const opts = {
      reportTitle: `Class Summary & Student OD Attendance (${date})`,
      filename: `faculty_class_summary_${date}.${kind === 'excel' ? 'xlsx' : 'pdf'}`,
      context: {
        role: 'faculty' as const,
        generatedBy: user?.full_name || 'Faculty',
        department: 'Information Technology',
        reportingPeriod: date,
        appliedFilters: [
          `Date=${date}`,
          subjectFilter ? `Subject=${subjectFilter}` : null,
          classFilter ? `Class=${classFilter}` : null,
          periodNum ? `Period=P${periodNum}` : null,
        ]
          .filter(Boolean)
          .join(', '),
        totalRecords: rows.length,
      },
      columns,
      rows,
    };

    if (kind === 'excel') {
      await exportUnifiedReportExcel(opts);
    } else {
      await exportUnifiedReportPdf(opts);
    }
  };

  return (
    <AppShell
      title="Class Summary & Student Search"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'Class Summary' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={handleFiltersChange}
          matchingCount={filteredRows.length}
          showDepartment={false}
          showStatus={false}
          showAcademicFilters={false}
          showOdFields={false}
          placeholder="Search student, register no, roll no, subject, event, pass ID..."
          extraContent={
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
                  Date
                </label>
                <Input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="h-11 rounded-xl"
                />
              </div>
              <SearchableSelect
                label="Assigned Subject"
                value={subjectFilter}
                onChange={setSubjectFilter}
                options={[
                  { value: '', label: 'All My Subjects' },
                  ...assignedSubjects.map((sub) => ({
                    value: sub.code,
                    label: `${sub.code} — ${sub.name}`,
                  })),
                ]}
              />
              {classOptions.length > 0 && (
                <SearchableSelect
                  label="Class / Section"
                  value={classFilter}
                  onChange={setClassFilter}
                  options={[
                    { value: '', label: 'All Classes' },
                    ...classOptions.map((c) => ({ value: c, label: c })),
                  ]}
                />
              )}
            </div>
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="lavender">
              {uniqueStudents} Unique Student(s) on HOD-Approved OD
            </Badge>
            {periodNum && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setPeriodNum('')}>
                Clear Period P{periodNum}
              </Button>
            )}
          </div>
          {filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('csv')}>
                Export CSV
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('excel')}>
                Export Excel
              </Button>
              <Button type="button" size="sm" onClick={() => void handleExport('pdf')}>
                Export PDF
              </Button>
            </div>
          )}
        </div>

        {facQuery.isLoading || approvedOdsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : facQuery.isError || approvedOdsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(
              facQuery.error || approvedOdsQuery.error,
              'Unable to load approved OD attendance for your classes.',
            )}
            onRetry={() => {
              void facQuery.refetch();
              void approvedOdsQuery.refetch();
            }}
          />
        ) : filteredRows.length === 0 ? (
          <EmptyStateCard
            title="No students on OD for selected date/period"
            description="Only HOD-approved ODs overlapping your assigned teaching periods are shown."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filteredRows.map((row) => (
              <div
                key={`${row.class_timetable_id}-${row.od_record_id}`}
                className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-text-primary truncate">{row.student_name}</h4>
                    <p className="font-inter text-xs font-semibold text-primary-container">
                      {row.register_number} • Sec {row.section} • Group {row.teaching_group || 'ALL'}
                    </p>
                  </div>
                  <Badge variant="approved" className="shrink-0">
                    <CheckCircle2 className="h-3 w-3" />
                    {row.pass_id}
                  </Badge>
                </div>
                <p className="text-xs text-text-muted">
                  P{row.period_number} • {row.subject_code} ({row.subject_name})
                </p>
                <p className="text-xs font-semibold text-primary">
                  Session: {formatTime12h(row.session_start_time)} – {formatTime12h(row.session_end_time)} • OD: {formatTime12h(row.od_start_time)} – {formatTime12h(row.od_end_time)}
                </p>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-on-surface-variant truncate">{row.event_or_reason}</span>
                  <Badge variant="lavender" className="shrink-0">HOD Approved</Badge>
                </div>
              </div>
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function FacultyStudentSearchPage() {
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<Array<{ id: string; full_name: string; roll_no: string; section: string; year_of_study: number }>>([]);
  const [searching, setSearching] = useState(false);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true);
    try {
      const q = queryText.trim();
      const { data, error } = await supabase
        .from('students')
        .select('id, full_name, roll_no, section, year_of_study')
        .or(`roll_no.ilike.%${q}%,full_name.ilike.%${q}%`)
        .limit(20);
      if (error) throw error;
      setResults(data ?? []);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  return (
    <AppShell
      title="Authorized Student Search"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'Student Search' }]}
    >
      <div className="space-y-4">
        <form onSubmit={handleSearch} className="flex gap-2 max-w-xl">
          <Input
            placeholder="Search assigned class students by Roll No or Name..."
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            required
          />
          <Button type="submit" disabled={searching}>
            <Search className="h-4 w-4" />
            Search
          </Button>
        </form>

        <ResponsiveCardGrid variant="detail">
          {results.map((st) => (
            <div key={st.id} className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm">{st.full_name}</h4>
                <Badge variant="lavender">{st.roll_no}</Badge>
              </div>
              <p className="text-xs text-text-muted mt-1">
                Year {st.year_of_study} • Section {st.section}
              </p>
            </div>
          ))}
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function FacultyVerifyPassPage() {
  return (
    <AppShell
      title="Verify OD Pass (QR & Manual ID)"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'Verify Pass' }]}
    >
      <div className="max-w-xl mx-auto">
        <QrScannerCard />
      </div>
    </AppShell>
  );
}

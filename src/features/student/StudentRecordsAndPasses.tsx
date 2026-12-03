import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ApprovalTimelineCard,
  CardSkeleton,
  DigitalPassCard,
  EmptyStateCard,
  ErrorStateCard,
  ODApplicationCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  applyOdFilters,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { MAX_REAPPLY_ATTEMPTS } from '@/lib/constants';
import { WeeklyTimetableGrid } from '@/components/shared/WeeklyTimetableGrid';
import { fetchOdApplications, fetchTimetablePeriods } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { generateDigitalPassPdf } from '@/utils/pdfPass';
import { computePassValidity } from '@/utils/passValidity';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication, OdPass, OdStatus } from '@/types/domain';

export function StudentRecordsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const statusParam = searchParams.get('status');
  const initialStatuses: OdStatus[] =
    statusParam === 'pending'
      ? [
          'pending_class_incharge',
          'pending_mentor',
          'pending_event_head',
          'pending_ahod',
          'pending_hod',
          'pending_department',
          'department_approved',
        ]
      : statusParam
        ? [statusParam as OdStatus]
        : [];

  const [filters, setFilters] = useState<FilterState>({
    ...EMPTY_FILTERS,
    statuses: initialStatuses,
  });
  const [reapplyTarget, setReapplyTarget] = useState<OdApplication | null>(null);
  const [detailTarget, setDetailTarget] = useState<OdApplication | null>(null);
  const [reapplyReason, setReapplyReason] = useState('');
  const [reapplying, setReapplying] = useState(false);

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id')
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

  const filtered = applyOdFilters(odQuery.data ?? [], filters);

  const handleReapply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reapplyTarget) return;
    setReapplying(true);
    try {
      const { error } = await supabase.rpc('reapply_od_application', {
        p_rejected_od_id: reapplyTarget.id,
        p_reason: reapplyReason.trim(),
      });
      if (error) throw error;
      toast.success('OD reapplication submitted.');
      setReapplyTarget(null);
      setReapplyReason('');
      await queryClient.invalidateQueries({ queryKey: ['student-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setReapplying(false);
    }
  };

  return (
    <AppShell
      title="My OD Records"
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My OD Records' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          showAcademicFilters={false}
        />

        {odQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : odQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No matching OD records"
            description="Submit a new OD request or clear your active filters."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => {
              const attemptsLeft = Math.max(0, MAX_REAPPLY_ATTEMPTS - od.reapply_count);
              return (
                <ODApplicationCard
                  key={od.id}
                  od={od}
                  onViewDetails={() => setDetailTarget(od)}
                  actions={
                    <>
                      {od.status === 'rejected' &&
                        (attemptsLeft > 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReapplyTarget(od);
                              setReapplyReason(od.reason);
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Reapply ({attemptsLeft} left)
                          </Button>
                        ) : (
                          <span className="text-[11px] font-semibold text-status-rejected">
                            Max attempts reached. Contact HOD directly.
                          </span>
                        ))}
                      {od.pass && (
                        <Button size="sm" onClick={() => void generateDigitalPassPdf(od.pass!)}>
                          Download Pass
                        </Button>
                      )}
                    </>
                  }
                />
              );
            })}
          </ResponsiveCardGrid>
        )}
      </div>

      <Dialog open={Boolean(reapplyTarget)} onOpenChange={(o) => !o && setReapplyTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reapply Rejected OD</DialogTitle>
            <DialogDescription>
              Original rejection history is preserved. Update your justification and resubmit.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReapply} className="space-y-3 mt-2">
            <textarea
              required
              rows={4}
              value={reapplyReason}
              onChange={(e) => setReapplyReason(e.target.value)}
              className="w-full rounded-lg border border-[#E0E0E0] p-3 text-sm"
            />
            <Button type="submit" className="w-full" disabled={reapplying}>
              {reapplying ? 'Resubmitting...' : 'Submit Reapplication'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detailTarget)} onOpenChange={(o) => !o && setDetailTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{detailTarget?.event_or_activity_name}</DialogTitle>
            <DialogDescription>
              Stage-by-stage approval timeline and remarks
            </DialogDescription>
          </DialogHeader>
          {detailTarget && <ApprovalTimelineCard od={detailTarget} />}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export function StudentPassesPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const initialFilter = searchParams.get('filter') || 'all';
  const [validityFilter, setValidityFilter] = useState(initialFilter);
  const [search, setSearch] = useState('');
  const [odTypeFilter, setOdTypeFilter] = useState('');
  const [odCategoryFilter, setOdCategoryFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState<
    'priority' | 'upcoming_first' | 'newest_issued' | 'oldest_issued' | 'event_az' | 'od_date' | 'status'
  >('priority');
  const [fullScreenPass, setFullScreenPass] = useState<OdPass | null>(null);

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id')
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

  const allPasses = (odQuery.data ?? [])
    .map((r) => r.pass)
    .filter((p): p is OdPass => Boolean(p));

  const getValidity = (p: OdPass) =>
    computePassValidity({
      startDate: p.start_date,
      endDate: p.end_date,
      startTime: p.start_time,
      endTime: p.end_time,
      isRevoked: p.is_revoked,
    });

  const priorityRank = (v: ReturnType<typeof getValidity>): number => {
    if (v === 'active_today_in_window' || v === 'active_today_outside_window') return 0;
    if (v === 'upcoming') return 1;
    if (v === 'expired') return 2;
    return 3; // revoked
  };

  const visiblePasses = allPasses
    .filter((p) => {
      const v = getValidity(p);
      if (validityFilter === 'active' && v !== 'active_today_in_window' && v !== 'active_today_outside_window') return false;
      if (validityFilter === 'upcoming' && v !== 'upcoming') return false;
      if (validityFilter === 'expired' && v !== 'expired') return false;
      if (validityFilter === 'revoked' && v !== 'revoked') return false;
      if (odTypeFilter && p.od_type !== odTypeFilter) return false;
      if (odCategoryFilter && p.application_category !== odCategoryFilter) return false;
      if (fromDate && p.end_date < fromDate) return false;
      if (toDate && p.start_date > toDate) return false;
      const q = search.trim().toLowerCase();
      if (q && !`${p.pass_id} ${p.event_or_activity_name} ${p.reason}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'upcoming_first') {
        const va = getValidity(a) === 'upcoming' ? 0 : 1;
        const vb = getValidity(b) === 'upcoming' ? 0 : 1;
        if (va !== vb) return va - vb;
        return a.start_date.localeCompare(b.start_date);
      }
      if (sortBy === 'newest_issued') return b.approved_at.localeCompare(a.approved_at);
      if (sortBy === 'oldest_issued') return a.approved_at.localeCompare(b.approved_at);
      if (sortBy === 'event_az') return a.event_or_activity_name.localeCompare(b.event_or_activity_name);
      if (sortBy === 'od_date') return b.start_date.localeCompare(a.start_date);
      if (sortBy === 'status') return priorityRank(getValidity(a)) - priorityRank(getValidity(b));

      // Default Priority: Active -> Upcoming (nearest first) -> Expired (most recent first) -> Revoked (most recent first)
      const va = getValidity(a);
      const vb = getValidity(b);
      const ra = priorityRank(va);
      const rb = priorityRank(vb);
      if (ra !== rb) return ra - rb;
      if (ra === 1) return a.start_date.localeCompare(b.start_date);
      return b.end_date.localeCompare(a.end_date);
    });

  return (
    <AppShell
      title="My Digital OD Passes"
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Passes' }]}
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <input
            type="search"
            placeholder="Search Pass ID or Event..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="lg:col-span-2 h-10 rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
          />
          <select
            value={validityFilter}
            onChange={(e) => setValidityFilter(e.target.value)}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs font-semibold"
          >
            <option value="all">All Pass Statuses</option>
            <option value="active">Active Today</option>
            <option value="upcoming">Upcoming</option>
            <option value="expired">Expired</option>
            <option value="revoked">Revoked</option>
          </select>
          <select
            value={odTypeFilter}
            onChange={(e) => setOdTypeFilter(e.target.value)}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs"
          >
            <option value="">All OD Types</option>
            <option value="individual">Individual OD</option>
            <option value="event">Event OD</option>
          </select>
          <select
            value={odCategoryFilter}
            onChange={(e) => setOdCategoryFilter(e.target.value)}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs"
          >
            <option value="">All Modes</option>
            <option value="advance">Advance</option>
            <option value="retrospective">Retrospective</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="h-10 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs font-semibold"
          >
            <option value="priority">Sort: Smart Priority</option>
            <option value="upcoming_first">Upcoming First</option>
            <option value="newest_issued">Newest Issued First</option>
            <option value="oldest_issued">Oldest Issued First</option>
            <option value="event_az">Event Name (A–Z)</option>
            <option value="od_date">OD Date (Latest)</option>
            <option value="status">Pass Status</option>
          </select>
          <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs"
            />
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs"
            />
            {(search || validityFilter !== 'all' || odTypeFilter || odCategoryFilter || fromDate || toDate) && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearch('');
                  setValidityFilter('all');
                  setOdTypeFilter('');
                  setOdCategoryFilter('');
                  setFromDate('');
                  setToDate('');
                }}
              >
                Clear Filters
              </Button>
            )}
            <span className="ml-auto text-xs font-bold text-primary">{visiblePasses.length} passes</span>
          </div>
        </div>

        {odQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : visiblePasses.length === 0 ? (
          <EmptyStateCard
            title="No digital OD passes found"
            description="Digital QR passes are issued automatically upon final HOD approval."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {visiblePasses.map((pass) => (
              <DigitalPassCard
                key={pass.id}
                pass={pass}
                onDownloadPdf={() => void generateDigitalPassPdf(pass)}
                onOpenFullScreen={() => setFullScreenPass(pass)}
              />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>

      {/* Full-Screen Mobile QR View */}
      <Dialog open={Boolean(fullScreenPass)} onOpenChange={(o) => !o && setFullScreenPass(null)}>
        <DialogContent className="max-w-md p-2 sm:p-4">
          {fullScreenPass && (
            <DigitalPassCard
              pass={fullScreenPass}
              onDownloadPdf={() => void generateDigitalPassPdf(fullScreenPass)}
            />
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export function StudentTimetablePage() {
  const { user } = useAuth();

  const studentQuery = useQuery({
    queryKey: ['student-me', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id, class_id')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const ttQuery = useQuery({
    queryKey: ['student-timetable', studentQuery.data?.class_id],
    enabled: Boolean(studentQuery.data?.class_id && isSupabaseConfigured),
    queryFn: () => fetchTimetablePeriods({ classId: studentQuery.data!.class_id! }),
  });

  const odQuery = useQuery({
    queryKey: ['student-ods', studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ studentId: studentQuery.data!.id }),
  });

  const approvedPasses = (odQuery.data ?? [])
    .filter((o) => o.status === 'hod_approved' && o.pass)
    .map((o) => o.pass!);

  return (
    <AppShell
      title="My Class Timetable"
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Timetable' }]}
    >
      {ttQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : (ttQuery.data ?? []).length === 0 ? (
        <EmptyStateCard
          title="No timetable periods published"
          description="Ask your Class Incharge or System Administrator to publish your class timetable."
        />
      ) : (
        <WeeklyTimetableGrid
          mode="student"
          periods={ttQuery.data ?? []}
          studentPasses={approvedPasses}
        />
      )}
    </AppShell>
  );
}

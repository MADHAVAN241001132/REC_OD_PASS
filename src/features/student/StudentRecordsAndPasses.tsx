import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, ClipboardList, Pencil, QrCode, RefreshCw, Trash2 } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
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
  SearchableSelect,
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
  const [deleteTarget, setDeleteTarget] = useState<OdApplication | null>(null);
  const [deleting, setDeleting] = useState(false);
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

  const handleCancelUnapproved = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const { error } = await supabase.rpc('student_cancel_od_record', {
        p_od_record_id: deleteTarget.id,
        p_reason: 'Cancelled by student before review',
      });
      if (error) throw error;
      toast.success('OD application cancelled and removed from reviewer queues.');
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['student-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell
      title="My OD Records"
      hideAutoHeader
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My OD Records' }]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="My OD Records"
          description="Track all your submitted OD applications, review stage-by-stage approvals, and edit or cancel unapproved requests."
          roleLabel="Student OD Tracking"
          icon={ClipboardList}
          metrics={[{ label: 'Matching Records', value: filtered.length }]}
        />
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
              const isEditableUnapproved =
                od.od_type === 'individual' &&
                (od.status === 'pending_class_incharge' || od.status === 'pending_event_head') &&
                !od.class_incharge_approved_at &&
                !od.mentor_approved_at &&
                !od.event_head_verified_at &&
                !od.ahod_approved_at &&
                !od.hod_approved_at &&
                (od.approvals?.length ?? 0) === 0;
              return (
                <ODApplicationCard
                  key={od.id}
                  od={od}
                  onViewDetails={() => setDetailTarget(od)}
                  actions={
                    <>
                      {isEditableUnapproved && (
                        <>
                          <Link to={`/student/apply?editId=${od.id}`}>
                            <Button size="sm" variant="outline">
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          </Link>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => setDeleteTarget(od)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        </>
                      )}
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

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Unapproved OD Application</DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel and remove &ldquo;{deleteTarget?.event_or_activity_name}&rdquo;?
              This action is audited and removes the request from reviewer queues.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Keep Application
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleCancelUnapproved()} disabled={deleting}>
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? 'Cancelling...' : 'Confirm Delete'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
      hideAutoHeader
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Passes' }]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="My Digital OD Passes"
          description="Access your HOD-approved digital OD passes, QR verification tokens, and downloadable PDFs."
          roleLabel="Verified Digital Passes"
          icon={QrCode}
          metrics={[{ label: 'Issued Passes', value: visiblePasses.length }]}
        />
        <AdvancedFilters
          value={{
            ...EMPTY_FILTERS,
            search,
            odType: odTypeFilter,
            odCategory: odCategoryFilter,
            fromDate,
            toDate,
          }}
          onChange={(next) => {
            setSearch(next.search);
            setOdTypeFilter(next.odType);
            setOdCategoryFilter(next.odCategory ?? '');
            setFromDate(next.fromDate);
            setToDate(next.toDate);
          }}
          matchingCount={visiblePasses.length}
          showDepartment={false}
          showStatus={false}
          showAcademicFilters={false}
          showOdFields
          placeholder="Search Pass ID or Event..."
          extraContent={
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SearchableSelect
                label="Pass Validity Status"
                searchable={false}
                value={validityFilter}
                onChange={setValidityFilter}
                options={[
                  { value: 'all', label: 'All Pass Statuses' },
                  { value: 'active', label: 'Active Today' },
                  { value: 'upcoming', label: 'Upcoming' },
                  { value: 'expired', label: 'Expired' },
                  { value: 'revoked', label: 'Revoked' },
                ]}
              />
              <SearchableSelect
                label="Pass Priority Sort"
                searchable={false}
                value={sortBy}
                onChange={(v) => setSortBy((v || 'priority') as typeof sortBy)}
                options={[
                  { value: 'priority', label: 'Smart Priority (Active → Upcoming → Expired → Revoked)' },
                  { value: 'upcoming_first', label: 'Upcoming Nearest First' },
                  { value: 'newest_issued', label: 'Newest Issued First' },
                  { value: 'oldest_issued', label: 'Oldest Issued First' },
                  { value: 'od_date', label: 'OD Date' },
                  { value: 'event_az', label: 'Event Name (A–Z)' },
                  { value: 'status', label: 'Pass Status' },
                ]}
              />
            </div>
          }
        />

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
    queryKey: ['student-timetable', studentQuery.data?.id, studentQuery.data?.class_id],
    enabled: Boolean(studentQuery.data?.id && isSupabaseConfigured),
    queryFn: () =>
      fetchTimetablePeriods({
        studentId: studentQuery.data!.id,
        classId: studentQuery.data!.class_id ?? undefined,
      }),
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
      hideAutoHeader
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Timetable' }]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="My Personal Timetable"
          description="Dynamic timetable generated from your actual subject enrollments, teaching groups, and lab batches with approved OD overlays."
          roleLabel="Student Schedule"
          icon={Calendar}
        />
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
      </div>
    </AppShell>
  );
}

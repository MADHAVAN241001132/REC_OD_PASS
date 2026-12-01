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
  TimetablePeriodCard,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { DAYS_OF_WEEK, MAX_REAPPLY_ATTEMPTS } from '@/lib/constants';
import { fetchOdApplications, fetchTimetablePeriods } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { generateDigitalPassPdf } from '@/utils/pdfPass';
import { computePassValidity } from '@/utils/passValidity';
import { extractErrorMessage, getISTParts, toMinutes } from '@/lib/utils';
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

  const filtered = (odQuery.data ?? []).filter((r) => {
    if (filters.odType && r.od_type !== filters.odType) return false;
    if (filters.statuses.length > 0 && !filters.statuses.includes(r.status)) return false;
    if (filters.fromDate && r.end_date < filters.fromDate) return false;
    if (filters.toDate && r.start_date > filters.toDate) return false;
    const q = filters.search.trim().toLowerCase();
    if (q && !`${r.event_or_activity_name} ${r.reason}`.toLowerCase().includes(q)) return false;
    return true;
  });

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
  const filter = searchParams.get('filter') || 'all';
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

  const visiblePasses = allPasses.filter((p) => {
    if (filter === 'all') return true;
    const v = computePassValidity({
      startDate: p.start_date,
      endDate: p.end_date,
      startTime: p.start_time,
      endTime: p.end_time,
      isRevoked: p.is_revoked,
    });
    if (filter === 'active') return v === 'active_today_in_window' || v === 'active_today_outside_window';
    if (filter === 'upcoming') return v === 'upcoming';
    return true;
  });

  return (
    <AppShell
      title="My Digital OD Passes"
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Passes' }]}
    >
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
  const { dayOfWeek, timeStr } = getISTParts();
  const [selectedDay, setSelectedDay] = useState(dayOfWeek <= 6 ? dayOfWeek : 1);
  const nowMinutes = toMinutes(timeStr);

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

  const dayPeriods = (ttQuery.data ?? []).filter((p) => p.day_of_week === selectedDay);

  return (
    <AppShell
      title="My Class Timetable"
      breadcrumbs={[{ label: 'Student', to: '/student/dashboard' }, { label: 'My Timetable' }]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {DAYS_OF_WEEK.map((d) => (
            <Button
              key={d.value}
              size="sm"
              variant={selectedDay === d.value ? 'default' : 'outline'}
              onClick={() => setSelectedDay(d.value)}
            >
              {d.label}
            </Button>
          ))}
        </div>

        {ttQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : dayPeriods.length === 0 ? (
          <EmptyStateCard
            title="No timetable periods for this day"
            description="Ask your Class Admin or System Administrator to publish your class timetable."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {dayPeriods.map((period) => {
              const isCurrent =
                selectedDay === dayOfWeek &&
                nowMinutes >= toMinutes(period.start_time) &&
                nowMinutes <= toMinutes(period.end_time);
              return (
                <TimetablePeriodCard
                  key={period.id}
                  period={period}
                  isCurrent={isCurrent}
                />
              );
            })}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

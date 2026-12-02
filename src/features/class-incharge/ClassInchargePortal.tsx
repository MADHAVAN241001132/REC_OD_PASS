import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckSquare,
  ClipboardList,
  User,
  Users,
} from 'lucide-react';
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
import { Label } from '@/components/ui/label';
import {
  ApprovalRequestCard,
  CardSkeleton,
  EmptyStateCard,
  FeatureCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
  StudentCard,
  TimetablePeriodCard,
} from '@/components/shared/cards';
import {
  fetchOdApplications,
  fetchTimetablePeriods,
} from '@/services/passproofService';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { DAYS_OF_WEEK } from '@/lib/constants';
import { extractErrorMessage, getISTParts } from '@/lib/utils';
import type { OdApplication, StudentRecord } from '@/types/domain';

function useAssignedClass(userId?: string) {
  return useQuery({
    queryKey: ['class-incharge-assignment', userId],
    enabled: Boolean(userId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('class_admin_assignments')
        .select('*, classes(*, departments(name), academic_years(label))')
        .eq('user_id', userId!)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function ClassInchargeDashboard() {
  const { user } = useAuth();
  const { dateStr: todayIST } = getISTParts();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as {
    id: string;
    display_name: string;
    department_id: string;
    departments?: { name?: string };
    academic_years?: { label?: string };
  } | null;

  const studentsQuery = useQuery({
    queryKey: ['ci-students', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, departments(name), classes(display_name)')
        .eq('class_id', cls!.id)
        .order('roll_no');
      if (error) throw error;
      return (data ?? []) as StudentRecord[];
    },
  });

  const odsQuery = useQuery({
    queryKey: ['ci-ods', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const classOds = (odsQuery.data ?? []).filter((o) => o.class_id === cls?.id);
  const pendingQueue = classOds.filter((o) => o.status === 'pending_class_incharge');
  const onOdToday = classOds.filter(
    (o) => o.status === 'hod_approved' && o.start_date <= todayIST && o.end_date >= todayIST,
  );
  const upcomingOd = classOds.filter((o) => o.status === 'hod_approved' && o.start_date > todayIST);

  return (
    <AppShell title="Class Incharge Dashboard">
      <div className="space-y-6">
        {cls && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-primary-container">
                Assigned Class
              </span>
              <h2 className="text-lg font-extrabold text-text-primary">
                {cls.departments?.name} — {cls.display_name}
              </h2>
              <p className="text-xs text-text-muted">
                Academic Year: {cls.academic_years?.label}
              </p>
            </div>
          </div>
        )}

        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Total Class Students" value={studentsQuery.data?.length ?? 0} icon={Users} />
          <StatCard
            label="Pending Advance ODs"
            value={pendingQueue.length}
            icon={CheckSquare}
            accentTone="gold"
          />
          <StatCard label="On OD Today" value={onOdToday.length} icon={ClipboardList} accentTone="green" />
          <StatCard label="Upcoming Approved ODs" value={upcomingOd.length} icon={Calendar} />
        </ResponsiveCardGrid>

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Advance OD Queue (Level 1)"
            description="Review 1st-level Advance OD applications from your class students."
            icon={CheckSquare}
            to="/class-incharge/pending"
            count={pendingQueue.length}
            countLabel="pending"
          />
          <FeatureCard
            title="Class Students"
            description="View student roster and OD participation."
            icon={Users}
            to="/class-incharge/students"
            count={studentsQuery.data?.length ?? 0}
            countLabel="students"
          />
          <FeatureCard
            title="Class Timetable"
            description="View published class schedule across Monday–Saturday."
            icon={BookOpen}
            to="/class-incharge/timetable"
          />
          <FeatureCard
            title="OD Analytics"
            description="Monitor class-level OD approval trends."
            icon={BarChart3}
            to="/class-incharge/analytics"
          />
          <FeatureCard
            title="Notifications"
            description="Institutional updates and alerts."
            icon={Building2}
            to="/notifications"
          />
          <FeatureCard
            title="Profile"
            description="View your staff account details."
            icon={User}
            to="/profile"
          />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function ClassInchargePendingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as { id: string } | null;

  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const odsQuery = useQuery({
    queryKey: ['ci-pending-ods', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ statuses: ['pending_class_incharge'] }),
  });

  const pendingList = (odsQuery.data ?? []).filter((o) => !cls?.id || o.class_id === cls.id);
  const prb = useProofReviewAndBulk(user?.id, 'class_incharge');
  const selectedList = pendingList.filter((o) => prb.selectedIds[o.id]);

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
  };

  const handleApprove = async (od: OdApplication) => {
    setBusyId(od.id);
    try {
      const { error } = await supabase.rpc('class_incharge_decide_od', {
        p_od_record_id: od.id,
        p_decision: 'approve',
        p_remarks: 'Approved by Class Incharge',
      });
      if (error) throw error;
      toast.success('Advance OD forwarded to Mentor.');
      await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
      await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget || rejectReason.trim().length < 3) {
      toast.error('Enter a rejection reason.');
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      const { error } = await supabase.rpc('class_incharge_decide_od', {
        p_od_record_id: rejectTarget.id,
        p_decision: 'reject',
        p_remarks: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success('Advance OD rejected.');
      setRejectTarget(null);
      setRejectReason('');
      await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
      await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell
      title="Class Incharge — Advance OD Queue"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Advance OD Queue' },
      ]}
    >
      <div className="space-y-4">
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : pendingList.length === 0 ? (
          <EmptyStateCard
            title="No pending Advance OD requests"
            description="All 1st-level Advance OD applications for your class have been reviewed."
          />
        ) : (
          <>
            <BulkApprovalBar
              selectedCount={selectedList.length}
              filteredCount={pendingList.length}
              eligibleSelectedCount={selectedList.filter((o) => prb.isProofViewed(o)).length}
              eligibleFilteredCount={pendingList.filter((o) => prb.isProofViewed(o)).length}
              allPageSelected={pendingList.length > 0 && pendingList.every((o) => prb.selectedIds[o.id])}
              onSelectAllPage={(c) => prb.selectAllPage(pendingList, c)}
              onClearSelection={prb.clearSelection}
              busy={prb.bulkBusy}
              onApproveSelected={async () => {
                const res = await prb.runBulkApprove(selectedList);
                await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
                return res;
              }}
              onApproveAllFiltered={async () => {
                const res = await prb.runBulkApprove(pendingList);
                await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
                return res;
              }}
            />
            <ResponsiveCardGrid variant="detail">
              {pendingList.map((od) => (
                <ApprovalRequestCard
                  key={od.id}
                  od={od}
                  mode="class_incharge"
                  proofViewed={prb.isProofViewed(od)}
                  selectable
                  selected={Boolean(prb.selectedIds[od.id])}
                  onSelectChange={(c) => prb.toggleSelect(od.id, c)}
                  busy={busyId === od.id || prb.bulkBusy}
                  onViewProof={() => handleViewProof(od)}
                  onApprove={() => handleApprove(od)}
                  onReject={() => setRejectTarget(od)}
                />
              ))}
            </ResponsiveCardGrid>
          </>
        )}

        <ProofDocumentViewer
          open={prb.viewerState.open}
          onOpenChange={prb.setViewerOpen}
          fileName={prb.viewerState.fileName}
          mimeType={prb.viewerState.mimeType}
          url={prb.viewerState.url}
          onViewed={() => void prb.handleViewerViewed()}
        />

        <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reject Advance OD</DialogTitle>
              <DialogDescription>
                Provide a clear rejection reason for {rejectTarget?.student_name}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="ci-reject-reason">Rejection Reason</Label>
              <textarea
                id="ci-reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-surface-container-low p-3 text-sm"
                placeholder="Reason for rejecting this Advance OD..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleReject} disabled={busyId !== null}>
                Confirm Rejection
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

export function ClassInchargeStudentsPage() {
  const { user } = useAuth();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as { id: string; display_name: string } | null;

  const studentsQuery = useQuery({
    queryKey: ['ci-students', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, departments(name), classes(display_name)')
        .eq('class_id', cls!.id)
        .order('roll_no');
      if (error) throw error;
      return (data ?? []) as StudentRecord[];
    },
  });

  return (
    <AppShell
      title="Class Students"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Class Students' },
      ]}
    >
      {studentsQuery.isLoading ? (
        <CardSkeleton count={6} />
      ) : (studentsQuery.data ?? []).length === 0 ? (
        <EmptyStateCard title="No students in class" description="No active students assigned." />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(studentsQuery.data ?? []).map((st) => (
            <StudentCard key={st.id} student={st} />
          ))}
        </ResponsiveCardGrid>
      )}
    </AppShell>
  );
}

export function ClassInchargeTimetablePage() {
  const { user } = useAuth();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as { id: string } | null;
  const [day, setDay] = useState(1);

  const periodsQuery = useQuery({
    queryKey: ['ci-timetable', cls?.id, day],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchTimetablePeriods({ classId: cls!.id, dayOfWeek: day }),
  });

  return (
    <AppShell
      title="Class Timetable"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Timetable' },
      ]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {DAYS_OF_WEEK.map((d) => (
            <Button
              key={d.value}
              size="sm"
              variant={day === d.value ? 'default' : 'outline'}
              onClick={() => setDay(d.value)}
            >
              {d.label}
            </Button>
          ))}
        </div>
        {periodsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : (periodsQuery.data ?? []).length === 0 ? (
          <EmptyStateCard title="No timetable entries" description="No periods published for this day." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {(periodsQuery.data ?? []).map((p) => (
              <TimetablePeriodCard key={p.id} period={p} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function ClassInchargeAnalyticsPage() {
  const { user } = useAuth();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as { id: string } | null;

  const odsQuery = useQuery({
    queryKey: ['ci-analytics-ods', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const classOds = (odsQuery.data ?? []).filter((o) => o.class_id === cls?.id);

  return (
    <AppShell
      title="Class OD Analytics"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Analytics' },
      ]}
    >
      <div className="space-y-4">
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Total Class ODs" value={classOds.length} icon={ClipboardList} />
          <StatCard
            label="HOD Approved"
            value={classOds.filter((o) => o.status === 'hod_approved').length}
            icon={CheckSquare}
            accentTone="green"
          />
          <StatCard
            label="Rejected"
            value={classOds.filter((o) => o.status === 'rejected').length}
            icon={BarChart3}
            accentTone="red"
          />
        </ResponsiveCardGrid>
        <ResponsiveCardGrid variant="detail">
          {classOds.slice(0, 12).map((od) => (
            <ODApplicationCard key={od.id} od={od} />
          ))}
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

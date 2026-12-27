import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BarChart3,
  Building2,
  Calendar,
  CheckSquare,
  ClipboardList,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
  XCircle,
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
} from '@/components/shared/cards';
import { fetchOdApplications } from '@/services/passproofService';
import {
  getAuthorityCardInfo,
  isApprovedByAuthority,
  isRejectedByAuthority,
} from '@/utils/authorityRecords';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { UrgentOdAlertBanner } from '@/components/shared/UrgentOdAlertBanner';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { RevokeOdDialog } from '@/components/shared/RevokeOdDialog';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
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

  const classOds = (odsQuery.data ?? []).filter((o) => o.class_id === cls?.id && o.od_type !== 'event');
  const pendingQueue = classOds.filter((o) => o.status === 'pending_class_incharge');
  const onOdToday = classOds.filter(
    (o) => o.status === 'hod_approved' && o.start_date <= todayIST && o.end_date >= todayIST,
  );
  const upcomingOd = classOds.filter((o) => o.status === 'hod_approved' && o.start_date > todayIST);

  return (
    <AppShell title="Class Incharge Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title="Class Management Centre"
          description="Monitor assigned class students and review Advance OD applications before Mentor forwarding."
          roleLabel="Class Incharge Portal"
          icon={CheckSquare}
          variant="dashboard"
          metrics={[{ label: 'Pending Approvals', value: pendingQueue.length }]}
        />
        <UrgentOdAlertBanner role="class_incharge" />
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
            pendingCount={pendingQueue.length}
            primaryEmphasis
          />
          <FeatureCard
            title="Approved Records"
            description="OD applications accepted and forwarded by you."
            icon={ShieldCheck}
            to="/class-incharge/approved"
            count={classOds.filter((o) => isApprovedByAuthority(o, user?.id, 'class_incharge')).length}
            countLabel="approved"
          />
          <FeatureCard
            title="Rejected & Revoked"
            description="Review rejected applications and revoked passes."
            icon={ShieldAlert}
            to="/class-incharge/revoked"
            count={classOds.filter((o) => o.status === 'revoked').length}
            countLabel="revoked"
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
  const cls = assignQuery.data?.classes as {
    id: string;
    departments?: { name?: string };
  } | null;

  const [filters, setFilters] = useState<FilterState>({ ...EMPTY_FILTERS, sortBy: 'priority' });
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const odsQuery = useQuery({
    queryKey: ['ci-pending-ods', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ statuses: ['pending_class_incharge'] }),
  });

  const pendingList = useMemo(
    () => (odsQuery.data ?? []).filter((o) => o.od_type !== 'event' && (!cls?.id || o.class_id === cls.id)),
    [odsQuery.data, cls?.id],
  );
  const prb = useProofReviewAndBulk(user?.id, 'class_incharge');
  const reviewedMap = useMemo(
    () => Object.fromEntries(pendingList.map((o) => [o.id, prb.isProofViewed(o)])),
    [pendingList, prb],
  );
  const filteredList = useMemo(
    () => applyOdFilters(pendingList, filters, reviewedMap),
    [pendingList, filters, reviewedMap],
  );
  const selectedList = filteredList.filter((o) => prb.selectedIds[o.id]);

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
  };

  const handleApprove = async (od: OdApplication) => {
    setBusyId(od.id);
    try {
      const { error } = await supabase.rpc('class_incharge_decide_od', {
        p_od_record_id: od.id,
        p_decision: 'approve',
        p_remarks: 'Accepted & Forwarded to Mentor',
      });
      if (error) throw error;
      toast.success('Accepted & Forwarded to Mentor.');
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
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredList.length}
          showDepartment={false}
          lockedDepartmentName={cls?.departments?.name}
          showProofStatus
          showAcademicFilters={false}
          placeholder="Search student, roll no, event, or purpose..."
        />

        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filteredList.length === 0 ? (
          <EmptyStateCard
            title="No pending Advance OD requests"
            description="No 1st-level Advance OD applications match the current filters."
          />
        ) : (
          <>
            <BulkApprovalBar
              selectedCount={selectedList.length}
              filteredCount={filteredList.length}
              eligibleSelectedCount={selectedList.filter((o) => prb.isProofViewed(o)).length}
              eligibleFilteredCount={filteredList.filter((o) => prb.isProofViewed(o)).length}
              allPageSelected={filteredList.length > 0 && filteredList.every((o) => prb.selectedIds[o.id])}
              onSelectAllPage={(c) => prb.selectAllPage(filteredList, c)}
              onSelectAllFiltered={() => prb.selectAllFiltered(filteredList)}
              onClearSelection={prb.clearSelection}
              candidates={filteredList}
              isProofViewed={prb.isProofViewed}
              busy={prb.bulkBusy}
              actionLabel="Accept & Forward to Mentor"
              onApproveSelected={async () => {
                const res = await prb.runBulkApprove(selectedList);
                await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
                return res;
              }}
              onApproveAllFiltered={async () => {
                const res = await prb.runBulkApprove(filteredList);
                await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
                return res;
              }}
              onIntelligentApprove={async (ids, opts) => {
                const res = await prb.runIntelligentBulkApprove(ids, opts);
                await queryClient.invalidateQueries({ queryKey: ['ci-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
                return res;
              }}
            />
            <ResponsiveCardGrid variant="detail">
              {filteredList.map((od) => (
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
  const cls = assignQuery.data?.classes as {
    id: string;
    display_name: string;
    departments?: { name?: string };
  } | null;
  const [filters, setFilters] = useState<FilterState>({ ...EMPTY_FILTERS, sortBy: 'priority' });

  const studentsQuery = useQuery({
    queryKey: ['ci-class-students', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('*, departments(name), classes(display_name)')
        .eq('class_id', cls!.id)
        .order('roll_no');
      if (error) throw error;
      return ((data ?? []) as Array<
        StudentRecord & { departments?: { name?: string }; classes?: { display_name?: string } }
      >).map((st) => ({
        ...st,
        department_name: st.departments?.name ?? st.department_name ?? cls?.departments?.name,
        class_name: st.classes?.display_name ?? st.class_name ?? cls?.display_name,
      })) as StudentRecord[];
    },
  });

  const filteredStudents = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = studentsQuery.data ?? [];
    if (!q) return list;
    return list.filter(
      (st) =>
        st.full_name.toLowerCase().includes(q) ||
        st.roll_no.toLowerCase().includes(q) ||
        (st.email ?? '').toLowerCase().includes(q),
    );
  }, [studentsQuery.data, filters.search]);

  return (
    <AppShell
      title="Class Students"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Class Students' },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredStudents.length}
          showDepartment={false}
          lockedDepartmentName={cls?.departments?.name}
          showStatus={false}
          showAcademicFilters={false}
          showOdFields={false}
          placeholder="Search student by name, roll number, or email..."
        />

        {studentsQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : filteredStudents.length === 0 ? (
          <EmptyStateCard title="No students in class" description="No students match your search." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filteredStudents.map((st) => (
              <StudentCard key={st.id} student={st} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function ClassInchargeRecordsPage({
  mode,
}: {
  mode: 'approved' | 'rejected' | 'revoked';
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as {
    id: string;
    departments?: { name?: string };
  } | null;
  const [filters, setFilters] = useState<FilterState>({ ...EMPTY_FILTERS, sortBy: 'priority' });
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['ci-records', mode, cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const scoped = useMemo(() => {
    const classOds = (odsQuery.data ?? []).filter(
      (o) => o.class_id === cls?.id && o.od_type !== 'event',
    );
    if (mode === 'approved') {
      return classOds.filter((o) => isApprovedByAuthority(o, user?.id, 'class_incharge'));
    }
    if (mode === 'rejected') {
      return classOds.filter((o) => isRejectedByAuthority(o, user?.id, 'class_incharge'));
    }
    return classOds.filter((o) => o.status === 'revoked');
  }, [odsQuery.data, cls?.id, mode, user?.id]);

  const filtered = useMemo(() => applyOdFilters(scoped, filters), [scoped, filters]);

  const title =
    mode === 'approved'
      ? 'Approved Class ODs'
      : mode === 'rejected'
        ? 'Rejected Class ODs'
        : 'Revoked Class Passes';

  return (
    <AppShell
      title={title}
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: title },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          lockedDepartmentName={cls?.departments?.name}
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title={`No ${mode} records`}
            description="No class OD records match the current filters."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => {
              const summary =
                mode === 'approved' || mode === 'rejected'
                  ? getAuthorityCardInfo(od, user?.id, 'class_incharge', mode)
                  : null;
              return (
                <ODApplicationCard
                  key={od.id}
                  od={od}
                  authoritySummary={summary}
                  actions={
                    summary?.canWithdraw ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => setRevokeTarget(od)}
                      >
                        <XCircle className="mr-1 h-3.5 w-3.5" />
                        Withdraw My Approval
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
          </ResponsiveCardGrid>
        )}

        <RevokeOdDialog
          od={revokeTarget}
          actingRole="class_incharge"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['ci-records'] });
            await queryClient.invalidateQueries({ queryKey: ['ci-ods'] });
          }}
        />
      </div>
    </AppShell>
  );
}

export function ClassInchargeAnalyticsPage() {
  const { user } = useAuth();
  const assignQuery = useAssignedClass(user?.id);
  const cls = assignQuery.data?.classes as {
    id: string;
    departments?: { name?: string };
  } | null;
  const [filters, setFilters] = useState<FilterState>({ ...EMPTY_FILTERS, sortBy: 'priority' });

  const odsQuery = useQuery({
    queryKey: ['ci-analytics-ods', cls?.id],
    enabled: Boolean(cls?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const classOds = useMemo(
    () => (odsQuery.data ?? []).filter((o) => o.class_id === cls?.id),
    [odsQuery.data, cls?.id],
  );
  const filteredOds = useMemo(() => applyOdFilters(classOds, filters), [classOds, filters]);

  return (
    <AppShell
      title="Class OD Analytics"
      breadcrumbs={[
        { label: 'Class Incharge', to: '/class-incharge/dashboard' },
        { label: 'Analytics' },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredOds.length}
          showDepartment={false}
          lockedDepartmentName={cls?.departments?.name}
          showStatus
          showAcademicFilters
        />
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Matching Class ODs" value={filteredOds.length} icon={ClipboardList} />
          <StatCard
            label="HOD Approved"
            value={filteredOds.filter((o) => o.status === 'hod_approved').length}
            icon={CheckSquare}
            accentTone="green"
          />
          <StatCard
            label="Rejected"
            value={filteredOds.filter((o) => o.status === 'rejected').length}
            icon={BarChart3}
            accentTone="red"
          />
          <StatCard
            label="Revoked"
            value={filteredOds.filter((o) => o.status === 'revoked').length}
            icon={ShieldAlert}
            accentTone="gold"
          />
        </ResponsiveCardGrid>
        <ResponsiveCardGrid variant="detail">
          {filteredOds.slice(0, 24).map((od) => (
            <ODApplicationCard key={od.id} od={od} />
          ))}
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

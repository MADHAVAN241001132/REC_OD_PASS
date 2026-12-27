import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Bell,
  CheckCircle2,
  CheckSquare,
  GraduationCap,
  ShieldAlert,
  ShieldCheck,
  User,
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
import {
  fetchOdApplications,
  fetchStudentsList,
} from '@/services/passproofService';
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
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

export function AhodDashboard() {
  const { user } = useAuth();
  const ahodDeptId = user?.roles.find((r) => r.role === 'ahod')?.department_id ?? null;
  const odsQuery = useQuery({
    queryKey: ['ahod-ods', ahodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const all = (odsQuery.data ?? []).filter(
    (o) => !ahodDeptId || o.department_id === ahodDeptId,
  );
  const pending = all.filter((o) => o.status === 'pending_ahod' || o.status === 'pending_department');
  const approved = all.filter((o) => isApprovedByAuthority(o, user?.id, 'ahod'));
  const rejected = all.filter((o) => isRejectedByAuthority(o, user?.id, 'ahod'));
  const revoked = all.filter((o) => o.status === 'revoked');

  return (
    <AppShell title="AHOD Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title="Department OD Review Centre"
          description="Review Advance, Retrospective, and Event Head group OD requests and forward eligible applications to HOD."
          roleLabel="AHOD Portal"
          icon={ShieldCheck}
          variant="dashboard"
          metrics={[{ label: 'Awaiting Review', value: pending.length }]}
        />
        <UrgentOdAlertBanner role="ahod" />
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Pending AHOD Review" value={pending.length} icon={CheckSquare} accentTone="gold" />
          <StatCard label="Advance Queue" value={pending.filter((o) => o.application_category !== 'retrospective').length} icon={ShieldCheck} />
          <StatCard label="Retrospective Queue" value={pending.filter((o) => o.application_category === 'retrospective').length} icon={CheckCircle2} accentTone="green" />
          <StatCard label="Rejected" value={rejected.length} icon={XCircle} accentTone="red" />
        </ResponsiveCardGrid>

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Pending OD Requests"
            description="Review Advance & Retrospective OD applications before HOD digital signature."
            icon={CheckSquare}
            to="/ahod/pending"
            count={pending.length}
            countLabel="pending"
            pendingCount={pending.length}
            primaryEmphasis
          />
          <FeatureCard
            title="Approved Records"
            description="OD requests forwarded to HOD or signed."
            icon={ShieldCheck}
            to="/ahod/approved"
            count={approved.length}
            countLabel="approved"
          />
          <FeatureCard
            title="Rejected Records"
            description="OD requests rejected at AHOD or other stages."
            icon={XCircle}
            to="/ahod/rejected"
            count={rejected.length}
            countLabel="rejected"
          />
          <FeatureCard
            title="Revoked Passes"
            description="Passes revoked by AHOD, HOD, or other authorities."
            icon={ShieldAlert}
            to="/ahod/revoked"
            count={revoked.length}
            countLabel="revoked"
          />
          <FeatureCard title="Student Records" description="View department student directory." icon={GraduationCap} to="/ahod/students" />
          <FeatureCard title="Notifications" description="View alerts and updates." icon={Bell} to="/notifications" />
          <FeatureCard title="Profile" description="Manage your staff account." icon={User} to="/profile" />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function AhodListPage({
  mode,
}: {
  mode: 'pending' | 'approved' | 'rejected' | 'revoked';
}) {
  const { user } = useAuth();
  const ahodRole = user?.roles.find((r) => r.role === 'ahod');
  const ahodDeptId = ahodRole?.department_id ?? null;
  const ahodDeptName = ahodRole?.department_name ?? undefined;
  const queryClient = useQueryClient();
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'advance' | 'retrospective'>('all');
  const [filters, setFilters] = useState<FilterState>(
    mode === 'pending' ? { ...EMPTY_FILTERS, sortBy: 'priority' } : EMPTY_FILTERS,
  );
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const prb = useProofReviewAndBulk(user?.id, 'ahod');

  const odsQuery = useQuery({
    queryKey: ['ahod-list', mode, ahodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const scopedList = useMemo(() => {
    return (odsQuery.data ?? []).filter((o) => {
      if (ahodDeptId && o.department_id !== ahodDeptId) return false;
      if (categoryFilter !== 'all' && o.application_category !== categoryFilter) return false;
      if (mode === 'pending') return o.od_type !== 'event' && (o.status === 'pending_ahod' || o.status === 'pending_department');
      if (mode === 'approved') return isApprovedByAuthority(o, user?.id, 'ahod');
      if (mode === 'rejected') return isRejectedByAuthority(o, user?.id, 'ahod');
      return o.status === 'revoked';
    });
  }, [odsQuery.data, ahodDeptId, categoryFilter, mode, user?.id]);

  const reviewedMap = useMemo(
    () => Object.fromEntries(scopedList.map((o) => [o.id, prb.isProofViewed(o)])),
    [scopedList, prb],
  );
  const filtered = useMemo(
    () => applyOdFilters(scopedList, filters, mode === 'pending' ? reviewedMap : undefined),
    [scopedList, filters, mode, reviewedMap],
  );

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
  };
  const selectedList = filtered.filter((o) => prb.selectedIds[o.id]);

  const handleApprove = async (od: OdApplication) => {
    setBusyId(od.id);
    try {
      const { error } = await supabase.rpc('ahod_decide_od', {
        p_od_record_id: od.id,
        p_decision: 'approve',
        p_remarks: 'Accepted & Forwarded to HOD',
      });
      if (error) throw error;
      toast.success('Accepted & Forwarded to HOD.');
      await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
      await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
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
      const { error } = await supabase.rpc('ahod_decide_od', {
        p_od_record_id: rejectTarget.id,
        p_decision: 'reject',
        p_remarks: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success('OD application rejected.');
      setRejectTarget(null);
      setRejectReason('');
      await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
      await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const titles = {
    pending: 'Pending AHOD Review',
    approved: 'AHOD Approved Records',
    rejected: 'Rejected OD Records',
    revoked: 'Revoked OD Passes',
  };

  return (
    <AppShell
      title={titles[mode]}
      breadcrumbs={[{ label: 'AHOD', to: '/ahod/dashboard' }, { label: titles[mode] }]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {(['all', 'advance', 'retrospective'] as const).map((cat) => (
            <Button
              key={cat}
              size="sm"
              variant={categoryFilter === cat ? 'default' : 'outline'}
              onClick={() => setCategoryFilter(cat)}
            >
              {cat === 'all' ? 'All Categories' : cat === 'advance' ? 'Advance OD' : 'Retrospective OD'}
            </Button>
          ))}
        </div>

        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          lockedDepartmentName={ahodDeptName}
          showProofStatus={mode === 'pending'}
          showAcademicFilters
        />

        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard title="No records found" description="Nothing in this queue." />
        ) : mode === 'pending' ? (
          <>
            <BulkApprovalBar
              selectedCount={selectedList.length}
              filteredCount={filtered.length}
              eligibleSelectedCount={selectedList.filter((o) => prb.isProofViewed(o)).length}
              eligibleFilteredCount={filtered.filter((o) => prb.isProofViewed(o)).length}
              allPageSelected={filtered.length > 0 && filtered.every((o) => prb.selectedIds[o.id])}
              onSelectAllPage={(c) => prb.selectAllPage(filtered, c)}
              onSelectAllFiltered={() => prb.selectAllFiltered(filtered)}
              onClearSelection={prb.clearSelection}
              candidates={filtered}
              isProofViewed={prb.isProofViewed}
              busy={prb.bulkBusy}
              actionLabel="Accept & Forward to HOD"
              onApproveSelected={async () => {
                const res = await prb.runBulkApprove(selectedList);
                await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
                await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
                return res;
              }}
              onApproveAllFiltered={async () => {
                const res = await prb.runBulkApprove(filtered);
                await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
                await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
                return res;
              }}
              onIntelligentApprove={async (ids, opts) => {
                const res = await prb.runIntelligentBulkApprove(ids, opts);
                await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
                await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
                return res;
              }}
            />
            <ResponsiveCardGrid variant="detail">
              {filtered.map((od) => (
                <ApprovalRequestCard
                  key={od.id}
                  od={od}
                  mode="ahod"
                  proofViewed={od.od_type === 'event' || prb.isProofViewed(od)}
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
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => {
              const summary =
                mode === 'approved' || mode === 'rejected'
                  ? getAuthorityCardInfo(od, user?.id, 'ahod', mode)
                  : null;
              return (
                <ODApplicationCard
                  key={od.id}
                  od={od}
                  authoritySummary={summary}
                  actions={
                    summary?.canWithdraw ? (
                      <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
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
          actingRole="ahod"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['ahod-list'] });
            await queryClient.invalidateQueries({ queryKey: ['ahod-ods'] });
          }}
        />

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
              <DialogTitle>Reject OD Application</DialogTitle>
              <DialogDescription>
                Enter rejection reason for {rejectTarget?.student_name}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="ahod-reject-reason">Rejection Reason</Label>
              <textarea
                id="ahod-reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-surface-container-low p-3 text-sm"
                placeholder="Reason for rejection..."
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

export function AhodStudentsPage() {
  const { user } = useAuth();
  const ahodRole = user?.roles.find((r) => r.role === 'ahod');
  const ahodDeptId = ahodRole?.department_id ?? undefined;
  const ahodDeptName = ahodRole?.department_name ?? undefined;
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const studentsQuery = useQuery({
    queryKey: ['ahod-students', ahodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchStudentsList(ahodDeptId),
  });

  const filteredStudents = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = (studentsQuery.data ?? []).filter((st) => {
      if (filters.yearOfStudy && String(st.year_of_study ?? '') !== filters.yearOfStudy) return false;
      if (filters.section && !(st.section ?? '').toUpperCase().includes(filters.section.toUpperCase())) return false;
      if (!q) return true;
      return (
        st.full_name.toLowerCase().includes(q) ||
        st.roll_no.toLowerCase().includes(q) ||
        (st.email ?? '').toLowerCase().includes(q) ||
        (st.class_name ?? '').toLowerCase().includes(q)
      );
    });
    if (filters.sortBy === 'student_az') {
      return [...list].sort((a, b) => a.full_name.localeCompare(b.full_name));
    }
    return list;
  }, [studentsQuery.data, filters]);

  return (
    <AppShell
      title="Department Student Records"
      breadcrumbs={[{ label: 'AHOD', to: '/ahod/dashboard' }, { label: 'Students' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredStudents.length}
          showDepartment={false}
          lockedDepartmentName={ahodDeptName}
          showStatus={false}
          showAcademicFilters
          showOdFields={false}
          placeholder="Search student by name, roll no, email, or class..."
        />
        {studentsQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : filteredStudents.length === 0 ? (
          <EmptyStateCard title="No students match your filters" description="Try clearing or adjusting your search criteria." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filteredStudents.slice(0, 90).map((st) => (
              <StudentCard key={st.id} student={st} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

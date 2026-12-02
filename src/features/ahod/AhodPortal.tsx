import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bell, CheckCircle2, CheckSquare, GraduationCap, ShieldCheck, User, XCircle } from 'lucide-react';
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
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

export function AhodDashboard() {
  const odsQuery = useQuery({
    queryKey: ['ahod-ods'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const all = odsQuery.data ?? [];
  const pending = all.filter((o) => o.status === 'pending_ahod' || o.status === 'pending_department');
  const approved = all.filter((o) => o.ahod_approved_at || o.status === 'pending_hod' || o.status === 'hod_approved');
  const rejected = all.filter((o) => o.status === 'rejected' && (o.rejected_role === 'ahod' || !o.rejected_role));

  return (
    <AppShell title="AHOD Dashboard">
      <div className="space-y-6">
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
          <FeatureCard title="Student Records" description="View department student directory." icon={GraduationCap} to="/ahod/students" />
          <FeatureCard title="Notifications" description="View alerts and updates." icon={Bell} to="/notifications" />
          <FeatureCard title="Profile" description="Manage your staff account." icon={User} to="/profile" />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function AhodListPage({ mode }: { mode: 'pending' | 'approved' | 'rejected' }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'advance' | 'retrospective'>('all');
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const prb = useProofReviewAndBulk(user?.id, 'ahod');

  const odsQuery = useQuery({
    queryKey: ['ahod-list', mode],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const filtered = (odsQuery.data ?? []).filter((o) => {
    if (categoryFilter !== 'all' && o.application_category !== categoryFilter) return false;
    if (mode === 'pending') return o.status === 'pending_ahod' || o.status === 'pending_department';
    if (mode === 'approved') return Boolean(o.ahod_approved_at) || o.status === 'pending_hod' || o.status === 'hod_approved';
    return o.status === 'rejected';
  });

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
        p_remarks: 'Recommended by AHOD for HOD digital signature',
      });
      if (error) throw error;
      toast.success('OD forwarded to HOD for digital signature.');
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
              onClearSelection={prb.clearSelection}
              busy={prb.bulkBusy}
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
            />
            <ResponsiveCardGrid variant="detail">
              {filtered.map((od) => (
                <ApprovalRequestCard
                  key={od.id}
                  od={od}
                  mode="ahod"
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
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard key={od.id} od={od} />
            ))}
          </ResponsiveCardGrid>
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
  const studentsQuery = useQuery({
    queryKey: ['ahod-students'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchStudentsList(),
  });

  return (
    <AppShell
      title="Department Student Records"
      breadcrumbs={[{ label: 'AHOD', to: '/ahod/dashboard' }, { label: 'Students' }]}
    >
      {studentsQuery.isLoading ? (
        <CardSkeleton count={6} />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(studentsQuery.data ?? []).slice(0, 60).map((st) => (
            <StudentCard key={st.id} student={st} />
          ))}
        </ResponsiveCardGrid>
      )}
    </AppShell>
  );
}

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Activity,
  Ban,
  BarChart3,
  Bell,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  PenTool,
  QrCode,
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
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ApprovalRequestCard,
  CardSkeleton,
  DigitalPassCard,
  EmptyStateCard,
  ErrorStateCard,
  FeatureCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import {
  createSignedProofUrl,
  fetchActiveHodSignature,
  fetchOdApplications,
} from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { computePassValidity } from '@/utils/passValidity';
import { generateDigitalPassPdf } from '@/utils/pdfPass';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication, OdPass } from '@/types/domain';

export function HodDashboard() {
  const odQuery = useQuery({
    queryKey: ['hod-all-ods'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const records = odQuery.data ?? [];
  const pendingFinal = records.filter(
    (r) => r.status === 'pending_hod' || r.status === 'department_approved',
  );
  const approved = records.filter((r) => r.status === 'hod_approved');
  const rejected = records.filter((r) => r.status === 'rejected');
  const revoked = records.filter((r) => r.status === 'revoked');
  const passes = approved
    .map((r) => r.pass)
    .filter((p): p is OdPass => Boolean(p));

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
  const expiredPasses = passes.filter(
    (p) =>
      computePassValidity({
        startDate: p.start_date,
        endDate: p.end_date,
        startTime: p.start_time,
        endTime: p.end_time,
        isRevoked: p.is_revoked,
      }) === 'expired',
  );

  return (
    <AppShell title="HOD Dashboard">
      <div className="space-y-6">
        {odQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : odQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
        ) : (
          <ResponsiveCardGrid variant="metrics">
            <StatCard
              label="Pending Final Approval"
              value={pendingFinal.length}
              icon={CheckSquare}
              accentTone="gold"
              badgeText={pendingFinal.length > 0 ? 'Awaiting HOD' : 'Clear'}
              badgeVariant="pending"
            />
            <StatCard
              label="Final Approved Passes"
              value={approved.length}
              icon={ShieldCheck}
              accentTone="green"
            />
            <StatCard
              label="Active Today / Upcoming"
              value={`${activePasses.length} / ${upcomingPasses.length}`}
              icon={QrCode}
            />
            <StatCard
              label="Rejected / Revoked"
              value={`${rejected.length} / ${revoked.length}`}
              icon={ShieldAlert}
              accentTone="red"
            />
          </ResponsiveCardGrid>
        )}

        {/* Section 55.7 HOD Portal Feature Cards */}
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            HOD Governance &amp; Approvals
          </h2>
          <ResponsiveCardGrid variant="feature">
            <FeatureCard
              title="Pending Final Approvals"
              description="Review AHOD-recommended ODs, inspect proof, and apply your HOD digital signature."
              icon={CheckSquare}
              to="/hod/pending"
              count={pendingFinal.length}
              pendingCount={pendingFinal.length}
              primaryEmphasis
            />
            <FeatureCard
              title="Approved OD Records"
              description="All HOD-approved OD records and issued passes."
              icon={CheckCircle2}
              to="/hod/approved"
              count={approved.length}
              countLabel="approved"
            />
            <FeatureCard
              title="Active & Upcoming Passes"
              description="Currently active and upcoming digital passes."
              icon={QrCode}
              to="/hod/approved"
              count={activePasses.length + upcomingPasses.length}
              countLabel="active/upcoming"
            />
            <FeatureCard
              title="Expired Passes"
              description="Completed OD passes whose end date has elapsed."
              icon={Clock}
              to="/hod/approved?validity=expired"
              count={expiredPasses.length}
              countLabel="expired"
            />
            <FeatureCard
              title="Rejected Applications"
              description="Applications rejected at Department Head or HOD stage."
              icon={XCircle}
              to="/hod/rejected"
              count={rejected.length}
              countLabel="rejected"
            />
            <FeatureCard
              title="Revoked Passes"
              description="Revoked passes with mandatory audit justification."
              icon={Ban}
              to="/hod/revoked"
              count={revoked.length}
              countLabel="revoked"
            />
            <FeatureCard
              title="Department Analytics"
              description="Live trends, ratios and frequent OD insights."
              icon={BarChart3}
              to="/hod/analytics"
            />
            <FeatureCard
              title="Reports & Exports"
              description="Download official PDF, Excel and CSV dossiers."
              icon={FileText}
              to="/hod/reports"
            />
            <FeatureCard
              title="Audit Logs"
              description="Immutable approval, proof-view and revocation trail."
              icon={Activity}
              to="/hod/audit-logs"
            />
            <FeatureCard
              title="Notifications"
              description="Dept-approved alerts and governance notices."
              icon={Bell}
              to="/notifications"
            />
            <FeatureCard
              title="HOD Digital Signature"
              description="Draw or upload your official digital signature for final OD pass issuance."
              icon={PenTool}
              to="/hod/signature"
            />
            <FeatureCard
              title="My Profile"
              description="Security, password and Web Push preferences."
              icon={User}
              to="/profile"
            />
          </ResponsiveCardGrid>
        </section>
      </div>
    </AppShell>
  );
}

export function HodPendingApprovalsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [viewedProofIds, setViewedProofIds] = useState<Record<string, boolean>>({});
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingQuery = useQuery({
    queryKey: ['hod-pending'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications({ statuses: ['pending_hod', 'department_approved'] }),
  });

  const activeSigQuery = useQuery({
    queryKey: ['hod-active-signature', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchActiveHodSignature(user!.id),
  });

  // Also load existing server-side proof_view_logs for current user
  const proofLogsQuery = useQuery({
    queryKey: ['hod-proof-logs', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('proof_view_logs')
        .select('od_record_id, attachment_id')
        .eq('viewer_id', user!.id);
      if (error) throw error;
      return data ?? [];
    },
  });

  const handleViewProof = async (od: OdApplication) => {
    const proof = od.attachments?.find(
      (a) =>
        a.is_current &&
        (a.attachment_kind === 'supporting_proof' || a.attachment_kind === 'event_document'),
    );
    if (!proof) {
      toast.error('No supporting proof document found. Final approval is blocked.');
      return;
    }

    try {
      const url = await createSignedProofUrl(proof.bucket_id, proof.storage_path);
      window.open(url, '_blank', 'noopener,noreferrer');

      const { error } = await supabase.rpc('acknowledge_proof_view', {
        p_od_record_id: od.id,
        p_attachment_id: proof.id,
      });
      if (error) throw error;

      setViewedProofIds((prev) => ({ ...prev, [od.id]: true }));
      await queryClient.invalidateQueries({ queryKey: ['hod-proof-logs'] });
      toast.success('Supporting proof opened and acknowledged.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleFinalApprove = async (od: OdApplication) => {
    if (!activeSigQuery.data) {
      toast.error('Please configure your HOD Digital Signature first.');
      return;
    }

    setBusyId(od.id);
    try {
      const { data, error: rpcErr } = await supabase.rpc('hod_sign_and_approve_od', {
        p_od_record_id: od.id,
        p_remarks: 'Digitally signed and approved by HOD',
      });
      if (rpcErr) throw rpcErr;

      const res = data as { pass_id?: string; approval_reference?: string };
      toast.success(
        `Digitally signed & approved! Pass ${res?.pass_id ?? ''} issued (${res?.approval_reference ?? ''}).`,
      );
      await queryClient.invalidateQueries({ queryKey: ['hod-pending'] });
      await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
    } catch (err) {
      toast.error(
        extractErrorMessage(
          err,
          'Unable to complete final approval. The application has not been approved. Retry or contact the administrator.',
        ),
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    setBusyId(rejectTarget.id);
    try {
      const { error } = await supabase.rpc('hod_reject_od', {
        p_od_record_id: rejectTarget.id,
        p_reason: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success('Application rejected.');
      setRejectTarget(null);
      setRejectReason('');
      await queryClient.invalidateQueries({ queryKey: ['hod-pending'] });
      await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
    } catch (err) {
      toast.error(
        extractErrorMessage(
          err,
          'Unable to complete final approval. The application has not been approved. Retry or contact the administrator.',
        ),
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell
      title="HOD — Pending Final Approvals"
      breadcrumbs={[{ label: 'HOD', to: '/hod/dashboard' }, { label: 'Pending Approvals' }]}
    >
      {!activeSigQuery.isLoading && !activeSigQuery.data && (
        <div className="mb-4 rounded-xl border border-[#FFE082] bg-[#FFF8E1] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#795900]">
          <span>
            <strong>HOD Digital Signature Required:</strong> Draw or upload your signature before signing and approving OD passes.
          </span>
          <a
            href="/hod/signature"
            className="rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold"
          >
            Configure Signature
          </a>
        </div>
      )}
      {pendingQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : pendingQuery.isError ? (
        <ErrorStateCard message={extractErrorMessage(pendingQuery.error)} onRetry={() => pendingQuery.refetch()} />
      ) : (pendingQuery.data ?? []).length === 0 ? (
        <EmptyStateCard
          title="No pending final approvals"
          description="AHOD-recommended requests awaiting HOD digital signature will appear here."
        />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(pendingQuery.data ?? []).map((od) => {
            const currentProof = od.attachments?.find(
              (a) =>
                a.is_current &&
                (a.attachment_kind === 'supporting_proof' ||
                  a.attachment_kind === 'event_document'),
            );
            const serverViewed = Boolean(
              currentProof &&
                (proofLogsQuery.data ?? []).some(
                  (l) => l.od_record_id === od.id && l.attachment_id === currentProof.id,
                ),
            );
            const isProofViewed = Boolean(viewedProofIds[od.id] || serverViewed);

            return (
              <ApprovalRequestCard
                key={od.id}
                od={od}
                mode="hod"
                proofViewed={isProofViewed}
                hasActiveSignature={Boolean(activeSigQuery.data)}
                busy={busyId === od.id}
                onViewProof={() => void handleViewProof(od)}
                onApprove={() => void handleFinalApprove(od)}
                onReject={() => setRejectTarget(od)}
              />
            );
          })}
        </ResponsiveCardGrid>
      )}

      {/* Reject Modal */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject OD Application (HOD)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-2">
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter meaningful rejection reason (minimum 10 characters)..."
              className="w-full rounded-lg border border-[#E0E0E0] p-3 text-sm"
            />
            <Button
              variant="destructive"
              className="w-full"
              disabled={rejectReason.trim().length < 10 || busyId !== null}
              onClick={() => void handleReject()}
            >
              Confirm Rejection
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export function HodApprovedAndRevokedPage({
  mode,
}: {
  mode: 'approved' | 'rejected' | 'revoked';
}) {
  const queryClient = useQueryClient();
  const [revokePassTarget, setRevokePassTarget] = useState<OdPass | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const odQuery = useQuery({
    queryKey: ['hod-records', mode],
    enabled: isSupabaseConfigured,
    queryFn: () =>
      fetchOdApplications({
        statuses:
          mode === 'approved'
            ? ['hod_approved']
            : mode === 'rejected'
              ? ['rejected']
              : ['revoked'],
      }),
  });

  const handleRevoke = async () => {
    if (!revokePassTarget) return;
    setRevoking(true);
    try {
      const { error } = await supabase.rpc('revoke_od_pass', {
        p_od_pass_id: revokePassTarget.id,
        p_reason: revokeReason.trim(),
      });
      if (error) throw error;
      toast.success(`Pass ${revokePassTarget.pass_id} revoked and faculty notifications invalidated.`);
      setRevokePassTarget(null);
      setRevokeReason('');
      await queryClient.invalidateQueries({ queryKey: ['hod-records'] });
      await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setRevoking(false);
    }
  };

  return (
    <AppShell
      title={
        mode === 'approved'
          ? 'HOD Approved OD Passes'
          : mode === 'rejected'
            ? 'Rejected Applications'
            : 'Revoked Passes'
      }
      breadcrumbs={[{ label: 'HOD', to: '/hod/dashboard' }, { label: mode.toUpperCase() }]}
    >
      {odQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : (odQuery.data ?? []).length === 0 ? (
        <EmptyStateCard title="No records found" description="Records will appear here once processed." />
      ) : mode === 'approved' ? (
        <ResponsiveCardGrid variant="detail">
          {(odQuery.data ?? []).map((od) =>
            od.pass ? (
              <DigitalPassCard
                key={od.id}
                pass={od.pass}
                onDownloadPdf={() => void generateDigitalPassPdf(od.pass!)}
                onRevoke={() => setRevokePassTarget(od.pass!)}
              />
            ) : (
              <ODApplicationCard key={od.id} od={od} />
            ),
          )}
        </ResponsiveCardGrid>
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(odQuery.data ?? []).map((od) => (
            <ODApplicationCard key={od.id} od={od} />
          ))}
        </ResponsiveCardGrid>
      )}

      <Dialog open={Boolean(revokePassTarget)} onOpenChange={(o) => !o && setRevokePassTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke Digital OD Pass ({revokePassTarget?.pass_id})</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-2">
            <p className="text-xs text-text-muted">
              Revoking immediately invalidates QR verification and notifies the student and affected
              faculty. Historical pass records are preserved.
            </p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Enter revocation reason (minimum 10 characters)..."
              className="w-full rounded-lg border border-[#E0E0E0] p-3 text-sm"
            />
            <Button
              variant="destructive"
              className="w-full"
              disabled={revokeReason.trim().length < 10 || revoking}
              onClick={() => void handleRevoke()}
            >
              {revoking ? 'Revoking...' : 'Confirm Pass Revocation'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

import { useMemo, useState } from 'react';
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
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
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
  fetchActiveHodSignature,
  fetchOdApplications,
} from '@/services/passproofService';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { computePassValidity } from '@/utils/passValidity';
import { generateDigitalPassPdf } from '@/utils/pdfPass';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication, OdPass } from '@/types/domain';

export function HodDashboard() {
  const { user } = useAuth();
  const hodDeptId = user?.roles.find((r) => r.role === 'hod')?.department_id ?? null;
  const odQuery = useQuery({
    queryKey: ['hod-all-ods', hodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const records = (odQuery.data ?? []).filter(
    (r) => !hodDeptId || r.department_id === hodDeptId,
  );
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
    <AppShell title="HOD Dashboard" hideAutoHeader>
      <div className="space-y-6">
        <PageHeaderBanner
          title="Department Approval and Administration"
          description="Authorize OD requests with your digital signature, manage passes, and review departmental analytics."
          roleLabel="HOD Portal"
          icon={ShieldCheck}
          variant="dashboard"
          metrics={[{ label: 'Pending Final Approvals', value: pendingFinal.length }]}
        />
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
  const hodRole = user?.roles.find((r) => r.role === 'hod');
  const hodDeptId = hodRole?.department_id ?? null;
  const hodDeptName = hodRole?.department_name ?? undefined;
  const queryClient = useQueryClient();

  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const prb = useProofReviewAndBulk(user?.id, 'hod');

  const pendingQuery = useQuery({
    queryKey: ['hod-pending', hodDeptId],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications({ statuses: ['pending_hod', 'department_approved'] }),
  });

  const scopedPending = useMemo(
    () =>
      (pendingQuery.data ?? []).filter(
        (o) => !hodDeptId || o.department_id === hodDeptId,
      ),
    [pendingQuery.data, hodDeptId],
  );
  const reviewedMap = useMemo(
    () => Object.fromEntries(scopedPending.map((o) => [o.id, prb.isProofViewed(o)])),
    [scopedPending, prb],
  );
  const filteredPending = useMemo(
    () => applyOdFilters(scopedPending, filters, reviewedMap),
    [scopedPending, filters, reviewedMap],
  );

  const pendingEventsQuery = useQuery({
    queryKey: ['hod-pending-events'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*, profiles!events_event_head_id_fkey(full_name), event_participants(id, registration_status, students(full_name, roll_no, departments(name)))')
        .eq('status', 'pending_hod')
        .order('submitted_at', { ascending: false });
      if (error) return [];
      return data ?? [];
    },
  });

  const activeSigQuery = useQuery({
    queryKey: ['hod-active-signature', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchActiveHodSignature(user!.id),
  });

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
  };

  const handleApproveConsolidatedEvent = async (eventId: string, decision: 'approve' | 'reject') => {
    if (decision === 'approve' && !activeSigQuery.data) {
      toast.error('Please configure your HOD Digital Signature first.');
      return;
    }
    setBusyId(eventId);
    try {
      const { data, error } = await supabase.rpc('hod_approve_event_consolidated_od', {
        p_event_id: eventId,
        p_decision: decision,
        p_remarks: decision === 'approve' ? 'Consolidated Event OD signed by HOD' : 'Rejected by HOD',
      });
      if (error) throw error;
      const res = data as { passes_issued?: number };
      toast.success(
        decision === 'approve'
          ? `Event OD signed & approved! ${res?.passes_issued ?? 0} individual pass(es) issued.`
          : 'Consolidated Event OD rejected.',
      );
      await queryClient.invalidateQueries({ queryKey: ['hod-pending-events'] });
      await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to process consolidated Event OD.'));
    } finally {
      setBusyId(null);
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
        p_remarks: 'Approved & Digitally Signed by HOD',
      });
      if (rpcErr) throw rpcErr;

      const res = data as { pass_id?: string; approval_reference?: string };
      toast.success(
        `Approved & Digitally Signed! Pass ${res?.pass_id ?? ''} issued (${res?.approval_reference ?? ''}).`,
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
      {(pendingEventsQuery.data ?? []).length > 0 && (
        <section className="mb-6 space-y-3">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-primary">
            Consolidated Event OD Approvals ({pendingEventsQuery.data?.length ?? 0})
          </h2>
          <ResponsiveCardGrid variant="detail">
            {(pendingEventsQuery.data ?? []).map((ev) => {
              const registered = ((ev.event_participants as Array<{ registration_status?: string }> | null) ?? []).filter(
                (p) => p.registration_status === 'registered',
              );
              return (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#E7B4FF] bg-surface-white p-4 shadow-rec-card space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-primary">{ev.event_name}</h3>
                      <p className="text-xs text-text-muted">
                        Event Head: {(ev.profiles as { full_name?: string } | null)?.full_name || 'Event Head'} •{' '}
                        {registered.length} Registered Participant(s)
                      </p>
                      <p className="text-xs text-text-muted mt-0.5">
                        {ev.start_date} – {ev.end_date} • {ev.venue}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 justify-end border-t border-surface-container pt-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyId === ev.id}
                      onClick={() => void handleApproveConsolidatedEvent(ev.id, 'reject')}
                    >
                      Reject Event OD
                    </Button>
                    <Button
                      size="sm"
                      disabled={busyId === ev.id || !activeSigQuery.data}
                      onClick={() => void handleApproveConsolidatedEvent(ev.id, 'approve')}
                    >
                      Sign &amp; Approve Event OD ({registered.length})
                    </Button>
                  </div>
                </div>
              );
            })}
          </ResponsiveCardGrid>
        </section>
      )}

      <div className="mb-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredPending.length}
          showDepartment={false}
          lockedDepartmentName={hodDeptName}
          showProofStatus
          showAcademicFilters
        />
      </div>

      {pendingQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : pendingQuery.isError ? (
        <ErrorStateCard message={extractErrorMessage(pendingQuery.error)} onRetry={() => pendingQuery.refetch()} />
      ) : filteredPending.length === 0 ? (
        <EmptyStateCard
          title="No pending final approvals"
          description="AHOD-recommended requests awaiting HOD digital signature will appear here."
        />
      ) : (
        <div className="space-y-4">
          <BulkApprovalBar
            selectedCount={filteredPending.filter((o) => prb.selectedIds[o.id]).length}
            filteredCount={filteredPending.length}
            eligibleSelectedCount={
              filteredPending.filter((o) => prb.selectedIds[o.id] && prb.isProofViewed(o)).length
            }
            eligibleFilteredCount={
              filteredPending.filter((o) => prb.isProofViewed(o)).length
            }
            allPageSelected={
              filteredPending.length > 0 &&
              filteredPending.every((o) => prb.selectedIds[o.id])
            }
            onSelectAllPage={(c) => prb.selectAllPage(filteredPending, c)}
            onSelectAllFiltered={() => prb.selectAllFiltered(filteredPending)}
            onClearSelection={prb.clearSelection}
            candidates={filteredPending}
            isProofViewed={prb.isProofViewed}
            busy={prb.bulkBusy || !activeSigQuery.data}
            actionLabel="Approve & Digitally Sign"
            onApproveSelected={async () => {
              const list = filteredPending.filter((o) => prb.selectedIds[o.id]);
              const res = await prb.runBulkApprove(list, 'Bulk digitally signed by HOD');
              await queryClient.invalidateQueries({ queryKey: ['hod-pending'] });
              await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
              return res;
            }}
            onApproveAllFiltered={async () => {
              const res = await prb.runBulkApprove(filteredPending, 'Bulk digitally signed by HOD');
              await queryClient.invalidateQueries({ queryKey: ['hod-pending'] });
              await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
              return res;
            }}
            onIntelligentApprove={async (ids, opts) => {
              const res = await prb.runIntelligentBulkApprove(ids, opts);
              await queryClient.invalidateQueries({ queryKey: ['hod-pending'] });
              await queryClient.invalidateQueries({ queryKey: ['hod-all-ods'] });
              return res;
            }}
          />
          <ResponsiveCardGrid variant="detail">
            {filteredPending.map((od) => (
              <ApprovalRequestCard
                key={od.id}
                od={od}
                mode="hod"
                proofViewed={od.od_type === 'event' || prb.isProofViewed(od)}
                hasActiveSignature={Boolean(activeSigQuery.data)}
                selectable
                selected={Boolean(prb.selectedIds[od.id])}
                onSelectChange={(c) => prb.toggleSelect(od.id, c)}
                busy={busyId === od.id || prb.bulkBusy}
                onViewProof={() => handleViewProof(od)}
                onApprove={() => void handleFinalApprove(od)}
                onReject={() => setRejectTarget(od)}
              />
            ))}
          </ResponsiveCardGrid>
        </div>
      )}

      <ProofDocumentViewer
        open={prb.viewerState.open}
        onOpenChange={prb.setViewerOpen}
        fileName={prb.viewerState.fileName}
        mimeType={prb.viewerState.mimeType}
        url={prb.viewerState.url}
        onViewed={() => void prb.handleViewerViewed()}
      />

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
  const { user } = useAuth();
  const hodRole = user?.roles.find((r) => r.role === 'hod');
  const hodDeptId = hodRole?.department_id ?? null;
  const hodDeptName = hodRole?.department_name ?? undefined;
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokePassTarget, setRevokePassTarget] = useState<OdPass | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const revLimitQuery = useQuery({
    queryKey: ['hod-revocation-limit'],
    enabled: mode === 'approved' && isSupabaseConfigured,
    queryFn: async () => {
      const { data } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'hod_revocation_limit_hours')
        .maybeSingle();
      const raw = data?.value;
      return typeof raw === 'number' ? raw : Number(String(raw ?? '24').replace(/"/g, '')) || 24;
    },
  });
  const revLimitHours = revLimitQuery.data ?? 24;

  const odQuery = useQuery({
    queryKey: ['hod-records', mode, hodDeptId],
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

  const filteredRecords = useMemo(() => {
    const scoped = (odQuery.data ?? []).filter(
      (o) => !hodDeptId || o.department_id === hodDeptId,
    );
    return applyOdFilters(scoped, filters);
  }, [odQuery.data, hodDeptId, filters]);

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
      <div className="mb-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredRecords.length}
          showDepartment={false}
          lockedDepartmentName={hodDeptName}
          showAcademicFilters
        />
      </div>
      {odQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : filteredRecords.length === 0 ? (
        <EmptyStateCard title="No records found" description="Records will appear here once processed." />
      ) : mode === 'approved' ? (
        <ResponsiveCardGrid variant="detail">
          {filteredRecords.map((od) => {
            if (!od.pass) return <ODApplicationCard key={od.id} od={od} />;
            const approvedAtMs = od.hod_approved_at ? new Date(od.hod_approved_at).getTime() : null;
            const deadlineMs = approvedAtMs ? approvedAtMs + revLimitHours * 3600 * 1000 : null;
            const remainingMs = deadlineMs ? deadlineMs - Date.now() : null;
            const canRevoke = remainingMs === null || remainingMs > 0;
            return (
              <div key={od.id} className="space-y-1.5">
                <DigitalPassCard
                  pass={od.pass}
                  onDownloadPdf={() => void generateDigitalPassPdf(od.pass!)}
                  onRevoke={canRevoke ? () => setRevokePassTarget(od.pass!) : undefined}
                />
                {deadlineMs && (
                  <p className={`text-[11px] px-1 font-semibold ${canRevoke ? 'text-[#B78103]' : 'text-text-muted'}`}>
                    {canRevoke
                      ? `HOD revocation window: ${Math.max(1, Math.ceil((remainingMs ?? 0) / 3600000))}h remaining (until ${new Date(deadlineMs).toLocaleString('en-IN')})`
                      : `HOD revocation window expired (${revLimitHours}h limit)`}
                  </p>
                )}
              </div>
            );
          })}
        </ResponsiveCardGrid>
      ) : (
        <ResponsiveCardGrid variant="detail">
          {filteredRecords.map((od) => (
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

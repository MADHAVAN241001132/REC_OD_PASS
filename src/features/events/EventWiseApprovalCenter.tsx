import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  MapPin,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { ReviewerTimeline } from '@/components/shared/ReviewerTimeline';
import { BulkActionConfirmationModal, ReasonInputModal } from '@/components/shared/ThemedModals';
import { useAuth } from '@/contexts/AuthContext';
import { fetchOdApplications } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  compareStudentAttendanceOrder,
  formatDateReadable,
  formatDateTimeIST,
  formatTime12h,
  getISTParts,
} from '@/lib/utils';
import { getOdPriorityMeta } from '@/utils/odPriority';
import type { OdApplication } from '@/types/domain';

interface EventBatchGroup {
  eventId: string;
  eventName: string;
  eventCategory: string;
  eventHeadName: string;
  posterUrl: string | null;
  totalRegistered: number;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  items: OdApplication[];
}

interface BulkBatchResult {
  eventId: string;
  eventName: string;
  decision: 'approve' | 'reject' | 'withdraw' | 'revoke';
  remarks: string;
  totalSelected: number;
  succeeded: number;
  skipped: number;
  failed: number;
  passesIssued: Array<{ od_record_id: string; student_name: string; roll_no: string; pass_id: string }>;
  failureReasons: Array<{ od_record_id?: string; id?: string; student_name?: string; roll_no?: string; reason: string }>;
}

export function EventWiseApprovalCenter({ role }: { role: 'ahod' | 'hod' }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const roleEntry = user?.roles.find((r) => r.role === role);
  const deptId = roleEntry?.department_id ?? null;

  const [tab, setTab] = useState<'pending' | 'secondary'>('pending');
  const [search, setSearch] = useState('');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [selectedByEvent, setSelectedByEvent] = useState<Record<string, Record<string, boolean>>>({});
  const [approveModal, setApproveModal] = useState<{
    group: EventBatchGroup;
    ids: string[];
  } | null>(null);
  const [rejectModal, setRejectModal] = useState<{
    group: EventBatchGroup;
    ids: string[];
    mode: 'reject' | 'withdraw' | 'revoke';
  } | null>(null);

  const [historyTarget, setHistoryTarget] = useState<OdApplication | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkBatchResult | null>(null);
  const [retryingFailed, setRetryingFailed] = useState(false);

  const targetStatus =
    tab === 'pending'
      ? role === 'ahod'
        ? 'pending_ahod'
        : 'pending_hod'
      : role === 'ahod'
        ? 'pending_hod'
        : 'hod_approved';

  const odsQuery = useQuery({
    queryKey: [`${role}-event-ods`, deptId, targetStatus],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications({ statuses: [targetStatus] }),
  });

  const eventMetaQuery = useQuery({
    queryKey: [`${role}-event-meta`],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('id, category, event_type, poster_path, creator_name, creator_designation, profiles!events_event_head_id_fkey(full_name)');
      if (error) throw error;
      const rows = (data ?? []) as Array<Record<string, unknown>>;

      let participantsByEvent = new Map<string, Set<string>>();
      try {
        const { data: partRows } = await supabase
          .from('event_participants')
          .select('event_id, student_id, registration_status')
          .eq('registration_status', 'registered');
        for (const p of (partRows ?? []) as Array<{ event_id: string; student_id: string }>) {
          const set = participantsByEvent.get(p.event_id) ?? new Set<string>();
          set.add(p.student_id);
          participantsByEvent.set(p.event_id, set);
        }
      } catch {
        participantsByEvent = new Map();
      }

      const entries = await Promise.all(
        rows.map(async (ev) => {
          let posterUrl: string | null = null;
          if (ev.poster_path) {
            const { data: signed } = await supabase.storage
              .from('event-posters')
              .createSignedUrl(String(ev.poster_path), 1800)
              .catch(() => ({ data: null }));
            posterUrl = signed?.signedUrl ?? null;
          }
          const creatorFullName =
            String(ev.creator_name || '').trim() ||
            (ev.profiles as { full_name?: string } | null)?.full_name ||
            'Organizing Faculty (Unavailable)';
          const creatorDesig = String(ev.creator_designation || '').trim();
          return [
            String(ev.id),
            {
              category: String(ev.category || ev.event_type || 'Event'),
              eventHeadName: creatorDesig ? `${creatorFullName} (${creatorDesig})` : creatorFullName,
              posterUrl,
              totalRegistered: participantsByEvent.get(String(ev.id))?.size ?? 0,
            },
          ] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
  });

  const groups = useMemo<EventBatchGroup[]>(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, EventBatchGroup>();
    const metaMap = eventMetaQuery.data ?? {};
    for (const od of odsQuery.data ?? []) {
      if (od.od_type !== 'event') continue;
      if (deptId && od.department_id !== deptId) continue;
      if (role === 'hod' && tab === 'pending' && !od.ahod_approved_at) continue;
      const eid = od.event_id;
      if (!eid) continue;
      const meta = metaMap[eid];
      const odCreator = od.event_creator_name
        ? `${od.event_creator_name}${od.event_creator_designation ? ` (${od.event_creator_designation})` : ''}`
        : null;
      const existing = map.get(eid) ?? {
        eventId: eid,
        eventName: od.event_or_activity_name,
        eventCategory: meta?.category || od.event_category || 'Event',
        eventHeadName: meta?.eventHeadName || odCreator || 'Organizing Faculty (Unavailable)',
        posterUrl: meta?.posterUrl || null,
        totalRegistered: meta?.totalRegistered ?? 0,
        startDate: od.start_date,
        endDate: od.end_date,
        startTime: od.start_time,
        endTime: od.end_time,
        venue: od.venue || 'REC Campus',
        organizer: od.organizer || 'Department of IT',
        items: [],
      };
      existing.items.push(od);
      map.set(eid, existing);
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        items: g.items.sort((a, b) =>
          compareStudentAttendanceOrder(
            { roll_no: a.roll_no, full_name: a.student_name },
            { roll_no: b.roll_no, full_name: b.student_name },
          ),
        ),
      }))
      .filter((g) => {
        if (!q) return true;
        return (
          g.eventName.toLowerCase().includes(q) ||
          g.venue.toLowerCase().includes(q) ||
          g.items.some(
            (i) =>
              (i.student_name ?? '').toLowerCase().includes(q) ||
              (i.roll_no ?? '').toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => {
        const pa = getOdPriorityMeta(a.startDate, a.endDate);
        const pb = getOdPriorityMeta(b.startDate, b.endDate);
        if (pa.rank !== pb.rank) return pa.rank - pb.rank;
        if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
        return (a.startTime || '').localeCompare(b.startTime || '');
      });
  }, [odsQuery.data, deptId, role, search]);

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: [`${role}-event-ods`] });
    await queryClient.invalidateQueries({ queryKey: [`${role}-pending`] });
    await queryClient.invalidateQueries({ queryKey: [`${role}-list`] });
    await queryClient.invalidateQueries({ queryKey: [`${role}-ods`] });
    await queryClient.invalidateQueries({ queryKey: [`${role}-all-ods`] });
    await queryClient.invalidateQueries({ queryKey: [`${role}-records`] });
    await queryClient.invalidateQueries({ queryKey: ['eh-events'] });
    await queryClient.invalidateQueries({ queryKey: ['eh-records'] });
  };

  const runBulkRpc = async (
    eventId: string,
    eventName: string,
    decision: 'approve' | 'reject' | 'withdraw' | 'revoke',
    remarks: string,
    ids: string[],
  ) => {
    const rpcName = role === 'ahod' ? 'ahod_bulk_decide_event_ods' : 'hod_bulk_decide_event_ods';
    const { data, error } = await supabase.rpc(rpcName, {
      p_event_id: eventId,
      p_decision: decision,
      p_remarks: remarks || (decision === 'approve' ? 'Bulk approved' : 'Bulk action'),
      p_od_record_ids: ids.length > 0 ? ids : null,
    });
    if (error) throw error;
    const res = data as {
      total_selected?: number;
      succeeded?: number;
      skipped?: number;
      failed?: number;
      passes_issued?: Array<{ od_record_id: string; student_name: string; roll_no: string; pass_id: string }>;
      failure_reasons?: Array<{ od_record_id?: string; id?: string; student_name?: string; roll_no?: string; reason: string }>;
    };
    const ok = res?.succeeded ?? 0;
    const skip = res?.skipped ?? 0;
    const fail = res?.failed ?? 0;

    setBulkResult({
      eventId,
      eventName,
      decision,
      remarks,
      totalSelected: res?.total_selected ?? ids.length,
      succeeded: ok,
      skipped: skip,
      failed: fail,
      passesIssued: res?.passes_issued ?? [],
      failureReasons: res?.failure_reasons ?? [],
    });

    if (fail > 0) {
      toast.warning(`Batch completed with ${ok} succeeded, ${fail} failed, ${skip} skipped.`);
    } else {
      toast.success(
        decision === 'approve'
          ? `${role === 'ahod' ? 'Forwarded' : 'Digitally Signed & Issued Passes for'} ${ok} participant(s)`
          : `${decision} completed for ${ok} participant(s)`,
      );
    }
    setSelectedByEvent((prev) => ({ ...prev, [eventId]: {} }));
    await invalidateAll();
  };

  const { dateStr: todayIST } = getISTParts();

  return (
    <AppShell
      title={role === 'ahod' ? 'AHOD — Event OD Requests' : 'HOD — Event OD Requests'}
      breadcrumbs={[
        { label: role.toUpperCase(), to: `/${role}/dashboard` },
        { label: 'Event OD Requests' },
      ]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={tab === 'pending' ? 'default' : 'outline'}
            onClick={() => {
              setTab('pending');
              setSelectedByEvent({});
            }}
          >
            {role === 'ahod' ? 'Pending AHOD Review' : 'Pending HOD Signature'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === 'secondary' ? 'default' : 'outline'}
            onClick={() => {
              setTab('secondary');
              setSelectedByEvent({});
            }}
          >
            {role === 'ahod' ? 'Forwarded to HOD (Withdraw Eligible)' : 'Finalized Event Passes (Revoke)'}
          </Button>
        </div>

        <div className="rounded-2xl border border-border/70 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search event name, venue, student name, or register number..."
            className="max-w-md"
          />
          <Badge variant="lavender">
            {groups.length} Event Batch(es) • {groups.reduce((s, g) => s + g.items.length, 0)} Participant(s)
          </Badge>
        </div>

        {odsQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : groups.length === 0 ? (
          <EmptyStateCard
            title="No pending Event OD batches"
            description={
              role === 'ahod'
                ? 'Event Head-submitted group OD requests awaiting AHOD review will appear here.'
                : 'Only AHOD-approved Event OD batches appear here for final HOD digital signature.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {groups.map((g) => {
              const selMap = selectedByEvent[g.eventId] ?? {};
              const selectedIds = g.items.filter((i) => selMap[i.id]).map((i) => i.id);
              const isExpanded = expandedEventId === g.eventId;
              const allIds = g.items.map((i) => i.id);

              return (
                <div
                  key={g.eventId}
                  className="rounded-2xl border border-[#E7B4FF] bg-white p-5 shadow-sm space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {g.posterUrl && (
                        <img
                          src={g.posterUrl}
                          alt={g.eventName}
                          className="h-16 w-14 shrink-0 rounded-xl object-cover border border-border-subtle bg-[#FBF7FE]"
                        />
                      )}
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Sparkles className="h-4 w-4 text-primary shrink-0" />
                          <h3 className="text-base font-extrabold text-primary">{g.eventName}</h3>
                          <Badge variant="lavender">{g.eventCategory}</Badge>
                          <Badge variant="gold">{g.items.length} Eligible</Badge>
                        </div>
                        <p className="text-xs text-text-muted">
                          Created by: <strong className="text-text-primary">{g.eventHeadName}</strong>
                          {g.totalRegistered > 0 ? ` • Registered: ${g.totalRegistered} • Submitted: ${g.items.length}` : ''}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5" />
                            {formatDateReadable(g.startDate)}
                            {g.endDate !== g.startDate ? ` – ${formatDateReadable(g.endDate)}` : ''} •{' '}
                            {formatTime12h(g.startTime)} – {formatTime12h(g.endTime)}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" />
                            {g.venue}
                          </span>
                        </div>
                        {role === 'hod' && g.items[0]?.ahod_approved_at && (
                          <p className="text-[11px] font-semibold text-emerald-700">
                            AHOD Approved: {formatDateTimeIST(g.items[0].ahod_approved_at)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {tab === 'pending' ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setApproveModal({ group: g, ids: allIds })}
                          >
                            <ShieldCheck className="h-4 w-4" />
                            {role === 'ahod'
                              ? `Accept & Forward All (${g.items.length})`
                              : `Approve & Sign All (${g.items.length})`}
                          </Button>
                          {selectedIds.length > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setApproveModal({ group: g, ids: selectedIds })}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve Selected ({selectedIds.length})
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() =>
                              setRejectModal({
                                group: g,
                                ids: selectedIds.length > 0 ? selectedIds : allIds,
                                mode: 'reject',
                              })
                            }
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {selectedIds.length > 0
                              ? `Reject Selected (${selectedIds.length})`
                              : 'Reject All'}
                          </Button>
                        </>
                      ) : role === 'ahod' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="border-amber-300 text-amber-800 hover:bg-amber-50"
                          onClick={() =>
                            setRejectModal({
                              group: g,
                              ids: selectedIds.length > 0 ? selectedIds : allIds,
                              mode: 'withdraw',
                            })
                          }
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {selectedIds.length > 0
                            ? `Withdraw Selected (${selectedIds.length})`
                            : `Withdraw All (${g.items.length})`}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={g.startDate <= todayIST}
                          title={
                            g.startDate <= todayIST
                              ? `HOD revocation locked once OD date (${g.startDate}) is reached`
                              : 'Revoke finalized passes before OD start date (IST)'
                          }
                          onClick={() =>
                            setRejectModal({
                              group: g,
                              ids: selectedIds.length > 0 ? selectedIds : allIds,
                              mode: 'revoke',
                            })
                          }
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          {g.startDate <= todayIST
                            ? 'Revocation Locked'
                            : selectedIds.length > 0
                              ? `Revoke Selected (${selectedIds.length})`
                              : `Revoke All (${g.items.length})`}
                        </Button>
                      )}
                      {g.items[0] && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => g.items[0] && setHistoryTarget(g.items[0])}
                        >
                          <Clock className="h-3.5 w-3.5" />
                          Approval History
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setExpandedEventId(isExpanded ? null : g.eventId)}
                      >
                        <Users className="h-3.5 w-3.5" />
                        {isExpanded ? 'Hide Participants' : 'View Participants'}
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-border/60 pt-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={g.items.every((i) => selMap[i.id])}
                            onChange={(e) => {
                              const next: Record<string, boolean> = {};
                              if (e.target.checked) g.items.forEach((i) => (next[i.id] = true));
                              setSelectedByEvent((prev) => ({ ...prev, [g.eventId]: next }));
                            }}
                          />
                          Select All Eligible Participants
                        </label>
                        <span className="text-text-muted">Sorted in attendance order</span>
                      </div>
                      <div className="max-h-72 overflow-y-auto divide-y divide-border/50 rounded-xl border border-border/60">
                        {g.items.map((od) => (
                          <div
                            key={od.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-subtle"
                          >
                            <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(selMap[od.id])}
                                onChange={(e) =>
                                  setSelectedByEvent((prev) => ({
                                    ...prev,
                                    [g.eventId]: {
                                      ...(prev[g.eventId] ?? {}),
                                      [od.id]: e.target.checked,
                                    },
                                  }))
                                }
                              />
                              <span className="font-mono font-bold text-primary shrink-0">
                                {od.roll_no}
                              </span>
                              <span className="font-semibold truncate">{od.student_name}</span>
                              {od.class_name && (
                                <span className="text-text-muted hidden sm:inline">
                                  ({od.class_name})
                                </span>
                              )}
                            </label>
                            <Badge variant="pending">{od.status.replace(/_/g, ' ').toUpperCase()}</Badge>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <BulkActionConfirmationModal
        open={Boolean(approveModal)}
        onOpenChange={(o) => !o && setApproveModal(null)}
        title={
          role === 'ahod'
            ? 'Accept & Forward Event OD Batch to HOD'
            : 'Digitally Sign & Approve Event OD Batch'
        }
        description={
          role === 'ahod'
            ? 'Records independent AHOD approval for every selected participant and forwards them to HOD.'
            : 'Applies your active HOD digital signature and issues individual unique digital OD passes & QR tokens.'
        }
        eventName={approveModal?.group.eventName}
        totalSelected={approveModal?.ids.length ?? 0}
        eligibleCount={approveModal?.ids.length ?? 0}
        confirmLabel={role === 'ahod' ? 'Accept & Forward' : 'Approve & Sign'}
        onSubmit={async () => {
          if (!approveModal) return;
          await runBulkRpc(
            approveModal.group.eventId,
            approveModal.group.eventName,
            'approve',
            role === 'ahod' ? 'Accepted & Forwarded by AHOD' : 'Approved & Digitally Signed by HOD',
            approveModal.ids,
          );
        }}
      />

      <ReasonInputModal
        open={Boolean(rejectModal)}
        onOpenChange={(o) => !o && setRejectModal(null)}
        title={
          rejectModal?.mode === 'withdraw'
            ? 'Withdraw AHOD Event Approval'
            : rejectModal?.mode === 'revoke'
              ? 'Revoke Finalized Event OD Passes'
              : 'Reject Event OD Participants'
        }
        description={
          rejectModal?.mode === 'withdraw'
            ? 'Returns selected participant ODs from HOD queue back to Pending AHOD Approval.'
            : rejectModal?.mode === 'revoke'
              ? 'Permanently revokes the selected finalized OD passes before the OD start date (IST).'
              : 'Provide a mandatory reason for rejecting the selected event OD requests.'
        }
        contextLabel={rejectModal?.group.eventName}
        minLength={5}
        confirmLabel={
          rejectModal?.mode === 'withdraw'
            ? 'Confirm Withdrawal'
            : rejectModal?.mode === 'revoke'
              ? 'Confirm Revocation'
              : 'Confirm Rejection'
        }
        onSubmit={async (reason) => {
          if (!rejectModal) return;
          await runBulkRpc(
            rejectModal.group.eventId,
            rejectModal.group.eventName,
            rejectModal.mode,
            reason,
            rejectModal.ids,
          );
        }}
      />

      <Dialog open={Boolean(historyTarget)} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Event OD Approval History</DialogTitle>
            <DialogDescription>
              {historyTarget?.event_or_activity_name} • Timeline &amp; Authority Audit
            </DialogDescription>
          </DialogHeader>
          {historyTarget && <ReviewerTimeline od={historyTarget} />}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(bulkResult)} onOpenChange={(o) => !o && setBulkResult(null)}>
        <DialogContent className="w-[95vw] max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary">
              {bulkResult?.failed ? (
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              )}
              Bulk Operation Result — {bulkResult?.eventName}
            </DialogTitle>
            <DialogDescription>
              Summary of {bulkResult?.decision.toUpperCase()} execution across selected participants.
            </DialogDescription>
          </DialogHeader>
          {bulkResult && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Total Selected</span>
                  <strong className="text-base text-text-primary">{bulkResult.totalSelected}</strong>
                </div>
                <div className="rounded-lg bg-emerald-50 p-2.5">
                  <span className="text-[10px] uppercase text-emerald-700 block">Succeeded</span>
                  <strong className="text-base text-emerald-800">{bulkResult.succeeded}</strong>
                </div>
                <div className="rounded-lg bg-red-50 p-2.5">
                  <span className="text-[10px] uppercase text-red-700 block">Failed</span>
                  <strong className="text-base text-red-800">{bulkResult.failed}</strong>
                </div>
                <div className="rounded-lg bg-amber-50 p-2.5">
                  <span className="text-[10px] uppercase text-amber-700 block">Skipped</span>
                  <strong className="text-base text-amber-800">{bulkResult.skipped}</strong>
                </div>
              </div>

              {bulkResult.passesIssued.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-bold text-primary">
                    Generated Digital Passes ({bulkResult.passesIssued.length})
                  </p>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-border-subtle divide-y">
                    {bulkResult.passesIssued.map((p) => (
                      <div key={p.od_record_id} className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {p.roll_no} — {p.student_name}
                        </span>
                        <Badge variant="approved">{p.pass_id}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {bulkResult.failureReasons.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-bold text-red-700">
                    Failed Participants ({bulkResult.failureReasons.length})
                  </p>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-red-200 bg-red-50/40 divide-y divide-red-200">
                    {bulkResult.failureReasons.map((f, i) => (
                      <div key={f.od_record_id || f.id || i} className="px-3 py-2 space-y-0.5">
                        <p className="font-semibold text-red-900">
                          {f.roll_no ? `${f.roll_no} — ` : ''}
                          {f.student_name || f.od_record_id || 'Participant'}
                        </p>
                        <p className="text-red-700">{f.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t">
                {bulkResult.failed > 0 &&
                  bulkResult.failureReasons.some((f) => f.od_record_id || f.id) && (
                    <Button
                      size="sm"
                      disabled={retryingFailed}
                      onClick={async () => {
                        const retryIds = bulkResult.failureReasons
                          .map((f) => f.od_record_id || f.id)
                          .filter((id): id is string => Boolean(id));
                        if (retryIds.length === 0) return;
                        setRetryingFailed(true);
                        try {
                          await runBulkRpc(
                            bulkResult.eventId,
                            bulkResult.eventName,
                            bulkResult.decision,
                            bulkResult.remarks,
                            retryIds,
                          );
                        } finally {
                          setRetryingFailed(false);
                        }
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {retryingFailed ? 'Retrying...' : `Retry Failed Eligible (${bulkResult.failureReasons.length})`}
                    </Button>
                  )}
                <Button size="sm" variant="outline" onClick={() => setBulkResult(null)}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

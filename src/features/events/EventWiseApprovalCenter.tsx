import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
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
import type { OdApplication } from '@/types/domain';

interface EventBatchGroup {
  eventId: string;
  eventName: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  items: OdApplication[];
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

  const groups = useMemo<EventBatchGroup[]>(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, EventBatchGroup>();
    for (const od of odsQuery.data ?? []) {
      if (od.od_type !== 'event') continue;
      if (deptId && od.department_id !== deptId) continue;
      if (role === 'hod' && tab === 'pending' && !od.ahod_approved_at) continue;
      const eid = od.event_id;
      if (!eid) continue;
      const existing = map.get(eid) ?? {
        eventId: eid,
        eventName: od.event_or_activity_name,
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
      succeeded?: number;
      skipped?: number;
      failed?: number;
      failure_reasons?: Array<{ id: string; reason: string }>;
    };
    const ok = res?.succeeded ?? 0;
    const skip = res?.skipped ?? 0;
    const fail = res?.failed ?? 0;
    const summaryParts = [
      decision === 'approve'
        ? `${role === 'ahod' ? 'Forwarded' : 'Digitally Signed & Issued Passes for'} ${ok} participant(s)`
        : decision === 'withdraw'
          ? `Withdrew AHOD approval for ${ok} participant(s)`
          : decision === 'revoke'
            ? `Revoked ${ok} finalized OD pass(es)`
            : `Rejected ${ok} participant request(s)`,
      skip > 0 ? `${skip} skipped` : null,
      fail > 0 ? `${fail} failed` : null,
    ].filter(Boolean);

    if (fail > 0 && res?.failure_reasons?.[0]?.reason) {
      toast.warning(`${summaryParts.join(' • ')}. First error: ${res.failure_reasons[0].reason}`);
    } else {
      toast.success(summaryParts.join(' • '));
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
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Sparkles className="h-4 w-4 text-primary" />
                        <h3 className="text-base font-extrabold text-primary">{g.eventName}</h3>
                        <Badge variant="gold">{g.items.length} Participant(s)</Badge>
                      </div>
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
            rejectModal.mode,
            reason,
            rejectModal.ids,
          );
        }}
      />
    </AppShell>
  );
}

import { useMemo, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, CheckSquare, Sparkles, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatDateReadable } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

export interface BulkResultSummary {
  total: number;
  succeeded: number;
  failed: number;
  blockedUnviewed: number;
  results: Array<{ id: string; status: string; error?: string }>;
}

function expandDates(startISO: string, endISO: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${startISO}T12:00:00Z`);
  const end = new Date(`${endISO}T12:00:00Z`);
  let guard = 0;
  while (cur <= end && guard < 31) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return out;
}

export function BulkApprovalBar({
  selectedCount,
  filteredCount,
  eligibleSelectedCount,
  eligibleFilteredCount,
  onSelectAllPage,
  onSelectAllFiltered,
  allPageSelected,
  onClearSelection,
  onApproveSelected,
  onApproveAllFiltered,
  candidates = [],
  isProofViewed,
  onIntelligentApprove,
  busy = false,
  actionLabel = 'Approve',
  isEventHead = false,
}: {
  selectedCount: number;
  filteredCount: number;
  eligibleSelectedCount: number;
  eligibleFilteredCount: number;
  onSelectAllPage: (checked: boolean) => void;
  onSelectAllFiltered?: () => void;
  allPageSelected: boolean;
  onClearSelection: () => void;
  onApproveSelected: () => Promise<BulkResultSummary | void>;
  onApproveAllFiltered: () => Promise<BulkResultSummary | void>;
  candidates?: OdApplication[];
  isProofViewed?: (od: OdApplication) => boolean;
  onIntelligentApprove?: (
    items: OdApplication[],
    opts: { allowUnreviewedException: boolean; reason: string },
  ) => Promise<BulkResultSummary | void>;
  busy?: boolean;
  actionLabel?: string;
  isEventHead?: boolean;
}) {
  const [confirmMode, setConfirmMode] = useState<'selected' | 'filtered' | null>(null);
  const [summary, setSummary] = useState<BulkResultSummary | null>(null);
  const [smartOpen, setSmartOpen] = useState(false);
  const [selectedEventName, setSelectedEventName] = useState<string>('');
  const [selectedDates, setSelectedDates] = useState<Record<string, boolean>>({});
  const [excludedIds, setExcludedIds] = useState<Record<string, boolean>>({});
  const [allowException, setAllowException] = useState(false);
  const [confirmReason, setConfirmReason] = useState('');

  const distinctEvents = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of candidates) {
      const name = c.event_or_activity_name.trim();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [candidates]);

  const eventMatchedApps = useMemo(() => {
    if (!selectedEventName) return candidates;
    return candidates.filter((c) => c.event_or_activity_name.trim() === selectedEventName);
  }, [candidates, selectedEventName]);

  const availableDates = useMemo(() => {
    const s = new Set<string>();
    for (const app of eventMatchedApps) {
      for (const d of expandDates(app.start_date, app.end_date)) {
        s.add(d);
      }
    }
    return Array.from(s).sort();
  }, [eventMatchedApps]);

  const activeDates = useMemo(
    () => availableDates.filter((d) => selectedDates[d]),
    [availableDates, selectedDates],
  );

  // Only include apps whose FULL date range is covered by selectedDates (never silently approve unselected dates)
  const dateEligibleApps = useMemo(() => {
    if (activeDates.length === 0) return [];
    const activeSet = new Set(activeDates);
    return eventMatchedApps.filter((app) => {
      const span = expandDates(app.start_date, app.end_date);
      return span.length > 0 && span.every((d) => activeSet.has(d));
    });
  }, [eventMatchedApps, activeDates]);

  const finalSmartApps = useMemo(
    () => dateEligibleApps.filter((app) => !excludedIds[app.id]),
    [dateEligibleApps, excludedIds],
  );

  const reviewedCount = useMemo(
    () => (isProofViewed ? finalSmartApps.filter((a) => isProofViewed(a)).length : finalSmartApps.length),
    [finalSmartApps, isProofViewed],
  );
  const unreviewedCount = finalSmartApps.length - reviewedCount;

  const runConfirm = async () => {
    const mode = confirmMode;
    setConfirmMode(null);
    if (!mode) return;
    const res =
      mode === 'selected' ? await onApproveSelected() : await onApproveAllFiltered();
    if (res) setSummary(res);
  };

  const runSmartBatch = async () => {
    if (!onIntelligentApprove || finalSmartApps.length === 0) return;
    if (unreviewedCount > 0 && !allowException) return;
    if (confirmReason.trim().length < 10) return;

    const res = await onIntelligentApprove(finalSmartApps, {
      allowUnreviewedException: unreviewedCount > 0 && allowException,
      reason: confirmReason.trim(),
    });
    setSmartOpen(false);
    if (res) setSummary(res);
  };

  if (filteredCount === 0) return null;

  return (
    <>
      <div className="rounded-xl border border-[#E7B4FF] bg-[#F3E8FA]/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-[#681B91] cursor-pointer min-h-[36px]">
            <input
              type="checkbox"
              checked={allPageSelected}
              onChange={(e) => onSelectAllPage(e.target.checked)}
              className="h-4 w-4 accent-[#681B91]"
            />
            <span>Select All on Page</span>
          </label>
          {onSelectAllFiltered && (
            <Button type="button" size="sm" variant="ghost" onClick={onSelectAllFiltered} disabled={busy}>
              Select All Filtered ({filteredCount})
            </Button>
          )}
          <span className="text-text-muted">
            Selected: <strong className="text-text-primary">{selectedCount}</strong> ({eligibleSelectedCount} proof-reviewed)
          </span>
          <span className="text-text-muted">
            Filtered: <strong className="text-text-primary">{filteredCount}</strong> ({eligibleFilteredCount} proof-reviewed)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedCount > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={onClearSelection} disabled={busy}>
              Clear Selection
            </Button>
          )}
          {onIntelligentApprove && candidates.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setSelectedEventName(distinctEvents[0]?.name ?? '');
                setSelectedDates({});
                setExcludedIds({});
                setAllowException(false);
                setConfirmReason('');
                setSmartOpen(true);
              }}
            >
              <Sparkles className="h-4 w-4 text-primary-container" />
              Event / Date Bulk {actionLabel}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy || eligibleSelectedCount === 0}
            onClick={() => setConfirmMode('selected')}
          >
            <CheckSquare className="h-4 w-4" />
            {actionLabel} Selected ({eligibleSelectedCount})
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || eligibleFilteredCount === 0}
            onClick={() => setConfirmMode('filtered')}
          >
            {actionLabel} All Eligible ({eligibleFilteredCount})
          </Button>
        </div>
      </div>

      {/* Intelligent Event/Date Bulk Approval Modal */}
      <Dialog open={smartOpen} onOpenChange={setSmartOpen}>
        <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Event &amp; Date-Specific Bulk {actionLabel}</DialogTitle>
            <DialogDescription>
              Select the event and exact OD dates (non-consecutive dates supported). Multi-day
              applications spanning unselected dates are automatically excluded.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="space-y-1">
              <label className="font-bold text-primary block">1. Select Event / Activity Group</label>
              <select
                value={selectedEventName}
                onChange={(e) => {
                  setSelectedEventName(e.target.value);
                  setSelectedDates({});
                  setExcludedIds({});
                }}
                className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                <option value="">All Filtered Events ({candidates.length})</option>
                {distinctEvents.map((ev) => (
                  <option key={ev.name} value={ev.name}>
                    {ev.name} ({ev.count} applications)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-primary block">
                2. Select Applicable OD Date(s)
              </label>
              <div className="flex flex-wrap gap-2">
                {availableDates.map((d) => {
                  const active = Boolean(selectedDates[d]);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() =>
                        setSelectedDates((prev) => ({ ...prev, [d]: !prev[d] }))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-semibold ${
                        active
                          ? 'bg-primary-container text-white border-primary-container'
                          : 'bg-surface-white text-text-primary border-border-subtle'
                      }`}
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      {formatDateReadable(d)}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeDates.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-primary">
                    3. Proposed List ({finalSmartApps.length} selected)
                  </span>
                  <div className="flex gap-1.5">
                    <Badge variant="approved">{reviewedCount} Proof Reviewed</Badge>
                    {unreviewedCount > 0 && (
                      <Badge variant="pending">{unreviewedCount} Unreviewed</Badge>
                    )}
                  </div>
                </div>

                <div className="max-h-48 overflow-y-auto rounded-xl border border-border-subtle divide-y divide-surface-container">
                  {dateEligibleApps.length === 0 ? (
                    <p className="p-4 text-center text-text-muted">
                      No applications match the selected date(s) exclusively.
                    </p>
                  ) : (
                    dateEligibleApps.map((app) => {
                      const included = !excludedIds[app.id];
                      const reviewed = isProofViewed ? isProofViewed(app) : true;
                      return (
                        <label
                          key={app.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-surface-container-low"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={included}
                              onChange={(e) =>
                                setExcludedIds((prev) => ({
                                  ...prev,
                                  [app.id]: !e.target.checked,
                                }))
                              }
                              className="h-4 w-4 accent-[#681B91]"
                            />
                            <div className="min-w-0">
                              <p className="font-bold truncate">
                                {app.student_name} ({app.roll_no})
                              </p>
                              <p className="text-[11px] text-text-muted truncate">
                                {formatDateReadable(app.start_date)}
                                {app.end_date !== app.start_date
                                  ? ` – ${formatDateReadable(app.end_date)}`
                                  : ''}{' '}
                                • {app.event_or_activity_name}
                              </p>
                            </div>
                          </div>
                          <Badge variant={reviewed ? 'approved' : 'pending'}>
                            {reviewed ? 'Viewed' : 'Unviewed'}
                          </Badge>
                        </label>
                      );
                    })
                  )}
                </div>

                {unreviewedCount > 0 && (
                  <div className="rounded-xl border border-[#FFE082] bg-[#FFF8E1] p-3 space-y-2 text-[#795900]">
                    <p className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      Controlled Proof-Review Exception Required ({unreviewedCount} unviewed)
                    </p>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowException}
                        onChange={(e) => setAllowException(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#681B91]"
                      />
                      <span>
                        {isEventHead
                          ? 'I explicitly confirm these selected students physically attended this event on the selected date(s).'
                          : 'I explicitly confirm event-based batch approval for the selected students/dates without individually opening every proof (logged in audit trail).'}
                      </span>
                    </label>
                  </div>
                )}

                <textarea
                  rows={2}
                  value={confirmReason}
                  onChange={(e) => setConfirmReason(e.target.value)}
                  placeholder="Mandatory confirmation remarks / audit reason (min 10 characters)..."
                  className="w-full rounded-lg border border-border-subtle p-2.5 text-xs"
                />

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setSmartOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      busy ||
                      finalSmartApps.length === 0 ||
                      confirmReason.trim().length < 10 ||
                      (unreviewedCount > 0 && !allowException)
                    }
                    onClick={() => void runSmartBatch()}
                  >
                    Confirm &amp; {actionLabel} ({finalSmartApps.length})
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Standard Confirmation Dialog */}
      <Dialog open={confirmMode !== null} onOpenChange={(o) => !o && setConfirmMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Bulk {actionLabel}</DialogTitle>
            <DialogDescription>
              {confirmMode === 'selected'
                ? `You are about to ${actionLabel.toLowerCase()} ${eligibleSelectedCount} selected proof-reviewed OD application(s).`
                : `You are about to ${actionLabel.toLowerCase()} all ${eligibleFilteredCount} filtered proof-reviewed OD application(s).`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setConfirmMode(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void runConfirm()}>
              Confirm {actionLabel}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Post-Execution Summary Dialog */}
      <Dialog open={summary !== null} onOpenChange={(o) => !o && setSummary(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk Approval Summary</DialogTitle>
            <DialogDescription>
              Server-side workflow validation and audit trail completed.
            </DialogDescription>
          </DialogHeader>
          {summary && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-[#E8F5E9] p-3 text-[#1E7E34]">
                  <div className="flex items-center gap-1 font-bold">
                    <CheckCircle2 className="h-4 w-4" /> Approved
                  </div>
                  <div className="text-lg font-extrabold">{summary.succeeded}</div>
                </div>
                <div className="rounded-lg bg-[#FFF8E1] p-3 text-[#B78103]">
                  <div className="font-bold">Unreviewed Skipped</div>
                  <div className="text-lg font-extrabold">{summary.blockedUnviewed}</div>
                </div>
                <div className="rounded-lg bg-[#FFEBEE] p-3 text-[#D32F2F]">
                  <div className="flex items-center gap-1 font-bold">
                    <XCircle className="h-4 w-4" /> Failed
                  </div>
                  <div className="text-lg font-extrabold">{summary.failed}</div>
                </div>
              </div>
              {summary.results.filter((r) => r.error).length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-[#FFCDD2] bg-[#FFEBEE]/50 p-2.5 space-y-1">
                  {summary.results
                    .filter((r) => r.error)
                    .map((r, i) => (
                      <p key={i} className="text-[#D32F2F]">
                        {r.error}
                      </p>
                    ))}
                </div>
              )}
              <Button type="button" className="w-full" onClick={() => setSummary(null)}>
                Done
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

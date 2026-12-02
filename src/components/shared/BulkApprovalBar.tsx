import { useState } from 'react';
import { CheckCircle2, CheckSquare, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface BulkResultSummary {
  total: number;
  succeeded: number;
  failed: number;
  blockedUnviewed: number;
  results: Array<{ id: string; status: string; error?: string }>;
}

export function BulkApprovalBar({
  selectedCount,
  filteredCount,
  eligibleSelectedCount,
  eligibleFilteredCount,
  onSelectAllPage,
  allPageSelected,
  onClearSelection,
  onApproveSelected,
  onApproveAllFiltered,
  busy = false,
  actionLabel = 'Approve',
}: {
  selectedCount: number;
  filteredCount: number;
  eligibleSelectedCount: number;
  eligibleFilteredCount: number;
  onSelectAllPage: (checked: boolean) => void;
  allPageSelected: boolean;
  onClearSelection: () => void;
  onApproveSelected: () => Promise<BulkResultSummary | void>;
  onApproveAllFiltered: () => Promise<BulkResultSummary | void>;
  busy?: boolean;
  actionLabel?: string;
}) {
  const [confirmMode, setConfirmMode] = useState<'selected' | 'filtered' | null>(null);
  const [summary, setSummary] = useState<BulkResultSummary | null>(null);

  const runConfirm = async () => {
    const mode = confirmMode;
    setConfirmMode(null);
    if (!mode) return;
    const res =
      mode === 'selected' ? await onApproveSelected() : await onApproveAllFiltered();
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
            <CheckCircle2 className="h-4 w-4" />
            {actionLabel} All Filtered ({eligibleFilteredCount})
          </Button>
        </div>
      </div>

      {/* Confirmation Dialog */}
      <Dialog open={confirmMode !== null} onOpenChange={(o) => !o && setConfirmMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Bulk {actionLabel}</DialogTitle>
            <DialogDescription>
              {confirmMode === 'selected'
                ? `Approve ${eligibleSelectedCount} proof-reviewed application(s) out of ${selectedCount} selected? Unreviewed applications are automatically excluded.`
                : `Approve all ${eligibleFilteredCount} proof-reviewed application(s) matching the current filter (out of ${filteredCount} total)?`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setConfirmMode(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void runConfirm()} disabled={busy}>
              Confirm Bulk {actionLabel}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Result Summary Dialog */}
      <Dialog open={summary !== null} onOpenChange={(o) => !o && setSummary(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk {actionLabel} Summary</DialogTitle>
            <DialogDescription>
              Atomic per-application processing completed.
            </DialogDescription>
          </DialogHeader>
          {summary && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-[#E8F5E9] p-3 text-[#1E7E34]">
                  <span className="block">Succeeded</span>
                  <strong className="text-lg">{summary.succeeded}</strong>
                </div>
                <div className="rounded-lg bg-[#FFF8E1] p-3 text-[#B78103]">
                  <span className="block">Skipped (Unreviewed)</span>
                  <strong className="text-lg">{summary.blockedUnviewed}</strong>
                </div>
                <div className="rounded-lg bg-[#FFEBEE] p-3 text-[#D32F2F]">
                  <span className="block">Failed</span>
                  <strong className="text-lg">{summary.failed}</strong>
                </div>
              </div>
              {summary.results.filter((r) => r.status === 'failed').length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-lg bg-[#FFEBEE] p-2.5 text-[#D32F2F] space-y-1">
                  {summary.results
                    .filter((r) => r.status === 'failed')
                    .map((r) => (
                      <p key={r.id} className="flex items-center gap-1">
                        <XCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{r.error}</span>
                      </p>
                    ))}
                </div>
              )}
              <div className="flex justify-end">
                <Button type="button" onClick={() => setSummary(null)}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

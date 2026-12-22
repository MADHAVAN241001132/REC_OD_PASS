import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';
import type { AppRole, OdApplication } from '@/types/domain';

export function RevokeOdDialog({
  od,
  actingRole,
  onClose,
  onRevoked,
}: {
  od: OdApplication | null;
  actingRole: AppRole;
  onClose: () => void;
  onRevoked: () => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const isFinalHodRevocation = od?.status === 'hod_approved';

  const handleConfirm = async () => {
    if (!od || reason.trim().length < 5) {
      toast.error('Reason must be at least 5 characters.');
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('revoke_od_record_authorized', {
        p_od_record_id: od.id,
        p_reason: reason.trim(),
        p_acting_role: actingRole,
      });
      if (error) throw error;
      toast.success(
        isFinalHodRevocation
          ? 'OD pass revoked and all affected dashboards notified.'
          : 'Approval withdrawn and application returned to previous pending stage.',
      );
      setReason('');
      onClose();
      await onRevoked();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(od)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[#D32F2F]">
            <ShieldAlert className="h-5 w-5" />
            <span>{isFinalHodRevocation ? 'Revoke Final OD Pass' : 'Withdraw Stage Approval'}</span>
          </DialogTitle>
          <DialogDescription>
            {isFinalHodRevocation
              ? 'This permanently invalidates the digital pass, live QR verification, and timetable OD exemptions before the OD start date.'
              : 'This withdraws your active approval and returns the application to the previous pending stage while preserving audit history.'}
          </DialogDescription>
        </DialogHeader>

        {od && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-[#FFCDD2] bg-[#FFEBEE]/60 p-3 space-y-1">
              <p>
                <strong>Student:</strong> {od.student_name || '-'} ({od.roll_no || '-'})
              </p>
              <p>
                <strong>Event:</strong> {od.event_or_activity_name}
              </p>
              <p>
                <strong>Date:</strong> {formatDateReadable(od.start_date)}
                {od.end_date !== od.start_date ? ` – ${formatDateReadable(od.end_date)}` : ''}
              </p>
              {od.pass?.pass_id && (
                <p>
                  <strong>Pass ID:</strong> {od.pass.pass_id}
                </p>
              )}
              <p>
                <strong>Current Status:</strong> {od.status.replace(/_/g, ' ').toUpperCase()}
              </p>
            </div>

            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Enter mandatory reason (minimum 5 characters)..."
              className="w-full rounded-lg border border-border-subtle p-2.5 text-xs"
            />

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy || reason.trim().length < 5}
                onClick={() => void handleConfirm()}
              >
                {busy ? 'Processing...' : isFinalHodRevocation ? 'Confirm Revocation' : 'Withdraw Approval'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

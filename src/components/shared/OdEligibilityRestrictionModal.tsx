import { AlertTriangle, Clock, FileUp, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { StudentOdEligibility } from '@/hooks/useStudentOdEligibility';
import { formatDateReadable } from '@/lib/utils';

interface OdEligibilityRestrictionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eligibility: StudentOdEligibility;
}

export function OdEligibilityRestrictionModal({
  open,
  onOpenChange,
  eligibility,
}: OdEligibilityRestrictionModalProps) {
  const navigate = useNavigate();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700">
            <ShieldAlert className="h-5 w-5" />
            OD Application Restricted
          </DialogTitle>
          <DialogDescription>
            You are currently not eligible to apply for new OD requests or register for OD events.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
            <p className="font-semibold">{eligibility.message}</p>
            {eligibility.penalty_until && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-red-800">
                <Clock className="h-3.5 w-3.5" />
                Restriction active until:{' '}
                {new Date(eligibility.penalty_until).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}{' '}
                IST
              </p>
            )}
          </div>

          {eligibility.blocking_submissions.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-text-muted">
                Pending / Rejected Mandatory Certificates ({eligibility.blocking_submissions.length})
              </p>
              <div className="max-h-48 overflow-y-auto space-y-2">
                {eligibility.blocking_submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-border-subtle bg-surface-muted/40 p-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold text-text-primary">{sub.event_name}</p>
                      <p className="text-text-muted">
                        {formatDateReadable(sub.event_date)} • Pass: {sub.od_pass_id || '-'}
                      </p>
                      {(sub.rejection_reason || sub.remarks) && (
                        <p className="text-red-700 mt-0.5">
                          Reason: {sub.rejection_reason || sub.remarks}
                        </p>
                      )}
                    </div>
                    <Badge variant={sub.status === 'rejected' ? 'rejected' : 'pending'}>
                      {sub.status.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}

          {eligibility.active_restrictions.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wide text-text-muted">
                Active Restrictions
              </p>
              {eligibility.active_restrictions.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{r.reason}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                navigate('/student/certificates');
              }}
            >
              <FileUp className="h-4 w-4" />
              Go to My Certificates
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

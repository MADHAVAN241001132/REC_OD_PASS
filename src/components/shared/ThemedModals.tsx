import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface BaseModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  contextLabel?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'destructive' | 'warning';
  busy?: boolean;
  error?: string | null;
  onConfirm: () => Promise<void> | void;
  children?: React.ReactNode;
}

export function ConfirmationModal({
  open,
  onOpenChange,
  title,
  description,
  contextLabel,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  busy = false,
  error = null,
  onConfirm,
  children,
}: BaseModalProps) {
  const Icon =
    variant === 'destructive'
      ? ShieldAlert
      : variant === 'warning'
        ? AlertTriangle
        : Sparkles;

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-w-md p-0 overflow-hidden border-[#E9B949]/40">
        <div className="bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0059] px-5 py-4 text-white">
          <DialogHeader className="text-left space-y-1">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#F9D67A]">
              <Icon className="h-4 w-4 shrink-0" />
              <span>{contextLabel || 'REC PassProof Confirmation'}</span>
            </div>
            <DialogTitle className="text-base font-extrabold text-white">{title}</DialogTitle>
            {description && (
              <DialogDescription className="text-xs text-white/85">{description}</DialogDescription>
            )}
          </DialogHeader>
        </div>

        <div className="p-5 space-y-4">
          {children}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={variant === 'destructive' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={onConfirm}
              className={cn(
                variant === 'warning' && 'bg-amber-600 hover:bg-amber-700 text-white',
              )}
            >
              {busy ? 'Processing...' : confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function DestructiveActionModal(props: Omit<BaseModalProps, 'variant'>) {
  return <ConfirmationModal {...props} variant="destructive" />;
}

export function ReasonInputModal({
  open,
  onOpenChange,
  title,
  description,
  contextLabel,
  summaryItems,
  reasonLabel = 'Mandatory Reason',
  reasonPlaceholder = 'Enter a clear, meaningful reason (minimum 5 characters)...',
  minLength = 5,
  confirmLabel = 'Confirm Action',
  variant = 'destructive',
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  contextLabel?: string;
  summaryItems?: Array<{ label: string; value: string | number }>;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  minLength?: number;
  confirmLabel?: string;
  variant?: 'primary' | 'destructive' | 'warning';
  onSubmit: (reason: string) => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const trimmed = reason.trim();
  const isValid = trimmed.length >= minLength;

  const handleConfirm = async () => {
    if (!isValid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setReason('');
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmationModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      contextLabel={contextLabel}
      confirmLabel={confirmLabel}
      variant={variant}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
    >
      {summaryItems && summaryItems.length > 0 && (
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-subtle border border-border/60 p-3 text-xs">
          {summaryItems.map((item) => (
            <div key={item.label} className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                {item.label}
              </span>
              <span className="font-semibold text-text-primary truncate block">{item.value}</span>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-text-primary flex items-center justify-between">
          <span>{reasonLabel}</span>
          <span className={cn('text-[11px]', isValid ? 'text-emerald-600' : 'text-text-muted')}>
            {trimmed.length}/{minLength}+ chars
          </span>
        </label>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          disabled={busy}
          placeholder={reasonPlaceholder}
          className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
        />
        {!isValid && trimmed.length > 0 && (
          <p className="text-[11px] text-amber-700">
            Please enter at least {minLength} meaningful characters.
          </p>
        )}
      </div>
    </ConfirmationModal>
  );
}

export function BulkActionConfirmationModal({
  open,
  onOpenChange,
  title,
  description,
  eventName,
  totalSelected,
  eligibleCount,
  lockedCount = 0,
  requireReason = false,
  confirmLabel = 'Confirm Bulk Action',
  variant = 'primary',
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  eventName?: string;
  totalSelected: number;
  eligibleCount: number;
  lockedCount?: number;
  requireReason?: boolean;
  confirmLabel?: string;
  variant?: 'primary' | 'destructive' | 'warning';
  onSubmit: (reason: string) => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = reason.trim();
  const canConfirm = eligibleCount > 0 && (!requireReason || trimmed.length >= 5);

  const handleConfirm = async () => {
    if (!canConfirm || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setReason('');
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmationModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      contextLabel="Bulk Operation Summary"
      confirmLabel={`${confirmLabel} (${eligibleCount})`}
      variant={variant}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
    >
      <div className="rounded-xl border border-border/70 bg-surface-subtle p-3 space-y-2 text-xs">
        {eventName && (
          <div className="flex items-center gap-1.5 font-bold text-primary">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>{eventName}</span>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-white p-2 border border-border/50">
            <span className="block text-[10px] text-text-muted">Selected</span>
            <span className="text-sm font-extrabold text-text-primary">{totalSelected}</span>
          </div>
          <div className="rounded-lg bg-emerald-50 p-2 border border-emerald-200">
            <span className="block text-[10px] text-emerald-700">Eligible</span>
            <span className="text-sm font-extrabold text-emerald-800">{eligibleCount}</span>
          </div>
          <div className="rounded-lg bg-amber-50 p-2 border border-amber-200">
            <span className="block text-[10px] text-amber-700">Locked / Skipped</span>
            <span className="text-sm font-extrabold text-amber-800">{lockedCount}</span>
          </div>
        </div>
      </div>

      {requireReason && (
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-text-primary">
            Mandatory Reason (min 5 characters)
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            disabled={busy}
            placeholder="Enter reason for all eligible records..."
            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-text-primary"
          />
        </div>
      )}
    </ConfirmationModal>
  );
}

export function StatusNoticeBanner({
  tone,
  title,
  message,
}: {
  tone: 'success' | 'error' | 'warning';
  title: string;
  message: string;
}) {
  const styles =
    tone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : tone === 'error'
        ? 'border-red-200 bg-red-50 text-red-900'
        : 'border-amber-200 bg-amber-50 text-amber-900';
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? ShieldAlert : AlertTriangle;

  return (
    <div className={cn('rounded-xl border px-4 py-3 flex items-start gap-3', styles)}>
      <Icon className="h-4 w-4 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-xs font-bold">{title}</p>
        <p className="text-xs opacity-90">{message}</p>
      </div>
    </div>
  );
}

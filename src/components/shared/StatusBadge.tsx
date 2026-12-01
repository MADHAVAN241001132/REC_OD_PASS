import {
  Ban,
  CheckCircle2,
  Clock,
  FileEdit,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { OD_STATUS_META, PASS_VALIDITY_META } from '@/lib/constants';
import type { OdStatus, PassValidityState } from '@/types/domain';
import { cn } from '@/lib/utils';

export function StatusBadge({ status }: { status: OdStatus }) {
  const meta = OD_STATUS_META[status];
  const Icon =
    status === 'hod_approved'
      ? CheckCircle2
      : status === 'rejected'
        ? XCircle
        : status === 'revoked'
          ? Ban
          : status === 'draft'
            ? FileEdit
            : Clock;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-inter text-[11px] font-semibold',
        meta.badgeClass,
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function PassValidityBadge({ validity }: { validity: PassValidityState | 'invalid' }) {
  const meta = PASS_VALIDITY_META[validity];
  const Icon =
    validity === 'active_today_in_window'
      ? ShieldCheck
      : validity === 'active_today_outside_window' || validity === 'upcoming'
        ? Clock
        : ShieldAlert;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-inter text-[11px] font-semibold',
        meta.badgeClass,
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{meta.shortLabel}</span>
    </span>
  );
}

import { Link } from 'react-router-dom';
import { ArrowRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';

export interface FeatureCardProps {
  title: string;
  description: string;
  icon: LucideIcon;
  to?: string;
  onClick?: () => void;
  count?: number | string;
  countLabel?: string;
  pendingCount?: number;
  statusLabel?: string;
  statusVariant?: 'default' | 'lavender' | 'gold' | 'approved' | 'pending' | 'rejected' | 'muted';
  primaryEmphasis?: boolean;
  actionLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function FeatureCard({
  title,
  description,
  icon: Icon,
  to,
  onClick,
  count,
  countLabel,
  pendingCount,
  statusLabel,
  statusVariant = 'lavender',
  primaryEmphasis = false,
  actionLabel,
  disabled = false,
  className,
}: FeatureCardProps) {
  const content = (
    <div
      className={cn(
        'group relative flex h-full flex-col justify-between rounded-xl border p-3.5 sm:p-4 transition-all duration-150',
        primaryEmphasis
          ? 'border-primary-container bg-primary-container text-white shadow-rec-cta hover:bg-primary'
          : 'border-border-subtle bg-surface-white text-text-primary shadow-rec-card hover:border-primary-container/50 hover:shadow-rec-elevated',
        disabled && 'opacity-50 pointer-events-none',
        className,
      )}
    >
      {/* Top Row: Icon Container + Live Badge */}
      <div className="flex items-start justify-between gap-2">
        <div
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg',
            primaryEmphasis
              ? 'bg-white/15 text-secondary-container'
              : 'bg-rec-lavender text-primary-container',
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1">
          {pendingCount !== undefined && pendingCount > 0 && (
            <Badge variant={primaryEmphasis ? 'gold' : 'pending'}>
              {pendingCount} Pending
            </Badge>
          )}
          {statusLabel && <Badge variant={statusVariant}>{statusLabel}</Badge>}
        </div>
      </div>

      {/* Body */}
      <div className="mt-3 flex-1">
        <h3
          className={cn(
            'text-sm sm:text-base font-bold leading-snug',
            primaryEmphasis ? 'text-white' : 'text-text-primary',
          )}
        >
          {title}
        </h3>
        <p
          className={cn(
            'mt-1 text-xs leading-relaxed line-clamp-2',
            primaryEmphasis ? 'text-white/85' : 'text-text-muted',
          )}
        >
          {description}
        </p>
      </div>

      {/* Footer: Live Count & Action Arrow */}
      <div
        className={cn(
          'mt-3 flex items-center justify-between pt-2.5 border-t',
          primaryEmphasis ? 'border-white/15' : 'border-surface-container',
        )}
      >
        <div className="min-w-0">
          {count !== undefined ? (
            <div className="flex items-baseline gap-1.5">
              <span
                className={cn(
                  'font-inter text-base sm:text-lg font-bold',
                  primaryEmphasis ? 'text-secondary-container' : 'text-primary',
                )}
              >
                {count}
              </span>
              {countLabel && (
                <span
                  className={cn(
                    'text-[11px] truncate',
                    primaryEmphasis ? 'text-white/80' : 'text-text-muted',
                  )}
                >
                  {countLabel}
                </span>
              )}
            </div>
          ) : (
            <span
              className={cn(
                'font-inter text-[11px] font-semibold',
                primaryEmphasis ? 'text-secondary-container' : 'text-primary-container',
              )}
            >
              {actionLabel || 'Open module'}
            </span>
          )}
        </div>
        <ArrowRight
          className={cn(
            'h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5',
            primaryEmphasis ? 'text-secondary-container' : 'text-primary-container',
          )}
          aria-hidden="true"
        />
      </div>
    </div>
  );

  if (to && !disabled) {
    return (
      <Link
        to={to}
        className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
      >
        {content}
      </Link>
    );
  }

  if (onClick && !disabled) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="block h-full w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
      >
        {content}
      </button>
    );
  }

  return content;
}

export interface StatCardProps {
  label: string;
  value: number | string;
  unit?: string;
  icon: LucideIcon;
  badgeText?: string;
  badgeVariant?: 'default' | 'lavender' | 'gold' | 'approved' | 'pending' | 'rejected' | 'muted';
  accentTone?: 'purple' | 'gold' | 'green' | 'red';
  onClick?: () => void;
}

export function StatCard({
  label,
  value,
  unit,
  icon: Icon,
  badgeText,
  badgeVariant = 'lavender',
  accentTone = 'purple',
  onClick,
}: StatCardProps) {
  const iconTone = {
    purple: 'bg-rec-lavender text-primary-container',
    gold: 'bg-secondary-container/25 text-secondary',
    green: 'bg-[#E8F5E9] text-[#1E7E34]',
    red: 'bg-[#FFEBEE] text-[#D32F2F]',
  }[accentTone];

  const cardInner = (
    <div className="flex h-full flex-col justify-between rounded-xl border border-border-subtle bg-surface-white p-3.5 sm:p-4 shadow-rec-card transition-shadow hover:shadow-rec-elevated">
      <div className="flex items-center justify-between gap-2">
        <span className="font-inter text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          {label}
        </span>
        <div className={cn('flex h-7 w-7 items-center justify-center rounded-md', iconTone)}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </div>
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1">
          <span className="text-2xl font-bold text-text-primary tabular-nums">{value}</span>
          {unit && <span className="text-xs text-text-muted">{unit}</span>}
        </div>
        {badgeText && <Badge variant={badgeVariant}>{badgeText}</Badge>}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="w-full text-left rounded-xl">
        {cardInner}
      </button>
    );
  }
  return cardInner;
}

export interface ActionCardProps {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  actionLabel: string;
  onAction: () => void;
  variant?: 'purple' | 'gold' | 'outline';
  disabled?: boolean;
}

export function ActionCard({
  title,
  subtitle,
  icon: Icon,
  actionLabel,
  onAction,
  variant = 'purple',
  disabled = false,
}: ActionCardProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-bold text-text-primary truncate">{title}</h4>
          {subtitle && <p className="text-xs text-text-muted truncate">{subtitle}</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={onAction}
        disabled={disabled}
        className={cn(
          'shrink-0 rounded-lg px-3.5 py-2.5 text-xs font-semibold min-h-[44px] transition-colors disabled:opacity-50',
          variant === 'purple' && 'bg-primary-container text-white hover:bg-primary',
          variant === 'gold' && 'bg-secondary-container text-on-secondary-fixed hover:bg-rec-gold font-bold',
          variant === 'outline' && 'border border-primary-container text-primary-container hover:bg-rec-lavender',
        )}
      >
        {actionLabel}
      </button>
    </div>
  );
}

export { RecLoader, RecInlineLoader } from '@/components/shared/RecLoader';

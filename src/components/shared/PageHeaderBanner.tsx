import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderMetric {
  label: string;
  value: string | number;
}

export function PageHeaderBanner({
  title,
  description,
  roleLabel,
  icon: Icon,
  metrics,
  actions,
  variant = 'page',
  className,
}: {
  title: string;
  description: string;
  roleLabel: string;
  icon?: React.ComponentType<{ className?: string }>;
  metrics?: PageHeaderMetric[];
  actions?: ReactNode;
  variant?: 'dashboard' | 'page' | 'compact';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0059] text-white shadow-rec-card border border-[#E9B949]/40',
        variant === 'compact' ? 'p-4' : 'p-5',
        className,
      )}
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1.5 min-w-0 w-full md:flex-1">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-[#F9D67A] max-w-full">
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{roleLabel}</span>
          </div>
          <h2
            className={cn(
              'font-extrabold tracking-tight text-white break-words',
              variant === 'dashboard' ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl',
            )}
          >
            {title}
          </h2>
          <p className="text-xs text-white/85 max-w-2xl leading-relaxed">{description}</p>
        </div>

        {(metrics?.length || actions) && (
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto md:shrink-0">
            {metrics?.map((m) => (
              <div
                key={m.label}
                className="rounded-xl bg-white/10 border border-[#E9B949]/30 px-3.5 py-2 text-right"
              >
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#F9D67A]">
                  {m.label}
                </span>
                <span className="text-lg font-extrabold text-white">{m.value}</span>
              </div>
            ))}
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}

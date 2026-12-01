import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'lavender' | 'gold' | 'approved' | 'pending' | 'rejected' | 'muted';
}

const variantClasses: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-primary-container text-white',
  lavender: 'bg-rec-lavender text-primary-container border border-primary-fixed-dim/50',
  gold: 'bg-secondary-container text-on-secondary-fixed',
  approved: 'bg-[#E8F5E9] text-[#1E7E34] border border-[#C8E6C9]',
  pending: 'bg-[#FFF8E1] text-[#B78103] border border-[#FFE082]',
  rejected: 'bg-[#FFEBEE] text-[#D32F2F] border border-[#FFCDD2]',
  muted: 'bg-surface-container text-text-muted border border-border-subtle',
};

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-inter text-[11px] font-semibold tracking-wide',
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}

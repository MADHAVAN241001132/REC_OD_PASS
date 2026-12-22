import * as React from 'react';
import { cn } from '@/lib/utils';

export interface ResponsiveCardGridProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * 'feature': 1 col on <360px, 2 cols on 360px+, 2-3 on tablet/laptop, 3-4 on 1440px+
   * 'detail': 1 col on mobile (<768px), 2 cols on tablet/laptop, 3 cols on 1440px+
   * 'metrics': 1 col on <360px, 2 cols on 360px+, 4 cols on laptop+
   */
  variant?: 'feature' | 'detail' | 'metrics';
}

const variantClasses: Record<NonNullable<ResponsiveCardGridProps['variant']>, string> = {
  feature:
    'grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4',
  detail:
    'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 items-start gap-3.5 sm:gap-4',
  metrics:
    'grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4',
};

export function ResponsiveCardGrid({
  variant = 'feature',
  className,
  children,
  ...props
}: ResponsiveCardGridProps) {
  return (
    <div className={cn(variantClasses[variant], className)} {...props}>
      {children}
    </div>
  );
}

import { cn } from '@/lib/utils';

interface ZentroBrandingProps {
  variant?: 'default' | 'compact' | 'sidebar' | 'card';
  className?: string;
}

export function ZentroBranding({ variant = 'default', className }: ZentroBrandingProps) {
  const isCompact = variant === 'compact' || variant === 'sidebar';

  return (
    <div
      className={cn(
        'inline-flex items-center justify-center select-none',
        variant === 'sidebar' && 'w-full justify-start px-1 py-0.5',
        className,
      )}
    >
      <span
        className={cn(
          'text-text-muted leading-tight whitespace-nowrap tracking-normal',
          isCompact ? 'text-[11px]' : 'text-xs sm:text-[13px]',
        )}
      >
        <span className="font-medium text-text-muted">Powered by</span>{' '}
        <span className="font-bold tracking-wide text-primary">
          ZENTRO NETWORKS
        </span>
      </span>
    </div>
  );
}

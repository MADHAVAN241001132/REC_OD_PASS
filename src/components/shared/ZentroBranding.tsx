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
        'inline-flex items-center justify-center gap-2.5 select-none py-0.5',
        variant === 'card' &&
          'rounded-xl bg-surface-white/95 px-3 py-1.5 shadow-sm',
        variant === 'sidebar' && 'w-full justify-start px-1 py-1',
        className,
      )}
    >
      <img
        src="/zentro-logo.jpg"
        alt="ZENTRO NETWORKS"
        className={cn(
          'shrink-0 object-contain block',
          isCompact ? 'h-6 w-6' : 'h-6 w-6 sm:h-7 sm:w-7',
        )}
      />
      <span
        className={cn(
          'text-text-muted leading-none whitespace-nowrap',
          isCompact ? 'text-[11px]' : 'text-xs',
        )}
      >
        Powered by{' '}
        <span className="font-extrabold tracking-wide text-primary">
          ZENTRO NETWORKS
        </span>
      </span>
    </div>
  );
}

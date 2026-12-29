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
        'inline-flex items-center justify-center gap-2 select-none',
        variant === 'card' &&
          'rounded-xl border border-border-subtle bg-surface-white/90 px-3 py-1.5 shadow-sm',
        variant === 'sidebar' && 'w-full justify-start px-1 py-1',
        className,
      )}
    >
      <img
        src="/zentro-logo.jpg"
        alt="ZENTRO NETWORKS"
        className={cn(
          'shrink-0 rounded-md object-contain',
          isCompact ? 'h-5 w-5 sm:h-6 sm:w-6' : 'h-5 w-5 sm:h-7 sm:w-7',
        )}
      />
      <span
        className={cn(
          'text-text-muted leading-tight whitespace-nowrap',
          isCompact ? 'text-[10px]' : 'text-[11px] sm:text-xs',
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

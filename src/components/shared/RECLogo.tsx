import { cn } from '@/lib/utils';

export type RECLogoVariant = 'login' | 'header' | 'sidebar' | 'mobile' | 'pass' | 'compact';

const variantSizes: Record<RECLogoVariant, string> = {
  login: 'h-14 w-auto',
  header: 'h-9 w-auto',
  sidebar: 'h-8 w-auto',
  mobile: 'h-7 w-auto',
  pass: 'h-10 w-auto',
  compact: 'h-8 w-8 object-contain',
};

/**
 * Adaptive institutional REC logo using the transparent-background PNG.
 * Adapts cleanly to light and dark surfaces without a white rectangular box.
 */
export function RECLogo({
  variant = 'login',
  onDarkSurface = false,
  className,
}: {
  variant?: RECLogoVariant;
  onDarkSurface?: boolean;
  className?: string;
}) {
  const src = variant === 'compact' ? '/icons/icon-192.png' : '/branding/rec-logo.png';
  return (
    <img
      src={src}
      alt="Rajalakshmi Engineering College"
      className={cn(
        'object-contain select-none transition-all',
        variantSizes[variant],
        variant === 'compact' && 'rounded-lg',
        onDarkSurface && 'brightness-110 contrast-105 drop-shadow-[0_2px_6px_rgba(255,255,255,0.28)]',
        className,
      )}
    />
  );
}

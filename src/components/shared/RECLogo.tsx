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
 * Adaptive institutional REC logo using the cleaned transparent-background PNG.
 * Automatically wraps in a crisp light badge when placed on dark purple surfaces.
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
  const img = (
    <img
      src={src}
      alt="Rajalakshmi Engineering College"
      className={cn(
        'object-contain select-none',
        variantSizes[variant],
        variant === 'compact' && 'rounded-lg',
        className,
      )}
    />
  );

  if (onDarkSurface) {
    return (
      <div className="inline-flex items-center justify-center rounded-lg bg-white/95 px-2.5 py-1 shadow-sm">
        {img}
      </div>
    );
  }

  return img;
}

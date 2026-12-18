import { cn } from '@/lib/utils';

export type RECLogoVariant = 'login' | 'header' | 'sidebar' | 'mobile' | 'pass' | 'compact';

const variantSizes: Record<RECLogoVariant, string> = {
  login: 'h-16 w-16',
  header: 'h-9 w-9',
  sidebar: 'h-9 w-9',
  mobile: 'h-8 w-8',
  pass: 'h-10 w-auto',
  compact: 'h-8 w-8',
};

/**
 * Adaptive PassProof application logo (transparent squircle purple-and-gold mark).
 * Institutional OD pass exports/cards (`variant="pass"`) preserve the official college logo.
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
  const src = variant === 'pass' ? '/branding/rec-logo.png' : '/branding/app-logo.png';
  return (
    <img
      src={src}
      alt="Rajalakshmi Engineering College"
      className={cn(
        'object-contain select-none transition-all',
        variantSizes[variant],
        onDarkSurface && 'brightness-110 contrast-105 drop-shadow-[0_2px_6px_rgba(255,255,255,0.28)]',
        className,
      )}
    />
  );
}

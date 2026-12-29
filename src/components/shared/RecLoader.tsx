import { useEffect, useState } from 'react';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { cn } from '@/lib/utils';

interface LoaderState {
  active: boolean;
  label?: string;
  sublabel?: string;
  progress?: number | null;
}

type LoaderListener = (state: LoaderState) => void;
let loaderListener: LoaderListener | null = null;

export function setGlobalLoader(
  active: boolean,
  label?: string,
  sublabel?: string,
  progress?: number | null,
) {
  loaderListener?.({ active, label, sublabel, progress });
}

export function RecLoader({
  fullScreen = false,
  label = 'Initializing REC PassProof...',
  sublabel,
  progress,
  size = 'md',
  className,
}: {
  fullScreen?: boolean;
  label?: string;
  sublabel?: string;
  progress?: number | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const ringDim = size === 'sm' ? 60 : size === 'lg' ? 104 : 84;
  const logoSizeClass = size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-14 w-14' : 'h-11 w-11';
  const clampedProgress =
    typeof progress === 'number' && !Number.isNaN(progress)
      ? Math.max(0, Math.min(100, Math.round(progress)))
      : null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn(
        'flex flex-col items-center justify-center text-center select-none',
        fullScreen
          ? 'fixed inset-0 z-[100] bg-canvas-base/92 backdrop-blur-sm px-6'
          : 'py-10 px-4 w-full',
        className,
      )}
    >
      <div
        className="relative flex items-center justify-center"
        style={{ width: ringDim, height: ringDim }}
      >
        <div
          aria-hidden="true"
          className="rec-animate-pulse-soft absolute inset-1 rounded-full bg-gradient-to-tr from-[#681B91]/20 via-[#E9B949]/25 to-[#4C0070]/20 blur-md"
        />

        <svg aria-hidden="true" viewBox="0 0 100 100" className="absolute inset-0 h-full w-full">
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="#E7B4FF"
            strokeOpacity="0.35"
            strokeWidth="3.5"
          />
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="#681B91"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="115 165"
            className="rec-animate-orbit-cw"
          />
          <circle
            cx="50"
            cy="50"
            r="36"
            fill="none"
            stroke="#E9B949"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="75 155"
            className="rec-animate-orbit-ccw"
          />
        </svg>

        <div className="relative z-10 flex items-center justify-center rounded-2xl bg-white/95 p-1.5 shadow-sm ring-1 ring-[#681B91]/15">
          <RECLogo variant="compact" className={logoSizeClass} />
        </div>
      </div>

      {label && (
        <p className="mt-4 text-sm font-bold tracking-tight text-[#4C0070]">
          {label}
        </p>
      )}
      {sublabel && (
        <p className="mt-1 text-xs text-text-muted max-w-xs">{sublabel}</p>
      )}
      {clampedProgress !== null && (
        <div className="mt-3 w-48 space-y-1">
          <div className="h-1.5 w-full rounded-full bg-[#E7B4FF]/40 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#681B91] to-[#E9B949] transition-all duration-200"
              style={{ width: `${clampedProgress}%` }}
            />
          </div>
          <p className="text-[11px] font-bold text-[#681B91]">{clampedProgress}%</p>
        </div>
      )}
      <div className="mt-4">
        <ZentroBranding variant="compact" />
      </div>
    </div>
  );
}

export function RecInlineLoader({
  label,
  size = 16,
  className,
}: {
  label?: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn('inline-flex items-center gap-2', className)}
    >
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
        <circle
          cx="12"
          cy="12"
          r="9.5"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="2.5"
        />
        <circle
          cx="12"
          cy="12"
          r="9.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="24 40"
          className="rec-animate-orbit-cw"
        />
        <circle
          cx="12"
          cy="12"
          r="5.5"
          fill="none"
          stroke="#E9B949"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="12 24"
          className="rec-animate-orbit-ccw"
        />
      </svg>
      {label && <span>{label}</span>}
    </span>
  );
}

export function GlobalLoaderOverlay() {
  const [state, setState] = useState<LoaderState>({ active: false });

  useEffect(() => {
    loaderListener = setState;
    return () => {
      if (loaderListener === setState) loaderListener = null;
    };
  }, []);

  if (!state.active) return null;

  return (
    <RecLoader
      fullScreen
      label={state.label || 'Initializing REC PassProof...'}
      sublabel={state.sublabel || 'Rajalakshmi Engineering College • Smart OD Pass'}
      progress={state.progress}
    />
  );
}

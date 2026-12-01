import { useEffect, useState } from 'react';
import { LayoutGrid, Table2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ViewMode = 'card' | 'table';

export function useViewModePreference(storageKey: string, defaultMode: ViewMode = 'card') {
  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem(`passproof_view_${storageKey}`);
      return saved === 'table' || saved === 'card' ? saved : defaultMode;
    } catch {
      return defaultMode;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(`passproof_view_${storageKey}`, mode);
    } catch {
      // ignore storage quota errors
    }
  }, [storageKey, mode]);

  return [mode, setMode] as const;
}

export function ViewModeToggle({
  mode,
  onChange,
}: {
  mode: ViewMode;
  onChange: (next: ViewMode) => void;
}) {
  return (
    <div
      role="group"
      aria-label="View layout mode"
      className="inline-flex items-center rounded-lg border border-border-subtle bg-surface-container-low p-1"
    >
      <button
        type="button"
        onClick={() => onChange('card')}
        aria-pressed={mode === 'card'}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[36px]',
          mode === 'card'
            ? 'bg-primary-container text-white shadow-sm'
            : 'text-text-muted hover:text-text-primary',
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>Cards</span>
      </button>
      <button
        type="button"
        onClick={() => onChange('table')}
        aria-pressed={mode === 'table'}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[36px]',
          mode === 'table'
            ? 'bg-primary-container text-white shadow-sm'
            : 'text-text-muted hover:text-text-primary',
        )}
      >
        <Table2 className="h-3.5 w-3.5" />
        <span>Table</span>
      </button>
    </div>
  );
}

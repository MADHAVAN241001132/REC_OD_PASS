import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, Check, ChevronDown, Search } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';

export function DesignationDropdown({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [customValue, setCustomValue] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const designationsQuery = useQuery({
    queryKey: ['staff-designations-active'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('staff_designations')
        .select('id, name, is_active, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; name: string; is_active: boolean; sort_order: number }>;
    },
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const options = useMemo(() => {
    const base = (designationsQuery.data ?? []).map((d) => d.name);
    if (value && !base.includes(value)) {
      return [value, ...base];
    }
    return base;
  }, [designationsQuery.data, value]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.toLowerCase().includes(q));
  }, [options, search]);

  const isOtherSelected = value === 'Other';

  return (
    <div ref={ref} className="space-y-2 relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 rounded-xl border border-border bg-white px-3 py-2 text-sm text-left hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Award className="h-4 w-4 text-primary shrink-0" />
          <span className={cn('truncate', !value && 'text-text-muted')}>
            {value || 'Select Staff Designation...'}
          </span>
        </span>
        <ChevronDown className={cn('h-4 w-4 text-text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute z-50 left-0 right-0 mt-1 rounded-2xl border border-[#E9B949]/40 bg-white shadow-xl overflow-hidden">
          <div className="p-2 border-b border-border/60 bg-surface-subtle flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-text-muted shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search designations..."
              className="w-full bg-transparent text-xs focus:outline-none"
              autoFocus
            />
          </div>
          <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
            {filtered.map((opt) => {
              const selected = opt === value;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    onChange(opt);
                    setOpen(false);
                    setSearch('');
                  }}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-left transition',
                    selected
                      ? 'bg-primary-50 text-primary font-bold'
                      : 'hover:bg-surface-subtle text-text-primary',
                  )}
                >
                  <span className="truncate">{opt}</span>
                  {selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-text-muted">No matching designation.</p>
            )}
          </div>
        </div>
      )}

      {isOtherSelected && (
        <input
          type="text"
          value={customValue}
          onChange={(e) => {
            setCustomValue(e.target.value);
            if (e.target.value.trim()) onChange(e.target.value.trim());
          }}
          placeholder="Enter custom institutional designation..."
          className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs"
        />
      )}
    </div>
  );
}

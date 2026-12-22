import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  Building2,
  Check,
  ChevronDown,
  GraduationCap,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '@/lib/constants';
import { cn } from '@/lib/utils';
import type { AppRole } from '@/types/domain';

const ROLE_META: Record<
  AppRole,
  { description: string; icon: React.ComponentType<{ className?: string }> }
> = {
  admin: {
    description: 'System administration, users, academic setup, and audit logs.',
    icon: ShieldCheck,
  },
  student: {
    description: 'Apply for OD, view digital passes, events, and timetable.',
    icon: GraduationCap,
  },
  faculty: {
    description: 'Teaching timetable and student OD attendance information.',
    icon: Users,
  },
  class_incharge: {
    description: 'Class student management and Advance OD approvals.',
    icon: UserCheck,
  },
  mentor: {
    description: 'Mentee management and Mentor-stage OD approvals.',
    icon: UserCheck,
  },
  ahod: {
    description: 'Department-level review and forwarding to HOD.',
    icon: Building2,
  },
  hod: {
    description: 'Final OD digital signature approvals and department oversight.',
    icon: Award,
  },
  event_head: {
    description: 'Event management, participant lists, and bulk OD submissions.',
    icon: Sparkles,
  },
};

export function RoleSwitcherDropdown({
  roles,
  activeRole,
  onSelectRole,
  compact = false,
}: {
  roles: AppRole[];
  activeRole: AppRole;
  onSelectRole: (role: AppRole) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (roles.length <= 1) return null;

  const ActiveIcon = ROLE_META[activeRole]?.icon ?? ArrowLeftRight;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={cn(
          'inline-flex items-center gap-2 rounded-xl border border-[#E9B949]/50 bg-gradient-to-r from-[#4C0070] to-[#681B91] text-white shadow-sm transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#E9B949]',
          compact ? 'px-2.5 py-1.5 text-xs' : 'w-full justify-between px-3 py-2 text-xs',
        )}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <ActiveIcon className="h-3.5 w-3.5 text-[#F9D67A] shrink-0" />
          <span className="font-bold truncate">{ROLE_LABELS[activeRole]}</span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F9D67A]">
            {roles.length}
          </span>
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </span>
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/30 md:hidden"
            onClick={() => setOpen(false)}
          />
          <div
            role="listbox"
            aria-label="Switch Workspace"
            className={cn(
              'z-50 overflow-hidden rounded-2xl border border-[#E9B949]/40 bg-white shadow-2xl',
              'fixed inset-x-3 bottom-3 max-h-[75dvh] md:absolute md:inset-x-auto md:bottom-auto md:top-full md:mt-2 md:w-80 md:left-0',
            )}
          >
            <div className="bg-gradient-to-r from-[#4C0070] via-[#681B91] to-[#3B0059] px-4 py-3 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="h-4 w-4 text-[#F9D67A]" />
                <div>
                  <p className="text-xs font-extrabold tracking-tight">Switch Workspace</p>
                  <p className="text-[10px] text-white/80">
                    {roles.length} assigned role{roles.length > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1 text-white/80 hover:bg-white/10 md:hidden"
                aria-label="Close workspace switcher"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-2 space-y-1.5 max-h-80 overflow-y-auto">
              {roles.map((role) => {
                const meta = ROLE_META[role] ?? ROLE_META.faculty;
                const Icon = meta.icon;
                const isActive = role === activeRole;
                return (
                  <button
                    key={role}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => {
                      setOpen(false);
                      if (!isActive) onSelectRole(role);
                    }}
                    className={cn(
                      'w-full text-left rounded-xl p-2.5 transition flex items-start gap-2.5 border',
                      isActive
                        ? 'bg-primary-50/90 border-primary/40 shadow-sm'
                        : 'bg-white border-transparent hover:bg-surface-subtle hover:border-border/60',
                    )}
                  >
                    <div
                      className={cn(
                        'h-8 w-8 rounded-lg flex items-center justify-center shrink-0',
                        isActive ? 'bg-primary text-white' : 'bg-primary-50 text-primary',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-text-primary">
                          {ROLE_LABELS[role]}
                        </span>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                            <Check className="h-3 w-3" /> Active
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-text-muted leading-snug mt-0.5">
                        {meta.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

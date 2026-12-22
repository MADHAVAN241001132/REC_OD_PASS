import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, LogOut, Mail, Shield, User } from 'lucide-react';
import { ROLE_LABELS } from '@/lib/constants';
import { cn, getAvatarInitials } from '@/lib/utils';
import type { UserProfile } from '@/types/domain';

export function ProfileDropdown({
  user,
  departmentName,
  onSignOut,
}: {
  user: UserProfile;
  departmentName?: string | null;
  onSignOut: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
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

  const activeAssign = user.roles.find((r) => r.role === user.role);
  const dept = departmentName || activeAssign?.department_name;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open profile menu"
        className="flex items-center gap-2 rounded-full border border-border-subtle bg-surface-container-low px-2 py-1 hover:bg-rec-lavender min-h-[44px] max-w-[220px] transition-colors"
      >
        {user.avatar_url ? (
          <img
            src={user.avatar_url}
            alt={user.full_name}
            className="h-7 w-7 rounded-full object-cover border border-[#E9B949] shrink-0"
          />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-container text-xs font-bold text-white shrink-0">
            {getAvatarInitials(user.full_name)}
          </span>
        )}
        <div className="hidden md:block text-left min-w-0">
          <span className="block text-xs font-bold text-text-primary truncate max-w-[125px]">
            {user.full_name}
          </span>
          <span className="block text-[10px] font-semibold text-[#681B91] truncate leading-none">
            {ROLE_LABELS[user.role]}
          </span>
        </div>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 text-text-muted transition-transform shrink-0',
            open && 'rotate-180 text-[#681B91]',
          )}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 max-w-[90vw] rounded-2xl border border-[#E7B4FF] bg-surface-white shadow-[0_14px_34px_rgba(76,0,112,0.16)] z-50 overflow-hidden"
        >
          <div className="bg-gradient-to-r from-[#FBF7FE] to-[#F3E8FA] p-3.5 border-b border-border-subtle space-y-1">
            <p className="text-sm font-extrabold text-primary truncate">{user.full_name}</p>
            <p className="text-[11px] text-text-muted flex items-center gap-1.5 break-all">
              <Mail className="h-3 w-3 shrink-0 text-[#681B91]" />
              <span>{user.email}</span>
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#681B91] px-2 py-0.5 text-[10px] font-bold text-white">
                <Shield className="h-2.5 w-2.5" />
                {ROLE_LABELS[user.role]}
              </span>
              {dept && (
                <span className="inline-block rounded-full bg-white border border-[#E7B4FF] px-2 py-0.5 text-[10px] font-semibold text-[#681B91] truncate max-w-[180px]">
                  {dept}
                </span>
              )}
            </div>
          </div>

          <div className="p-1.5 space-y-0.5">
            <Link
              to="/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold text-text-primary hover:bg-[#F3E8FA] hover:text-[#681B91] transition-colors"
            >
              <User className="h-4 w-4 text-[#681B91]" />
              <span>My Profile</span>
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void onSignOut();
              }}
              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold text-[#D32F2F] hover:bg-[#FFEBEE] transition-colors text-left"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useMemo } from 'react';
import { Navigate, Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  Building2,
  CheckSquare,
  GraduationCap,
  LogOut,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ROLE_DESCRIPTIONS, ROLE_HOME_ROUTES, ROLE_LABELS } from '@/lib/constants';
import { RECLogo } from '@/components/shared/RECLogo';
import { setGlobalLoader } from '@/components/shared/RecLoader';
import type { AppRole } from '@/types/domain';
import { cn } from '@/lib/utils';

const ROLE_ICONS: Record<AppRole, LucideIcon> = {
  admin: ShieldCheck,
  student: GraduationCap,
  faculty: BookOpen,
  class_incharge: Users,
  mentor: UserCheck,
  ahod: Building2,
  hod: Award,
  event_head: Sparkles,
};

export function RoleSelectionPage() {
  const { user, switchRole, signOut } = useAuth();
  const navigate = useNavigate();

  const roles = useMemo(() => user?.roles ?? [], [user?.roles]);

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (roles.length === 1) {
    return <Navigate to={ROLE_HOME_ROUTES[roles[0]!.role]} replace />;
  }

  const handleSelectRole = (role: AppRole) => {
    setGlobalLoader(true, `Opening ${ROLE_LABELS[role]} Dashboard...`);
    switchRole(role);
    navigate(ROLE_HOME_ROUTES[role], { replace: true });
    requestAnimationFrame(() => setGlobalLoader(false));
  };

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-canvas-base flex flex-col">
      <header className="bg-surface-white border-b border-border-subtle px-4 sm:px-8 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <Link
            to={ROLE_HOME_ROUTES[user.role]}
            aria-label={`Go to ${ROLE_LABELS[user.role]} Dashboard`}
            className="flex items-center gap-3"
          >
            <RECLogo variant="header" />
            <div className="hidden sm:block border-l border-border-subtle pl-3">
              <p className="text-xs font-extrabold uppercase tracking-wider text-primary">
                PassProof 2.0
              </p>
              <p className="text-[11px] text-text-muted">Multi-Role Access Hub</p>
            </div>
          </Link>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3.5 py-2 text-xs font-bold text-status-rejected hover:bg-[#FFEBEE] min-h-[40px]"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 space-y-6">
        <div className="rounded-2xl bg-gradient-to-br from-[#681B91] to-[#4A1268] p-6 sm:p-8 text-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#E9B949]">
                <CheckSquare className="h-3.5 w-3.5" />
                {roles.length} Authorized Roles
              </span>
              <h1 className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight">
                Welcome, {user.full_name}
              </h1>
              <p className="mt-1 text-sm text-white/85">
                Select which institutional workspace you want to open. You can switch roles anytime from the top bar without signing out.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-4">
          {roles.map((assignment) => {
            const Icon = ROLE_ICONS[assignment.role] ?? ShieldCheck;
            const isCurrent = user.role === assignment.role;
            return (
              <div
                key={assignment.role}
                className={cn(
                  'group rounded-2xl border bg-surface-white p-5 transition-all flex flex-col justify-between gap-4 hover:shadow-md',
                  isCurrent
                    ? 'border-[#681B91] ring-2 ring-[#681B91]/15'
                    : 'border-border-subtle hover:border-[#681B91]/50',
                )}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="h-11 w-11 rounded-xl bg-rec-lavender text-[#681B91] flex items-center justify-center shrink-0">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-extrabold text-text-primary">
                          {ROLE_LABELS[assignment.role]}
                        </h2>
                        <p className="text-xs text-text-muted">
                          {assignment.is_primary ? 'Primary Assignment' : 'Assigned Staff Role'}
                        </p>
                      </div>
                    </div>
                    {isCurrent && (
                      <span className="rounded-full bg-[#F3E8FA] border border-[#E7B4FF] px-2.5 py-0.5 text-[11px] font-bold text-[#681B91]">
                        Active
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-text-muted leading-relaxed">
                    {ROLE_DESCRIPTIONS[assignment.role]}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectRole(assignment.role)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#681B91] hover:bg-[#521473] text-white px-4 py-2.5 text-sm font-bold min-h-[44px] transition-colors"
                >
                  <span>Open {ROLE_LABELS[assignment.role]} Dashboard</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}

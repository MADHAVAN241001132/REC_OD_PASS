import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bell,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Menu,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtimeSync } from '@/contexts/RealtimeSyncContext';
import { ROLE_NAVIGATION } from './navigationConfig';
import { ROLE_HOME_ROUTES, ROLE_LABELS } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { PwaBanners } from '@/features/pwa/PwaHooksAndBanners';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { setGlobalLoader } from '@/components/shared/RecLoader';
import { ProfileDropdown } from '@/components/shared/ProfileDropdown';
import { RoleSwitcherDropdown } from '@/components/shared/RoleSwitcherDropdown';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { ConfirmationModal } from '@/components/shared/ThemedModals';
import { resolveRouteHeaderMeta } from './routeHeaderConfig';
import type { AppRole } from '@/types/domain';

const DASHBOARD_ROOT_PATHS = new Set<string>([
  ...Object.values(ROLE_HOME_ROUTES),
  '/select-role',
]);

export function AppShell({
  title,
  breadcrumbs,
  backTo,
  hasUnsavedChanges = false,
  hideAutoHeader = false,
  children,
}: {
  title: string;
  breadcrumbs?: Array<{ label: string; to?: string }>;
  backTo?: string;
  hasUnsavedChanges?: boolean;
  hideAutoHeader?: boolean;
  children: React.ReactNode;
}) {
  const { user, switchRole, signOut } = useAuth();
  const { connectionState } = useRealtimeSync();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // Lock background scroll & support Escape key while mobile drawer is open
  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['unread-notifications-count', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user!.id)
        .eq('is_read', false);
      return count ?? 0;
    },
    staleTime: 30_000,
  });

  const { data: pendingResetCount = 0 } = useQuery({
    queryKey: ['admin-pending-password-resets-count', user?.id, user?.role],
    enabled: Boolean(user?.id && user?.role === 'admin' && isSupabaseConfigured),
    queryFn: async () => {
      const { count } = await supabase
        .from('password_reset_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending_approval');
      return count ?? 0;
    },
    refetchInterval: 20_000,
  });

  if (!user) return null;

  const homeRoute = ROLE_HOME_ROUTES[user.role] ?? '/';
  const navItems = ROLE_NAVIGATION[user.role] ?? [];
  const mobilePrimary = navItems.filter((n) => n.mobilePrimary).slice(0, 4);
  const hasMultipleRoles = user.roles.length > 1;
  const isDashboardRoot = DASHBOARD_ROOT_PATHS.has(location.pathname);

  const handleRoleSwitch = (nextRole: AppRole) => {
    if (nextRole === user.role) return;
    setGlobalLoader(true, `Switching to ${ROLE_LABELS[nextRole]}...`);
    switchRole(nextRole);
    setDrawerOpen(false);
    if (isSupabaseConfigured) {
      void supabase.rpc('log_auth_or_workspace_event', {
        p_action: 'switch_role',
        p_active_role: nextRole,
        p_details: { from_role: user.role, to_role: nextRole },
      });
    }
    navigate(ROLE_HOME_ROUTES[nextRole], { replace: true });
    requestAnimationFrame(() => setGlobalLoader(false));
  };

  const navigateBackNow = () => {
    if (backTo) {
      navigate(backTo);
      return;
    }

    const parentCrumb =
      breadcrumbs && breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2]?.to : undefined;

    if (typeof window !== 'undefined' && window.history.length > 1 && window.history.state?.idx > 0) {
      navigate(-1);
    } else if (parentCrumb) {
      navigate(parentCrumb);
    } else {
      navigate(homeRoute);
    }
  };

  const handleBack = () => {
    if (hasUnsavedChanges) {
      setUnsavedConfirmOpen(true);
      return;
    }
    navigateBackNow();
  };

  const handleLogout = async () => {
    setDrawerOpen(false);
    setGlobalLoader(true, 'Signing you out...', 'Closing your session securely');
    try {
      queryClient.clear();
      await signOut();
      navigate('/login', { replace: true });
    } finally {
      setGlobalLoader(false);
    }
  };

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-clip flex bg-canvas-base text-text-primary">
      {/* Desktop Collapsible Sidebar (hidden on < lg) */}
      <aside
        aria-label="Primary sidebar navigation"
        className={cn(
          'hidden lg:flex flex-col shrink-0 border-r border-border-subtle bg-surface-white transition-all duration-200 sticky top-0 h-screen',
          collapsed ? 'w-[76px]' : 'w-[268px]',
        )}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-border-subtle">
          {!collapsed && (
            <Link
              to={homeRoute}
              aria-label={`Go to ${ROLE_LABELS[user.role]} Dashboard`}
              className="flex items-center gap-2.5 min-w-0 group"
            >
              <RECLogo variant="sidebar" />
              <div className="min-w-0">
                <span className="block text-xs font-extrabold text-primary leading-tight group-hover:underline">
                  REC PassProof
                </span>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  {ROLE_LABELS[user.role]}
                </span>
              </div>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="h-9 w-9 rounded-lg flex items-center justify-center text-text-muted hover:bg-rec-lavender hover:text-primary-container shrink-0"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors min-h-[44px]',
                    isActive
                      ? 'bg-primary-container text-white shadow-sm'
                      : 'text-on-surface-variant hover:bg-rec-lavender hover:text-primary-container',
                    collapsed && 'justify-center px-0',
                  )
                }
                title={collapsed ? item.label : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                {!collapsed && item.to === '/admin/password-resets' && pendingResetCount > 0 && (
                  <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-status-rejected px-1.5 text-[10px] font-bold text-white">
                    {pendingResetCount > 99 ? '99+' : pendingResetCount}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-border-subtle space-y-1.5">
          {hasMultipleRoles && !collapsed && (
            <Link
              to="/select-role"
              className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-bold text-[#681B91] bg-[#F3E8FA] hover:bg-[#EBD6F7] min-h-[40px]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
              <span>All Roles ({user.roles.length})</span>
            </Link>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className={cn(
              'w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-status-rejected hover:bg-[#FFEBEE] min-h-[44px]',
              collapsed && 'justify-center px-0',
            )}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Logout</span>}
          </button>
          {!collapsed && (
            <div className="pt-1.5">
              <ZentroBranding variant="sidebar" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Shared Responsive Top App Bar */}
        <header className="sticky top-0 z-30 pt-safe bg-surface-white/95 backdrop-blur border-b border-border-subtle shadow-[0_1px_8px_rgba(104,27,145,0.06)]">
          <div className="h-16 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2">
            {/* Left Side: Mobile Hamburger + Clickable REC Logo + Desktop Title/Back */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation drawer"
                aria-expanded={drawerOpen}
                aria-controls="mobile-left-drawer"
                className="lg:hidden flex h-11 w-11 items-center justify-center rounded-lg hover:bg-rec-lavender text-primary-container shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>

              <Link
                to={homeRoute}
                aria-label={`Go to ${ROLE_LABELS[user.role]} Dashboard`}
                className="lg:hidden shrink-0 flex items-center"
              >
                <RECLogo variant="mobile" />
              </Link>

              {/* Desktop Inline Back + Complete Title + Breadcrumbs */}
              <div className="hidden lg:flex items-center gap-3 min-w-0">
                {!isDashboardRoot && (
                  <button
                    type="button"
                    onClick={handleBack}
                    aria-label="Go back"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-1.5 text-xs font-bold text-primary-container hover:bg-rec-lavender min-h-[38px] shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Back</span>
                  </button>
                )}
                <div className="min-w-0">
                  <h1 className="text-lg font-bold text-text-primary leading-snug break-words">
                    {title}
                  </h1>
                  {breadcrumbs && breadcrumbs.length > 0 && (
                    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                      {breadcrumbs.map((b, idx) => (
                        <span key={idx} className="inline-flex items-center gap-1">
                          {idx > 0 && <span>/</span>}
                          {b.to ? (
                            <Link to={b.to} className="hover:text-primary-container font-medium">
                              {b.label}
                            </Link>
                          ) : (
                            <span className="text-primary-container font-semibold">{b.label}</span>
                          )}
                        </span>
                      ))}
                    </nav>
                  )}
                </div>
              </div>
            </div>

            {/* Right Side: Live Connection Indicator + Role Switcher (desktop/tablet) + Notifications + Profile */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span
                role="status"
                title={
                  connectionState === 'live'
                    ? 'Live real-time sync active across connected sessions'
                    : connectionState === 'reconnecting'
                      ? 'Reconnecting to real-time sync...'
                      : 'Offline — live updates paused until connection returns'
                }
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold select-none',
                  connectionState === 'live'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : connectionState === 'reconnecting'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-red-50 border-red-200 text-red-700',
                )}
              >
                {connectionState === 'offline' ? (
                  <WifiOff className="h-3 w-3 shrink-0" />
                ) : (
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full shrink-0',
                      connectionState === 'live' ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse',
                    )}
                  />
                )}
                <span className="hidden sm:inline">
                  {connectionState === 'live'
                    ? 'Live'
                    : connectionState === 'reconnecting'
                      ? 'Reconnecting'
                      : 'Offline'}
                </span>
              </span>

              {hasMultipleRoles && (
                <div className="hidden sm:block">
                  <RoleSwitcherDropdown
                    roles={user.roles.map((r) => r.role)}
                    activeRole={user.role}
                    onSelectRole={handleRoleSwitch}
                    compact
                  />
                </div>
              )}

              <Link
                to={user.role === 'faculty' ? '/faculty/notifications' : '/notifications'}
                aria-label="Notifications"
                className="relative flex h-11 w-11 items-center justify-center rounded-full hover:bg-rec-lavender text-text-primary"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-status-rejected px-1 text-[10px] font-bold text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </Link>

              <ProfileDropdown user={user} onSignOut={handleLogout} />
            </div>
          </div>

          {/* Dedicated Responsive Mobile/Tablet Title & Back Row (NEVER truncated!) */}
          <div className="lg:hidden border-t border-surface-container px-4 py-2.5 bg-surface-white flex items-start gap-2.5">
            {!isDashboardRoot && (
              <button
                type="button"
                onClick={handleBack}
                aria-label="Go back"
                className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 py-1.5 text-xs font-bold text-primary-container hover:bg-rec-lavender min-h-[36px] shrink-0 mt-0.5"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back</span>
              </button>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-base sm:text-lg font-extrabold text-text-primary leading-snug break-words">
                {title}
              </h1>
              <p className="text-[11px] font-medium text-text-muted">
                {ROLE_LABELS[user.role]}
              </p>
            </div>
          </div>
        </header>

        <PwaBanners isOnline={connectionState !== 'offline'} />

        {/* Page Main Content */}
        <main className="flex-1 w-full min-w-0 max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-5 pb-24 lg:pb-8 overflow-x-clip">
          {!hideAutoHeader && (() => {
            const meta = resolveRouteHeaderMeta(location.pathname, user.role, title);
            return (
              <PageHeaderBanner
                title={meta.title}
                description={meta.description}
                roleLabel={meta.roleLabel}
                icon={meta.icon}
                variant={isDashboardRoot ? 'dashboard' : 'page'}
                className="mb-4 sm:mb-5"
              />
            );
          })()}
          {children}
          <footer className="mt-8 pt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
            <span>REC PassProof • Rajalakshmi Engineering College</span>
            <ZentroBranding variant="compact" />
          </footer>
        </main>
      </div>

      {/* Mobile Primary Bottom Navigation (4 daily destinations, no redundant More sheet) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe bg-surface-white/95 backdrop-blur border-t border-border-subtle shadow-[0_-2px_12px_rgba(0,0,0,0.06)]"
      >
        <div
          className="grid h-16"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, mobilePrimary.length)}, minmax(0, 1fr))` }}
        >
          {mobilePrimary.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold px-1 min-h-[44px]',
                    isActive ? 'text-primary-container' : 'text-text-muted',
                  )
                }
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="truncate max-w-full">{item.label.split(' ').slice(-1)[0]}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      {/* Left-Side Mobile Navigation Drawer + Backdrop */}
      <div
        className={cn(
          'lg:hidden fixed inset-0 z-50 overflow-hidden transition-opacity duration-300',
          drawerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
        )}
        aria-hidden={!drawerOpen}
      >
        {/* Dark Overlay Backdrop */}
        <div
          onClick={() => setDrawerOpen(false)}
          className="absolute inset-0 bg-[#252525]/60 backdrop-blur-sm"
        />

        {/* Sliding Left Drawer */}
        <aside
          id="mobile-left-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation drawer"
          className={cn(
            'relative h-full w-[290px] max-w-[85vw] bg-surface-white shadow-2xl flex flex-col pt-safe pb-safe transition-transform duration-300 ease-out',
            drawerOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          {/* Drawer Header: Clickable REC Logo + PassProof Branding + Close */}
          <div className="px-4 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
            <Link
              to={homeRoute}
              onClick={() => setDrawerOpen(false)}
              aria-label={`Go to ${ROLE_LABELS[user.role]} Dashboard`}
              className="flex items-center gap-2.5 min-w-0"
            >
              <RECLogo variant="sidebar" />
              <div className="min-w-0">
                <span className="block text-sm font-extrabold text-primary leading-tight">
                  REC PassProof
                </span>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  Institutional Portal
                </span>
              </div>
            </Link>
            <button
              type="button"
              aria-label="Close navigation drawer"
              onClick={() => setDrawerOpen(false)}
              className="h-11 w-11 rounded-full flex items-center justify-center bg-surface-container-low text-text-primary hover:bg-rec-lavender shrink-0"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* User Identity & Multi-Role Switcher */}
          <div className="px-4 py-3 border-b border-surface-container bg-surface-container-low/60 space-y-2.5">
            <div>
              <p className="text-sm font-bold text-text-primary leading-snug">{user.full_name}</p>
              <span className="inline-block mt-1 rounded-full bg-[#F3E8FA] border border-[#E7B4FF] px-2.5 py-0.5 text-[11px] font-bold text-[#681B91]">
                {ROLE_LABELS[user.role]}
              </span>
            </div>

            {hasMultipleRoles && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-text-muted">
                  Switch Role
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {user.roles.map((r) => (
                    <button
                      key={r.role}
                      type="button"
                      onClick={() => handleRoleSwitch(r.role)}
                      className={cn(
                        'rounded-lg px-2.5 py-1.5 text-xs font-bold min-h-[36px]',
                        r.role === user.role
                          ? 'bg-[#681B91] text-white'
                          : 'bg-white text-[#681B91] border border-[#E7B4FF]',
                      )}
                    >
                      {ROLE_LABELS[r.role]}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Independent Scrollable Role Navigation Items */}
          <nav className="flex-1 overflow-y-auto p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors min-h-[44px]',
                      isActive
                        ? 'bg-primary-container text-white shadow-sm'
                        : 'text-text-primary hover:bg-rec-lavender hover:text-primary-container',
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.to === '/admin/password-resets' && pendingResetCount > 0 && (
                    <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-status-rejected px-1.5 text-[10px] font-bold text-white">
                      {pendingResetCount > 99 ? '99+' : pendingResetCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>

          {/* Sticky Logout Footer */}
          <div className="p-3 border-t border-border-subtle space-y-2">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#FFEBEE] text-status-rejected font-bold py-3 min-h-[48px] text-sm"
            >
              <LogOut className="h-4 w-4" />
              <span>Logout</span>
            </button>
            <div className="flex justify-center pt-1">
              <ZentroBranding variant="compact" />
            </div>
          </div>
        </aside>
      </div>
      <ConfirmationModal
        open={unsavedConfirmOpen}
        onOpenChange={setUnsavedConfirmOpen}
        title="Unsaved Changes"
        description="You have unsaved changes on this page. Leaving now will discard them."
        contextLabel="Navigation Warning"
        confirmLabel="Leave Page"
        variant="warning"
        onConfirm={() => {
          setUnsavedConfirmOpen(false);
          navigateBackNow();
        }}
      />
    </div>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { isSupabaseConfigured, supabase } from '@/integrations/supabase/client';
import { ROLE_LABELS } from '@/lib/constants';
import type { AppRole, UserProfile, UserRoleAssignment } from '@/types/domain';
import { mapLegacyRole } from '@/lib/utils';

const ACTIVE_ROLE_STORAGE_PREFIX = 'passproof_active_role_';

interface AuthContextValue {
  session: Session | null;
  user: UserProfile | null;
  activeRole: AppRole | null;
  availableRoles: UserRoleAssignment[];
  loading: boolean;
  isConfigured: boolean;
  signInWithIdentifier: (
    identifier: string,
    password: string,
  ) => Promise<{ role: AppRole; roles: UserRoleAssignment[]; mustChangePassword: boolean }>;
  switchRole: (role: AppRole) => void;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUserProfile = useCallback(async (userId: string): Promise<UserProfile | null> => {
    const [{ data: profile, error: pErr }, { data: rpcRoles, error: rpcErr }] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, email, phone_number, phone_verified, address, avatar_url, is_active, must_change_password, created_at')
        .eq('id', userId)
        .maybeSingle(),
      supabase.rpc('get_my_active_roles'),
    ]);

    if (pErr || !profile) {
      return null;
    }

    if (!profile.is_active) {
      await supabase.auth.signOut();
      return null;
    }

    let roleRows: Array<{
      role: string;
      display_name?: string;
      department_id?: string | null;
      class_id?: string | null;
      is_primary?: boolean;
    }> = [];

    if (!rpcErr && Array.isArray(rpcRoles) && rpcRoles.length > 0) {
      roleRows = rpcRoles as typeof roleRows;
    } else {
      const { data: fallbackRows, error: fbErr } = await supabase
        .from('user_roles')
        .select('role, department_id, class_id, is_primary')
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('is_primary', { ascending: false });
      if (fbErr || !fallbackRows || fallbackRows.length === 0) {
        return null;
      }
      roleRows = fallbackRows;
    }

    const seen = new Set<AppRole>();
    const normalizedRoles: UserRoleAssignment[] = [];
    for (const row of roleRows) {
      const normalized = mapLegacyRole(row.role) as AppRole;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      normalizedRoles.push({
        role: normalized,
        display_name: row.display_name || ROLE_LABELS[normalized] || normalized,
        department_id: row.department_id ?? null,
        class_id: row.class_id ?? null,
        is_primary: Boolean(row.is_primary),
      });
    }

    if (normalizedRoles.length === 0) {
      return null;
    }

    const storedRole =
      typeof window !== 'undefined'
        ? (window.localStorage.getItem(`${ACTIVE_ROLE_STORAGE_PREFIX}${userId}`) as AppRole | null)
        : null;
    const primaryRole =
      normalizedRoles.find((r) => r.is_primary)?.role ?? normalizedRoles[0]!.role;
    const activeRole =
      storedRole && normalizedRoles.some((r) => r.role === storedRole) ? storedRole : primaryRole;

    let resolvedAvatarUrl: string | null = null;
    if (profile.avatar_url) {
      if (profile.avatar_url.startsWith('http')) {
        resolvedAvatarUrl = profile.avatar_url;
      } else {
        const { data: signed } = await supabase.storage
          .from('profile-avatars')
          .createSignedUrl(profile.avatar_url, 3600);
        resolvedAvatarUrl = signed?.signedUrl ?? null;
      }
    }

    return {
      ...profile,
      avatar_url: resolvedAvatarUrl,
      role: activeRole,
      roles: normalizedRoles,
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    const { data } = await supabase.auth.getSession();
    if (data.session?.user) {
      const loaded = await loadUserProfile(data.session.user.id);
      flushSync(() => {
        setSession(data.session);
        setUser(loaded);
        setLoading(false);
      });
    } else {
      flushSync(() => {
        setSession(null);
        setUser(null);
        setLoading(false);
      });
    }
  }, [loadUserProfile]);

  useEffect(() => {
    refreshProfile();
    if (!isSupabaseConfigured) return;

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        void loadUserProfile(nextSession.user.id).then((loaded) => {
          setUser(loaded);
          setLoading(false);
        });
      } else {
        setUser(null);
        setLoading(false);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [loadUserProfile, refreshProfile]);

  const switchRole = useCallback(
    (nextRole: AppRole) => {
      flushSync(() => {
        setUser((prev) => {
          if (!prev) return prev;
          if (!prev.roles.some((r) => r.role === nextRole)) {
            return prev;
          }
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(`${ACTIVE_ROLE_STORAGE_PREFIX}${prev.id}`, nextRole);
          }
          return {
            ...prev,
            role: nextRole,
          };
        });
      });
      queryClient.clear();
    },
    [queryClient],
  );

  const signInWithIdentifier = useCallback(
    async (identifier: string, password: string) => {
      if (!isSupabaseConfigured) {
        throw new Error(
          'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) are not configured.',
        );
      }

      const trimmed = identifier.trim();
      const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string).replace(/\/$/, '');
      const pubKey = (
        (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
        (import.meta.env.VITE_SUPABASE_ANON_KEY as string)
      ).trim();

      // Primary path: server-side identifier resolution + rate limit via Edge Function
      const fnResp = await fetch(`${supabaseUrl}/functions/v1/auth-resolve-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: pubKey,
          Authorization: `Bearer ${pubKey}`,
        },
        body: JSON.stringify({ identifier: trimmed, password }),
      }).catch(() => null);

      if (fnResp && fnResp.status !== 404) {
        const body = (await fnResp.json().catch(() => ({}))) as {
          error?: string;
          session?: { access_token: string; refresh_token: string };
        };

        if (!fnResp.ok || !body.session) {
          throw new Error(body.error || 'Invalid credentials.');
        }

        const { error: setErr } = await supabase.auth.setSession({
          access_token: body.session.access_token,
          refresh_token: body.session.refresh_token,
        });
        if (setErr) throw new Error('Unable to initialize authenticated session.');

        const { data: sessData } = await supabase.auth.getSession();
        const uid = sessData.session?.user.id;
        if (!uid) throw new Error('Authentication verification failed.');
        const loaded = await loadUserProfile(uid);
        if (!loaded) throw new Error('Your account is inactive or missing an authorized role.');
        setSession(sessData.session);
        setUser(loaded);

        return {
          role: loaded.role,
          roles: loaded.roles,
          mustChangePassword: loaded.must_change_password,
        };
      }

      // Secure PostgreSQL RPC fallback when Edge Function is not yet deployed:
      // verifies password server-side BEFORE returning the email so no mapping is leaked.
      let emailToAuth = trimmed.toLowerCase();
      if (!trimmed.includes('@')) {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('verify_identifier_for_login', {
          p_identifier: trimmed,
          p_password: password,
        });
        const parsed = rpcRes as { ok?: boolean; email?: string; error?: string } | null;
        if (rpcErr || !parsed?.ok || !parsed.email) {
          throw new Error(parsed?.error || 'Invalid credentials.');
        }
        emailToAuth = parsed.email;
      }

      const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
        email: emailToAuth,
        password,
      });

      if (authErr || !authData.user) {
        throw new Error('Invalid credentials.');
      }

      const loaded = await loadUserProfile(authData.user.id);
      if (!loaded) {
        await supabase.auth.signOut();
        throw new Error('Account is deactivated or lacks an assigned role.');
      }

      setSession(authData.session);
      setUser(loaded);
      void supabase.rpc('log_auth_or_workspace_event', {
        p_action: 'login',
        p_active_role: loaded.role,
        p_details: { roles: loaded.roles.map((r) => r.role) },
      });
      return {
        role: loaded.role,
        roles: loaded.roles,
        mustChangePassword: loaded.must_change_password,
      };
    },
    [loadUserProfile],
  );

  const signOut = useCallback(async () => {
    if (isSupabaseConfigured && user?.id) {
      await supabase.rpc('log_auth_or_workspace_event', {
        p_action: 'logout',
        p_active_role: user.role,
      });
      // Detach current device's Web Push subscription so previous user's alerts do not leak
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager.getSubscription();
          if (sub?.endpoint) {
            await supabase
              .from('push_subscriptions')
              .update({ is_active: false })
              .eq('user_id', user.id)
              .eq('endpoint', sub.endpoint);
          }
        } catch {
          // Non-fatal
        }
      }
    }
    if (typeof window !== 'undefined' && user?.id) {
      window.localStorage.removeItem(`${ACTIVE_ROLE_STORAGE_PREFIX}${user.id}`);
    }
    await supabase.auth.signOut();
    queryClient.clear();
    setSession(null);
    setUser(null);
  }, [queryClient, user?.id, user?.role]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        activeRole: user?.role ?? null,
        availableRoles: user?.roles ?? [],
        loading,
        isConfigured: isSupabaseConfigured,
        signInWithIdentifier,
        switchRole,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

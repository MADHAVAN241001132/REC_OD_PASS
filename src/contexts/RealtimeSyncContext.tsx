import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';

export type LiveConnectionState = 'live' | 'reconnecting' | 'offline';

interface RealtimeSyncContextValue {
  connectionState: LiveConnectionState;
  lastSyncedAt: number | null;
}

const RealtimeSyncContext = createContext<RealtimeSyncContextValue>({
  connectionState: 'offline',
  lastSyncedAt: null,
});

const TABLE_QUERY_PREFIXES: Record<string, string[]> = {
  od_records: [
    'student-',
    'ci-',
    'mentor-',
    'ahod-',
    'hod-',
    'eh-',
    'faculty-',
    'admin-ods',
    'reports-',
    'analytics-',
    'profile-student-academic',
  ],
  od_approvals: [
    'student-',
    'ci-',
    'mentor-',
    'ahod-',
    'hod-',
    'eh-',
    'admin-ods',
  ],
  od_passes: [
    'student-',
    'hod-',
    'eh-',
    'faculty-',
    'admin-ods',
    'verify-pass',
  ],
  pass_revocations: [
    'student-',
    'hod-',
    'eh-',
    'faculty-',
    'admin-ods',
  ],
  events: [
    'student-published-events',
    'eh-events',
    'eh-',
    'ahod-event-',
    'hod-event-',
    'admin-events',
    'profile-student-academic',
  ],
  event_participants: [
    'student-published-events',
    'eh-events',
    'eh-',
    'ahod-event-',
    'hod-event-',
    'admin-events',
    'profile-student-academic',
  ],
  notifications: ['unread-notifications-count', 'notifications'],
  faculty_od_notifications: ['faculty-', 'unread-notifications-count'],
  support_tickets: ['support-tickets', 'admin-support-tickets', 'support-messages'],
  support_ticket_messages: ['support-messages', 'support-tickets', 'admin-support-tickets'],
  profiles: ['profile-', 'admin-', 'eh-', 'ahod-', 'hod-', 'ci-', 'mentor-'],
  students: ['profile-', 'admin-', 'ci-', 'mentor-', 'ahod-', 'hod-', 'student-'],
  faculty: ['profile-', 'admin-', 'faculty-'],
  user_roles: ['admin-', 'profile-'],
  class_admin_assignments: ['profile-', 'admin-', 'ci-'],
  mentor_assignments: ['profile-', 'admin-', 'mentor-'],
  departments: ['admin-', 'profile-'],
  academic_years: ['admin-', 'profile-'],
  semesters: ['admin-', 'profile-'],
  classes: ['admin-', 'profile-', 'ci-'],
  faculty_subject_assignments: ['profile-', 'admin-', 'faculty-', 'timetable-'],
  student_subject_assignments: ['profile-', 'admin-', 'student-', 'timetable-'],
  class_timetable: ['admin-', 'student-', 'faculty-', 'timetable-'],
  system_settings: ['system-settings', 'admin-'],
};

const REALTIME_TABLES = Object.keys(TABLE_QUERY_PREFIXES);

export function RealtimeSyncProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [channelState, setChannelState] = useState<'SUBSCRIBED' | 'RECONNECTING' | 'CLOSED'>(
    'RECONNECTING',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const pendingPrefixesRef = useRef<Set<string>>(new Set());
  const debounceTimerRef = useRef<number | null>(null);
  const wasDisconnectedRef = useRef(false);

  const flushInvalidations = () => {
    const prefixes = Array.from(pendingPrefixesRef.current);
    pendingPrefixesRef.current.clear();
    debounceTimerRef.current = null;
    if (prefixes.length === 0) return;

    void queryClient.invalidateQueries({
      predicate: (query) => {
        const key0 = String(query.queryKey[0] ?? '');
        return prefixes.some((p) => key0.startsWith(p));
      },
      refetchType: 'active',
    });
    setLastSyncedAt(Date.now());
  };

  const scheduleTableInvalidation = (table: string) => {
    const prefixes = TABLE_QUERY_PREFIXES[table] ?? [];
    for (const p of prefixes) pendingPrefixesRef.current.add(p);
    if (debounceTimerRef.current !== null) return;
    debounceTimerRef.current = window.setTimeout(flushInvalidations, 300);
  };

  const reconcileActiveQueries = () => {
    void queryClient.invalidateQueries({ refetchType: 'active' });
    setLastSyncedAt(Date.now());
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setChannelState('RECONNECTING');
      reconcileActiveQueries();
    };
    const onOffline = () => {
      setIsOnline(false);
      setChannelState('CLOSED');
      wasDisconnectedRef.current = true;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && user?.id) {
        reconcileActiveQueries();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) {
      setChannelState('CLOSED');
      return;
    }

    setChannelState(isOnline ? 'RECONNECTING' : 'CLOSED');

    const channel = supabase.channel(`rec-passproof-sync:${user.id}:${user.role}`);
    for (const table of REALTIME_TABLES) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => {
          scheduleTableInvalidation(table);
        },
      );
    }

    if (user.role === 'admin') {
      channel.on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'audit_logs' },
        () => {
          pendingPrefixesRef.current.add('admin-audit');
          if (debounceTimerRef.current === null) {
            debounceTimerRef.current = window.setTimeout(flushInvalidations, 300);
          }
        },
      );
    }

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setChannelState('SUBSCRIBED');
        setLastSyncedAt(Date.now());
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          reconcileActiveQueries();
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        wasDisconnectedRef.current = true;
        setChannelState(navigator.onLine ? 'RECONNECTING' : 'CLOSED');
      }
    });

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingPrefixesRef.current.clear();
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.role, isOnline]);

  const connectionState: LiveConnectionState = !isOnline
    ? 'offline'
    : channelState === 'SUBSCRIBED'
      ? 'live'
      : 'reconnecting';

  return (
    <RealtimeSyncContext.Provider value={{ connectionState, lastSyncedAt }}>
      {children}
    </RealtimeSyncContext.Provider>
  );
}

export function useRealtimeSync() {
  return useContext(RealtimeSyncContext);
}

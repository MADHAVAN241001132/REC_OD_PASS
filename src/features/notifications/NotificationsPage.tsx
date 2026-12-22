import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { fetchMyNotifications } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST, cn } from '@/lib/utils';

export function NotificationsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const notifsQuery = useQuery({
    queryKey: ['my-notifications', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchMyNotifications(user!.id),
  });

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return;
    const channel = supabase
      .channel(`user-notifs-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['my-notifications', user.id] });
          void queryClient.invalidateQueries({ queryKey: ['unread-notifications-count', user.id] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, queryClient]);

  const markRead = async (id: string) => {
    try {
      await supabase
        .from('notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', id);
      await queryClient.invalidateQueries({ queryKey: ['my-notifications', user?.id] });
      await queryClient.invalidateQueries({ queryKey: ['unread-notifications-count', user?.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const markAllRead = async () => {
    if (!user) return;
    try {
      await supabase
        .from('notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('is_read', false);
      toast.success('All notifications marked as read.');
      await queryClient.invalidateQueries({ queryKey: ['my-notifications', user.id] });
      await queryClient.invalidateQueries({ queryKey: ['unread-notifications-count', user.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const rows = (notifsQuery.data ?? []).filter((n) => (filter === 'unread' ? !n.is_read : true));

  return (
    <AppShell title="Notification Centre" hideAutoHeader>
      <div className="space-y-4">
        <PageHeaderBanner
          title="Notification Centre"
          description="Real-time updates on OD approvals, event submissions, digital passes, and support ticket replies."
          roleLabel="Personal Alerts"
          icon={Bell}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={filter === 'all' ? 'default' : 'outline'}
              onClick={() => setFilter('all')}
            >
              All
            </Button>
            <Button
              size="sm"
              variant={filter === 'unread' ? 'default' : 'outline'}
              onClick={() => setFilter('unread')}
            >
              Unread
            </Button>
          </div>
          <Button size="sm" variant="outline" onClick={() => void markAllRead()}>
            <CheckCheck className="h-4 w-4" />
            Mark All Read
          </Button>
        </div>

        {notifsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : rows.length === 0 ? (
          <EmptyStateCard
            title="You are all caught up"
            description="No notifications match the selected filter."
          />
        ) : (
          <div className="space-y-3">
            {rows.map((n) => (
              <div
                key={n.id}
                className={cn(
                  'rounded-xl border p-4 shadow-rec-card flex flex-col sm:flex-row sm:items-center justify-between gap-3',
                  n.is_read
                    ? 'border-border-subtle bg-surface-white'
                    : 'border-primary-container/50 bg-rec-lavender/30',
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
                    <Bell className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-text-primary">{n.title}</h4>
                      {!n.is_read && <Badge variant="gold">Unread</Badge>}
                    </div>
                    <p className="text-xs text-on-surface-variant mt-0.5">{n.message}</p>
                    <p className="text-[11px] text-text-muted mt-1">
                      {formatDateTimeIST(n.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {n.action_url && (
                    <Link to={n.action_url}>
                      <Button size="sm" variant="outline">
                        Open
                      </Button>
                    </Link>
                  )}
                  {!n.is_read && (
                    <Button size="sm" variant="ghost" onClick={() => void markRead(n.id)}>
                      Mark Read
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

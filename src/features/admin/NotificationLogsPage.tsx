import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST, formatTime12h } from '@/lib/utils';

export function NotificationLogsPage() {
  const queryClient = useQueryClient();
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const logsQuery = useQuery({
    queryKey: ['admin-notification-logs'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notification_generation_logs')
        .select(`
          *,
          od_passes(pass_id, start_date, end_date, start_time, end_time),
          students(full_name, roll_no)
        `)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const handleReconcile = async (odRecordId: string) => {
    setRetryingId(odRecordId);
    try {
      const { data, error } = await supabase.functions.invoke('reconcile-notifications', {
        body: { od_record_id: odRecordId },
      });
      if (error) throw error;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      toast.success('Notification reconciliation completed without duplicates.');
      await queryClient.invalidateQueries({ queryKey: ['admin-notification-logs'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <AppShell
      title="Notification Generation Logs"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Notification Logs' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Faculty OD Notification Logs"
          description="Inspect automated faculty OD alerts generated after HOD approvals and retry failed deliveries."
          roleLabel="Admin Notification Logs"
          icon={RefreshCw}
        />
      {logsQuery.isLoading ? (
        <CardSkeleton count={4} />
      ) : logsQuery.isError ? (
        <ErrorStateCard
          message={extractErrorMessage(logsQuery.error)}
          onRetry={() => logsQuery.refetch()}
        />
      ) : (logsQuery.data ?? []).length === 0 ? (
        <EmptyStateCard
          title="No notification generation logs yet"
          description="Logs are recorded automatically whenever an OD receives final HOD approval."
        />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(logsQuery.data ?? []).map((log) => {
            const pass = log.od_passes as {
              pass_id?: string;
              start_date?: string;
              end_date?: string;
              start_time?: string;
              end_time?: string;
            } | null;
            const student = log.students as { full_name?: string; roll_no?: string } | null;
            const missingAssign = Array.isArray(log.missing_assignments) ? log.missing_assignments : [];
            const inactiveExcl = Array.isArray(log.inactive_faculty_exclusions) ? log.inactive_faculty_exclusions : [];
            const missingTt = Array.isArray(log.missing_timetable_dates) ? log.missing_timetable_dates : [];

            return (
              <div
                key={log.id}
                className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-inter text-xs font-bold text-primary-container">
                      {pass?.pass_id || 'OD Pass'}
                    </span>
                    <h4 className="text-sm font-bold text-text-primary">
                      {student?.full_name} ({student?.roll_no})
                    </h4>
                    <p className="text-xs text-text-muted">
                      {pass?.start_date} – {pass?.end_date} • {formatTime12h(pass?.start_time)} –{' '}
                      {formatTime12h(pass?.end_time)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      log.processing_status === 'completed'
                        ? 'approved'
                        : log.processing_status === 'partial_warning'
                          ? 'pending'
                          : 'rejected'
                    }
                  >
                    {log.processing_status}
                  </Badge>
                </div>

                <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-surface-container-low p-2 text-center text-xs">
                  <div>
                    <span className="font-bold block">{log.matched_periods_count}</span>
                    <span className="text-[10px] text-text-muted">Matched</span>
                  </div>
                  <div>
                    <span className="font-bold block">{log.identified_faculty_count}</span>
                    <span className="text-[10px] text-text-muted">Faculty</span>
                  </div>
                  <div>
                    <span className="font-bold block text-[#1E7E34]">
                      {log.generated_notifications_count}
                    </span>
                    <span className="text-[10px] text-text-muted">Sent</span>
                  </div>
                  <div>
                    <span className="font-bold block text-primary-container">
                      {log.duplicate_prevented_count}
                    </span>
                    <span className="text-[10px] text-text-muted">Deduped</span>
                  </div>
                </div>

                {(missingAssign.length > 0 || inactiveExcl.length > 0 || missingTt.length > 0) && (
                  <div className="rounded-lg bg-[#FFF8E1] border border-[#FFE082] p-2.5 text-xs text-[#795900] space-y-0.5">
                    {missingTt.length > 0 && <p>Missing timetable on {missingTt.length} date(s)</p>}
                    {missingAssign.length > 0 && <p>Missing faculty assignment on {missingAssign.length} period(s)</p>}
                    {inactiveExcl.length > 0 && <p>Excluded inactive faculty on {inactiveExcl.length} period(s)</p>}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-surface-container">
                  <span className="text-[11px] text-text-muted">
                    {formatDateTimeIST(log.created_at)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={retryingId === log.od_record_id}
                    onClick={() => handleReconcile(log.od_record_id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reconcile
                  </Button>
                </div>
              </div>
            );
          })}
        </ResponsiveCardGrid>
      )}
      </div>
    </AppShell>
  );
}

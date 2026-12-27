import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Clock, Play, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

interface ReminderScheduleItem {
  key: string;
  label: string;
  day_offset: number;
  time_ist: string;
  enabled: boolean;
}

export function OdReminderSettingsPanel() {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(true);
  const [schedules, setSchedules] = useState<ReminderScheduleItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-od-reminder-settings'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_reminder_settings')
        .select('*')
        .eq('id', 1)
        .single();
      if (error) throw error;
      return data as {
        enabled: boolean;
        schedules: ReminderScheduleItem[];
        updated_at: string;
      };
    },
  });

  const dispatchesQuery = useQuery({
    queryKey: ['admin-od-reminder-dispatches'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_reminder_dispatches')
        .select('*, profiles:recipient_user_id(full_name, email)')
        .order('created_at', { ascending: false })
        .limit(15);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        target_date: string;
        schedule_key: string;
        stage: string;
        pending_count: number;
        created_at: string;
        profiles?: { full_name?: string; email?: string } | null;
      }>;
    },
  });

  const pushLogsQuery = useQuery({
    queryKey: ['admin-reminder-push-logs'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notification_delivery_logs')
        .select('id, delivery_status, http_status, error_message, created_at, profiles:user_id(full_name)')
        .order('created_at', { ascending: false })
        .limit(12);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        delivery_status: string;
        http_status: number | null;
        error_message: string | null;
        created_at: string;
        profiles?: { full_name?: string } | null;
      }>;
    },
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setEnabled(Boolean(settingsQuery.data.enabled));
      setSchedules(Array.isArray(settingsQuery.data.schedules) ? settingsQuery.data.schedules : []);
    }
  }, [settingsQuery.data]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_set_od_reminder_settings', {
        p_enabled: enabled,
        p_schedules: schedules,
      });
      if (error) throw error;
      toast.success('OD reminder settings saved.');
      await queryClient.invalidateQueries({ queryKey: ['admin-od-reminder-settings'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    setRunning(true);
    try {
      const { data, error } = await supabase.rpc('dispatch_scheduled_od_reminders', {
        p_schedule_key: null,
        p_force: false,
      });
      if (error) throw error;
      const res = data as { dispatched?: number; skipped?: number; now_ist?: string };
      toast.success(
        `Reminder check (${res.now_ist || 'IST'}): ${res.dispatched ?? 0} dispatched, ${res.skipped ?? 0} skipped.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-od-reminder-dispatches'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-reminder-push-logs'] }),
      ]);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BellRing className="h-5 w-5 text-primary" />
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
              Smart Pending OD Reminder &amp; Alert Settings
            </h3>
            <p className="text-xs text-text-muted">
              Automated Asia/Kolkata reminders for CI, Mentor, AHOD, and HOD when tomorrow&apos;s OD requests remain pending.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={enabled ? 'approved' : 'muted'}>
            {enabled ? 'Reminders Active' : 'Paused'}
          </Badge>
          <Button
            type="button"
            size="sm"
            variant={enabled ? 'outline' : 'default'}
            onClick={() => setEnabled((v) => !v)}
          >
            {enabled ? 'Disable All' : 'Enable All'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {schedules.map((s, idx) => (
          <div
            key={s.key}
            className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-bold text-text-primary">{s.label}</p>
              <p className="text-[11px] text-text-muted flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {s.day_offset === 1 ? 'Previous day' : 'OD day'} (IST)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="time"
                value={s.time_ist}
                onChange={(e) => {
                  const val = e.target.value;
                  setSchedules((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, time_ist: val } : item)),
                  );
                }}
                className="h-8 w-28 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant={s.enabled ? 'default' : 'outline'}
                onClick={() =>
                  setSchedules((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, enabled: !item.enabled } : item)),
                  )
                }
              >
                {s.enabled ? 'On' : 'Off'}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => void handleSave()} disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Reminder Settings'}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void handleRunNow()} disabled={running}>
          <Play className="h-3.5 w-3.5" />
          {running ? 'Running...' : 'Run Due Reminders Now'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            void dispatchesQuery.refetch();
            void pushLogsQuery.refetch();
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Logs
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-border-subtle">
        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Recent Reminder Dispatches
          </h4>
          {(dispatchesQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-text-muted">No reminder dispatches recorded yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto text-xs">
              {(dispatchesQuery.data ?? []).map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-surface-container-low px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-text-primary block truncate">
                      {d.profiles?.full_name || 'Authority'} ({d.stage.toUpperCase()})
                    </span>
                    <span className="text-[11px] text-text-muted">
                      {d.pending_count} pending • {d.target_date} • {d.schedule_key}
                    </span>
                  </div>
                  <span className="text-[10px] text-text-muted shrink-0">
                    {formatDateTimeIST(d.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-primary">
            Push Delivery Logs
          </h4>
          {(pushLogsQuery.data ?? []).length === 0 ? (
            <p className="text-xs text-text-muted">No push delivery logs yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto text-xs">
              {(pushLogsQuery.data ?? []).map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-surface-container-low px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-text-primary block truncate">
                      {l.profiles?.full_name || 'Subscriber'}
                    </span>
                    {l.error_message && (
                      <span className="text-[10px] text-red-700 block truncate">{l.error_message}</span>
                    )}
                  </div>
                  <Badge
                    variant={
                      l.delivery_status === 'sent'
                        ? 'approved'
                        : l.delivery_status === 'expired'
                          ? 'muted'
                          : 'rejected'
                    }
                  >
                    {l.delivery_status} {l.http_status ? `(${l.http_status})` : ''}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

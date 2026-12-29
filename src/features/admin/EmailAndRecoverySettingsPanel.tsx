import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  ListChecks,
  Loader2,
  Mail,
  RefreshCw,
  Save,
  Send,
  Server,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { adminGetSmtpStatus, adminSendTestEmail } from '@/services/passwordRecoveryService';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

export function EmailDeliveryManagementPanel() {
  const queryClient = useQueryClient();
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);

  const statusQuery = useQuery({
    queryKey: ['admin-smtp-status'],
    enabled: isSupabaseConfigured,
    queryFn: () => adminGetSmtpStatus(),
  });

  const logsQuery = useQuery({
    queryKey: ['admin-email-delivery-logs'],
    enabled: isSupabaseConfigured && logsOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('email_delivery_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testEmail.trim().toLowerCase();
    if (!target) return;
    setSendingTest(true);
    try {
      await adminSendTestEmail(target);
      toast.success(`Official test email accepted by Gmail SMTP for ${target}.`);
      setTestEmail('');
      void statusQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['admin-email-delivery-logs'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
      void statusQuery.refetch();
    } finally {
      setSendingTest(false);
    }
  };

  const info = statusQuery.data;

  return (
    <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rec-lavender text-primary">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-primary">
              Official Email Configuration & Delivery
            </h2>
            <p className="text-xs text-text-muted">
              Gmail SMTP integration for REC PassProof password recovery & official notices
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void statusQuery.refetch()}
            disabled={statusQuery.isFetching}
          >
            <RefreshCw className={`h-4 w-4 ${statusQuery.isFetching ? 'animate-spin' : ''}`} />
            Check Status
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setLogsOpen(true)}>
            <ListChecks className="h-4 w-4" />
            View Email Logs
          </Button>
        </div>
      </div>

      {statusQuery.isLoading ? (
        <div className="text-xs text-text-muted py-4">Checking backend SMTP status...</div>
      ) : statusQuery.isError ? (
        <div className="rounded-lg bg-[#FFEBEE] p-3 text-xs text-[#C62828]">
          {extractErrorMessage(statusQuery.error)}
        </div>
      ) : info ? (
        <>
          {!info.smtp.configured && (
            <div className="rounded-xl bg-[#FFF8E1] border border-[#FFE082] p-4 text-xs text-[#795900] flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold">Gmail SMTP App Password Not Configured</p>
                <p>
                  Set <code className="font-mono font-semibold">SMTP_PASS</code> (Google 16-character
                  App Password for <strong>{info.smtp.username}</strong>) in Supabase Edge Function
                  Secrets to activate real email delivery.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-border-subtle p-3 space-y-1">
              <div className="text-text-muted">Official Sender</div>
              <div className="font-bold text-primary">{info.sender.senderName}</div>
              <div className="font-mono text-[11px]">{info.sender.senderEmail}</div>
            </div>
            <div className="rounded-lg border border-border-subtle p-3 space-y-1">
              <div className="text-text-muted">SMTP Configuration</div>
              <div className="flex items-center gap-1.5 font-bold">
                {info.smtp.configured ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-[#2E7D32]" />
                    <span className="text-[#2E7D32]">Configured & Ready</span>
                  </>
                ) : (
                  <>
                    <Server className="h-4 w-4 text-[#E65100]" />
                    <span className="text-[#E65100]">Pending SMTP_PASS</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-text-muted">
                {info.smtp.host}:{info.smtp.port} ({info.smtp.security})
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle p-3 space-y-1">
              <div className="text-text-muted">Delivery Metrics</div>
              <div className="font-bold text-text-primary">
                {info.metrics.totalSent} Sent • {info.metrics.pending} Pending •{' '}
                <span className={info.metrics.failed > 0 ? 'text-[#C62828]' : ''}>
                  {info.metrics.failed} Failed
                </span>
              </div>
              <div className="text-[11px] text-text-muted">
                Last Success:{' '}
                {info.metrics.lastSuccessAt ? formatDateTimeIST(info.metrics.lastSuccessAt) : 'None yet'}
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle p-3 space-y-1">
              <div className="text-text-muted">Last Email Error</div>
              <div className="text-[11px] text-[#B71C1C] line-clamp-2">
                {info.metrics.lastError || 'No recent errors'}
              </div>
            </div>
          </div>

          <form onSubmit={handleSendTest} className="flex flex-col sm:flex-row gap-2 pt-1">
            <div className="flex-1">
              <Label htmlFor="smtp-test-recipient" className="sr-only">
                Test Recipient Email
              </Label>
              <Input
                id="smtp-test-recipient"
                type="email"
                required
                placeholder="Enter recipient email to send official test email..."
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={sendingTest || !testEmail.trim()}>
              {sendingTest ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Sending Test...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  Send Test Email
                </>
              )}
            </Button>
          </form>
        </>
      ) : null}

      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Official Email Delivery Logs</DialogTitle>
          </DialogHeader>
          {logsQuery.isLoading ? (
            <div className="py-6 text-center text-xs text-text-muted">Loading logs...</div>
          ) : (logsQuery.data ?? []).length === 0 ? (
            <div className="py-6 text-center text-xs text-text-muted">No email logs recorded yet.</div>
          ) : (
            <div className="space-y-2 text-xs">
              {logsQuery.data!.map((log: Record<string, unknown>) => (
                <div
                  key={String(log.id)}
                  className="rounded-lg border border-border-subtle p-3 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-primary">{String(log.subject)}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        log.status === 'accepted_by_smtp' || log.status === 'delivered'
                          ? 'bg-[#E8F5E9] text-[#2E7D32]'
                          : log.status === 'failed'
                            ? 'bg-[#FFEBEE] text-[#C62828]'
                            : 'bg-[#EDE7F6] text-[#4A0072]'
                      }`}
                    >
                      {String(log.status)}
                    </span>
                  </div>
                  <div className="text-text-muted">
                    To: {String(log.recipient_email)} • Category: {String(log.category)} • Retries:{' '}
                    {String(log.retry_count)} • {formatDateTimeIST(String(log.attempted_at))}
                  </div>
                  {Boolean(log.error_message) && (
                    <div className="text-[#B71C1C]">{String(log.error_message)}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

interface RecoveryPolicyState {
  pwd_recovery_enabled: boolean;
  pwd_ack_email_enabled: boolean;
  pwd_auto_email_enabled: boolean;
  pwd_admin_inapp_notif_enabled: boolean;
  pwd_admin_push_notif_enabled: boolean;
  pwd_reset_link_validity_minutes: number;
  pwd_temp_cred_validity_hours: number;
  pwd_max_requests_per_window: number;
  pwd_request_window_hours: number;
  pwd_request_cooldown_minutes: number;
  pwd_duplicate_prevention_enabled: boolean;
  pwd_max_email_retries: number;
  pwd_min_length: number;
  pwd_require_uppercase: boolean;
  pwd_require_lowercase: boolean;
  pwd_require_number: boolean;
  pwd_require_special: boolean;
  pwd_mandatory_change_on_temp: boolean;
}

const DEFAULT_RECOVERY_POLICY: RecoveryPolicyState = {
  pwd_recovery_enabled: true,
  pwd_ack_email_enabled: true,
  pwd_auto_email_enabled: true,
  pwd_admin_inapp_notif_enabled: true,
  pwd_admin_push_notif_enabled: true,
  pwd_reset_link_validity_minutes: 60,
  pwd_temp_cred_validity_hours: 24,
  pwd_max_requests_per_window: 3,
  pwd_request_window_hours: 24,
  pwd_request_cooldown_minutes: 15,
  pwd_duplicate_prevention_enabled: true,
  pwd_max_email_retries: 3,
  pwd_min_length: 8,
  pwd_require_uppercase: true,
  pwd_require_lowercase: true,
  pwd_require_number: true,
  pwd_require_special: true,
  pwd_mandatory_change_on_temp: true,
};

function toBool(v: unknown, def: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return def;
}

export function PasswordRecoveryPoliciesPanel() {
  const queryClient = useQueryClient();
  const [policy, setPolicy] = useState<RecoveryPolicyState>(DEFAULT_RECOVERY_POLICY);

  const settingsQuery = useQuery({
    queryKey: ['system-settings'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.from('system_settings').select('*').order('key');
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    const m = new Map(settingsQuery.data.map((r) => [r.key, r.value]));
    setPolicy({
      pwd_recovery_enabled: toBool(m.get('pwd_recovery_enabled'), true),
      pwd_ack_email_enabled: toBool(m.get('pwd_ack_email_enabled'), true),
      pwd_auto_email_enabled: toBool(m.get('pwd_auto_email_enabled'), true),
      pwd_admin_inapp_notif_enabled: toBool(m.get('pwd_admin_inapp_notif_enabled'), true),
      pwd_admin_push_notif_enabled: toBool(m.get('pwd_admin_push_notif_enabled'), true),
      pwd_reset_link_validity_minutes: Number(m.get('pwd_reset_link_validity_minutes') ?? 60),
      pwd_temp_cred_validity_hours: Number(m.get('pwd_temp_cred_validity_hours') ?? 24),
      pwd_max_requests_per_window: Number(m.get('pwd_max_requests_per_window') ?? 3),
      pwd_request_window_hours: Number(m.get('pwd_request_window_hours') ?? 24),
      pwd_request_cooldown_minutes: Number(m.get('pwd_request_cooldown_minutes') ?? 15),
      pwd_duplicate_prevention_enabled: toBool(m.get('pwd_duplicate_prevention_enabled'), true),
      pwd_max_email_retries: Number(m.get('pwd_max_email_retries') ?? 3),
      pwd_min_length: Number(m.get('pwd_min_length') ?? 8),
      pwd_require_uppercase: toBool(m.get('pwd_require_uppercase'), true),
      pwd_require_lowercase: toBool(m.get('pwd_require_lowercase'), true),
      pwd_require_number: toBool(m.get('pwd_require_number'), true),
      pwd_require_special: toBool(m.get('pwd_require_special'), true),
      pwd_mandatory_change_on_temp: toBool(m.get('pwd_mandatory_change_on_temp'), true),
    });
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('admin_update_system_settings', {
        p_updates: { ...policy },
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success('Password recovery policies saved.');
      await queryClient.invalidateQueries({ queryKey: ['system-settings'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const toggles: Array<{ key: keyof RecoveryPolicyState; label: string }> = [
    { key: 'pwd_recovery_enabled', label: 'Enable Admin-Controlled Password Recovery' },
    { key: 'pwd_ack_email_enabled', label: 'Send Request Received Acknowledgment Email' },
    { key: 'pwd_auto_email_enabled', label: 'Enable Automatic Official Email Notifications' },
    { key: 'pwd_admin_inapp_notif_enabled', label: 'Enable Admin In-App Notifications' },
    { key: 'pwd_admin_push_notif_enabled', label: 'Enable Admin Push Notifications' },
    { key: 'pwd_duplicate_prevention_enabled', label: 'Prevent Duplicate Pending Requests' },
    { key: 'pwd_mandatory_change_on_temp', label: 'Force Password Change on Temporary Login' },
    { key: 'pwd_require_uppercase', label: 'Require Uppercase Letter (A-Z)' },
    { key: 'pwd_require_lowercase', label: 'Require Lowercase Letter (a-z)' },
    { key: 'pwd_require_number', label: 'Require Number (0-9)' },
    { key: 'pwd_require_special', label: 'Require Special Character (!@#$)' },
  ];

  return (
    <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rec-lavender text-primary">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-primary">Password Recovery & Security Policies</h2>
            <p className="text-xs text-text-muted">
              Configure validity windows, rate limits, notification toggles, and password strength rules
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          {saveMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          Save Recovery Policies
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <div className="space-y-1">
          <Label>Reset Link Validity (Minutes)</Label>
          <Input
            type="number"
            min={5}
            max={1440}
            value={policy.pwd_reset_link_validity_minutes}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_reset_link_validity_minutes: Number(e.target.value) || 60 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Temporary Credential Validity (Hours)</Label>
          <Input
            type="number"
            min={1}
            max={168}
            value={policy.pwd_temp_cred_validity_hours}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_temp_cred_validity_hours: Number(e.target.value) || 24 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Request Cooldown (Minutes)</Label>
          <Input
            type="number"
            min={1}
            max={1440}
            value={policy.pwd_request_cooldown_minutes}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_request_cooldown_minutes: Number(e.target.value) || 15 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Max Requests Per Window</Label>
          <Input
            type="number"
            min={1}
            max={20}
            value={policy.pwd_max_requests_per_window}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_max_requests_per_window: Number(e.target.value) || 3 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Rate-Limit Window (Hours)</Label>
          <Input
            type="number"
            min={1}
            max={168}
            value={policy.pwd_request_window_hours}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_request_window_hours: Number(e.target.value) || 24 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Minimum Password Length</Label>
          <Input
            type="number"
            min={8}
            max={64}
            value={policy.pwd_min_length}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_min_length: Number(e.target.value) || 8 }))
            }
          />
        </div>
        <div className="space-y-1">
          <Label>Max Email Retry Attempts</Label>
          <Input
            type="number"
            min={0}
            max={10}
            value={policy.pwd_max_email_retries}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, pwd_max_email_retries: Number(e.target.value) || 3 }))
            }
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {toggles.map((t) => (
          <label
            key={t.key}
            className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-2.5 text-xs cursor-pointer"
          >
            <span className="font-medium text-text-primary">{t.label}</span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={Boolean(policy[t.key])}
              onChange={(e) => setPolicy((p) => ({ ...p, [t.key]: e.target.checked }))}
            />
          </label>
        ))}
      </div>
    </section>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, Lock, Plus, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CardSkeleton, ErrorStateCard } from '@/components/shared/cards';
import { InstallAppSection } from '@/components/shared/PwaInstallPrompt';
import { MaintenanceControlPanel } from '@/features/admin/MaintenanceControlCentre';
import { OdReminderSettingsPanel } from '@/features/admin/OdReminderSettingsPanel';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

interface SettingsFormState {
  allow_past_date_od: boolean;
  enforce_separation_of_duties: boolean;
  hod_require_digital_signature: boolean;
  hod_require_proof_view: boolean;
  institutional_timezone: string;
  max_reapply_attempts: number;
  hod_revocation_limit_hours: number;
  temp_password_policy: string;
  cert_compliance_enabled: boolean;
  cert_grace_period_days: number;
  cert_rejection_penalty_days: number;
  cert_max_upload_files: number;
  cert_block_event_registration: boolean;
  cert_block_advance_od: boolean;
  cert_block_retrospective_od: boolean;
}

const DEFAULT_FORM: SettingsFormState = {
  allow_past_date_od: true,
  enforce_separation_of_duties: false,
  hod_require_digital_signature: true,
  hod_require_proof_view: true,
  institutional_timezone: 'Asia/Kolkata',
  max_reapply_attempts: 2,
  hod_revocation_limit_hours: 24,
  temp_password_policy: 'Rec@2026',
  cert_compliance_enabled: true,
  cert_grace_period_days: 0,
  cert_rejection_penalty_days: 7,
  cert_max_upload_files: 3,
  cert_block_event_registration: true,
  cert_block_advance_od: true,
  cert_block_retrospective_od: true,
};

function parseBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}

export function SystemSettingsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsFormState>(DEFAULT_FORM);
  const [initialForm, setInitialForm] = useState<SettingsFormState>(DEFAULT_FORM);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');

  const settingsQuery = useQuery({
    queryKey: ['system-settings'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.from('system_settings').select('*').order('key');
      if (error) throw error;
      return data ?? [];
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['od-categories'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_categories')
        .select('*')
        .order('display_order', { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const auditQuery = useQuery({
    queryKey: ['system-settings-audit'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('system_settings_audit')
        .select('*, profiles(full_name)')
        .order('modified_at', { ascending: false })
        .limit(15);
      if (error) return [];
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    const map = new Map(settingsQuery.data.map((r) => [r.key, r.value]));
    const loaded: SettingsFormState = {
      allow_past_date_od: parseBool(map.get('allow_past_date_od'), true),
      enforce_separation_of_duties: parseBool(map.get('enforce_separation_of_duties'), false),
      hod_require_digital_signature: true,
      hod_require_proof_view: true,
      institutional_timezone: String(map.get('institutional_timezone') ?? 'Asia/Kolkata').replace(/"/g, ''),
      max_reapply_attempts: Number(map.get('max_reapply_attempts') ?? 2),
      hod_revocation_limit_hours: Number(map.get('hod_revocation_limit_hours') ?? 24),
      temp_password_policy: String(map.get('temp_password_policy') ?? 'Rec@2026').replace(/"/g, ''),
      cert_compliance_enabled: parseBool(map.get('cert_compliance_enabled'), true),
      cert_grace_period_days: Number(map.get('cert_grace_period_days') ?? 0),
      cert_rejection_penalty_days: Number(map.get('cert_rejection_penalty_days') ?? 7),
      cert_max_upload_files: Number(map.get('cert_max_upload_files') ?? 3),
      cert_block_event_registration: parseBool(map.get('cert_block_event_registration'), true),
      cert_block_advance_od: parseBool(map.get('cert_block_advance_od'), true),
      cert_block_retrospective_od: parseBool(map.get('cert_block_retrospective_od'), true),
    };
    setForm(loaded);
    setInitialForm(loaded);
  }, [settingsQuery.data]);

  const isDirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(initialForm),
    [form, initialForm],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (form.max_reapply_attempts < 0 || form.max_reapply_attempts > 10) {
        throw new Error('Maximum reapplication attempts must be between 0 and 10.');
      }
      const { error } = await supabase.rpc('admin_update_system_settings', {
        p_updates: {
          allow_past_date_od: form.allow_past_date_od,
          enforce_separation_of_duties: form.enforce_separation_of_duties,
          hod_require_digital_signature: true,
          hod_require_proof_view: true,
          institutional_timezone: form.institutional_timezone,
          max_reapply_attempts: form.max_reapply_attempts,
          hod_revocation_limit_hours: form.hod_revocation_limit_hours,
          temp_password_policy: form.temp_password_policy,
          cert_compliance_enabled: form.cert_compliance_enabled,
          cert_grace_period_days: form.cert_grace_period_days,
          cert_rejection_penalty_days: form.cert_rejection_penalty_days,
          cert_max_upload_files: form.cert_max_upload_files,
          cert_block_event_registration: form.cert_block_event_registration,
          cert_block_advance_od: form.cert_block_advance_od,
          cert_block_retrospective_od: form.cert_block_retrospective_od,
        },
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success('System settings saved and synchronized.');
      await queryClient.invalidateQueries({ queryKey: ['system-settings'] });
      await queryClient.invalidateQueries({ queryKey: ['system-settings-audit'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err, 'Unable to save system settings.')),
  });

  const addCategoryMutation = useMutation({
    mutationFn: async () => {
      if (!newCategoryName.trim()) throw new Error('Category name is required.');
      const { error } = await supabase.from('od_categories').insert({
        name: newCategoryName.trim(),
        description: newCategoryDesc.trim() || null,
        is_active: true,
        display_order: (categoriesQuery.data?.length ?? 0) * 10 + 10,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setNewCategoryName('');
      setNewCategoryDesc('');
      toast.success('OD category added.');
      await queryClient.invalidateQueries({ queryKey: ['od-categories'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const toggleCategoryMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { error } = await supabase
        .from('od_categories')
        .update({ is_active: !isActive })
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['od-categories'] }),
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  return (
    <AppShell
      title="System Settings & Policies"
      hideAutoHeader
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'System Settings' }]}
      hasUnsavedChanges={isDirty}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="System Settings & Institutional Policies"
          description="Configure REC PassProof timezone, OD revocation policies, proof-view enforcement, and security defaults."
          roleLabel="Admin Configuration"
          icon={ShieldCheck}
        />
      <div className="max-w-5xl mx-auto space-y-6">
        {settingsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : settingsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(settingsQuery.error)}
            onRetry={() => settingsQuery.refetch()}
          />
        ) : (
          <>
            {/* Sticky Unsaved Changes Bar */}
            <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-primary">
                  Institutional Policy Configuration
                </h2>
                <p className="text-xs text-text-muted">
                  {isDirty
                    ? 'You have unsaved configuration changes.'
                    : 'All settings are synchronized with Supabase.'}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!isDirty || saveMutation.isPending}
                  onClick={() => setForm(initialForm)}
                >
                  <RotateCcw className="h-4 w-4" />
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={!isDirty || saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  <Save className="h-4 w-4" />
                  {saveMutation.isPending ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </div>

            {/* 1. OD Application Policies */}
            <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                1. OD Application Policies
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Allow Retrospective (Past-Date) OD Submissions
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      Controls whether students can submit Retrospective OD applications for already attended events.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.allow_past_date_od}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, allow_past_date_od: e.target.checked }))
                    }
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <div className="rounded-xl border border-border-subtle bg-surface-container-low p-4 space-y-1.5">
                  <Label htmlFor="max-reapply">Maximum Reapplication Attempts</Label>
                  <Input
                    id="max-reapply"
                    type="number"
                    min={0}
                    max={10}
                    value={form.max_reapply_attempts}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, max_reapply_attempts: Number(e.target.value) }))
                    }
                  />
                  <p className="text-[11px] text-text-muted">
                    Number of times a student may reapply after rejection (0–10).
                  </p>
                </div>

                <div className="rounded-xl border border-border-subtle bg-surface-container-low p-4 space-y-1.5">
                  <Label htmlFor="hod-revocation-limit">HOD Revocation Time Limit (Hours)</Label>
                  <Input
                    id="hod-revocation-limit"
                    type="number"
                    min={1}
                    max={720}
                    value={form.hod_revocation_limit_hours}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        hod_revocation_limit_hours: Math.max(1, Number(e.target.value) || 24),
                      }))
                    }
                  />
                  <p className="text-[11px] text-text-muted">
                    Hours after HOD final approval during which only HOD may revoke an approved OD pass (default: 24 hours).
                  </p>
                </div>
              </div>
            </section>

            {/* 2. Approval Workflow & Supporting Document Policies */}
            <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                2. Approval Workflow, Proof Review &amp; HOD Policies
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Enforce Separation of Duties
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      When enabled, prevents the same multi-role staff member from approving multiple stages of the same OD request.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.enforce_separation_of_duties}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, enforce_separation_of_duties: e.target.checked }))
                    }
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <div className="rounded-xl border border-[#C8E6C9] bg-[#E8F5E9]/60 p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-[#1E7E34]">
                    <Lock className="h-4 w-4" />
                    <span>Mandatory Security Policies (Locked Enabled)</span>
                  </div>
                  <p className="flex items-center gap-1.5 text-[#1E7E34]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Supporting Proof Review before Approve/Reject: <strong>Enabled</strong>
                  </p>
                  <p className="flex items-center gap-1.5 text-[#1E7E34]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    HOD Electronic Digital Signature for Final Approval: <strong>Enabled</strong>
                  </p>
                </div>
              </div>
            </section>

            {/* 3. Academic & Institutional Configuration */}
            <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                3. Academic &amp; Institutional Configuration
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="inst-tz">Institutional Timezone</Label>
                  <select
                    id="inst-tz"
                    value={form.institutional_timezone}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, institutional_timezone: e.target.value }))
                    }
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm font-semibold"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+05:30)</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="temp-pw-policy">Default Bulk Import Onboarding Password</Label>
                  <Input
                    id="temp-pw-policy"
                    value={form.temp_password_policy}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, temp_password_policy: e.target.value }))
                    }
                  />
                  <p className="text-[11px] text-text-muted">
                    First-login password change is mandatory for all imported accounts.
                  </p>
                </div>
              </div>
            </section>

            {/* 4. Certificate Compliance & OD Eligibility Policies */}
            <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                4. Certificate Compliance &amp; OD Eligibility Policies
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Enforce Mandatory Post-OD Certificate Compliance
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      Automatically restrict new OD applications until completed OD certificates are verified or exempted.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.cert_compliance_enabled}
                    onChange={(e) => setForm((f) => ({ ...f, cert_compliance_enabled: e.target.checked }))}
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Block New Event Self-Registrations
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      Prevent restricted students from registering for new OD events.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.cert_block_event_registration}
                    onChange={(e) => setForm((f) => ({ ...f, cert_block_event_registration: e.target.checked }))}
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Block Individual Advance OD
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      Prevent restricted students from submitting Advance OD requests.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.cert_block_advance_od}
                    onChange={(e) => setForm((f) => ({ ...f, cert_block_advance_od: e.target.checked }))}
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded-xl border border-border-subtle bg-surface-container-low p-4 cursor-pointer">
                  <div>
                    <span className="block text-sm font-bold text-text-primary">
                      Block Individual Retrospective OD
                    </span>
                    <span className="block text-xs text-text-muted mt-0.5">
                      Prevent restricted students from submitting Retrospective OD requests.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.cert_block_retrospective_od}
                    onChange={(e) => setForm((f) => ({ ...f, cert_block_retrospective_od: e.target.checked }))}
                    className="h-5 w-5 accent-[#681B91] mt-0.5 shrink-0"
                  />
                </label>

                <div className="space-y-1.5">
                  <Label htmlFor="cert-penalty-days">Rejection Penalty Duration (Days)</Label>
                  <Input
                    id="cert-penalty-days"
                    type="number"
                    min={1}
                    max={60}
                    value={form.cert_rejection_penalty_days}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        cert_rejection_penalty_days: Math.max(1, Number(e.target.value) || 7),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cert-grace-days">Upload Grace Period After OD End (Days)</Label>
                  <Input
                    id="cert-grace-days"
                    type="number"
                    min={0}
                    max={30}
                    value={form.cert_grace_period_days}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        cert_grace_period_days: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                  />
                </div>
              </div>
            </section>

            {/* 4. OD Category Management */}
            <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                4. OD Category Management
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  placeholder="New Category Name (e.g. Research Visit)"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                />
                <Input
                  placeholder="Optional description"
                  value={newCategoryDesc}
                  onChange={(e) => setNewCategoryDesc(e.target.value)}
                />
                <Button
                  type="button"
                  onClick={() => addCategoryMutation.mutate()}
                  disabled={addCategoryMutation.isPending}
                >
                  <Plus className="h-4 w-4" />
                  Add Category
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(categoriesQuery.data ?? []).map((cat) => (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-2 text-xs"
                  >
                    <span className={cat.is_active ? 'font-bold text-text-primary' : 'text-text-muted line-through'}>
                      {cat.name}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={cat.is_active ? 'outline' : 'secondary'}
                      onClick={() =>
                        toggleCategoryMutation.mutate({ id: cat.id, isActive: cat.is_active })
                      }
                    >
                      {cat.is_active ? 'Active' : 'Inactive'}
                    </Button>
                  </div>
                ))}
              </div>
            </section>

            {/* 5. Maintenance Control Centre (Q4) */}
            <MaintenanceControlPanel />

            {/* 6. Smart Pending OD Reminder & Alert Settings */}
            <OdReminderSettingsPanel />

            {/* 7. Application Installation (PWA) */}
            <InstallAppSection />

            {/* 6. Configuration Audit History */}
            {(auditQuery.data ?? []).length > 0 && (
              <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
                  Configuration Audit History
                </h3>
                <div className="space-y-2 text-xs">
                  {(auditQuery.data ?? []).map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-container-low px-3 py-2"
                    >
                      <span>
                        <strong>{a.setting_key}</strong>: {JSON.stringify(a.previous_value)} →{' '}
                        <strong>{JSON.stringify(a.new_value)}</strong>
                      </span>
                      <span className="text-text-muted">
                        {(a.profiles as { full_name?: string } | null)?.full_name || 'Admin'} •{' '}
                        {formatDateTimeIST(a.modified_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
      </div>
    </AppShell>
  );
}

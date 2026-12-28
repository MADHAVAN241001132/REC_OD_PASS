import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, History, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';

export interface PolicyFormState {
  cert_compliance_enabled: boolean;
  cert_auto_create_requirements: boolean;
  cert_auto_restrict_enabled: boolean;
  cert_rejection_penalty_enabled: boolean;
  cert_require_eh_verification: boolean;
  cert_allow_admin_override: boolean;
  cert_allow_resubmission: boolean;
  cert_auto_exempt_categories: string[];
  cert_block_advance_od: boolean;
  cert_block_retrospective_od: boolean;
  cert_block_event_registration: boolean;
  cert_block_faculty_assigned_od: boolean;
  cert_allow_emergency_exemptions: boolean;
  cert_grace_period_days: number;
  cert_grace_unit: 'days' | 'hours';
  cert_rejection_penalty_days: number;
  cert_min_manual_penalty_days: number;
  cert_max_manual_penalty_days: number;
  cert_resubmission_deadline_days: number;
  cert_default_temp_exemption_days: number;
  cert_verification_reminder_hours: number;
  cert_max_upload_files: number;
  cert_max_file_size_mb: number;
  cert_allowed_formats: string[];
  cert_allow_replace_before_verify: boolean;
  cert_mandatory_rejection_remarks: boolean;
  cert_notify_upload_required: boolean;
  cert_notify_restriction_active: boolean;
  cert_notify_eh_submitted: boolean;
  cert_notify_verified_rejected: boolean;
  cert_notify_before_exemption_expiry: boolean;
  cert_notify_eligibility_restored: boolean;
}

const DEFAULT_POLICIES: PolicyFormState = {
  cert_compliance_enabled: true,
  cert_auto_create_requirements: true,
  cert_auto_restrict_enabled: true,
  cert_rejection_penalty_enabled: true,
  cert_require_eh_verification: true,
  cert_allow_admin_override: true,
  cert_allow_resubmission: true,
  cert_auto_exempt_categories: [],
  cert_block_advance_od: true,
  cert_block_retrospective_od: true,
  cert_block_event_registration: true,
  cert_block_faculty_assigned_od: false,
  cert_allow_emergency_exemptions: true,
  cert_grace_period_days: 0,
  cert_grace_unit: 'days',
  cert_rejection_penalty_days: 7,
  cert_min_manual_penalty_days: 1,
  cert_max_manual_penalty_days: 60,
  cert_resubmission_deadline_days: 7,
  cert_default_temp_exemption_days: 7,
  cert_verification_reminder_hours: 24,
  cert_max_upload_files: 3,
  cert_max_file_size_mb: 10,
  cert_allowed_formats: ['pdf', 'jpg', 'jpeg', 'png'],
  cert_allow_replace_before_verify: true,
  cert_mandatory_rejection_remarks: true,
  cert_notify_upload_required: true,
  cert_notify_restriction_active: true,
  cert_notify_eh_submitted: true,
  cert_notify_verified_rejected: true,
  cert_notify_before_exemption_expiry: true,
  cert_notify_eligibility_restored: true,
};

function parseBool(v: unknown, fb: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fb;
}

function parseArr(v: unknown, fb: string[]): string[] {
  if (Array.isArray(v)) return v.map(String);
  return fb;
}

export function CertificateCompliancePoliciesPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PolicyFormState>(DEFAULT_POLICIES);
  const [initial, setInitial] = useState<PolicyFormState>(DEFAULT_POLICIES);
  const [applyScope, setApplyScope] = useState<'future_only' | 'active_requirements'>('future_only');
  const [impact, setImpact] = useState<{
    affected_students: number;
    affected_requirements: number;
    affected_restrictions: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['system-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.from('system_settings').select('*');
      if (error) throw error;
      return data ?? [];
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['od-category-names'],
    queryFn: async () => {
      const { data, error } = await supabase.from('od_categories').select('name').order('display_order');
      if (error) throw error;
      return (data ?? []).map((c) => String(c.name));
    },
  });

  const historyQuery = useQuery({
    queryKey: ['cert-policy-history'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('id, actor_name_snapshot, reason, created_at, after_state')
        .eq('action', 'admin_update_certificate_policies')
        .order('created_at', { ascending: false })
        .limit(10);
      if (error) return [];
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    const m = new Map(settingsQuery.data.map((r) => [r.key, r.value]));
    const loaded: PolicyFormState = {
      cert_compliance_enabled: parseBool(m.get('cert_compliance_enabled'), true),
      cert_auto_create_requirements: parseBool(m.get('cert_auto_create_requirements'), true),
      cert_auto_restrict_enabled: parseBool(m.get('cert_auto_restrict_enabled'), true),
      cert_rejection_penalty_enabled: parseBool(m.get('cert_rejection_penalty_enabled'), true),
      cert_require_eh_verification: parseBool(m.get('cert_require_eh_verification'), true),
      cert_allow_admin_override: parseBool(m.get('cert_allow_admin_override'), true),
      cert_allow_resubmission: parseBool(m.get('cert_allow_resubmission'), true),
      cert_auto_exempt_categories: parseArr(m.get('cert_auto_exempt_categories'), []),
      cert_block_advance_od: parseBool(m.get('cert_block_advance_od'), true),
      cert_block_retrospective_od: parseBool(m.get('cert_block_retrospective_od'), true),
      cert_block_event_registration: parseBool(m.get('cert_block_event_registration'), true),
      cert_block_faculty_assigned_od: parseBool(m.get('cert_block_faculty_assigned_od'), false),
      cert_allow_emergency_exemptions: parseBool(m.get('cert_allow_emergency_exemptions'), true),
      cert_grace_period_days: Number(m.get('cert_grace_period_days') ?? 0),
      cert_grace_unit: String(m.get('cert_grace_unit') ?? 'days').replace(/"/g, '') === 'hours' ? 'hours' : 'days',
      cert_rejection_penalty_days: Number(m.get('cert_rejection_penalty_days') ?? 7),
      cert_min_manual_penalty_days: Number(m.get('cert_min_manual_penalty_days') ?? 1),
      cert_max_manual_penalty_days: Number(m.get('cert_max_manual_penalty_days') ?? 60),
      cert_resubmission_deadline_days: Number(m.get('cert_resubmission_deadline_days') ?? 7),
      cert_default_temp_exemption_days: Number(m.get('cert_default_temp_exemption_days') ?? 7),
      cert_verification_reminder_hours: Number(m.get('cert_verification_reminder_hours') ?? 24),
      cert_max_upload_files: Number(m.get('cert_max_upload_files') ?? 3),
      cert_max_file_size_mb: Number(m.get('cert_max_file_size_mb') ?? 10),
      cert_allowed_formats: parseArr(m.get('cert_allowed_formats'), ['pdf', 'jpg', 'jpeg', 'png']),
      cert_allow_replace_before_verify: parseBool(m.get('cert_allow_replace_before_verify'), true),
      cert_mandatory_rejection_remarks: parseBool(m.get('cert_mandatory_rejection_remarks'), true),
      cert_notify_upload_required: parseBool(m.get('cert_notify_upload_required'), true),
      cert_notify_restriction_active: parseBool(m.get('cert_notify_restriction_active'), true),
      cert_notify_eh_submitted: parseBool(m.get('cert_notify_eh_submitted'), true),
      cert_notify_verified_rejected: parseBool(m.get('cert_notify_verified_rejected'), true),
      cert_notify_before_exemption_expiry: parseBool(m.get('cert_notify_before_exemption_expiry'), true),
      cert_notify_eligibility_restored: parseBool(m.get('cert_notify_eligibility_restored'), true),
    };
    setForm(loaded);
    setInitial(loaded);
  }, [settingsQuery.data]);

  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);

  async function handlePreviewImpact() {
    try {
      const { data, error } = await supabase.rpc('admin_preview_certificate_policy_impact', {
        p_updates: form as unknown as Record<string, unknown>,
      });
      if (error) throw error;
      setImpact(data as typeof impact);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleSavePolicies() {
    setSaving(true);
    try {
      const { error } = await supabase.rpc('admin_apply_certificate_policies', {
        p_updates: form as unknown as Record<string, unknown>,
        p_apply_scope: applyScope,
        p_selected_ids: null,
      });
      if (error) throw error;
      toast.success('Certificate compliance policies saved and synchronized.');
      setImpact(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['system-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['cert-policy-history'] }),
        queryClient.invalidateQueries({ queryKey: ['student-od-eligibility'] }),
      ]);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const toggleBool = (key: keyof PolicyFormState) =>
    setForm((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            4. Certificate Compliance &amp; OD Eligibility Policies
          </h3>
          <p className="text-xs text-text-muted mt-0.5">
            Configure mandatory post-OD certificates, category rules, restriction scopes, penalties, uploads, and notifications.
          </p>
        </div>
        {isDirty && <Badge variant="pending">Unsaved Policy Changes</Badge>}
      </div>

      {/* A. Global Compliance Settings */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold text-text-primary uppercase">A. Global Compliance Controls</p>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {[
            ['cert_compliance_enabled', 'Mandatory Certificate Compliance'],
            ['cert_auto_create_requirements', 'Auto-Create After OD Completion'],
            ['cert_auto_restrict_enabled', 'Auto-Restrict Missing Certificates'],
            ['cert_rejection_penalty_enabled', 'Enable Rejection Penalties'],
            ['cert_require_eh_verification', 'Require Event Head Verification'],
            ['cert_allow_admin_override', 'Allow Admin Overrides'],
            ['cert_allow_resubmission', 'Allow Corrected Resubmission'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-2.5 text-xs font-semibold cursor-pointer">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(form[k as keyof PolicyFormState])}
                onChange={() => toggleBool(k as keyof PolicyFormState)}
                className="h-4 w-4 accent-[#681B91]"
              />
            </label>
          ))}
        </div>
      </div>

      {/* B. Configurable OD Categories */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold text-text-primary uppercase">
          B. Category Compliance (Checked = Certificate Mandatory; Unchecked = Auto-Exempt)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {(categoriesQuery.data ?? [])
            .map((raw) => (typeof raw === 'string' ? raw : String((raw as { name?: string })?.name || '')))
            .filter(Boolean)
            .map((cat) => {
            const isExempt = form.cert_auto_exempt_categories.includes(cat.toLowerCase());
            const mandatory = !isExempt;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  const low = cat.toLowerCase();
                  setForm((prev) => ({
                    ...prev,
                    cert_auto_exempt_categories: isExempt
                      ? prev.cert_auto_exempt_categories.filter((c) => c !== low)
                      : [...prev.cert_auto_exempt_categories, low],
                  }));
                }}
                className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                  mandatory
                    ? 'bg-primary text-white'
                    : 'bg-surface-muted text-text-muted line-through border border-border-subtle'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* C. Restriction Scope */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold text-text-primary uppercase">C. Restriction Scope</p>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {[
            ['cert_block_advance_od', 'Block Individual Advance OD'],
            ['cert_block_retrospective_od', 'Block Individual Retrospective OD'],
            ['cert_block_event_registration', 'Block Event Self-Registration'],
            ['cert_block_faculty_assigned_od', 'Block Faculty-Assigned Event OD'],
            ['cert_allow_emergency_exemptions', 'Allow Authorized Emergency Exemptions'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-2.5 text-xs font-semibold cursor-pointer">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(form[k as keyof PolicyFormState])}
                onChange={() => toggleBool(k as keyof PolicyFormState)}
                className="h-4 w-4 accent-[#681B91]"
              />
            </label>
          ))}
        </div>
      </div>

      {/* D & E. Durations & Upload Configuration */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <Label className="text-xs">Upload Grace Period</Label>
          <div className="flex gap-1.5 mt-1">
            <Input
              type="number"
              min={0}
              max={60}
              value={form.cert_grace_period_days}
              onChange={(e) => setForm((f) => ({ ...f, cert_grace_period_days: Math.max(0, Number(e.target.value) || 0) }))}
              className="h-9 text-xs"
            />
            <select
              value={form.cert_grace_unit}
              onChange={(e) => setForm((f) => ({ ...f, cert_grace_unit: e.target.value as 'days' | 'hours' }))}
              className="h-9 rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold"
            >
              <option value="days">Days</option>
              <option value="hours">Hours</option>
            </select>
          </div>
        </div>
        <div>
          <Label className="text-xs">Default Rejection Penalty (Days)</Label>
          <Input
            type="number"
            min={1}
            max={60}
            value={form.cert_rejection_penalty_days}
            onChange={(e) => setForm((f) => ({ ...f, cert_rejection_penalty_days: Math.max(1, Number(e.target.value) || 7) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-xs">Resubmission Deadline (Days)</Label>
          <Input
            type="number"
            min={1}
            max={60}
            value={form.cert_resubmission_deadline_days}
            onChange={(e) => setForm((f) => ({ ...f, cert_resubmission_deadline_days: Math.max(1, Number(e.target.value) || 7) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-xs">Default Temp Exemption (Days)</Label>
          <Input
            type="number"
            min={1}
            max={90}
            value={form.cert_default_temp_exemption_days}
            onChange={(e) => setForm((f) => ({ ...f, cert_default_temp_exemption_days: Math.max(1, Number(e.target.value) || 7) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-xs">Min / Max Manual Penalty (Days)</Label>
          <div className="flex gap-1.5 mt-1">
            <Input
              type="number"
              min={1}
              value={form.cert_min_manual_penalty_days}
              onChange={(e) => setForm((f) => ({ ...f, cert_min_manual_penalty_days: Math.max(1, Number(e.target.value) || 1) }))}
              className="h-9 text-xs"
            />
            <Input
              type="number"
              min={1}
              value={form.cert_max_manual_penalty_days}
              onChange={(e) => setForm((f) => ({ ...f, cert_max_manual_penalty_days: Math.max(1, Number(e.target.value) || 60) }))}
              className="h-9 text-xs"
            />
          </div>
        </div>
        <div>
          <Label className="text-xs">Max Certificates / OD</Label>
          <Input
            type="number"
            min={1}
            max={5}
            value={form.cert_max_upload_files}
            onChange={(e) => setForm((f) => ({ ...f, cert_max_upload_files: Math.max(1, Number(e.target.value) || 3) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-xs">Max File Size (MB)</Label>
          <Input
            type="number"
            min={1}
            max={25}
            value={form.cert_max_file_size_mb}
            onChange={(e) => setForm((f) => ({ ...f, cert_max_file_size_mb: Math.max(1, Number(e.target.value) || 10) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
        <div>
          <Label className="text-xs">Reminder Interval (Hours)</Label>
          <Input
            type="number"
            min={1}
            max={168}
            value={form.cert_verification_reminder_hours}
            onChange={(e) => setForm((f) => ({ ...f, cert_verification_reminder_hours: Math.max(1, Number(e.target.value) || 24) }))}
            className="h-9 text-xs mt-1"
          />
        </div>
      </div>

      {/* G. Notification Configuration */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold text-text-primary uppercase">G. Notification Triggers</p>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {[
            ['cert_notify_upload_required', 'Notify Student: Upload Required'],
            ['cert_notify_restriction_active', 'Notify Student: Restriction Active'],
            ['cert_notify_eh_submitted', 'Notify Event Head: Submitted'],
            ['cert_notify_verified_rejected', 'Notify Student: Verified / Rejected'],
            ['cert_notify_before_exemption_expiry', 'Notify Before Exemption Expiry'],
            ['cert_notify_eligibility_restored', 'Notify Student: Eligibility Restored'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-container-low px-3 py-2 text-xs font-semibold cursor-pointer">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(form[k as keyof PolicyFormState])}
                onChange={() => toggleBool(k as keyof PolicyFormState)}
                className="h-4 w-4 accent-[#681B91]"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Impact Preview & Actions */}
      {impact && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-extrabold text-primary">Policy Impact Preview</p>
            <p className="text-text-secondary">
              Currently active in DB: <strong>{impact.affected_students}</strong> student(s),{' '}
              <strong>{impact.affected_requirements}</strong> requirement(s),{' '}
              <strong>{impact.affected_restrictions}</strong> active restriction(s).
            </p>
          </div>
          <Badge variant="lavender">Scope: {applyScope.replace(/_/g, ' ')}</Badge>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border-subtle">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="policy-apply-scope" className="text-xs font-bold">Apply Scope:</Label>
          <select
            id="policy-apply-scope"
            value={applyScope}
            onChange={(e) => setApplyScope(e.target.value as typeof applyScope)}
            className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
          >
            <option value="future_only">Apply to Future OD Records Only (Default)</option>
            <option value="active_requirements">Apply to Currently Active Requirements</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setForm(initial)} disabled={!isDirty}>
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Unsaved
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setForm(DEFAULT_POLICIES)}>
            Restore Defaults
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handlePreviewImpact()}>
            <Eye className="h-3.5 w-3.5" />
            Preview Impact
          </Button>
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleSavePolicies()}>
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Policies'}
          </Button>
        </div>
      </div>

      {/* Policy Change History */}
      {(historyQuery.data ?? []).length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border-subtle">
          <p className="text-xs font-bold text-text-muted flex items-center gap-1.5">
            <History className="h-3.5 w-3.5" />
            Recent Policy Change History
          </p>
          <div className="space-y-1 text-xs">
            {(historyQuery.data ?? []).map((h) => (
              <div key={h.id} className="rounded-lg border border-border-subtle px-3 py-1.5 flex flex-wrap justify-between gap-2">
                <span>
                  <strong>{h.actor_name_snapshot || 'Admin'}</strong> — {h.reason}
                </span>
                <span className="text-text-muted">{new Date(h.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

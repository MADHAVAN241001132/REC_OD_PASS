import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';

export interface ComplianceCertRecord {
  id: string;
  od_record_id: string;
  student_id: string;
  od_pass_id: string | null;
  event_name: string;
  event_category: string | null;
  event_date: string;
  due_date: string | null;
  status: string;
  remarks: string | null;
  rejection_reason: string | null;
  exemption_reason: string | null;
  additional_remarks?: string | null;
  exemption_starts_at?: string | null;
  exemption_ends_at?: string | null;
  exemption_scope?: string | null;
  exemption_categories?: string[] | null;
  penalty_until: string | null;
  submitted_at: string | null;
  od_records?: {
    id?: string;
    status?: string;
    od_type?: string;
    application_category?: string;
  } | null;
  responsible_profile?: { full_name?: string } | null;
  students?: {
    id: string;
    full_name: string;
    register_no: string;
    roll_no: string;
    section: string;
    year_of_study?: number | null;
    academic_years?: { label?: string } | null;
    semesters?: { label?: string; semester_number?: number } | null;
  } | null;
  event_certificate_files?: Array<{
    id: string;
    file_slot: number;
    file_name: string;
    mime_type: string;
    storage_path: string;
  }>;
}

export interface ComplianceRestrictionRecord {
  id: string;
  student_id: string;
  submission_id: string | null;
  restriction_type: string;
  reason: string;
  starts_at: string;
  ends_at: string | null;
  is_active: boolean;
  is_suspended?: boolean;
  applicable_categories?: string[] | null;
  students?: {
    full_name: string;
    register_no: string;
    roll_no?: string;
    section: string;
  } | null;
}

export interface ComplianceExemptionRecord {
  id: string;
  student_id: string;
  submission_id: string | null;
  exemption_scope: string;
  applicable_categories: string[];
  reason: string;
  additional_remarks: string | null;
  starts_at: string;
  ends_at: string | null;
  until_revoked: boolean;
  is_active: boolean;
  students?: {
    full_name: string;
    register_no: string;
    section: string;
  } | null;
}

interface AdminComplianceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submission?: ComplianceCertRecord | null;
  restriction?: ComplianceRestrictionRecord | null;
  exemption?: ComplianceExemptionRecord | null;
  categories: string[];
  studentOtherIssuesCount?: number;
  onSuccess: () => Promise<void> | void;
  onPreviewFile: (storagePath: string, name: string, mime: string) => void;
  initialAction?: string;
}

const ACTION_GROUPS = [
  {
    label: 'A. Certificate Management',
    options: [
      { value: 'verify_certificate', label: 'Verify Certificate' },
      { value: 'reject_certificate', label: 'Reject Certificate (Apply Penalty)' },
      { value: 'reverse_verification', label: 'Reverse Verification (Mark Rejected)' },
      { value: 'reverse_rejection', label: 'Reverse Rejection (Verify & Clear Penalty)' },
      { value: 'request_resubmission', label: 'Request Resubmission' },
      { value: 'mark_awaiting_upload', label: 'Mark Certificate as Awaiting Upload' },
      { value: 'edit_remarks', label: 'Edit Verification Remarks' },
    ],
  },
  {
    label: 'B. Restriction Management',
    options: [
      { value: 'apply_manual_restriction', label: 'Impose Manual Restriction' },
      { value: 'remove_restriction', label: 'Remove Existing Restriction' },
      { value: 'suspend_restriction', label: 'Temporarily Suspend Restriction' },
      { value: 'reactivate_restriction', label: 'Reactivate Restriction' },
      { value: 'edit_restriction', label: 'Edit Restriction Reason & Dates' },
      { value: 'adjust_penalty_duration', label: 'Adjust Penalty Duration' },
      { value: 'cancel_penalty', label: 'Cancel Penalty' },
      { value: 'restore_eligibility', label: 'Restore Student OD Eligibility' },
    ],
  },
  {
    label: 'C. Exemption Management',
    options: [
      { value: 'exempt_submission', label: 'Exempt This Certificate Requirement' },
      { value: 'grant_student_exemption', label: 'Grant Student / Category / Timed Exemption' },
      { value: 'edit_exemption', label: 'Edit Existing Exemption' },
      { value: 'restore_exempted_submission', label: 'Restore Previously Exempted Requirement' },
      { value: 'revoke_exemption', label: 'Cancel / Revoke Exemption' },
    ],
  },
];

function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AdminComplianceModal({
  open,
  onOpenChange,
  submission,
  restriction,
  exemption,
  categories,
  studentOtherIssuesCount = 0,
  onSuccess,
  onPreviewFile,
  initialAction,
}: AdminComplianceModalProps) {
  const [action, setAction] = useState(initialAction || 'exempt_submission');
  const [scope, setScope] = useState<'specific_od' | 'student_time_limited' | 'category' | 'indefinite'>('specific_od');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [durationVal, setDurationVal] = useState<number>(7);
  const [durationUnit, setDurationUnit] = useState<'days' | 'hours'>('days');
  const [untilRevoked, setUntilRevoked] = useState(false);
  const [selectedCats, setSelectedCats] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [additionalRemarks, setAdditionalRemarks] = useState('');
  const [notifyStudent, setNotifyStudent] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    if (!open) return;
    const defAction =
      initialAction ||
      (exemption ? 'edit_exemption' : restriction ? 'edit_restriction' : 'exempt_submission');
    setAction(defAction);
    setStartsAt(toLocalInput(exemption?.starts_at || restriction?.starts_at || new Date().toISOString()));
    setEndsAt(
      toLocalInput(
        exemption?.ends_at ||
          restriction?.ends_at ||
          submission?.penalty_until ||
          submission?.exemption_ends_at ||
          '',
      ),
    );
    setUntilRevoked(Boolean(exemption?.until_revoked || (!restriction?.ends_at && !submission?.penalty_until)));
    setSelectedCats(exemption?.applicable_categories || restriction?.applicable_categories || []);
    setReason(exemption?.reason || restriction?.reason || '');
    setAdditionalRemarks(exemption?.additional_remarks || submission?.additional_remarks || '');
    setNotifyStudent(true);
    setScope(
      (exemption?.exemption_scope as typeof scope) ||
        (submission ? 'specific_od' : 'student_time_limited'),
    );

    if (submission?.id) {
      supabase
        .from('event_certificate_history')
        .select('*')
        .eq('submission_id', submission.id)
        .order('created_at', { ascending: false })
        .limit(8)
        .then(({ data }) => setHistory((data ?? []) as Array<Record<string, unknown>>));
    } else {
      setHistory([]);
    }
  }, [open, submission, restriction, exemption, initialAction]);

  const applyDuration = (val: number, unit: 'days' | 'hours') => {
    setDurationVal(val);
    setDurationUnit(unit);
    setUntilRevoked(false);
    const base = startsAt ? new Date(startsAt) : new Date();
    const ms = unit === 'hours' ? val * 3600_000 : val * 86400_000;
    setEndsAt(toLocalInput(new Date(base.getTime() + ms).toISOString()));
  };

  const eligibilityPreview = useMemo(() => {
    const hasOther = studentOtherIssuesCount > 0;
    if (['reject_certificate', 'reverse_verification', 'apply_manual_restriction', 'reactivate_restriction'].includes(action)) {
      return {
        tone: 'red' as const,
        text: untilRevoked
          ? 'Student will be RESTRICTED until manually revoked by Admin.'
          : `Student will be RESTRICTED${endsAt ? ` until ${new Date(endsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}.`,
      };
    }
    if (['grant_student_exemption', 'edit_exemption'].includes(action) && scope === 'category' && selectedCats.length > 0) {
      return {
        tone: 'amber' as const,
        text: `Only selected OD categories (${selectedCats.join(', ')}) will be exempted; other requirements remain enforced.`,
      };
    }
    if (['exempt_submission', 'verify_certificate', 'reverse_rejection', 'remove_restriction', 'cancel_penalty', 'restore_eligibility', 'suspend_restriction'].includes(action)) {
      if (hasOther) {
        return {
          tone: 'amber' as const,
          text: `This record will be cleared, but the student STILL has ${studentOtherIssuesCount} other independent pending/restricted item(s) and will remain restricted until those are resolved.`,
        };
      }
      if (!untilRevoked && endsAt && action === 'exempt_submission') {
        return {
          tone: 'green' as const,
          text: `Eligibility restored until ${new Date(endsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
        };
      }
      return {
        tone: 'green' as const,
        text: 'Student will become ELIGIBLE for new OD applications immediately after applying.',
      };
    }
    return {
      tone: 'amber' as const,
      text: 'Eligibility will be recalculated immediately after saving.',
    };
  }, [action, untilRevoked, endsAt, scope, selectedCats, studentOtherIssuesCount]);

  async function handleDownloadFile(storagePath: string, fileName: string) {
    try {
      const { data, error } = await supabase.storage.from('event-certificates').download(storagePath);
      if (error || !data) throw error ?? new Error('Download failed');
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to download certificate file.'));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) {
      toast.error('Mandatory administrative reason is required.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        action,
        submission_id: submission?.id ?? restriction?.submission_id ?? exemption?.submission_id ?? null,
        student_id: submission?.student_id ?? restriction?.student_id ?? exemption?.student_id ?? null,
        restriction_id: restriction?.id ?? null,
        exemption_id: exemption?.id ?? null,
        exemption_scope: scope,
        starts_at: startsAt ? new Date(startsAt).toISOString() : new Date().toISOString(),
        ends_at: !untilRevoked && endsAt ? new Date(endsAt).toISOString() : null,
        until_revoked: untilRevoked,
        duration_days: durationUnit === 'days' ? durationVal : Math.max(1, Math.ceil(durationVal / 24)),
        applicable_categories: selectedCats,
        reason: reason.trim(),
        additional_remarks: additionalRemarks.trim() || null,
        notify_student: notifyStudent,
      };
      const { data, error } = await supabase.rpc('admin_manage_certificate_compliance', {
        p_payload: payload,
      });
      if (error) throw error;
      const res = data as { ok?: boolean; eligibility?: { eligible?: boolean } } | null;
      toast.success(
        `Compliance action applied.${res?.eligibility ? ` Student is now ${res.eligibility.eligible ? 'Eligible' : 'Restricted'}.` : ''}`,
      );
      await onSuccess();
      onOpenChange(false);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Failed to apply administrative compliance action.'));
    } finally {
      setSubmitting(false);
    }
  }

  const studentInfo = submission?.students || restriction?.students || exemption?.students;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] max-w-3xl max-h-[92vh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-primary">
            <ShieldCheck className="h-5 w-5" />
            Manage Certificate Compliance &amp; OD Eligibility
          </DialogTitle>
          <DialogDescription>
            Atomic Admin override with real-time eligibility recalculation and audit logging.
          </DialogDescription>
        </DialogHeader>

        {/* Student & OD Summary */}
        <div className="rounded-xl border border-border-subtle bg-surface-muted/40 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-sm font-extrabold text-text-primary">{studentInfo?.full_name || 'Student'}</span>{' '}
              <span className="font-mono text-primary">({studentInfo?.register_no || '-'})</span>
              {studentInfo?.section && <Badge variant="lavender" className="ml-2">Sec {studentInfo.section}</Badge>}
            </div>
            {submission && (
              <Badge variant={submission.status === 'verified' || submission.status === 'exempted_by_admin' ? 'approved' : 'pending'}>
                {submission.status.replace(/_/g, ' ')}
              </Badge>
            )}
          </div>
          {submission && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-text-secondary">
              <div><strong>Event:</strong> {submission.event_name} ({formatDateReadable(submission.event_date)})</div>
              <div><strong>OD Pass ID:</strong> {submission.od_pass_id || '-'}</div>
              <div><strong>Academic:</strong> {submission.students?.academic_years?.label || '2026–2027'} • {submission.students?.semesters?.label || 'Semester 6'}</div>
              <div><strong>Organizing Faculty / EH:</strong> {submission.responsible_profile?.full_name || 'Event Head'}</div>
            </div>
          )}
          {(submission?.event_certificate_files ?? []).length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {(submission?.event_certificate_files ?? []).map((f) => (
                <div key={f.id} className="inline-flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => onPreviewFile(f.storage_path, f.file_name, f.mime_type)}
                  >
                    <Eye className="h-3 w-3" />
                    Cert {f.file_slot}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => void handleDownloadFile(f.storage_path, f.file_name)}
                  >
                    <Download className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="admin-action-select" className="text-xs font-bold">Administrative Action</Label>
              <select
                id="admin-action-select"
                value={action}
                onChange={(e) => setAction(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-border-subtle bg-white px-3 text-xs font-semibold"
              >
                {ACTION_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            {['exempt_submission', 'grant_student_exemption', 'edit_exemption'].includes(action) && (
              <div>
                <Label htmlFor="exemption-scope-select" className="text-xs font-bold">Exemption Scope</Label>
                <select
                  id="exemption-scope-select"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as typeof scope)}
                  className="mt-1 h-10 w-full rounded-lg border border-border-subtle bg-white px-3 text-xs font-semibold"
                >
                  <option value="specific_od">Specific OD Only</option>
                  <option value="student_time_limited">Time-Limited Student Exemption</option>
                  <option value="category">Specific OD Category Exemption</option>
                  <option value="indefinite">Indefinite (Until Manually Revoked)</option>
                </select>
              </div>
            )}
          </div>

          {/* Effective Dates & Duration */}
          <div className="rounded-xl border border-border-subtle p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-text-primary flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4 text-primary" />
                Effective Schedule &amp; Duration (IST)
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={untilRevoked}
                  onChange={(e) => setUntilRevoked(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Until Manually Revoked
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <Label className="text-[11px]">Start Date &amp; Time</Label>
                <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="h-9 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">Expiry Date &amp; Time</Label>
                <Input
                  type="datetime-local"
                  disabled={untilRevoked}
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div>
                <Label className="text-[11px]">Quick Duration</Label>
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={durationVal}
                    onChange={(e) => applyDuration(Math.max(1, Number(e.target.value) || 1), durationUnit)}
                    className="h-9 text-xs w-20"
                  />
                  <select
                    value={durationUnit}
                    onChange={(e) => applyDuration(durationVal, e.target.value as 'days' | 'hours')}
                    className="h-9 flex-1 rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold"
                  >
                    <option value="days">Days</option>
                    <option value="hours">Hours</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Applicable OD Categories */}
          {categories.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Applicable OD Categories (optional scope)</Label>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-lg border border-border-subtle bg-surface-muted/30">
                {categories.map((cat) => {
                  const active = selectedCats.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() =>
                        setSelectedCats((prev) =>
                          prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
                        )
                      }
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                        active ? 'bg-primary text-white' : 'bg-white border border-border-subtle text-text-secondary'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="admin-reason" className="text-xs font-bold">Mandatory Administrative Reason *</Label>
              <Input
                id="admin-reason"
                placeholder="Enter audit justification..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="admin-add-remarks" className="text-xs font-bold">Additional Remarks (Optional)</Label>
              <Input
                id="admin-add-remarks"
                placeholder="Optional internal / student note..."
                value={additionalRemarks}
                onChange={(e) => setAdditionalRemarks(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={notifyStudent}
              onChange={(e) => setNotifyStudent(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            Notify Student (In-App &amp; Push Notification)
          </label>

          {/* Eligibility Impact Preview */}
          <div
            className={`rounded-xl border p-3 text-xs flex items-start gap-2 ${
              eligibilityPreview.tone === 'red'
                ? 'border-red-300 bg-red-50 text-red-900'
                : eligibilityPreview.tone === 'amber'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-900'
            }`}
          >
            {eligibilityPreview.tone === 'red' ? (
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            ) : eligibilityPreview.tone === 'amber' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-bold">Expected Eligibility Effect</p>
              <p>{eligibilityPreview.text}</p>
            </div>
          </div>

          {history.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">Recent Verification &amp; Override History</p>
              <div className="max-h-28 overflow-y-auto space-y-1 text-[11px]">
                {history.map((h) => (
                  <div key={String(h.id)} className="rounded-lg border border-border-subtle px-2.5 py-1.5 bg-surface-white">
                    <span className="font-bold">{String(h.action)}</span> by {String(h.actor_name || 'System')} •{' '}
                    <span className="text-text-muted">{new Date(String(h.created_at)).toLocaleString()}</span>
                    {Boolean(h.remarks) && <div className="text-text-secondary">{String(h.remarks)}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border-subtle">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? 'Applying...' : 'Confirm & Apply'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

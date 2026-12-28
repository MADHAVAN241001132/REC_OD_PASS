import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileCheck2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Unlock,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { AdvancedFilters, EMPTY_FILTERS, type FilterState } from '@/components/shared/AdvancedFilters';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { CardSkeleton, EmptyStateCard, ErrorStateCard } from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';

interface AdminCertRow {
  id: string;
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
  penalty_until: string | null;
  submitted_at: string | null;
  students?: {
    id: string;
    full_name: string;
    register_no: string;
    roll_no: string;
    section: string;
  } | null;
  event_certificate_files?: Array<{
    id: string;
    file_slot: number;
    file_name: string;
    mime_type: string;
    storage_path: string;
  }>;
}

interface AdminRestrictionRow {
  id: string;
  student_id: string;
  submission_id: string | null;
  restriction_type: string;
  reason: string;
  starts_at: string;
  ends_at: string | null;
  is_active: boolean;
  students?: {
    full_name: string;
    register_no: string;
    section: string;
  } | null;
}

export function AdminCertificateControlCentre() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [historySubId, setHistorySubId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [actionModal, setActionModal] = useState<{
    action: 'exempt_submission' | 'clear_restriction' | 'set_penalty_dates' | 'bulk_exempt';
    title: string;
    submissionId?: string;
    restrictionId?: string;
    studentId?: string;
    currentEndsAt?: string | null;
  } | null>(null);
  const [reasonInput, setReasonInput] = useState('');
  const [endsAtInput, setEndsAtInput] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  const subsQuery = useQuery({
    queryKey: ['admin-cert-control-submissions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_submissions')
        .select('*, students(id, full_name, register_no, roll_no, section), event_certificate_files(*)')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as AdminCertRow[];
    },
  });

  const restrictionsQuery = useQuery({
    queryKey: ['admin-cert-control-restrictions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('student_od_restrictions')
        .select('*, students(full_name, register_no, section)')
        .eq('is_active', true)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as AdminRestrictionRow[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ['admin-cert-history', historySubId],
    enabled: Boolean(historySubId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_history')
        .select('*')
        .eq('submission_id', historySubId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const subs = useMemo(() => subsQuery.data ?? [], [subsQuery.data]);
  const activeRestrictions = useMemo(() => restrictionsQuery.data ?? [], [restrictionsQuery.data]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const restrictedStudents = new Set<string>();
    for (const s of subs) {
      if (
        ['awaiting_upload', 'pending_upload', 'pending_verification', 'submitted', 'rejected', 'resubmission_required'].includes(
          s.status,
        ) ||
        (s.penalty_until && new Date(s.penalty_until).getTime() > now)
      ) {
        restrictedStudents.add(s.student_id);
      }
    }
    for (const r of activeRestrictions) {
      if (!r.ends_at || new Date(r.ends_at).getTime() > now) restrictedStudents.add(r.student_id);
    }
    return {
      pendingCerts: subs.filter((s) => ['awaiting_upload', 'pending_upload', 'pending_verification', 'submitted'].includes(s.status)).length,
      verified: subs.filter((s) => s.status === 'verified').length,
      rejected: subs.filter((s) => s.status === 'rejected').length,
      resubmission: subs.filter((s) => s.status === 'resubmission_required').length,
      restrictedStudents: restrictedStudents.size,
      activePenalties: subs.filter((s) => s.penalty_until && new Date(s.penalty_until).getTime() > now).length,
      exempted: subs.filter((s) => s.status === 'exempted_by_admin').length,
      overdue: subs.filter(
        (s) => ['awaiting_upload', 'pending_upload'].includes(s.status) && s.due_date && s.due_date < todayIst,
      ).length,
    };
  }, [subs, activeRestrictions]);

  const filteredSubs = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return subs.filter((s) => {
      const norm =
        s.status === 'pending_upload'
          ? 'awaiting_upload'
          : s.status === 'submitted'
            ? 'pending_verification'
            : s.status;
      if (statusFilter !== 'all' && norm !== statusFilter) return false;
      if (filters.section && (s.students?.section || '') !== filters.section) return false;
      if (filters.fromDate && s.event_date < filters.fromDate) return false;
      if (filters.toDate && s.event_date > filters.toDate) return false;
      if (!q) return true;
      return (
        (s.students?.full_name || '').toLowerCase().includes(q) ||
        (s.students?.register_no || '').toLowerCase().includes(q) ||
        (s.students?.roll_no || '').toLowerCase().includes(q) ||
        (s.od_pass_id || '').toLowerCase().includes(q) ||
        s.event_name.toLowerCase().includes(q)
      );
    });
  }, [subs, statusFilter, filters.search, filters.section, filters.fromDate, filters.toDate]);

  async function handleSyncNow() {
    setSyncing(true);
    try {
      const { data, error } = await supabase.rpc('sync_completed_od_certificate_requirements', {
        p_student_id: null,
      });
      if (error) throw error;
      toast.success(`Synced completed OD passes (${Number(data || 0)} new requirement(s) activated).`);
      await queryClient.invalidateQueries({ queryKey: ['admin-cert-control-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  }

  async function handlePreview(storagePath: string, name: string, mime: string) {
    const { data, error } = await supabase.storage
      .from('event-certificates')
      .createSignedUrl(storagePath, 300);
    if (error || !data?.signedUrl) {
      toast.error('Unable to open certificate preview.');
      return;
    }
    setPreviewFile({ name, mime, url: data.signedUrl });
  }

  async function handleConfirmAdminAction(e: React.FormEvent) {
    e.preventDefault();
    if (!actionModal || !reasonInput.trim()) {
      toast.error('Reason is mandatory for audit logging.');
      return;
    }
    setSubmittingAction(true);
    try {
      const { error } = await supabase.rpc('admin_manage_certificate_restriction', {
        p_action: actionModal.action,
        p_student_id: actionModal.studentId ?? null,
        p_submission_id: actionModal.submissionId ?? null,
        p_restriction_id: actionModal.restrictionId ?? null,
        p_submission_ids: actionModal.action === 'bulk_exempt' ? selectedIds : null,
        p_reason: reasonInput.trim(),
        p_ends_at:
          actionModal.action === 'set_penalty_dates' && endsAtInput
            ? new Date(endsAtInput).toISOString()
            : null,
      });
      if (error) throw error;
      toast.success('Administrative action applied and logged.');
      setActionModal(null);
      setReasonInput('');
      setEndsAtInput('');
      setSelectedIds([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-cert-control-submissions'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-cert-control-restrictions'] }),
      ]);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmittingAction(false);
    }
  }

  return (
    <AppShell
      title="Certificate & OD Restriction Control Centre"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Certificate & OD Restrictions' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Certificate & OD Restriction Control Centre"
          description="Monitor post-OD certificate compliance, active 7-day penalties, exemptions, and student OD eligibility overrides."
          roleLabel="Admin Compliance"
          icon={ShieldCheck}
          actions={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={syncing}
              onClick={() => void handleSyncNow()}
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              Sync Completed ODs
            </Button>
          }
        />

        {/* 8 Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Total Pending Certificates', value: metrics.pendingCerts, icon: FileCheck2 },
            { label: 'Verified Certificates', value: metrics.verified, icon: CheckCircle2 },
            { label: 'Rejected Certificates', value: metrics.rejected, icon: XCircle },
            { label: 'Resubmission Required', value: metrics.resubmission, icon: RotateCcw },
            { label: 'Currently Restricted Students', value: metrics.restrictedStudents, icon: ShieldAlert },
            { label: 'Active 7-Day Penalties', value: metrics.activePenalties, icon: CalendarClock },
            { label: 'Exempted by Admin', value: metrics.exempted, icon: ShieldOff },
            { label: 'Overdue Uploads', value: metrics.overdue, icon: AlertTriangle },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card">
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-text-muted">
                <span>{m.label}</span>
                <m.icon className="h-4 w-4 text-primary-container" />
              </div>
              <div className="text-2xl font-extrabold text-primary-container mt-1">{m.value}</div>
            </div>
          ))}
        </div>

        {/* Active Restrictions Table */}
        {activeRestrictions.length > 0 && (
          <div className="rounded-2xl border border-red-200 bg-red-50/40 p-4 space-y-2">
            <h3 className="text-sm font-extrabold text-red-800 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" />
              Active OD Eligibility Restrictions ({activeRestrictions.length})
            </h3>
            <div className="space-y-2">
              {activeRestrictions.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-red-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-text-primary">{r.students?.full_name}</span>{' '}
                    <span className="font-mono text-primary">({r.students?.register_no})</span>
                    <p className="text-text-muted mt-0.5">{r.reason}</p>
                    {r.ends_at && (
                      <p className="text-red-700 font-semibold mt-0.5">
                        Penalty ends: {new Date(r.ends_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEndsAtInput(r.ends_at ? r.ends_at.slice(0, 16) : '');
                        setReasonInput('');
                        setActionModal({
                          action: 'set_penalty_dates',
                          title: 'Edit Penalty End Date',
                          restrictionId: r.id,
                          studentId: r.student_id,
                        });
                      }}
                    >
                      Edit Penalty Date
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setReasonInput('');
                        setActionModal({
                          action: 'clear_restriction',
                          title: 'Lift / Clear OD Restriction',
                          restrictionId: r.id,
                          submissionId: r.submission_id ?? undefined,
                          studentId: r.student_id,
                        });
                      }}
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      Lift Restriction
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filters & Bulk Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[260px]">
            <AdvancedFilters
              value={filters}
              onChange={setFilters}
              matchingCount={filteredSubs.length}
              extraContent={
                <select
                  aria-label="Compliance Status Filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Statuses</option>
                  <option value="awaiting_upload">Awaiting Upload</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                  <option value="resubmission_required">Resubmission Required</option>
                  <option value="exempted_by_admin">Exempted by Admin</option>
                </select>
              }
            />
          </div>
          {selectedIds.length > 0 && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setReasonInput('');
                setActionModal({
                  action: 'bulk_exempt',
                  title: `Bulk Exempt ${selectedIds.length} Record(s)`,
                });
              }}
            >
              <ShieldOff className="h-4 w-4" />
              Bulk Exempt ({selectedIds.length})
            </Button>
          )}
        </div>

        {/* Submissions List */}
        {subsQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : subsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(subsQuery.error)} onRetry={() => subsQuery.refetch()} />
        ) : filteredSubs.length === 0 ? (
          <EmptyStateCard title="No Compliance Records Found" description="Try adjusting the search or status filter." />
        ) : (
          <div className="space-y-3">
            {filteredSubs.map((s) => {
              const checked = selectedIds.includes(s.id);
              return (
                <div
                  key={s.id}
                  className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                          )
                        }
                        className="mt-1 h-4 w-4 accent-primary"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-text-primary">{s.students?.full_name}</span>
                          <span className="text-xs font-mono text-primary-container">
                            ({s.students?.register_no})
                          </span>
                          {s.students?.section && <Badge variant="lavender">Sec {s.students.section}</Badge>}
                        </div>
                        <p className="text-xs text-text-muted mt-0.5">
                          <strong>{s.event_name}</strong> • {formatDateReadable(s.event_date)} • Pass:{' '}
                          <strong>{s.od_pass_id || '-'}</strong>
                        </p>
                        {(s.rejection_reason || s.exemption_reason || s.remarks) && (
                          <p className="text-xs text-text-secondary mt-1">
                            Note: {s.rejection_reason || s.exemption_reason || s.remarks}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          s.status === 'verified' || s.status === 'exempted_by_admin'
                            ? 'approved'
                            : s.status === 'rejected' || s.status === 'resubmission_required'
                              ? 'rejected'
                              : 'pending'
                        }
                      >
                        {s.status.replace(/_/g, ' ')}
                      </Badge>
                      {s.penalty_until && new Date(s.penalty_until).getTime() > Date.now() && (
                        <Badge variant="rejected">
                          Penalty until {new Date(s.penalty_until).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {(s.event_certificate_files ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {(s.event_certificate_files ?? []).map((f) => (
                        <Button
                          key={f.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handlePreview(f.storage_path, f.file_name, f.mime_type)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Slot {f.file_slot}: {f.file_name}
                        </Button>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                    <button
                      type="button"
                      onClick={() => setHistorySubId(s.id)}
                      className="text-xs font-bold text-primary-container hover:underline inline-flex items-center gap-1"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Audit & History
                    </button>

                    <div className="flex flex-wrap gap-2">
                      {s.penalty_until && new Date(s.penalty_until).getTime() > Date.now() && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReasonInput('');
                            setActionModal({
                              action: 'clear_restriction',
                              title: 'Clear 7-Day Penalty',
                              submissionId: s.id,
                              studentId: s.student_id,
                            });
                          }}
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          Clear Penalty
                        </Button>
                      )}
                      {s.status !== 'exempted_by_admin' && s.status !== 'verified' && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setReasonInput('');
                            setActionModal({
                              action: 'exempt_submission',
                              title: 'Exempt Certificate Requirement',
                              submissionId: s.id,
                              studentId: s.student_id,
                            });
                          }}
                        >
                          <ShieldOff className="h-3.5 w-3.5" />
                          Exempt Student
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <ProofDocumentViewer
          open={Boolean(previewFile)}
          onOpenChange={(o) => !o && setPreviewFile(null)}
          fileName={previewFile?.name || 'Certificate'}
          mimeType={previewFile?.mime}
          url={previewFile?.url ?? null}
        />

        {/* Admin Action Modal */}
        <Dialog open={Boolean(actionModal)} onOpenChange={(o) => !o && setActionModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{actionModal?.title}</DialogTitle>
              <DialogDescription>
                Every administrative override is recorded in the institutional audit log and notifies the student.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleConfirmAdminAction} className="space-y-3">
              {actionModal?.action === 'set_penalty_dates' && (
                <div>
                  <Label htmlFor="penalty-ends-at" className="text-xs">
                    Penalty End Date & Time (IST)
                  </Label>
                  <Input
                    id="penalty-ends-at"
                    type="datetime-local"
                    value={endsAtInput}
                    onChange={(e) => setEndsAtInput(e.target.value)}
                    required
                  />
                </div>
              )}
              <div>
                <Label htmlFor="admin-action-reason" className="text-xs">
                  Mandatory Audit Reason
                </Label>
                <Input
                  id="admin-action-reason"
                  placeholder="Enter justification for override / exemption..."
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setActionModal(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={submittingAction}>
                  {submittingAction ? 'Applying...' : 'Confirm & Log'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* History Modal */}
        <Dialog open={Boolean(historySubId)} onOpenChange={(o) => !o && setHistorySubId(null)}>
          <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Certificate Compliance History</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 text-xs">
              {(historyQuery.data ?? []).map((h: Record<string, unknown>) => (
                <div key={String(h.id)} className="rounded-xl border border-border-subtle p-3">
                  <div className="font-bold">{String(h.action)}</div>
                  <div className="text-text-muted">
                    By {String(h.actor_name || 'System')} • {new Date(String(h.created_at)).toLocaleString()}
                  </div>
                  {Boolean(h.remarks) && <div className="mt-0.5">{String(h.remarks)}</div>}
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

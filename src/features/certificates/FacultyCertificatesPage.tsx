import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';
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
import { AdvancedFilters, EMPTY_FILTERS, type FilterState } from '@/components/shared/AdvancedFilters';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';

interface CertRow {
  id: string;
  od_record_id: string;
  od_pass_id: string | null;
  student_id: string;
  event_id: string | null;
  event_name: string;
  event_category: string | null;
  event_date: string;
  responsible_user_id: string | null;
  status: 'pending_upload' | 'submitted' | 'verified' | 'resubmission_required';
  remarks: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  drive_sync_status: string;
  drive_sync_error: string | null;
  drive_folder_url: string | null;
  students?: {
    register_no?: string;
    roll_no?: string;
    full_name?: string;
    section?: string;
    user_id?: string;
  } | null;
  event_certificate_files?: Array<{
    id: string;
    file_slot: number;
    file_name: string;
    mime_type: string;
    storage_path: string;
    drive_sync_status: string;
    drive_web_view_link: string | null;
  }>;
}

export function FacultyCertificatesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isEventHead = Boolean(
    user?.roles.some((r) => ['event_head', 'admin', 'hod', 'ahod'].includes(r.role)),
  );

  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [statusFilter, setStatusFilter] = useState('all');
  const [driveFilter, setDriveFilter] = useState('all');
  const [driveFolderUrl, setDriveFolderUrl] = useState('');
  const [verifyingDrive, setVerifyingDrive] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [resubmitTarget, setResubmitTarget] = useState<CertRow | null>(null);
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [historySubId, setHistorySubId] = useState<string | null>(null);

  const driveConfigQuery = useQuery({
    queryKey: ['google-drive-config', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data } = await supabase
        .from('google_drive_configs')
        .select('*')
        .eq('owner_user_id', user!.id)
        .is('event_id', null)
        .maybeSingle();
      if (data?.folder_url) setDriveFolderUrl(data.folder_url);
      return data;
    },
  });

  const certsQuery = useQuery({
    queryKey: ['faculty-cert-submissions', user?.id, isEventHead],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      let q = supabase
        .from('event_certificate_submissions')
        .select(
          '*, students(register_no, roll_no, full_name, section, user_id), event_certificate_files(*)',
        )
        .order('updated_at', { ascending: false });
      if (!isEventHead) {
        q = q.eq('responsible_user_id', user!.id);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as CertRow[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ['cert-history', historySubId],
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

  const allCerts = useMemo(() => certsQuery.data ?? [], [certsQuery.data]);

  const filteredCerts = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return allCerts.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (driveFilter !== 'all' && c.drive_sync_status !== driveFilter) return false;
      if (!q) return true;
      return (
        c.event_name.toLowerCase().includes(q) ||
        (c.event_category || '').toLowerCase().includes(q) ||
        (c.students?.full_name || '').toLowerCase().includes(q) ||
        (c.students?.register_no || '').toLowerCase().includes(q) ||
        (c.students?.roll_no || '').toLowerCase().includes(q) ||
        (c.students?.section || '').toLowerCase().includes(q)
      );
    });
  }, [allCerts, filters.search, statusFilter, driveFilter]);

  const stats = useMemo(() => {
    return {
      total: allCerts.length,
      pending: allCerts.filter((c) => c.status === 'pending_upload').length,
      submitted: allCerts.filter((c) => c.status === 'submitted').length,
      verified: allCerts.filter((c) => c.status === 'verified').length,
      resubmission: allCerts.filter((c) => c.status === 'resubmission_required').length,
    };
  }, [allCerts]);

  async function handleVerifyDriveFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!driveFolderUrl.trim()) return;
    setVerifyingDrive(true);
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'verify_folder', folder_url: driveFolderUrl.trim() },
      });
      if (error) throw error;
      if (!data?.ok) {
        toast.error(data?.error || 'Google Drive verification failed.');
        return;
      }
      toast.success(`Verified Google Drive folder: ${data.folder_name}`);
      await queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setVerifyingDrive(false);
    }
  }

  async function handleRetryDriveSync(subId: string) {
    setSyncingId(subId);
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'sync_submission', submission_id: subId },
      });
      if (error) throw error;
      if (data?.ok) {
        toast.success('Synced certificates to Google Drive.');
      } else {
        toast.error(data?.error || 'Drive sync not completed.');
      }
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSyncingId(null);
    }
  }

  async function handleVerifyCertificate(row: CertRow) {
    try {
      const { error } = await supabase
        .from('event_certificate_submissions')
        .update({
          status: 'verified',
          reviewed_by: user!.id,
          reviewed_at: new Date().toISOString(),
          remarks: 'Verified by authority.',
        })
        .eq('id', row.id);
      if (error) throw error;

      await supabase.from('event_certificate_history').insert({
        submission_id: row.id,
        action: 'Certificate Verified',
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: 'Approved & verified',
      });

      if (row.students?.user_id) {
        await supabase.from('notifications').insert({
          user_id: row.students.user_id,
          title: 'Event Certificate Verified',
          message: `Your certificate submission for "${row.event_name}" has been verified.`,
          type: 'certificate_verified',
        });
      }
      toast.success('Certificate verified.');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleRequestResubmission(e: React.FormEvent) {
    e.preventDefault();
    if (!resubmitTarget || !resubmitRemarks.trim()) {
      toast.error('Remarks are required when requesting resubmission.');
      return;
    }
    try {
      const { error } = await supabase
        .from('event_certificate_submissions')
        .update({
          status: 'resubmission_required',
          reviewed_by: user!.id,
          reviewed_at: new Date().toISOString(),
          remarks: resubmitRemarks.trim(),
        })
        .eq('id', resubmitTarget.id);
      if (error) throw error;

      await supabase.from('event_certificate_history').insert({
        submission_id: resubmitTarget.id,
        action: 'Resubmission Requested',
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: resubmitRemarks.trim(),
      });

      if (resubmitTarget.students?.user_id) {
        await supabase.from('notifications').insert({
          user_id: resubmitTarget.students.user_id,
          title: 'Certificate Resubmission Required',
          message: `Resubmission requested for "${resubmitTarget.event_name}": ${resubmitRemarks.trim()}`,
          type: 'certificate_resubmission',
        });
      }
      toast.success('Resubmission requested.');
      setResubmitTarget(null);
      setResubmitRemarks('');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function openPreview(storagePath: string, name: string, mime: string) {
    const { data, error } = await supabase.storage
      .from('event-certificates')
      .createSignedUrl(storagePath, 300);
    if (error || !data?.signedUrl) {
      toast.error('Unable to open file preview.');
      return;
    }
    setPreviewFile({ name, mime, url: data.signedUrl });
  }

  async function handleExport(kind: 'pdf' | 'excel') {
    const columns = [
      { key: 'reg', header: 'Register No', isTextId: true },
      { key: 'name', header: 'Student Name' },
      { key: 'sec', header: 'Section' },
      { key: 'event', header: 'Event Name' },
      { key: 'cat', header: 'Category' },
      { key: 'date', header: 'Event Date' },
      { key: 'status', header: 'Status' },
      { key: 'drive', header: 'Drive Sync' },
    ];
    const rows = filteredCerts.map((c) => ({
      reg: c.students?.register_no || c.students?.roll_no || '-',
      name: c.students?.full_name || '-',
      sec: c.students?.section || '-',
      event: c.event_name,
      cat: c.event_category || '-',
      date: c.event_date,
      status: c.status,
      drive: c.drive_sync_status,
    }));
    const exportOpts = {
      reportTitle: 'Post-Event Certificates Report',
      filename: kind === 'excel' ? 'event_certificates_report.xlsx' : 'event_certificates_report.pdf',
      context: {
        role: user?.role || 'faculty',
        generatedBy: user?.full_name || 'Faculty',
        department: 'Information Technology',
        reportingPeriod: 'Semester 6 (2026–2027)',
        totalRecords: rows.length,
        appliedFilters: [statusFilter !== 'all' ? `Status=${statusFilter}` : null, driveFilter !== 'all' ? `Drive=${driveFilter}` : null]
          .filter(Boolean)
          .join(', ') || 'None',
      },
      columns,
      rows,
    };
    if (kind === 'excel') {
      await exportUnifiedReportExcel(exportOpts);
    } else {
      await exportUnifiedReportPdf(exportOpts);
    }
  }

  return (
    <div className="space-y-4">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Eligible', value: stats.total },
          { label: 'Pending Upload', value: stats.pending },
          { label: 'Submitted', value: stats.submitted },
          { label: 'Verified', value: stats.verified },
          { label: 'Resubmission', value: stats.resubmission },
        ].map((st) => (
          <div key={st.label} className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card">
            <div className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{st.label}</div>
            <div className="text-2xl font-extrabold text-primary-container mt-1">{st.value}</div>
          </div>
        ))}
      </div>

      {/* Google Drive Destination Configuration */}
      <form
        onSubmit={handleVerifyDriveFolder}
        className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-primary-container" />
            <div>
              <h3 className="text-sm font-extrabold text-text-primary">Google Drive Certificate Destination</h3>
              <p className="text-xs text-text-muted">
                Configure a shared Google Drive folder URL. Backend verifies folder access before enabling auto-sync.
              </p>
            </div>
          </div>
          {driveConfigQuery.data?.is_verified ? (
            <Badge variant="approved">
              <FolderCheck className="h-3.5 w-3.5 mr-1" />
              Verified: {driveConfigQuery.data.folder_name || 'Drive Folder'}
            </Badge>
          ) : (
            <Badge variant="muted">Not Configured / Unverified</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[240px]">
            <Label htmlFor="drive-folder-url" className="text-xs">Google Drive Folder Link</Label>
            <Input
              id="drive-folder-url"
              placeholder="https://drive.google.com/drive/folders/..."
              value={driveFolderUrl}
              onChange={(e) => setDriveFolderUrl(e.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={verifyingDrive}>
            {verifyingDrive ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FolderCheck className="h-4 w-4" />}
            {verifyingDrive ? 'Verifying...' : 'Verify & Save Folder'}
          </Button>
        </div>
      </form>

      {/* Filters & Exports */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[260px]">
          <AdvancedFilters
            value={filters}
            onChange={setFilters}
            matchingCount={filteredCerts.length}
            extraContent={
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Submission Status Filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Statuses</option>
                  <option value="pending_upload">Pending Upload</option>
                  <option value="submitted">Submitted</option>
                  <option value="verified">Verified</option>
                  <option value="resubmission_required">Resubmission Required</option>
                </select>
                <select
                  aria-label="Drive Sync Status Filter"
                  value={driveFilter}
                  onChange={(e) => setDriveFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Drive States</option>
                  <option value="synced">Synced</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="not_configured">Not Configured</option>
                </select>
              </div>
            }
          />
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => handleExport('excel')}>
            <FileSpreadsheet className="h-4 w-4" />
            Excel
          </Button>
          <Button type="button" size="sm" onClick={() => handleExport('pdf')}>
            <FileText className="h-4 w-4" />
            PDF
          </Button>
        </div>
      </div>

      {/* Submissions List */}
      {certsQuery.isLoading ? (
        <CardSkeleton count={3} />
      ) : filteredCerts.length === 0 ? (
        <EmptyStateCard
          title="No Certificate Submissions Found"
          description="Matching post-event certificate submissions will appear here."
        />
      ) : (
        <div className="space-y-3">
          {filteredCerts.map((row) => (
            <div
              key={row.id}
              className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-text-primary">{row.students?.full_name}</span>
                    <span className="text-xs font-mono text-primary-container">
                      ({row.students?.register_no || row.students?.roll_no})
                    </span>
                    {row.students?.section && <Badge variant="lavender">Sec {row.students.section}</Badge>}
                  </div>
                  <p className="text-xs text-text-muted mt-0.5">
                    <strong>{row.event_name}</strong> ({row.event_category || 'Event'}) •{' '}
                    {formatDateReadable(row.event_date)} • Pass: <strong>{row.od_pass_id || '-'}</strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={
                      row.status === 'verified'
                        ? 'approved'
                        : row.status === 'resubmission_required'
                          ? 'rejected'
                          : row.status === 'submitted'
                            ? 'pending'
                            : 'muted'
                    }
                  >
                    {row.status}
                  </Badge>
                  <Badge variant={row.drive_sync_status === 'synced' ? 'approved' : 'muted'}>
                    Drive: {row.drive_sync_status}
                  </Badge>
                </div>
              </div>

              {(row.event_certificate_files ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(row.event_certificate_files ?? []).map((f) => (
                    <Button
                      key={f.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openPreview(f.storage_path, f.file_name, f.mime_type)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Slot {f.file_slot}: {f.file_name}
                    </Button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setHistorySubId(row.id)}
                    className="font-bold text-primary-container hover:underline inline-flex items-center gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    History
                  </button>
                  {row.drive_folder_url && (
                    <a
                      href={row.drive_folder_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-primary-container hover:underline inline-flex items-center gap-1"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Drive Folder
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(row.event_certificate_files ?? []).length > 0 && row.drive_sync_status !== 'synced' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={syncingId === row.id}
                      onClick={() => handleRetryDriveSync(row.id)}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingId === row.id ? 'animate-spin' : ''}`} />
                      Sync to Drive
                    </Button>
                  )}
                  {row.status === 'submitted' && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setResubmitTarget(row);
                          setResubmitRemarks('');
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5 text-red-600" />
                        Request Resubmission
                      </Button>
                      <Button type="button" size="sm" onClick={() => handleVerifyCertificate(row)}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verify Certificate
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Preview Modal */}
      <Dialog open={Boolean(previewFile)} onOpenChange={(o) => !o && setPreviewFile(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{previewFile?.name}</DialogTitle>
            <DialogDescription>Certificate Preview</DialogDescription>
          </DialogHeader>
          {previewFile && (
            <div className="space-y-3">
              {previewFile.mime === 'application/pdf' ? (
                <iframe src={previewFile.url} title={previewFile.name} className="w-full h-[65vh] rounded-xl border" />
              ) : (
                <img src={previewFile.url} alt={previewFile.name} className="max-h-[65vh] mx-auto rounded-xl border object-contain" />
              )}
              <div className="flex justify-end">
                <a
                  href={previewFile.url}
                  download={previewFile.name}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container text-white px-4 py-2 text-xs font-bold"
                >
                  <Download className="h-4 w-4" />
                  Download
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Resubmission Modal */}
      <Dialog open={Boolean(resubmitTarget)} onOpenChange={(o) => !o && setResubmitTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Certificate Resubmission</DialogTitle>
            <DialogDescription>
              Provide clear remarks for {resubmitTarget?.students?.full_name}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRequestResubmission} className="space-y-3">
            <Input
              placeholder="Reason for requesting resubmission..."
              value={resubmitRemarks}
              onChange={(e) => setResubmitRemarks(e.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setResubmitTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Send Request
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* History Modal */}
      <Dialog open={Boolean(historySubId)} onOpenChange={(o) => !o && setHistorySubId(null)}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Submission History</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {(historyQuery.data ?? []).map((h: Record<string, unknown>) => (
              <div key={String(h.id)} className="rounded-xl border border-border-subtle p-3">
                <div className="font-bold">{String(h.action)}</div>
                <div className="text-text-muted">
                  By {String(h.actor_name || 'System')} • {new Date(String(h.created_at)).toLocaleString()}
                </div>
                {Boolean(h.remarks) && <div>{String(h.remarks)}</div>}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

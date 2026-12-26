import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  FileText,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable, getISTParts } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';

const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

interface EligibleOdRow {
  id: string;
  event_id: string | null;
  event_or_activity_name: string | null;
  reason: string;
  od_type: string;
  start_date: string;
  end_date: string;
  od_passes?: { pass_id?: string; is_revoked?: boolean } | { pass_id?: string; is_revoked?: boolean }[];
  events?: {
    id: string;
    event_name: string;
    event_type: string;
    end_date: string;
    event_head_id: string;
    profiles?: { full_name?: string } | { full_name?: string }[];
  } | null;
}

interface CertFileRow {
  id: string;
  file_slot: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  drive_sync_status: string;
  drive_web_view_link: string | null;
}

interface CertSubmissionRow {
  id: string;
  od_record_id: string;
  od_pass_id: string | null;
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
  event_certificate_files?: CertFileRow[];
  responsible_profile?: { full_name?: string } | null;
}

export function StudentCertificatesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { dateStr: todayIST } = getISTParts();

  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [historySubId, setHistorySubId] = useState<string | null>(null);

  const studentQuery = useQuery({
    queryKey: ['student-cert-self', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('students')
        .select('id, register_no, roll_no, full_name, department_id')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const eligibleOdsQuery = useQuery({
    queryKey: ['student-cert-eligible-ods', studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('od_records')
        .select(
          'id, event_id, event_or_activity_name, reason, od_type, start_date, end_date, od_passes(pass_id, is_revoked), events(id, event_name, event_type, end_date, event_head_id, profiles:event_head_id(full_name))',
        )
        .eq('student_id', studentQuery.data!.id)
        .eq('status', 'hod_approved')
        .lte('end_date', todayIST)
        .order('end_date', { ascending: false });
      if (error) throw error;
      return ((data ?? []) as unknown as EligibleOdRow[]).filter((o) => {
        const pass = Array.isArray(o.od_passes) ? o.od_passes[0] : o.od_passes;
        return pass && !pass.is_revoked;
      });
    },
  });

  const submissionsQuery = useQuery({
    queryKey: ['student-cert-submissions', studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_submissions')
        .select(
          '*, event_certificate_files(*), responsible_profile:responsible_user_id(full_name)',
        )
        .eq('student_id', studentQuery.data!.id)
        .order('event_date', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as CertSubmissionRow[];
    },
  });

  const eventHeadQuery = useQuery({
    queryKey: ['default-event-head'],
    queryFn: async () => {
      const { data } = await supabase
        .from('user_roles')
        .select('user_id, profiles:user_id(full_name)')
        .eq('role', 'event_head')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      return data as { user_id: string; profiles?: { full_name?: string } } | null;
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

  const submissionsByOdId = useMemo(() => {
    const map = new Map<string, CertSubmissionRow>();
    for (const s of submissionsQuery.data ?? []) {
      map.set(s.od_record_id, s);
    }
    return map;
  }, [submissionsQuery.data]);

  async function ensureSubmissionRecord(od: EligibleOdRow): Promise<CertSubmissionRow> {
    const existing = submissionsByOdId.get(od.id);
    if (existing) return existing;

    const pass = Array.isArray(od.od_passes) ? od.od_passes[0] : od.od_passes;
    const ev = od.events;
    // P2: Route all student certificate submissions to the authorized department Event Head
    const respUserId = eventHeadQuery.data?.user_id || ev?.event_head_id || null;
    let respFacultyId: string | null = null;
    if (respUserId) {
      const { data: fac } = await supabase
        .from('faculty')
        .select('id')
        .eq('user_id', respUserId)
        .maybeSingle();
      respFacultyId = fac?.id ?? null;
    }

    const { data: inserted, error } = await supabase
      .from('event_certificate_submissions')
      .insert({
        od_record_id: od.id,
        od_pass_id: pass?.pass_id ?? null,
        student_id: studentQuery.data!.id,
        event_id: od.event_id,
        event_name: ev?.event_name || od.event_or_activity_name || od.reason,
        event_category: ev?.event_type || od.od_type,
        event_date: od.end_date,
        responsible_faculty_id: respFacultyId,
        responsible_user_id: respUserId,
        status: 'pending_upload',
      })
      .select('*, event_certificate_files(*)')
      .single();
    if (error) throw error;
    return inserted as unknown as CertSubmissionRow;
  }

  async function handleFileUpload(od: EligibleOdRow, slot: number, file: File) {
    if (!ALLOWED_MIME.includes(file.type)) {
      toast.error('Only PDF, JPG, JPEG, and PNG files are allowed.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error('File exceeds the 10 MB size limit.');
      return;
    }

    const key = `${od.id}-${slot}`;
    setUploadingKey(key);
    setUploadProgress(20);
    try {
      const sub = await ensureSubmissionRecord(od);
      setUploadProgress(45);
      const ext = file.name.split('.').pop()?.toLowerCase() || 'pdf';
      const storagePath = `${user!.id}/${sub.id}/slot_${slot}_${Date.now()}.${ext}`;

      // Remove old slot file if replacing
      const existingSlot = sub.event_certificate_files?.find((f) => f.file_slot === slot);
      if (existingSlot?.storage_path) {
        await supabase.storage.from('event-certificates').remove([existingSlot.storage_path]);
      }

      const { error: upErr } = await supabase.storage
        .from('event-certificates')
        .upload(storagePath, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      setUploadProgress(80);

      const { error: dbErr } = await supabase.from('event_certificate_files').upsert(
        {
          submission_id: sub.id,
          file_slot: slot,
          file_name: file.name,
          mime_type: file.type,
          file_size: file.size,
          storage_path: storagePath,
          drive_sync_status: 'pending',
          uploaded_by: user!.id,
        },
        { onConflict: 'submission_id,file_slot' },
      );
      if (dbErr) throw dbErr;

      await supabase.from('event_certificate_history').insert({
        submission_id: sub.id,
        action: existingSlot ? `Replaced Certificate Slot ${slot}` : `Uploaded Certificate Slot ${slot}`,
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: file.name,
      });

      setUploadProgress(100);
      toast.success(`Certificate ${slot} uploaded.`);
      await queryClient.invalidateQueries({ queryKey: ['student-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setUploadingKey(null);
      setUploadProgress(0);
    }
  }

  async function handleRemoveFile(sub: CertSubmissionRow, fileRow: CertFileRow) {
    try {
      await supabase.storage.from('event-certificates').remove([fileRow.storage_path]);
      const { error } = await supabase.from('event_certificate_files').delete().eq('id', fileRow.id);
      if (error) throw error;
      await supabase.from('event_certificate_history').insert({
        submission_id: sub.id,
        action: `Removed Certificate Slot ${fileRow.file_slot}`,
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: fileRow.file_name,
      });
      toast.success('Certificate file removed.');
      await queryClient.invalidateQueries({ queryKey: ['student-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleSubmitCertificates(sub: CertSubmissionRow) {
    if (!sub.event_certificate_files?.length) {
      toast.error('Upload at least one certificate file before submitting.');
      return;
    }
    setSubmittingId(sub.id);
    try {
      const { error } = await supabase
        .from('event_certificate_submissions')
        .update({
          status: 'submitted',
          submitted_at: new Date().toISOString(),
          drive_sync_status: 'pending',
        })
        .eq('id', sub.id);
      if (error) throw error;

      await supabase.from('event_certificate_history').insert({
        submission_id: sub.id,
        action: 'Submitted Certificates for Verification',
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: `${sub.event_certificate_files.length} file(s) submitted`,
      });

      // Attempt automatic Google Drive sync if configured by organizer
      const { data: syncRes } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'sync_submission', submission_id: sub.id },
      });

      if (syncRes?.ok) {
        toast.success('Certificates submitted & synced to Google Drive.');
      } else {
        toast.success('Certificates submitted for verification.');
      }
      await queryClient.invalidateQueries({ queryKey: ['student-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmittingId(null);
    }
  }

  async function openPreview(fileRow: CertFileRow) {
    const { data, error } = await supabase.storage
      .from('event-certificates')
      .createSignedUrl(fileRow.storage_path, 300);
    if (error || !data?.signedUrl) {
      toast.error('Unable to generate preview URL.');
      return;
    }
    setPreviewFile({ name: fileRow.file_name, mime: fileRow.mime_type, url: data.signedUrl });
  }

  const eligibleOds = eligibleOdsQuery.data ?? [];

  return (
    <div className="space-y-4">
      {eligibleOdsQuery.isLoading ? (
        <CardSkeleton count={3} />
      ) : eligibleOds.length === 0 ? (
        <EmptyStateCard
          title="No Completed Event ODs Yet"
          description="Approved OD applications for completed events will automatically appear here for post-event certificate submission."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {eligibleOds.map((od) => {
            const sub = submissionsByOdId.get(od.id);
            const pass = Array.isArray(od.od_passes) ? od.od_passes[0] : od.od_passes;
            const ev = od.events;
            const evHeadProf = ev?.profiles
              ? Array.isArray(ev.profiles)
                ? ev.profiles[0]?.full_name
                : ev.profiles.full_name
              : undefined;
            const organizerName =
              sub?.responsible_profile?.full_name ||
              evHeadProf ||
              eventHeadQuery.data?.profiles?.full_name ||
              'Event Head';
            const files = [...(sub?.event_certificate_files ?? [])].sort((a, b) => a.file_slot - b.file_slot);
            const status = sub?.status ?? 'pending_upload';
            const isLocked = status === 'verified';

            return (
              <div
                key={od.id}
                className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <Badge variant="lavender">{ev?.event_type || od.od_type}</Badge>
                      <span className="text-[11px] font-mono font-bold text-primary-container">
                        {pass?.pass_id || 'OD Pass'}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-text-primary">
                      {ev?.event_name || od.event_or_activity_name || od.reason}
                    </h3>
                    <p className="text-xs text-text-muted mt-0.5">
                      Event Date: <strong>{formatDateReadable(od.end_date)}</strong> • Authority:{' '}
                      <strong>{organizerName}</strong>
                    </p>
                  </div>
                  <Badge
                    variant={
                      status === 'verified'
                        ? 'approved'
                        : status === 'resubmission_required'
                          ? 'rejected'
                          : status === 'submitted'
                            ? 'pending'
                            : 'muted'
                    }
                  >
                    {status === 'pending_upload'
                      ? 'Pending Upload'
                      : status === 'submitted'
                        ? 'Submitted'
                        : status === 'verified'
                          ? 'Verified'
                          : 'Resubmission Required'}
                  </Badge>
                </div>

                {sub?.remarks && status === 'resubmission_required' && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <strong>Resubmission Remarks:</strong> {sub.remarks}
                  </div>
                )}

                {sub && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted bg-surface-container-low rounded-xl px-3 py-2">
                    <span className="inline-flex items-center gap-1.5">
                      <Cloud className="h-3.5 w-3.5 text-primary-container" />
                      Drive Sync: <strong className="uppercase">{sub.drive_sync_status}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setHistorySubId(sub.id)}
                      className="font-bold text-primary-container hover:underline"
                    >
                      View History
                    </button>
                  </div>
                )}

                {/* 3 Certificate File Slots */}
                <div className="space-y-2">
                  {[1, 2, 3].map((slot) => {
                    const fileRow = files.find((f) => f.file_slot === slot);
                    const isUploading = uploadingKey === `${od.id}-${slot}`;
                    return (
                      <div
                        key={slot}
                        className="rounded-xl border border-border-subtle bg-surface-container-low/60 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="h-4 w-4 text-primary-container shrink-0" />
                          {fileRow ? (
                            <span className="font-semibold text-text-primary truncate max-w-[200px]">
                              {fileRow.file_name}
                            </span>
                          ) : (
                            <span className="text-text-muted">Certificate Slot {slot} (PDF/JPG/PNG, max 10MB)</span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {fileRow && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openPreview(fileRow)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Preview
                              </Button>
                              {!isLocked && sub && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleRemoveFile(sub, fileRow)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                                </Button>
                              )}
                            </>
                          )}

                          {!isLocked && (
                            <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-primary-container/30 bg-white px-2.5 py-1.5 text-[11px] font-bold text-primary-container hover:bg-[#F3E8FA]">
                              {isUploading ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Upload className="h-3.5 w-3.5" />
                              )}
                              {isUploading
                                ? `${uploadProgress}%`
                                : fileRow
                                  ? 'Replace'
                                  : 'Upload'}
                              <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                className="hidden"
                                disabled={isUploading}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleFileUpload(od, slot, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!isLocked && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!sub || files.length === 0 || submittingId === sub?.id}
                      onClick={() => sub && handleSubmitCertificates(sub)}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {submittingId === sub?.id
                        ? 'Submitting...'
                        : status === 'resubmission_required'
                          ? 'Resubmit Certificates'
                          : 'Submit Certificates'}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      <Dialog open={Boolean(previewFile)} onOpenChange={(o) => !o && setPreviewFile(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{previewFile?.name}</DialogTitle>
            <DialogDescription>Uploaded certificate preview</DialogDescription>
          </DialogHeader>
          {previewFile && (
            <div className="space-y-3">
              {previewFile.mime === 'application/pdf' ? (
                <iframe
                  src={previewFile.url}
                  title={previewFile.name}
                  className="w-full h-[65vh] rounded-xl border border-border-subtle"
                />
              ) : (
                <img
                  src={previewFile.url}
                  alt={previewFile.name}
                  className="max-h-[65vh] mx-auto rounded-xl border border-border-subtle object-contain"
                />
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

      {/* History Modal */}
      <Dialog open={Boolean(historySubId)} onOpenChange={(o) => !o && setHistorySubId(null)}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-primary-container" />
              Certificate Submission History
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {(historyQuery.data ?? []).map((h: Record<string, unknown>) => (
              <div key={String(h.id)} className="rounded-xl border border-border-subtle p-3 space-y-0.5">
                <div className="font-bold text-text-primary">{String(h.action)}</div>
                <div className="text-text-muted">
                  By {String(h.actor_name || 'System')} • {new Date(String(h.created_at)).toLocaleString()}
                </div>
                {Boolean(h.remarks) && <div className="text-text-secondary">{String(h.remarks)}</div>}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

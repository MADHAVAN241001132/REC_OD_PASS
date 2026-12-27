import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Eye, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { CardSkeleton, EmptyStateCard, ErrorStateCard } from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';

interface CertFile {
  id: string;
  file_slot: number;
  file_name: string;
  mime_type: string;
  storage_path: string;
}

export function CertificateViewerRoute() {
  const { submissionId } = useParams();
  const [preview, setPreview] = useState<{ name: string; mime: string; url: string } | null>(null);

  const subQuery = useQuery({
    queryKey: ['certificate-viewer-route', submissionId],
    enabled: Boolean(submissionId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_submissions')
        .select(
          'id, event_name, event_date, status, od_pass_id, remarks, students(full_name, register_no, section), event_certificate_files(*)',
        )
        .eq('id', submissionId!)
        .maybeSingle();
      if (error) throw error;
      return data as {
        id: string;
        event_name: string;
        event_date: string;
        status: string;
        od_pass_id: string | null;
        remarks: string | null;
        students?: { full_name?: string; register_no?: string; section?: string } | null;
        event_certificate_files?: CertFile[];
      } | null;
    },
  });

  const handleOpenFile = async (f: CertFile) => {
    try {
      const { data, error } = await supabase.storage
        .from('event-certificates')
        .createSignedUrl(f.storage_path, 300);
      if (error || !data?.signedUrl) throw error ?? new Error('Unable to generate signed URL');
      setPreview({ name: f.file_name, mime: f.mime_type, url: data.signedUrl });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to open certificate file.'));
    }
  };

  const row = subQuery.data;
  const files = [...(row?.event_certificate_files ?? [])].sort((a, b) => a.file_slot - b.file_slot);

  return (
    <AppShell title="Certificate Viewer" hideAutoHeader>
      <div className="space-y-4">
        <PageHeaderBanner
          title="Authenticated Certificate Viewer"
          description="Securely view uploaded event certificates from private Supabase Storage."
          roleLabel="REC PassProof"
          icon={FileText}
          variant="compact"
        />

        {subQuery.isLoading ? (
          <CardSkeleton count={2} />
        ) : subQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(subQuery.error)} onRetry={() => subQuery.refetch()} />
        ) : !row ? (
          <EmptyStateCard
            title="Certificate submission not found"
            description="You may not have permission to view this certificate or it does not exist."
          />
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-primary">{row.event_name}</h3>
                <p className="text-xs text-text-muted">
                  Student: <strong>{row.students?.full_name || '-'}</strong> ({row.students?.register_no || '-'}) •{' '}
                  {formatDateReadable(row.event_date)}
                </p>
                {row.od_pass_id && (
                  <p className="text-xs font-mono text-primary">Pass ID: {row.od_pass_id}</p>
                )}
              </div>
              <Badge variant={row.status === 'verified' ? 'approved' : 'gold'}>
                {row.status.replace(/_/g, ' ').toUpperCase()}
              </Badge>
            </div>

            {files.length === 0 ? (
              <p className="text-xs text-text-muted">No certificate files uploaded yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {files.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <span className="text-[10px] font-bold uppercase text-primary block">
                        Certificate {String(f.file_slot).padStart(2, '0')}
                      </span>
                      <p className="text-xs font-semibold text-text-primary break-all mt-0.5">
                        {f.file_name}
                      </p>
                    </div>
                    <Button type="button" size="sm" onClick={() => void handleOpenFile(f)}>
                      <Eye className="h-3.5 w-3.5" />
                      View Certificate
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ProofDocumentViewer
        open={Boolean(preview)}
        onOpenChange={(o) => !o && setPreview(null)}
        fileName={preview?.name || 'certificate'}
        mimeType={preview?.mime}
        url={preview?.url || null}
      />
    </AppShell>
  );
}

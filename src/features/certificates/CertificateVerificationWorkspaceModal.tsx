import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  XCircle,
  ZoomIn,
  ZoomOut,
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
import { extractErrorMessage, formatDateReadable, formatDateTimeIST, cn } from '@/lib/utils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ViewFitMode = 'fit-page' | 'fit-width' | 'actual';

export interface WorkspaceCertFile {
  id: string;
  file_slot: number;
  file_name: string;
  mime_type: string;
  storage_path: string;
  is_draft?: boolean;
}

export interface WorkspaceSubmission {
  id: string;
  od_pass_id: string | null;
  event_name: string;
  event_category: string | null;
  event_date: string;
  status: string;
  remarks: string | null;
  submitted_at: string | null;
  drive_sync_status: string;
  students?: {
    full_name?: string;
    register_no?: string;
    roll_no?: string;
    section?: string;
    year_of_study?: number | null;
    departments?: { name?: string } | null;
    semesters?: { label?: string } | null;
  } | null;
  event_certificate_files?: WorkspaceCertFile[];
}

interface CertificateVerificationWorkspaceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submission: WorkspaceSubmission | null;
  initialSlot?: number;
  onVerifiedOrUpdated: () => Promise<void> | void;
}

export function CertificateVerificationWorkspaceModal({
  open,
  onOpenChange,
  submission,
  initialSlot,
  onVerifiedOrUpdated,
}: CertificateVerificationWorkspaceModalProps) {
  const files = [...(submission?.event_certificate_files ?? [])]
    .filter((f) => !f.is_draft)
    .sort((a, b) => a.file_slot - b.file_slot);

  const [fileIdx, setFileIdx] = useState(0);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fitMode, setFitMode] = useState<ViewFitMode>('fit-page');
  const [zoom, setZoom] = useState(1);
  const [fullScreen, setFullScreen] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 560, height: 420 });
  const [imgNatural, setImgNatural] = useState<{ width: number; height: number } | null>(null);
  const [remarks, setRemarks] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open || !submission) return;
    const idx = initialSlot ? Math.max(0, files.findIndex((f) => f.file_slot === initialSlot)) : 0;
    setFileIdx(idx);
    setRemarks(submission.remarks || '');
    setFullScreen(false);
  }, [open, submission?.id, initialSlot]);

  const activeFile = files[fileIdx] ?? null;
  const isPdf = Boolean(
    activeFile &&
      (activeFile.mime_type?.toLowerCase().includes('pdf') ||
        activeFile.file_name.toLowerCase().endsWith('.pdf')),
  );

  // Fetch signed URL for active submitted file
  useEffect(() => {
    let cancelled = false;
    async function loadUrl() {
      if (!open || !activeFile) {
        setSignedUrl(null);
        return;
      }
      setLoadingFile(true);
      setRenderError(null);
      setPdfDoc(null);
      setPageNumber(1);
      setNumPages(0);
      setImgNatural(null);
      setFitMode('fit-page');
      setZoom(1);
      try {
        const { data, error } = await supabase.storage
          .from('event-certificates')
          .createSignedUrl(activeFile.storage_path, 300);
        if (error || !data?.signedUrl) throw error ?? new Error('Unable to generate preview URL.');
        if (!cancelled) setSignedUrl(data.signedUrl);
      } catch (err) {
        if (!cancelled) setRenderError(extractErrorMessage(err, 'Unable to load certificate file.'));
      } finally {
        if (!cancelled) setLoadingFile(false);
      }
    }
    void loadUrl();
    return () => {
      cancelled = true;
    };
  }, [open, activeFile?.id, activeFile?.storage_path]);

  // Observe container dimensions
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({
          width: Math.max(200, Math.floor(rect.width - 20)),
          height: Math.max(200, Math.floor(rect.height - 20)),
        });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, fullScreen]);

  // Load PDF document via PDF.js
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    async function loadPdf() {
      if (!open || !isPdf || !signedUrl) return;
      setLoadingFile(true);
      try {
        const res = await fetch(signedUrl);
        if (!res.ok) throw new Error('Unable to fetch certificate PDF.');
        const bytes = new Uint8Array(await res.arrayBuffer());
        const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
        loadedDoc = doc;
        if (cancelled) {
          void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) setRenderError(err instanceof Error ? err.message : 'Unable to render PDF.');
      } finally {
        if (!cancelled) setLoadingFile(false);
      }
    }
    void loadPdf();
    return () => {
      cancelled = true;
      if (loadedDoc) void (loadedDoc as unknown as { destroy?: () => Promise<void> }).destroy?.();
    };
  }, [open, isPdf, signedUrl]);

  // Render current PDF page
  useEffect(() => {
    let renderTask: pdfjsLib.RenderTask | null = null;
    let cancelled = false;
    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled || !canvasRef.current) return;
      const baseViewport = page.getViewport({ scale: 1 });
      const fitPageScale = Math.min(
        containerSize.width / baseViewport.width,
        containerSize.height / baseViewport.height,
      );
      const fitWidthScale = containerSize.width / baseViewport.width;
      const baseScale =
        fitMode === 'fit-page' ? fitPageScale : fitMode === 'fit-width' ? fitWidthScale : 1;
      const finalScale = Math.max(0.25, baseScale * zoom);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: finalScale * dpr });
      const cssViewport = page.getViewport({ scale: finalScale });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(cssViewport.width)}px`;
      canvas.style.height = `${Math.floor(cssViewport.height)}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderTask = page.render({ canvasContext: ctx, viewport, canvas });
      await renderTask.promise;
    }
    void renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, fitMode, zoom, containerSize]);

  async function handleDownloadActive() {
    if (!activeFile) return;
    try {
      const { data, error } = await supabase.storage
        .from('event-certificates')
        .download(activeFile.storage_path);
      if (error || !data) throw error ?? new Error('Download failed');
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeFile.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to download file.'));
    }
  }

  async function handleDecision(decision: 'verify' | 'reject' | 'request_resubmission') {
    if (!submission) return;
    if (decision !== 'verify' && !remarks.trim()) {
      toast.error('Meaningful remarks are required when rejecting or requesting resubmission.');
      return;
    }
    setSubmittingDecision(decision);
    try {
      const { error } = await supabase.rpc('review_certificate_submission', {
        p_submission_id: submission.id,
        p_decision: decision,
        p_remarks: remarks.trim() || (decision === 'verify' ? 'Verified by Event Head.' : ''),
      });
      if (error) throw error;
      toast.success(
        decision === 'verify'
          ? 'Certificate verified.'
          : decision === 'reject'
            ? 'Certificate rejected & 7-day OD penalty applied.'
            : 'Resubmission requested.',
      );
      await onVerifiedOrUpdated();
      onOpenChange(false);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSubmittingDecision(null);
    }
  }

  const canReview = ['pending_verification', 'submitted'].includes(submission?.status || '');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          'flex flex-col p-0 overflow-hidden',
          fullScreen
            ? 'w-screen max-w-none h-[100dvh] max-h-none rounded-none'
            : 'w-[96vw] max-w-6xl max-h-[92dvh]',
        )}
      >
        <DialogHeader className="px-4 sm:px-6 pt-4 pb-3 border-b border-border-subtle shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <DialogTitle className="text-primary">Certificate Verification Workspace</DialogTitle>
              <DialogDescription className="text-xs">
                {submission?.students?.full_name} ({submission?.students?.register_no}) • {submission?.event_name}
              </DialogDescription>
            </div>
            <div className="flex items-center gap-2">
              {files.length > 1 && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-border-subtle px-2 py-1 text-xs">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5"
                    disabled={fileIdx <= 0}
                    onClick={() => setFileIdx((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <span className="font-bold">
                    Cert {fileIdx + 1} / {files.length}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5"
                    disabled={fileIdx >= files.length - 1}
                    onClick={() => setFileIdx((i) => Math.min(files.length - 1, i + 1))}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => setFullScreen((f) => !f)}>
                {fullScreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                {fullScreen ? 'Exit' : 'Fullscreen'}
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
          {/* Left: Certificate Viewer */}
          <div className="lg:col-span-8 flex flex-col min-h-[380px] bg-surface-container-low border-b lg:border-b-0 lg:border-r border-border-subtle">
            <div className="px-3 py-2 bg-white border-b border-border-subtle flex flex-wrap items-center justify-between gap-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                {(['fit-page', 'fit-width', 'actual'] as ViewFitMode[]).map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={fitMode === m ? 'default' : 'outline'}
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => {
                      setFitMode(m);
                      setZoom(1);
                    }}
                  >
                    {m === 'fit-page' ? 'Fit Page' : m === 'fit-width' ? 'Fit Width' : 'Actual'}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <span className="font-bold px-1">{Math.round(zoom * 100)}%</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                {isPdf && numPages > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2"
                      disabled={pageNumber <= 1}
                      onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>
                    <span>
                      {pageNumber}/{numPages}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2"
                      disabled={pageNumber >= numPages}
                      onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
                {activeFile && (
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-[11px]" onClick={() => void handleDownloadActive()}>
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </Button>
                )}
              </div>
            </div>

            <div ref={containerRef} className="flex-1 overflow-auto flex items-center justify-center p-3">
              {loadingFile ? (
                <div className="flex flex-col items-center gap-2 text-xs text-text-muted">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  Loading certificate...
                </div>
              ) : renderError ? (
                <p className="text-xs text-red-700 font-semibold">{renderError}</p>
              ) : !activeFile || !signedUrl ? (
                <p className="text-xs text-text-muted">No submitted certificate file selected.</p>
              ) : isPdf ? (
                <canvas ref={canvasRef} className="shadow-md rounded bg-white" />
              ) : (
                <img
                  src={signedUrl}
                  alt={activeFile.file_name}
                  onLoad={(e) =>
                    setImgNatural({
                      width: e.currentTarget.naturalWidth,
                      height: e.currentTarget.naturalHeight,
                    })
                  }
                  style={
                    imgNatural
                      ? {
                          width: `${Math.round(
                            imgNatural.width *
                              Math.max(
                                0.2,
                                (fitMode === 'fit-page'
                                  ? Math.min(containerSize.width / imgNatural.width, containerSize.height / imgNatural.height)
                                  : fitMode === 'fit-width'
                                    ? containerSize.width / imgNatural.width
                                    : 1) * zoom,
                              ),
                          )}px`,
                          height: 'auto',
                        }
                      : { maxWidth: '100%', maxHeight: '100%' }
                  }
                  className="shadow-md rounded object-contain"
                />
              )}
            </div>
          </div>

          {/* Right: Student & Event Details + Verification Controls */}
          <div className="lg:col-span-4 p-4 sm:p-5 overflow-y-auto space-y-4 bg-white">
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold uppercase tracking-wider text-primary">Submission Details</span>
                <Badge variant={submission?.status === 'verified' ? 'approved' : submission?.status === 'rejected' ? 'rejected' : 'pending'}>
                  {(submission?.status || '').replace(/_/g, ' ')}
                </Badge>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3 space-y-1.5">
                <div><strong>Student:</strong> {submission?.students?.full_name || '-'}</div>
                <div><strong>Register No:</strong> {submission?.students?.register_no || '-'}</div>
                <div><strong>Roll No:</strong> {submission?.students?.roll_no || '-'}</div>
                <div><strong>Class:</strong> Sec {submission?.students?.section || '-'} • {submission?.students?.semesters?.label || 'Semester 6'}</div>
                <div><strong>Event:</strong> {submission?.event_name || '-'}</div>
                <div><strong>Category:</strong> {submission?.event_category || '-'}</div>
                <div><strong>Event Date:</strong> {submission?.event_date ? formatDateReadable(submission.event_date) : '-'}</div>
                <div><strong>OD Pass ID:</strong> {submission?.od_pass_id || '-'}</div>
                <div><strong>Submitted:</strong> {submission?.submitted_at ? formatDateTimeIST(submission.submitted_at) : '-'}</div>
              </div>
            </div>

            {canReview ? (
              <div className="space-y-3 pt-2 border-t border-border-subtle">
                <div>
                  <Label htmlFor="ws-remarks" className="text-xs font-bold">
                    Verification Remarks (Mandatory for Reject / Resubmit)
                  </Label>
                  <Input
                    id="ws-remarks"
                    placeholder="Enter verification or rejection remarks..."
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    className="mt-1"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Button
                    type="button"
                    disabled={Boolean(submittingDecision)}
                    onClick={() => void handleDecision('verify')}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {submittingDecision === 'verify' ? 'Verifying...' : 'Verify Certificate'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={Boolean(submittingDecision)}
                    onClick={() => void handleDecision('request_resubmission')}
                  >
                    <RotateCcw className="h-4 w-4 text-amber-600" />
                    {submittingDecision === 'request_resubmission' ? 'Sending...' : 'Request Resubmission'}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={Boolean(submittingDecision)}
                    onClick={() => void handleDecision('reject')}
                  >
                    <XCircle className="h-4 w-4" />
                    {submittingDecision === 'reject' ? 'Rejecting...' : 'Reject Certificate (7-Day Penalty)'}
                  </Button>
                </div>
              </div>
            ) : (
              submission?.remarks && (
                <div className="rounded-xl border border-border-subtle p-3 text-xs">
                  <p className="font-bold text-text-muted">Remarks</p>
                  <p className="mt-0.5 text-text-primary">{submission.remarks}</p>
                </div>
              )
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

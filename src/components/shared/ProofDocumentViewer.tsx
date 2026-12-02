import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function ProofDocumentViewer({
  open,
  onOpenChange,
  fileName,
  mimeType,
  url,
  file,
  onViewed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileName: string;
  mimeType?: string;
  url: string | null;
  file?: File | null;
  onViewed?: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [fullScreen, setFullScreen] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [loading, setLoading] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onViewedRef = useRef(onViewed);
  onViewedRef.current = onViewed;
  const viewedNotifiedRef = useRef(false);

  const isPdf =
    mimeType?.toLowerCase().includes('pdf') || fileName.toLowerCase().endsWith('.pdf');

  // Reset per-open notification guard
  useEffect(() => {
    if (!open) {
      viewedNotifiedRef.current = false;
      setRenderError(null);
      setPageNumber(1);
      setNumPages(0);
      setZoom(1);
    }
  }, [open, url, file]);

  // Load PDF document via PDF.js (local File bytes or private Supabase signed URL)
  useEffect(() => {
    if (!open || !isPdf || (!url && !file)) {
      setPdfDoc(null);
      return;
    }

    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setRenderError(null);

    (async () => {
      try {
        const source = file
          ? { data: new Uint8Array(await file.arrayBuffer()) }
          : { url: url! };
        const task = pdfjsLib.getDocument(source);
        loadedDoc = await task.promise;
        if (cancelled) {
          await loadedDoc.cleanup?.();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setPageNumber(1);
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : 'Unable to load PDF document preview.',
          );
          setPdfDoc(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void loadedDoc.cleanup?.();
      }
    };
  }, [open, isPdf, url, file]);

  // Render active PDF page onto canvas and notify onViewed ONLY after render succeeds
  useEffect(() => {
    if (!open || !isPdf || !pdfDoc || !canvasRef.current) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    setLoading(true);
    setRenderError(null);

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || !canvasRef.current) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: 1.35 * zoom });
        const canvas = canvasRef.current;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 2D context unavailable.');

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        await renderTask.promise;

        if (!cancelled && !viewedNotifiedRef.current) {
          viewedNotifiedRef.current = true;
          onViewedRef.current?.();
        }
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          setRenderError(err instanceof Error ? err.message : 'Failed to render PDF page.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [open, isPdf, pdfDoc, pageNumber, zoom]);

  const handleImageLoad = () => {
    setRenderError(null);
    if (!viewedNotifiedRef.current) {
      viewedNotifiedRef.current = true;
      onViewedRef.current?.();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          'flex flex-col gap-3',
          fullScreen ? 'max-w-[96vw] h-[92vh]' : 'max-w-3xl max-h-[88vh]',
        )}
      >
        <DialogHeader>
          <DialogTitle className="truncate pr-8">
            {fileName || 'Supporting Document Preview'}
          </DialogTitle>
          <DialogDescription>
            {isPdf ? 'PDF Document Viewer (PDF.js)' : 'Image Document Viewer'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-border-subtle py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Zoom out"
            >
              <ZoomOut className="h-4 w-4" />
            </Button>
            <span className="text-xs font-bold px-1.5 min-w-[44px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              aria-label="Zoom in"
            >
              <ZoomIn className="h-4 w-4" />
            </Button>

            {isPdf && numPages > 0 && (
              <div className="flex items-center gap-1 ml-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pageNumber <= 1}
                  onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-xs font-semibold px-1.5">
                  Page {pageNumber} / {numPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pageNumber >= numPages}
                  onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFullScreen((f) => !f)}
            >
              {fullScreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              <span className="hidden sm:inline">{fullScreen ? 'Exit Full Screen' : 'Full Screen'}</span>
            </Button>
          </div>

          {url && (
            <a
              href={url}
              download={fileName}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#681B91] text-white px-3 py-1.5 text-xs font-bold"
            >
              <Download className="h-4 w-4" />
              <span>Download</span>
            </a>
          )}
        </div>

        <div className="relative flex-1 min-h-[340px] overflow-auto rounded-xl border border-border-subtle bg-surface-container-low flex items-center justify-center p-3">
          {!url && !file ? (
            <p className="text-xs text-text-muted">Loading document preview...</p>
          ) : renderError ? (
            <div className="text-center space-y-2 p-4">
              <p className="text-xs font-semibold text-status-rejected">{renderError}</p>
              {url && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#681B91] text-white px-3 py-1.5 text-xs font-bold"
                >
                  <Download className="h-3.5 w-3.5" />
                  Open / Download File
                </a>
              )}
            </div>
          ) : isPdf ? (
            <div className="flex flex-col items-center justify-center min-w-full">
              {loading && (
                <div className="flex items-center gap-2 text-xs text-primary font-semibold py-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Rendering PDF page...</span>
                </div>
              )}
              <canvas
                ref={canvasRef}
                className="rounded-lg bg-white shadow-sm max-w-full h-auto"
              />
            </div>
          ) : (
            <img
              src={url ?? ''}
              alt={fileName}
              onLoad={handleImageLoad}
              onError={() => setRenderError('Unable to render image preview.')}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-h-full max-w-full object-contain transition-transform"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

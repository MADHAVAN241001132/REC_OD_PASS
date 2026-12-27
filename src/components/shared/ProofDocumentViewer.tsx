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

type ViewFitMode = 'fit-page' | 'fit-width' | 'actual';

export function ProofDocumentViewer({
  open,
  onOpenChange,
  fileName,
  mimeType,
  url,
  file,
  data,
  onViewed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileName: string;
  mimeType?: string;
  url: string | null;
  file?: File | null;
  data?: Uint8Array | ArrayBuffer | null;
  onViewed?: () => void;
}) {
  const [fitMode, setFitMode] = useState<ViewFitMode>('fit-page');
  const [zoom, setZoom] = useState(1);
  const [fullScreen, setFullScreen] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [loading, setLoading] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 680, height: 460 });
  const [imgNatural, setImgNatural] = useState<{ width: number; height: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onViewedRef = useRef(onViewed);
  onViewedRef.current = onViewed;
  const viewedNotifiedRef = useRef(false);

  const isPdf =
    mimeType?.toLowerCase().includes('pdf') || fileName.toLowerCase().endsWith('.pdf');

  // Observe available viewport size inside preview area (works on desktop, tablet, mobile & fullscreen)
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({
          width: Math.max(200, Math.floor(rect.width - 24)),
          height: Math.max(200, Math.floor(rect.height - 24)),
        });
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, fullScreen]);

  // Reset per-open state
  useEffect(() => {
    if (!open) {
      viewedNotifiedRef.current = false;
      setRenderError(null);
      setPageNumber(1);
      setNumPages(0);
      setZoom(1);
      setFitMode('fit-page');
      setImgNatural(null);
    }
  }, [open, url, file, data]);

  // Load PDF document via PDF.js
  useEffect(() => {
    if (!open || !isPdf || (!url && !file && !data)) {
      setPdfDoc(null);
      return;
    }

    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setRenderError(null);

    (async () => {
      try {
        let source: { data: Uint8Array } | { url: string };
        if (data) {
          const raw = data instanceof Uint8Array ? data : new Uint8Array(data);
          // Copy buffer so PDF.js worker transfer never detaches caller's bytes
          source = { data: raw.slice() };
        } else if (file) {
          source = { data: new Uint8Array(await file.arrayBuffer()) };
        } else if (url && url.startsWith('blob:')) {
          const res = await fetch(url);
          source = { data: new Uint8Array(await res.arrayBuffer()) };
        } else {
          source = { url: url! };
        }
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
  }, [open, isPdf, url, file, data]);

  // Render active PDF page with Fit-to-Page / Fit-to-Width / Actual Size scaling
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

        const base = page.getViewport({ scale: 1 });
        let autoScale = 1;
        if (fitMode === 'fit-page') {
          autoScale = Math.min(
            containerSize.width / base.width,
            containerSize.height / base.height,
          );
        } else if (fitMode === 'fit-width') {
          autoScale = containerSize.width / base.width;
        } else {
          autoScale = 1;
        }
        const effectiveScale = Math.max(0.2, autoScale * zoom);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: effectiveScale });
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
  }, [open, isPdf, pdfDoc, pageNumber, zoom, fitMode, containerSize.width, containerSize.height]);

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setImgNatural({ width: img.naturalWidth, height: img.naturalHeight });
    }
    setRenderError(null);
    if (!viewedNotifiedRef.current) {
      viewedNotifiedRef.current = true;
      onViewedRef.current?.();
    }
  };

  const getImageDisplayStyle = (): React.CSSProperties => {
    if (!imgNatural) {
      return { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' };
    }
    let scale = 1;
    if (fitMode === 'fit-page') {
      scale = Math.min(
        containerSize.width / imgNatural.width,
        containerSize.height / imgNatural.height,
      );
    } else if (fitMode === 'fit-width') {
      scale = containerSize.width / imgNatural.width;
    } else {
      scale = 1;
    }
    const finalScale = Math.max(0.1, scale * zoom);
    return {
      width: `${Math.round(imgNatural.width * finalScale)}px`,
      height: `${Math.round(imgNatural.height * finalScale)}px`,
      maxWidth: 'none',
      maxHeight: 'none',
    };
  };

  const applyFitMode = (mode: ViewFitMode) => {
    setFitMode(mode);
    setZoom(1);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          'flex flex-col gap-2.5 p-4 sm:p-6',
          fullScreen
            ? 'w-[98vw] max-w-[98vw] h-[94vh] max-h-[94vh]'
            : 'w-[95vw] max-w-4xl h-[86vh] max-h-[86vh]',
        )}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="truncate pr-8 text-sm sm:text-base">
            {fileName || 'Supporting Document Preview'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isPdf ? 'PDF Document Viewer (PDF.js)' : 'Image Document Viewer'}
          </DialogDescription>
        </DialogHeader>

        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-y border-border-subtle py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={fitMode === 'fit-page' ? 'default' : 'outline'}
              className="h-8 px-2.5 text-xs"
              onClick={() => applyFitMode('fit-page')}
            >
              Fit to Page
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fitMode === 'fit-width' ? 'default' : 'outline'}
              className="h-8 px-2.5 text-xs"
              onClick={() => applyFitMode('fit-width')}
            >
              Fit to Width
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fitMode === 'actual' ? 'default' : 'outline'}
              className="h-8 px-2.5 text-xs"
              onClick={() => applyFitMode('actual')}
            >
              Actual Size
            </Button>

            <div className="flex items-center gap-1 ml-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 w-8 p-0"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <span className="text-xs font-bold px-1 min-w-[40px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 w-8 p-0"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
            </div>

            {isPdf && numPages > 0 && (
              <div className="flex items-center gap-1 ml-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-8 p-0"
                  disabled={pageNumber <= 1}
                  onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <span className="text-xs font-semibold px-1.5">
                  {pageNumber} / {numPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-8 p-0"
                  disabled={pageNumber >= numPages}
                  onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={() => setFullScreen((f) => !f)}
            >
              {fullScreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{fullScreen ? 'Exit Full Screen' : 'Full Screen'}</span>
            </Button>
          </div>

          {(url || data) && (
            <button
              type="button"
              onClick={() => {
                if (data) {
                  const raw = data instanceof Uint8Array ? data : new Uint8Array(data);
                  const blob = new Blob([raw.slice().buffer], { type: mimeType || 'application/pdf' });
                  const dlUrl = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = dlUrl;
                  a.download = fileName || 'document.pdf';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
                } else if (url) {
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = fileName;
                  a.target = '_blank';
                  a.rel = 'noopener noreferrer';
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#681B91] text-white px-3 py-1.5 text-xs font-bold"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </button>
          )}
        </div>

        <div
          ref={containerRef}
          className="relative flex-1 min-h-0 overflow-auto rounded-xl border border-border-subtle bg-surface-container-low p-3"
        >
          <div className="min-h-full min-w-full flex items-center justify-center">
            {!url && !file && !data ? (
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
              <div className="flex flex-col items-center justify-center">
                {loading && (
                  <div className="flex items-center gap-2 text-xs text-primary font-semibold py-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Rendering PDF page...</span>
                  </div>
                )}
                <canvas
                  ref={canvasRef}
                  className="rounded-lg bg-white shadow-sm block shrink-0"
                />
              </div>
            ) : (
              <img
                src={url ?? ''}
                alt={fileName}
                onLoad={handleImageLoad}
                onError={() => setRenderError('Unable to render image preview.')}
                style={getImageDisplayStyle()}
                className="rounded-lg shadow-sm block shrink-0"
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

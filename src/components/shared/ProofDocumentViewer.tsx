import { useEffect, useState } from 'react';
import { Download, Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function ProofDocumentViewer({
  open,
  onOpenChange,
  fileName,
  mimeType,
  url,
  onViewed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileName: string;
  mimeType?: string;
  url: string | null;
  onViewed?: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [fullScreen, setFullScreen] = useState(false);

  const isPdf =
    mimeType?.toLowerCase().includes('pdf') || fileName.toLowerCase().endsWith('.pdf');

  useEffect(() => {
    if (open && url && onViewed) {
      onViewed();
    }
  }, [open, url, onViewed]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          'flex flex-col gap-3',
          fullScreen ? 'max-w-[96vw] h-[92vh]' : 'max-w-3xl max-h-[88vh]',
        )}
      >
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{fileName || 'Supporting Document Preview'}</DialogTitle>
          <DialogDescription>
            {isPdf ? 'PDF Document Viewer' : 'Image Document Viewer'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-border-subtle py-2">
          <div className="flex items-center gap-1.5">
            {!isPdf && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                >
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <span className="text-xs font-bold px-2">{Math.round(zoom * 100)}%</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFullScreen((f) => !f)}
            >
              {fullScreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              <span>{fullScreen ? 'Exit Full Screen' : 'Full Screen'}</span>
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
              <span>Open / Download</span>
            </a>
          )}
        </div>

        <div className="flex-1 min-h-[360px] overflow-auto rounded-xl border border-border-subtle bg-surface-container-low flex items-center justify-center p-2">
          {!url ? (
            <p className="text-xs text-text-muted">Loading document preview...</p>
          ) : isPdf ? (
            <iframe
              src={url}
              title={fileName}
              className="w-full h-full min-h-[420px] rounded-lg bg-white"
            />
          ) : (
            <img
              src={url}
              alt={fileName}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-h-full max-w-full object-contain transition-transform"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

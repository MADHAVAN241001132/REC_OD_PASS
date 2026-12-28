import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  Eye,
  FileText,
  Loader2,
  RotateCcw,
  Settings2,
  Square,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import {
  buildUnifiedReportPdfBlob,
  registerPdfStudioListener,
  type UnifiedExportOptions,
} from '@/utils/exportEngine';

export function PdfExportStudioModal() {
  const [opts, setOpts] = useState<UnifiedExportOptions | null>(null);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [paperSize, setPaperSize] = useState<'a4' | 'a3'>('a4');
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [building, setBuilding] = useState(false);
  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null);
  const [previewFilename, setPreviewFilename] = useState<string>('report.pdf');
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    return registerPdfStudioListener((incoming) => {
      const defaults: Record<string, boolean> = {};
      for (const col of incoming.columns) {
        defaults[col.key] = true;
      }
      const autoOrientation =
        incoming.orientation ?? (incoming.columns.length > 7 ? 'landscape' : 'portrait');
      const autoPaper =
        incoming.paperSize ?? (incoming.columns.length > 13 ? 'a3' : 'a4');
      setOpts(incoming);
      setOrientation(autoOrientation);
      setPaperSize(autoPaper);
      setSelectedKeys(defaults);
      setPreviewOpen(false);
      setPreviewBytes(null);
    });
  }, []);

  const activeColumns = useMemo(
    () => (opts ? opts.columns.filter((c) => selectedKeys[c.key]) : []),
    [opts, selectedKeys],
  );

  const handleClose = () => {
    setOpts(null);
    setPreviewOpen(false);
    setPreviewBytes(null);
  };

  const handleReset = () => {
    if (!opts) return;
    setOrientation(opts.orientation ?? (opts.columns.length > 7 ? 'landscape' : 'portrait'));
    setPaperSize(opts.paperSize ?? (opts.columns.length > 13 ? 'a3' : 'a4'));
    const all: Record<string, boolean> = {};
    for (const c of opts.columns) all[c.key] = true;
    setSelectedKeys(all);
  };

  const handleSelectAll = () => {
    if (!opts) return;
    const all: Record<string, boolean> = {};
    for (const c of opts.columns) all[c.key] = true;
    setSelectedKeys(all);
  };

  const handleDeselectAll = () => {
    if (!opts) return;
    const none: Record<string, boolean> = {};
    for (const c of opts.columns) none[c.key] = false;
    setSelectedKeys(none);
  };

  const generateCurrentPdf = async () => {
    if (!opts) return null;
    if (activeColumns.length === 0) {
      toast.error('Select at least one report field to include in the PDF.');
      return null;
    }
    setBuilding(true);
    try {
      const result = await buildUnifiedReportPdfBlob({
        ...opts,
        columns: activeColumns,
        orientation,
        paperSize,
      });
      return result;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
      return null;
    } finally {
      setBuilding(false);
    }
  };

  const handlePreview = async () => {
    const res = await generateCurrentPdf();
    if (!res) return;
    setPreviewBytes(res.bytes);
    setPreviewFilename(res.filename);
    setPreviewOpen(true);
  };

  const handleDownload = async () => {
    let bytes = previewBytes;
    let filename = previewFilename;
    if (!bytes) {
      const res = await generateCurrentPdf();
      if (!res) return;
      bytes = res.bytes;
      filename = res.filename;
    }
    const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`Downloaded ${filename}`);
  };

  if (!opts) return null;

  return (
    <>
      <Dialog open={Boolean(opts) && !previewOpen} onOpenChange={(o) => !o && handleClose()}>
        <DialogContent className="w-[95vw] max-w-2xl max-h-[90dvh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary">
              <Settings2 className="h-5 w-5" />
              PDF Export Studio
            </DialogTitle>
            <DialogDescription>
              Customize page layout and report fields for <strong>{opts.reportTitle}</strong> ({opts.rows.length} record{opts.rows.length === 1 ? '' : 's'}).
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            {/* A. Page Configuration */}
            <div className="rounded-xl border border-border-subtle bg-[#FBF7FE] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-primary">
                  Page Configuration
                </span>
                <Badge variant="gold">
                  {paperSize.toUpperCase()} • {orientation === 'portrait' ? 'Portrait' : 'Landscape'}
                </Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-text-muted block">
                    Orientation
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['portrait', 'landscape'] as const).map((o) => (
                      <button
                        key={o}
                        type="button"
                        onClick={() => {
                          setOrientation(o);
                          setPreviewBytes(null);
                        }}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                          orientation === o
                            ? 'border-primary bg-primary text-white'
                            : 'border-border-subtle bg-white text-text-primary hover:bg-surface-container-low'
                        }`}
                      >
                        {o === 'portrait' ? 'Portrait' : 'Landscape'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-text-muted block">
                    Paper Size
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['a4', 'a3'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          setPaperSize(sz);
                          setPreviewBytes(null);
                        }}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                          paperSize === sz
                            ? 'border-primary bg-primary text-white'
                            : 'border-border-subtle bg-white text-text-primary hover:bg-surface-container-low'
                        }`}
                      >
                        {sz.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* B. Report Field Selection */}
            <div className="rounded-xl border border-border-subtle bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5" />
                  Report Fields ({activeColumns.length}/{opts.columns.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={handleSelectAll}>
                    <CheckSquare className="h-3.5 w-3.5" />
                    Select All
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={handleDeselectAll}>
                    <Square className="h-3.5 w-3.5" />
                    Deselect All
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={handleReset}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset
                  </Button>
                </div>
              </div>

              {activeColumns.length > 7 && orientation === 'portrait' && paperSize === 'a4' && (
                <div className="rounded-lg border border-[#E9B949] bg-[#FFF8E1] p-2.5 text-[11px] text-[#795900] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>{activeColumns.length} fields selected:</strong> Landscape or A3 provides wider columns and clearer spacing for multi-column tables, or deselect optional fields below.
                  </span>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px]"
                      onClick={() => {
                        setOrientation('landscape');
                        setPreviewBytes(null);
                      }}
                    >
                      Use A4 Landscape
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px]"
                      onClick={() => {
                        setPaperSize('a3');
                        setOrientation('landscape');
                        setPreviewBytes(null);
                      }}
                    >
                      Use A3 Landscape
                    </Button>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {opts.columns.map((col) => {
                  const checked = Boolean(selectedKeys[col.key]);
                  return (
                    <label
                      key={col.key}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition ${
                        checked
                          ? 'border-[#681B91]/40 bg-[#FBF7FE] text-text-primary font-semibold'
                          : 'border-border-subtle bg-surface-container-low text-text-muted'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedKeys((prev) => ({ ...prev, [col.key]: e.target.checked }));
                          setPreviewBytes(null);
                        }}
                        className="h-4 w-4 accent-[#681B91]"
                      />
                      <span className="truncate">{col.header}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* E. Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border-subtle">
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={handleClose}>
                Cancel
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={handleReset}>
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Settings
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={building || activeColumns.length === 0}
                onClick={() => void handlePreview()}
              >
                {building ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                Preview PDF
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={building || activeColumns.length === 0}
                onClick={() => void handleDownload()}
              >
                {building ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Download PDF
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* C. Actual PDF Preview via ProofDocumentViewer (direct Uint8Array bytes, zero blob URL issues) */}
      <ProofDocumentViewer
        open={previewOpen}
        onOpenChange={(open) => {
          setPreviewOpen(open);
        }}
        fileName={previewFilename}
        mimeType="application/pdf"
        url={null}
        data={previewBytes}
      />
    </>
  );
}

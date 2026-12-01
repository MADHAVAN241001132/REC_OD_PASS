import { useRef, useState } from 'react';
import { FileText, Trash2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface FileUploadCardProps {
  label: string;
  accept: string;
  maxSizeBytes: number;
  file: File | null;
  onFileSelect: (file: File | null) => void;
  helperText?: string;
}

export function FileUploadCard({
  label,
  accept,
  maxSizeBytes,
  file,
  onFileSelect,
  helperText,
}: FileUploadCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const handleFile = (candidate: File | null) => {
    setError(null);
    if (!candidate) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      onFileSelect(null);
      return;
    }

    const allowedMimes = accept.split(',').map((s) => s.trim().toLowerCase());
    const ext = `.${candidate.name.split('.').pop()?.toLowerCase() ?? ''}`;
    const validType =
      allowedMimes.includes(candidate.type.toLowerCase()) ||
      allowedMimes.includes(ext);

    if (!validType) {
      setError(`Unsupported file type. Allowed: ${accept}`);
      return;
    }

    if (candidate.size > maxSizeBytes) {
      const mb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
      setError(`File exceeds maximum size of ${mb} MB.`);
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (candidate.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(candidate));
    } else {
      setPreviewUrl(null);
    }
    onFileSelect(candidate);
  };

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFile(e.dataTransfer.files[0] ?? null);
        }}
        className="rounded-xl border-2 border-dashed border-outline-variant bg-surface-container-low p-4 text-center transition-colors hover:border-primary-container"
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
        />

        {!file ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-rec-lavender text-primary-container">
              <UploadCloud className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-text-primary">{label}</p>
            {helperText && <p className="text-xs text-text-muted">{helperText}</p>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              Select File
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 text-left">
            <div className="flex items-center gap-3 min-w-0">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Proof preview"
                  className="h-14 w-14 rounded-lg object-cover border border-border-subtle shrink-0"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-rec-lavender text-primary-container shrink-0">
                  <FileText className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-bold text-text-primary truncate">{file.name}</p>
                <p className="text-xs text-text-muted">
                  {Math.max(1, Math.round(file.size / 1024))} KB
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => inputRef.current?.click()}
              >
                Replace
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove file"
                onClick={() => handleFile(null)}
              >
                <Trash2 className="h-4 w-4 text-status-rejected" />
              </Button>
            </div>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-status-rejected">
          {error}
        </p>
      )}
    </div>
  );
}

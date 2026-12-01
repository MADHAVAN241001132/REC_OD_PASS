import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  EmptyStateCard,
  ImportHistoryCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import {
  IMPORT_TEMPLATE_COLUMNS,
  downloadImportTemplateXlsx,
  exportRecordsToCsv,
  parseUploadedSpreadsheet,
} from '@/utils/spreadsheet';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { ImportDatasetType } from '@/types/domain';

const DATASETS: Array<{ value: ImportDatasetType; label: string }> = [
  { value: 'faculty', label: '1. Faculty Details' },
  { value: 'students', label: '2. Student Details' },
  { value: 'subjects', label: '3. Subject Details' },
  { value: 'faculty_subject_mapping', label: '4. Faculty-Subject Mapping' },
  { value: 'student_subject_mapping', label: '5. Student-Subject Mapping' },
  { value: 'class_timetable', label: '6. Class Timetable' },
  { value: 'bulk_users', label: '7. Bulk User Creation' },
];

export function BulkImportPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const initialDs = (searchParams.get('dataset') as ImportDatasetType) || 'students';

  const [dataset, setDataset] = useState<ImportDatasetType>(initialDs);
  const [duplicateMode, setDuplicateMode] = useState<'reject' | 'skip' | 'update_authorized'>('reject');
  const [fileName, setFileName] = useState('');
  const [previewRows, setPreviewRows] = useState<Array<Record<string, string>>>([]);
  const [rowErrors, setRowErrors] = useState<Array<{ row: number; message: string }>>([]);
  const [committing, setCommitting] = useState(false);

  const historyQuery = useQuery({
    queryKey: ['academic-upload-history'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('academic_upload_history')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Import file exceeds 10 MB limit.');
      return;
    }

    try {
      const { headers, rows } = await parseUploadedSpreadsheet(file);
      const requiredCols = IMPORT_TEMPLATE_COLUMNS[dataset];
      const missing = requiredCols.filter((c) => !headers.includes(c));
      if (missing.length > 0) {
        toast.error(`Missing required columns: ${missing.join(', ')}`);
        return;
      }

      const errs: Array<{ row: number; message: string }> = [];
      rows.forEach((r, idx) => {
        const missingFields = requiredCols.filter((c) => !r[c] && c !== 'email' && c !== 'dob_ddmmyyyy');
        if (missingFields.length > 0) {
          errs.push({
            row: idx + 2,
            message: `Missing required values: ${missingFields.join(', ')}`,
          });
        }
      });

      setFileName(file.name);
      setPreviewRows(rows);
      setRowErrors(errs);
      toast.success(`Parsed ${rows.length} rows (${rows.length - errs.length} valid, ${errs.length} invalid).`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleCommit = async () => {
    if (previewRows.length === 0) return;
    setCommitting(true);
    try {
      const payloadStr = JSON.stringify({ dataset, fileName, rows: previewRows });
      const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payloadStr));
      const sha256 = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const idempotencyKey = `${dataset}:${sha256.slice(0, 24)}`;

      const { data, error } = await supabase.functions.invoke('admin-bulk-import', {
        body: {
          dataset_type: dataset,
          file_name: fileName,
          file_sha256: sha256,
          idempotency_key: idempotencyKey,
          duplicate_mode: duplicateMode,
          rows: previewRows,
        },
      });
      if (error) throw error;
      const res = data as { error?: string; validCount?: number; invalidCount?: number };
      if (res.error) throw new Error(res.error);

      toast.success(`Import processed: ${res.validCount ?? 0} valid, ${res.invalidCount ?? 0} invalid.`);
      await queryClient.invalidateQueries({ queryKey: ['academic-upload-history'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <AppShell
      title="Bulk Academic Excel & CSV Import"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Bulk Import' },
      ]}
    >
      <div className="space-y-6">
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="import-dataset">1. Select Dataset</Label>
              <select
                id="import-dataset"
                value={dataset}
                onChange={(e) => {
                  setDataset(e.target.value as ImportDatasetType);
                  setPreviewRows([]);
                  setRowErrors([]);
                }}
                className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm font-semibold"
              >
                {DATASETS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="dup-mode">2. Duplicate Handling</Label>
              <select
                id="dup-mode"
                value={duplicateMode}
                onChange={(e) => setDuplicateMode(e.target.value as typeof duplicateMode)}
                className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
              >
                <option value="reject">Reject duplicates</option>
                <option value="skip">Skip existing records</option>
                <option value="update_authorized">Authorized update mode</option>
              </select>
            </div>

            <div className="flex items-end">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void downloadImportTemplateXlsx(dataset)}
              >
                <Download className="h-4 w-4" />
                Download {dataset} Template (.xlsx)
              </Button>
            </div>
          </div>

          <div className="rounded-xl border-2 border-dashed border-outline-variant bg-surface-container-low p-6 text-center space-y-2">
            <FileSpreadsheet className="h-8 w-8 text-primary-container mx-auto" />
            <p className="text-sm font-semibold text-text-primary">
              Upload XLSX, XLS, or CSV (Max 10 MB)
            </p>
            <p className="text-xs text-text-muted">
              Required columns: {IMPORT_TEMPLATE_COLUMNS[dataset].join(', ')}
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFileChange(e.target.files?.[0])}
              className="mx-auto block text-xs"
            />
          </div>

          {previewRows.length > 0 && (
            <div className="space-y-3 rounded-xl border border-border-subtle p-4 bg-surface-container-lowest">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-xs font-bold">
                  <span>Total: {previewRows.length}</span>
                  <span className="inline-flex items-center gap-1 text-[#1E7E34]">
                    <CheckCircle2 className="h-4 w-4" />
                    Valid: {previewRows.length - rowErrors.length}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#D32F2F]">
                    <XCircle className="h-4 w-4" />
                    Invalid: {rowErrors.length}
                  </span>
                </div>

                <div className="flex gap-2">
                  {rowErrors.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        exportRecordsToCsv(
                          `import_errors_${dataset}.csv`,
                          rowErrors.map((e) => ({ row: e.row, error: e.message })),
                        )
                      }
                    >
                      Download Error Report
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={handleCommit}
                    disabled={committing || rowErrors.length > 0}
                  >
                    <Upload className="h-4 w-4" />
                    {committing ? 'Committing...' : 'Confirm & Commit Batch'}
                  </Button>
                </div>
              </div>

              {rowErrors.length > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-lg bg-[#FFEBEE] p-3 text-xs text-[#D32F2F] space-y-1">
                  {rowErrors.map((err, i) => (
                    <p key={i}>
                      <strong>Row {err.row}:</strong> {err.message}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">Import History</h2>
          {(historyQuery.data ?? []).length === 0 ? (
            <EmptyStateCard
              title="No import batches yet"
              description="Validated Excel and CSV uploads will be audited here."
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {(historyQuery.data ?? []).map((item) => (
                <ImportHistoryCard key={item.id} item={item} />
              ))}
            </ResponsiveCardGrid>
          )}
        </section>
      </div>
    </AppShell>
  );
}

import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  { value: 'students', label: '1. Student Details (Auto-provisions Auth)' },
  { value: 'faculty', label: '2. Staff / Faculty Details (Auto-provisions Auth)' },
  { value: 'bulk_users', label: '3. Bulk Multi-Role User Creation' },
  { value: 'subjects', label: '4. Subject Details' },
  { value: 'faculty_subject_mapping', label: '5. Faculty-Subject Mapping' },
  { value: 'student_subject_mapping', label: '6. Student-Subject Mapping' },
  { value: 'class_timetable', label: '7. Class Timetable' },
];

interface PreviewRow {
  _row_number: number;
  _valid: boolean;
  _error: string;
  _duplicateInFile: boolean;
  [key: string]: string | number | boolean;
}

interface CommitSummary {
  upload_id: string;
  total: number;
  createdCount: number;
  authCreatedCount: number;
  existingCount: number;
  failedCount: number;
  errors: Array<{ row: number; message: string }>;
  results: Array<{ row: number; status: string; identifier?: string; email?: string; error?: string }>;
}

const PAGE_SIZE = 20;

export function BulkImportPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const initialDs = (searchParams.get('dataset') as ImportDatasetType) || 'students';

  const [dataset, setDataset] = useState<ImportDatasetType>(initialDs);
  const [duplicateMode, setDuplicateMode] = useState<'reject' | 'skip' | 'update_authorized'>('skip');
  const [fileName, setFileName] = useState('');
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'invalid' | 'duplicate'>('all');
  const [page, setPage] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<CommitSummary | null>(null);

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

  const activeConfigQuery = useQuery({
    queryKey: ['bulk-import-active-academic-config'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const [ayRes, semRes] = await Promise.all([
        supabase
          .from('academic_years')
          .select('id, label')
          .eq('is_current', true)
          .eq('is_archived', false)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('semesters')
          .select('id, label, semester_number')
          .eq('is_current', true)
          .limit(1)
          .maybeSingle(),
      ]);
      return {
        academicYear: ayRes.data ?? null,
        semester: semRes.data ?? null,
      };
    },
  });

  const missingAcademicConfig =
    !activeConfigQuery.isLoading &&
    (!activeConfigQuery.data?.academicYear || !activeConfigQuery.data?.semester);

  const validateRow = (
    r: Record<string, string>,
    requiredCols: string[],
    seenIdentifiers: Set<string>,
  ): { valid: boolean; error: string; duplicateInFile: boolean } => {
    const missingFields = requiredCols.filter(
      (c) => !r[c] && c !== 'email' && c !== 'dob_ddmmyyyy',
    );
    const errs: string[] = [];
    if (missingFields.length > 0) {
      errs.push(`Missing: ${missingFields.join(', ')}`);
    }
    if (r.email && !String(r.email).includes('@')) {
      errs.push('Invalid email');
    }
    const phoneRaw = r.phone_number || r.mobile || '';
    if (phoneRaw) {
      const digits = phoneRaw.replace(/\D/g, '');
      const clean10 = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
      if (clean10.length !== 10) {
        errs.push('Mobile must be 10 digits');
      }
    }

    const key = (r.roll_no || r.staff_id || r.subject_code || r.email || '').trim().toUpperCase();
    let dup = false;
    if (key) {
      if (seenIdentifiers.has(key)) {
        dup = true;
        errs.push(`Duplicate in file (${key})`);
      } else {
        seenIdentifiers.add(key);
      }
    }

    return {
      valid: errs.length === 0,
      error: errs.join('; '),
      duplicateInFile: dup,
    };
  };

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

      const seen = new Set<string>();
      const built: PreviewRow[] = rows.map((r, idx) => {
        const check = validateRow(r, requiredCols, seen);
        return {
          ...r,
          _row_number: idx + 2,
          _valid: check.valid,
          _error: check.error,
          _duplicateInFile: check.duplicateInFile,
        };
      });

      const initSel: Record<number, boolean> = {};
      built.forEach((row) => {
        if (row._valid) initSel[row._row_number] = true;
      });

      setFileName(file.name);
      setColumns(headers);
      setPreviewRows(built);
      setSelectedRows(initSel);
      setCommitResult(null);
      setPage(1);
      const validCnt = built.filter((b) => b._valid).length;
      toast.success(
        `Parsed ${built.length} rows (${validCnt} valid, ${built.length - validCnt} invalid). Preview before committing.`,
      );
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return previewRows.filter((row) => {
      if (statusFilter === 'valid' && !row._valid) return false;
      if (statusFilter === 'invalid' && row._valid) return false;
      if (statusFilter === 'duplicate' && !row._duplicateInFile) return false;
      if (!q) return true;
      return columns.some((c) => String(row[c] ?? '').toLowerCase().includes(q));
    });
  }, [previewRows, statusFilter, searchQuery, columns]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const selectedValidRows = useMemo(
    () => previewRows.filter((r) => selectedRows[r._row_number] && r._valid),
    [previewRows, selectedRows],
  );

  const validCount = useMemo(() => previewRows.filter((r) => r._valid).length, [previewRows]);
  const invalidCount = previewRows.length - validCount;
  const dupCount = useMemo(() => previewRows.filter((r) => r._duplicateInFile).length, [previewRows]);

  const executeCommit = async (rowsToCommit: PreviewRow[]) => {
    if (rowsToCommit.length === 0) return;
    setCommitting(true);
    setConfirmOpen(false);
    try {
      const cleanPayload = rowsToCommit.map((r) => {
        const obj: Record<string, string | number> = { _row_number: r._row_number };
        for (const c of columns) {
          obj[c] = String(r[c] ?? '');
        }
        return obj;
      });
      const payloadStr = JSON.stringify({
        dataset,
        fileName,
        duplicateMode,
        rows: cleanPayload,
        ts: Date.now(),
      });
      const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payloadStr));
      const sha256 = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const idempotencyKey = `${dataset}:${sha256.slice(0, 28)}`;

      const { data, error } = await supabase.rpc('admin_bulk_import_commit', {
        p_dataset_type: dataset,
        p_file_name: fileName,
        p_file_sha256: sha256,
        p_idempotency_key: idempotencyKey,
        p_duplicate_mode: duplicateMode,
        p_rows: cleanPayload,
      });

      if (error) throw error;
      const res = data as CommitSummary & { error?: string };
      if (res.error) throw new Error(res.error);

      setCommitResult(res);
      toast.success(
        `Committed: ${res.createdCount} created (${res.authCreatedCount} Auth accounts), ${res.existingCount} existing, ${res.failedCount} failed.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['academic-upload-history'] });
      await queryClient.invalidateQueries({ queryKey: ['students-all'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-staff-role-matrix'] });
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to commit import batch.'));
    } finally {
      setCommitting(false);
    }
  };

  const handleRetryFailed = () => {
    if (!commitResult) return;
    const failedRowNums = new Set(commitResult.errors.map((e) => e.row));
    const retryList = previewRows.filter((r) => failedRowNums.has(r._row_number));
    if (retryList.length === 0) return;
    void executeCommit(retryList);
  };

  const allOnPageSelected =
    pagedRows.length > 0 && pagedRows.every((r) => Boolean(selectedRows[r._row_number]));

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
        {missingAcademicConfig && (
          <div
            role="alert"
            className="rounded-xl border border-[#FFCDD2] bg-[#FFEBEE] px-4 py-3 text-xs text-[#B71C1C] flex flex-wrap items-center justify-between gap-2"
          >
            <span className="font-semibold">
              Active Academic Year and Semester must be configured before importing academic records.
            </span>
            <Link
              to="/admin/academic"
              className="rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold shrink-0"
            >
              Configure in Academic Management
            </Link>
          </div>
        )}

        {!missingAcademicConfig && activeConfigQuery.data?.academicYear && activeConfigQuery.data?.semester && (
          <div className="rounded-xl border border-primary-container/20 bg-rec-lavender/50 px-4 py-2.5 text-xs text-primary flex flex-wrap items-center justify-between gap-2">
            <span>
              Active Configuration:{' '}
              <strong>{activeConfigQuery.data.academicYear.label}</strong> •{' '}
              <strong>{activeConfigQuery.data.semester.label}</strong>
            </span>
            <Link to="/admin/academic" className="font-bold underline">
              Manage Academic Year / Semester
            </Link>
          </div>
        )}

        {/* Upload & Configuration Panel */}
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
                  setSelectedRows({});
                  setCommitResult(null);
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
                <option value="skip">Skip existing records (preserve passwords)</option>
                <option value="reject">Reject duplicates</option>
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
              Upload XLSX, XLS, or CSV (Max 10 MB) — Staged Preview Before Database Commit
            </p>
            <p className="text-xs text-text-muted">
              Required columns: {IMPORT_TEMPLATE_COLUMNS[dataset].join(', ')} • Default temp password:{' '}
              <code className="font-mono font-bold text-primary">Rec@2026</code>
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFileChange(e.target.files?.[0])}
              className="mx-auto block text-xs"
            />
          </div>
        </div>

        {/* Full Tabular Record Preview (No DB Writes Until Confirm & Commit) */}
        {previewRows.length > 0 && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-primary">
                  Record Preview — {fileName}
                </h2>
                <div className="flex flex-wrap items-center gap-3 mt-1 text-xs font-bold">
                  <span>Total: {previewRows.length}</span>
                  <span className="inline-flex items-center gap-1 text-[#1E7E34]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Valid: {validCount}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#D32F2F]">
                    <XCircle className="h-3.5 w-3.5" />
                    Invalid: {invalidCount}
                  </span>
                  {dupCount > 0 && (
                    <span className="text-[#B78103]">Duplicates in file: {dupCount}</span>
                  )}
                  <span className="text-[#681B91]">Selected: {selectedValidRows.length}</span>
                </div>
              </div>

              <Button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={committing || selectedValidRows.length === 0}
              >
                <Upload className="h-4 w-4" />
                {committing
                  ? 'Committing Batch...'
                  : `Confirm & Commit Batch (${selectedValidRows.length})`}
              </Button>
            </div>

            {/* Search & Status Filters */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Filter preview rows..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'valid', 'invalid', 'duplicate'] as const).map((st) => (
                  <Button
                    key={st}
                    type="button"
                    size="sm"
                    variant={statusFilter === st ? 'default' : 'outline'}
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                    }}
                  >
                    {st === 'all'
                      ? 'All'
                      : st === 'valid'
                        ? 'Valid'
                        : st === 'invalid'
                          ? 'Invalid'
                          : 'Duplicates'}
                  </Button>
                ))}
              </div>
            </div>

            {/* Full-Width Responsive Data Table */}
            <div className="overflow-x-auto rounded-xl border border-border-subtle">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#F3E8FA] text-[#681B91] font-bold uppercase tracking-wider">
                  <tr>
                    <th className="p-2.5 border-b border-border-subtle w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all rows on page"
                        checked={allOnPageSelected}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelectedRows((prev) => {
                            const next = { ...prev };
                            pagedRows.forEach((r) => {
                              if (r._valid) next[r._row_number] = checked;
                            });
                            return next;
                          });
                        }}
                      />
                    </th>
                    <th className="p-2.5 border-b border-border-subtle">Row</th>
                    {columns.map((col) => (
                      <th key={col} className="p-2.5 border-b border-border-subtle whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                    <th className="p-2.5 border-b border-border-subtle">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {pagedRows.map((row) => (
                    <tr
                      key={row._row_number}
                      className={row._valid ? 'bg-white hover:bg-surface-container-low' : 'bg-[#FFEBEE]/50'}
                    >
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          disabled={!row._valid}
                          checked={Boolean(selectedRows[row._row_number])}
                          onChange={(e) =>
                            setSelectedRows((prev) => ({
                              ...prev,
                              [row._row_number]: e.target.checked,
                            }))
                          }
                        />
                      </td>
                      <td className="p-2.5 font-mono font-bold text-text-muted">#{row._row_number}</td>
                      {columns.map((col) => (
                        <td key={col} className="p-2.5 whitespace-nowrap">
                          {String(row[col] ?? '') || <span className="text-text-muted">—</span>}
                        </td>
                      ))}
                      <td className="p-2.5 whitespace-nowrap">
                        {row._valid ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F5E9] px-2 py-0.5 text-[10px] font-bold text-[#1E7E34]">
                            Valid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10px] font-bold text-[#D32F2F]">
                            {row._error}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-muted">
                  Page {page} of {totalPages} ({filteredRows.length} matching rows)
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Post-Commit Account Provisioning & Result Summary */}
        {commitResult && (
          <div className="rounded-xl border border-[#C8E6C9] bg-surface-white p-5 shadow-rec-card space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-[#1E7E34]">
                Import &amp; Account Provisioning Summary
              </h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    exportRecordsToCsv(
                      `import_report_${dataset}.csv`,
                      commitResult.results.map((r) => ({
                        row: r.row,
                        status: r.status,
                        identifier: r.identifier ?? '',
                        email: r.email ?? '',
                        error: r.error ?? '',
                      })),
                    )
                  }
                >
                  <Download className="h-4 w-4" />
                  Download Import Report
                </Button>
                {commitResult.failedCount > 0 && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        exportRecordsToCsv(
                          `failed_rows_${dataset}.csv`,
                          commitResult.errors.map((e) => ({ row: e.row, error: e.message })),
                        )
                      }
                    >
                      Download Failed Records
                    </Button>
                    <Button type="button" size="sm" onClick={handleRetryFailed} disabled={committing}>
                      <RefreshCw className="h-4 w-4" />
                      Retry Failed Records
                    </Button>
                  </>
                )}
                <Link
                  to="/admin/users"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#681B91] text-white px-3 py-1.5 text-xs font-bold"
                >
                  <Users className="h-4 w-4" />
                  View Imported Users
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="rounded-lg bg-surface-container-low p-3">
                <span className="text-text-muted block">Total Processed</span>
                <span className="text-lg font-extrabold text-text-primary">{commitResult.total}</span>
              </div>
              <div className="rounded-lg bg-[#E8F5E9] p-3">
                <span className="text-[#1E7E34] block">Records Created</span>
                <span className="text-lg font-extrabold text-[#1E7E34]">
                  {commitResult.createdCount}
                </span>
              </div>
              <div className="rounded-lg bg-[#F3E8FA] p-3">
                <span className="text-[#681B91] block">Auth Accounts Created</span>
                <span className="text-lg font-extrabold text-[#681B91]">
                  {commitResult.authCreatedCount}
                </span>
              </div>
              <div className="rounded-lg bg-[#FFF8E1] p-3">
                <span className="text-[#B78103] block">Existing / Skipped</span>
                <span className="text-lg font-extrabold text-[#B78103]">
                  {commitResult.existingCount}
                </span>
              </div>
              <div className="rounded-lg bg-[#FFEBEE] p-3">
                <span className="text-[#D32F2F] block">Failed</span>
                <span className="text-lg font-extrabold text-[#D32F2F]">
                  {commitResult.failedCount}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Confirm Commit Dialog */}
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Confirm Bulk Import Batch</DialogTitle>
              <DialogDescription>
                Commit {selectedValidRows.length} selected valid record(s) from {fileName} into the live Supabase database and provision Auth accounts (temporary password: Rec@2026, first-login password change enforced).
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={() => void executeCommit(selectedValidRows)}>
                Confirm &amp; Commit ({selectedValidRows.length})
              </Button>
            </div>
          </DialogContent>
        </Dialog>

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

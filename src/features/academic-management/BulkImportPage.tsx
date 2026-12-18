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
  IMPORT_TEMPLATE_OPTIONAL,
  downloadImportTemplateXlsx,
  exportRecordsToCsv,
  parseUploadedSpreadsheet,
} from '@/utils/spreadsheet';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { ImportDatasetType } from '@/types/domain';

const DATASETS: Array<{ value: ImportDatasetType; label: string; autoSyncNote: string }> = [
  { value: 'students', label: '1. Student Details (Auto-provisions Auth)', autoSyncNote: 'Maps students to Department, Active AY/Semester & Class; creates Auth (Rec@2026).' },
  { value: 'faculty', label: '2. Staff / Faculty Details (Auto-provisions Auth)', autoSyncNote: 'Creates Faculty profile, Staff ID login & Auth without resetting existing passwords.' },
  { value: 'bulk_users', label: '3. Bulk Multi-Role User Creation', autoSyncNote: 'Supports comma-separated roles/aliases (FAC, CI, MEN, AHOD, HOD, EH) with one Auth account.' },
  { value: 'subjects', label: '4. Subject Details', autoSyncNote: 'Registers subjects mapped to Department, Year & Active AY/Semester.' },
  { value: 'faculty_subject_mapping', label: '5. Faculty-Subject Mapping', autoSyncNote: 'Creates Subject Offerings and Faculty-Subject assignments.' },
  { value: 'student_subject_mapping', label: '6. Student-Subject Mapping', autoSyncNote: 'Enrolls students into matching Subject Offerings.' },
  { value: 'class_timetable', label: '7. Class Timetable', autoSyncNote: 'Auto-syncs Subject Offerings, Faculty-Subject & Student-Subject mappings; checks faculty/room overlaps.' },
  { value: 'class_incharge_assignment', label: '8. Class Incharge Assignment', autoSyncNote: 'Grants Class Incharge role & syncs class assignment to Class Incharge dashboard.' },
  { value: 'mentor_mentee_assignment', label: '9. Mentor-Mentee Assignment', autoSyncNote: 'Grants Mentor role, creates/links Mentor Group & syncs Mentor mentee list.' },
  { value: 'ahod_assignment', label: '10. AHOD Assignment', autoSyncNote: 'Grants AHOD role & departmental authority for OD routing.' },
  { value: 'hod_assignment', label: '11. HOD Assignment', autoSyncNote: 'Grants HOD role & departmental digital approval authority.' },
  { value: 'event_head_assignment', label: '12. Event Head Assignment', autoSyncNote: 'Grants Event Head role & assigns event ownership.' },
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
  updatedCount?: number;
  authCreatedCount: number;
  existingCount: number;
  skippedCount?: number;
  failedCount: number;
  errors: Array<{ row: number; message: string }>;
  results: Array<{ row: number; status: string; identifier?: string; email?: string; error?: string }>;
  datasetLabel?: string;
  committedFileName?: string;
  breakdowns?: {
    departments: Record<string, number>;
    years: Record<string, number>;
    semesters: Record<string, number>;
    sections: Record<string, number>;
  };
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
  const [completionOpen, setCompletionOpen] = useState(false);
  const [lastFailedRows, setLastFailedRows] = useState<PreviewRow[]>([]);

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

  const getCompositeDuplicateKey = (ds: ImportDatasetType, r: Record<string, string>): string => {
    const g = (k: string) => (r[k] ?? '').trim().toUpperCase();
    switch (ds) {
      case 'students':
        return g('roll_no');
      case 'faculty':
      case 'bulk_users':
        return (r.email ?? '').trim().toLowerCase() || g('staff_id');
      case 'subjects':
        return [g('department_code'), g('academic_year'), g('semester_number'), g('subject_code')].join('|');
      case 'faculty_subject_mapping':
        return [g('staff_id'), g('subject_code'), g('department_code'), g('year_of_study'), g('section'), g('student_group') || 'ALL'].join('|');
      case 'student_subject_mapping':
        return [g('roll_no'), g('subject_code'), g('student_group') || 'ALL'].join('|');
      case 'class_timetable':
        return [
          g('department_code'),
          g('academic_year'),
          g('semester_number'),
          g('year_of_study'),
          g('section') || 'A',
          g('day_of_week'),
          g('period_number'),
          g('student_group') || 'ALL',
        ].join('|');
      case 'class_incharge_assignment':
        return [g('staff_id'), g('department_code'), g('year_of_study'), g('section') || 'A'].join('|');
      case 'mentor_mentee_assignment':
        return [g('mentor_staff_id') || g('staff_id'), g('student_roll_no') || g('roll_no')].join('|');
      case 'ahod_assignment':
      case 'hod_assignment':
        return [g('staff_id'), g('department_code')].join('|');
      case 'event_head_assignment':
        return [g('staff_id'), g('event_id')].join('|');
    }
  };

  const validateRow = (
    r: Record<string, string>,
    requiredCols: string[],
    seenIdentifiers: Set<string>,
    timetableSlots: Array<{ day: string; start: string; end: string; staff: string; room: string; cls: string; group: string }>,
  ): { valid: boolean; error: string; duplicateInFile: boolean } => {
    const optionalCols = new Set(IMPORT_TEMPLATE_OPTIONAL[dataset] ?? []);
    const missingFields = requiredCols.filter(
      (c) =>
        !optionalCols.has(c) &&
        !r[c] &&
        !(dataset === 'bulk_users' && c === 'roles' && Boolean(r.role)),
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

    const key = getCompositeDuplicateKey(dataset, r);
    let dup = false;
    if (key && key.replace(/\|/g, '').length > 0) {
      if (seenIdentifiers.has(key)) {
        dup = true;
        errs.push(`Duplicate in file (${key})`);
      } else {
        seenIdentifiers.add(key);
      }
    }

    // Intra-file timetable scheduling overlap checks (same staff or room at same day/time in different class)
    const dayStr = r.day_of_week ?? '';
    const startStr = r.start_time ?? '';
    const endStr = r.end_time ?? '';
    if (dataset === 'class_timetable' && dayStr && startStr && endStr) {
      if (endStr <= startStr) {
        errs.push('end_time must be after start_time');
      } else {
        const clsKey = `${r.department_code}|${r.year_of_study}|${r.section || 'A'}`.toUpperCase();
        const grp = (r.student_group || 'ALL').trim().toUpperCase();
        const staffKey = (r.staff_id || '').trim().toUpperCase();
        const roomKey = (r.room_code || '').trim().toUpperCase();
        const hit = timetableSlots.find(
          (s) =>
            s.day === dayStr &&
            startStr < s.end &&
            endStr > s.start &&
            (s.cls !== clsKey || s.group !== grp) &&
            ((staffKey && s.staff === staffKey) || (roomKey && s.room === roomKey)),
        );
        if (hit) {
          errs.push(
            hit.staff === staffKey
              ? `Faculty overlap (${staffKey} already scheduled on Day ${dayStr})`
              : `Room overlap (${roomKey} already booked on Day ${dayStr})`,
          );
        } else {
          timetableSlots.push({
            day: dayStr,
            start: startStr,
            end: endStr,
            staff: staffKey,
            room: roomKey,
            cls: clsKey,
            group: grp,
          });
        }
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
      const optionalCols = new Set(IMPORT_TEMPLATE_OPTIONAL[dataset] ?? []);
      const missing = requiredCols.filter(
        (c) =>
          !optionalCols.has(c) &&
          !headers.includes(c) &&
          !(dataset === 'bulk_users' && c === 'roles' && headers.includes('role')),
      );
      if (missing.length > 0) {
        toast.error(`Missing required columns: ${missing.join(', ')}`);
        return;
      }

      const seen = new Set<string>();
      const ttSlots: Array<{ day: string; start: string; end: string; staff: string; room: string; cls: string; group: string }> = [];
      const built: PreviewRow[] = rows.map((r, idx) => {
        const check = validateRow(r, requiredCols, seen, ttSlots);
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

      const breakdowns = {
        departments: {} as Record<string, number>,
        years: {} as Record<string, number>,
        semesters: {} as Record<string, number>,
        sections: {} as Record<string, number>,
      };
      for (const r of rowsToCommit) {
        const dept = String(r.department || r.department_code || '').trim();
        const yr = String(r.year_of_study || r.year || '').trim();
        const sem = String(r.semester || r.semester_number || '').trim();
        const sec = String(r.section || '').trim();
        if (dept) breakdowns.departments[dept] = (breakdowns.departments[dept] ?? 0) + 1;
        if (yr) breakdowns.years[`Year ${yr}`] = (breakdowns.years[`Year ${yr}`] ?? 0) + 1;
        if (sem) breakdowns.semesters[`Sem ${sem}`] = (breakdowns.semesters[`Sem ${sem}`] ?? 0) + 1;
        if (sec) breakdowns.sections[`Sec ${sec}`] = (breakdowns.sections[`Sec ${sec}`] ?? 0) + 1;
      }

      const failedRowNums = new Set((res.errors ?? []).map((e) => e.row));
      setLastFailedRows(rowsToCommit.filter((r) => failedRowNums.has(r._row_number)));

      const datasetLabel = DATASETS.find((d) => d.value === dataset)?.label ?? dataset;
      setCommitResult({
        ...res,
        datasetLabel,
        committedFileName: fileName,
        breakdowns,
      });
      setPreviewRows([]);
      setFileName('');
      setSelectedRows({});
      setColumns([]);
      setPage(1);
      setCompletionOpen(true);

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
    if (lastFailedRows.length === 0) return;
    setCompletionOpen(false);
    void executeCommit(lastFailedRows);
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

          <p className="rounded-lg bg-surface-container-low px-3 py-2 text-xs text-primary">
            <strong>Auto-Sync:</strong>{' '}
            {DATASETS.find((d) => d.value === dataset)?.autoSyncNote}
          </p>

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

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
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
              <div className="rounded-lg bg-[#E3F2FD] p-3">
                <span className="text-[#1565C0] block">Updated</span>
                <span className="text-lg font-extrabold text-[#1565C0]">
                  {commitResult.updatedCount ?? 0}
                </span>
              </div>
              <div className="rounded-lg bg-[#F3E8FA] p-3">
                <span className="text-[#681B91] block">Auth Created</span>
                <span className="text-lg font-extrabold text-[#681B91]">
                  {commitResult.authCreatedCount}
                </span>
              </div>
              <div className="rounded-lg bg-[#FFF8E1] p-3">
                <span className="text-[#B78103] block">Skipped</span>
                <span className="text-lg font-extrabold text-[#B78103]">
                  {commitResult.skippedCount ?? commitResult.existingCount}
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

        {/* Bulk Import Completion Dialog */}
        <Dialog open={completionOpen} onOpenChange={setCompletionOpen}>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-primary">
                <CheckCircle2 className="h-5 w-5 text-[#1E7E34]" />
                Bulk Import Completed
              </DialogTitle>
              <DialogDescription>
                {commitResult?.datasetLabel} • File: {commitResult?.committedFileName || 'Uploaded sheet'}
              </DialogDescription>
            </DialogHeader>
            {commitResult && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg bg-surface-container-low p-3">
                    <span className="text-text-muted block">Total Processed</span>
                    <span className="text-lg font-extrabold text-text-primary">{commitResult.total}</span>
                  </div>
                  <div className="rounded-lg bg-[#E8F5E9] p-3">
                    <span className="text-[#1E7E34] block">Records Created</span>
                    <span className="text-lg font-extrabold text-[#1E7E34]">{commitResult.createdCount}</span>
                  </div>
                  <div className="rounded-lg bg-[#E3F2FD] p-3">
                    <span className="text-[#1565C0] block">Updated</span>
                    <span className="text-lg font-extrabold text-[#1565C0]">{commitResult.updatedCount ?? 0}</span>
                  </div>
                  <div className="rounded-lg bg-[#F3E8FA] p-3">
                    <span className="text-[#681B91] block">Auth Created</span>
                    <span className="text-lg font-extrabold text-[#681B91]">{commitResult.authCreatedCount}</span>
                  </div>
                  <div className="rounded-lg bg-[#FFF8E1] p-3">
                    <span className="text-[#B78103] block">Skipped / Existing</span>
                    <span className="text-lg font-extrabold text-[#B78103]">
                      {commitResult.skippedCount ?? commitResult.existingCount}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#FFEBEE] p-3">
                    <span className="text-[#D32F2F] block">Failed</span>
                    <span className="text-lg font-extrabold text-[#D32F2F]">{commitResult.failedCount}</span>
                  </div>
                </div>

                {commitResult.breakdowns &&
                  (Object.keys(commitResult.breakdowns.departments).length > 0 ||
                    Object.keys(commitResult.breakdowns.years).length > 0 ||
                    Object.keys(commitResult.breakdowns.semesters).length > 0 ||
                    Object.keys(commitResult.breakdowns.sections).length > 0) && (
                    <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3 space-y-2 text-xs">
                      <p className="font-bold text-primary">Processed Breakdown</p>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(commitResult.breakdowns.departments).map(([k, v]) => (
                          <span key={`d-${k}`} className="rounded-full bg-[#F3E8FA] px-2.5 py-0.5 font-semibold text-[#681B91]">
                            {k}: {v}
                          </span>
                        ))}
                        {Object.entries(commitResult.breakdowns.years).map(([k, v]) => (
                          <span key={`y-${k}`} className="rounded-full bg-surface-white border border-border-subtle px-2.5 py-0.5 font-semibold">
                            {k}: {v}
                          </span>
                        ))}
                        {Object.entries(commitResult.breakdowns.semesters).map(([k, v]) => (
                          <span key={`sm-${k}`} className="rounded-full bg-surface-white border border-border-subtle px-2.5 py-0.5 font-semibold">
                            {k}: {v}
                          </span>
                        ))}
                        {Object.entries(commitResult.breakdowns.sections).map(([k, v]) => (
                          <span key={`sc-${k}`} className="rounded-full bg-surface-white border border-border-subtle px-2.5 py-0.5 font-semibold">
                            {k}: {v}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                {commitResult.errors.length > 0 && (
                  <div className="rounded-xl border border-[#FFCDD2] bg-[#FFEBEE] p-3 text-xs space-y-1 max-h-36 overflow-y-auto">
                    <p className="font-bold text-[#B71C1C]">Row Errors ({commitResult.errors.length})</p>
                    {commitResult.errors.slice(0, 10).map((e, i) => (
                      <p key={i} className="text-[#B71C1C]">
                        Row {e.row}: {e.message}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  {commitResult.failedCount > 0 && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          exportRecordsToCsv(
                            `failed_${dataset}_${Date.now()}.csv`,
                            commitResult.errors.map((e) => ({
                              row: e.row,
                              error: e.message,
                            })),
                          )
                        }
                      >
                        Download Failure Report
                      </Button>
                      {lastFailedRows.length > 0 && (
                        <Button type="button" size="sm" variant="outline" onClick={handleRetryFailed}>
                          <RefreshCw className="mr-1 h-3.5 w-3.5" />
                          Retry Failed
                        </Button>
                      )}
                    </>
                  )}
                  {commitResult.results && commitResult.results.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        exportRecordsToCsv(
                          `login_identifiers_${dataset}_${Date.now()}.csv`,
                          commitResult.results.map((r) => ({
                            row: r.row,
                            identifier: r.identifier ?? '',
                            email: r.email ?? '',
                            status: r.status,
                          })),
                        )
                      }
                    >
                      <Download className="mr-1 h-3.5 w-3.5" />
                      Download Login Identifiers
                    </Button>
                  )}
                  <Link
                    to="/admin/users"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-bold text-primary hover:bg-[#F3E8FA]"
                  >
                    <Users className="h-3.5 w-3.5" />
                    View Imported Users
                  </Link>
                  <Button type="button" size="sm" onClick={() => setCompletionOpen(false)}>
                    Done
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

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

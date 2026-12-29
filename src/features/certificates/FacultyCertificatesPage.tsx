import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import {
  CertificateVerificationWorkspaceModal,
  type WorkspaceSubmission,
} from '@/features/certificates/CertificateVerificationWorkspaceModal';
import { exportRecordsToCsv, sanitizeSpreadsheetCell } from '@/utils/spreadsheet';
import { buildOfflineEmbeddedCertificatesPdf } from '@/utils/certificatePdfExport';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CardSkeleton, EmptyStateCard, ErrorStateCard } from '@/components/shared/cards';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';

interface CertFilterState {
  search: string;
  status: string;
  odStatus: string;
  eligibilityStatus: string;
  driveStatus: string;
  academicYear: string;
  yearOfStudy: string;
  semester: string;
  section: string;
  eventName: string;
  eventCategory: string;
  organizingFaculty: string;
  eventDateFrom: string;
  eventDateTo: string;
  subDateFrom: string;
  subDateTo: string;
}

const EMPTY_CERT_FILTERS: CertFilterState = {
  search: '',
  status: 'all',
  odStatus: 'all',
  eligibilityStatus: 'all',
  driveStatus: 'all',
  academicYear: 'all',
  yearOfStudy: 'all',
  semester: 'all',
  section: 'all',
  eventName: 'all',
  eventCategory: 'all',
  organizingFaculty: 'all',
  eventDateFrom: '',
  eventDateTo: '',
  subDateFrom: '',
  subDateTo: '',
};

function normalizeCertStatus(status: string): string {
  if (status === 'pending_upload') return 'awaiting_upload';
  if (status === 'submitted') return 'pending_verification';
  return status;
}

interface CertRow {
  id: string;
  od_record_id: string;
  od_pass_id: string | null;
  student_id: string;
  event_id: string | null;
  event_name: string;
  event_category: string | null;
  event_date: string;
  responsible_user_id: string | null;
  status:
    | 'awaiting_upload'
    | 'pending_upload'
    | 'pending_verification'
    | 'submitted'
    | 'verified'
    | 'rejected'
    | 'resubmission_required'
    | 'exempted_by_admin';
  remarks: string | null;
  rejection_reason?: string | null;
  exemption_reason?: string | null;
  penalty_until?: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  drive_sync_status: string;
  drive_sync_error: string | null;
  drive_folder_url: string | null;
  od_records?: {
    id?: string;
    status?: string;
    od_type?: string;
    application_category?: string;
  } | null;
  students?: {
    id?: string;
    register_no?: string;
    roll_no?: string;
    full_name?: string;
    section?: string;
    year_of_study?: number | null;
    user_id?: string;
    departments?: { name?: string } | null;
    academic_years?: { label?: string } | null;
    semesters?: { label?: string; semester_number?: number } | null;
  } | null;
  responsible_profile?: { full_name?: string } | null;
  event_certificate_files?: Array<{
    id: string;
    file_slot: number;
    file_name: string;
    mime_type: string;
    storage_path: string;
    drive_sync_status: string;
    drive_web_view_link: string | null;
  }>;
}

export function FacultyCertificatesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isEventHead = Boolean(
    user?.roles.some((r) => ['event_head', 'admin'].includes(r.role)),
  );

  const [draftFilters, setDraftFilters] = useState<CertFilterState>(EMPTY_CERT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<CertFilterState>(EMPTY_CERT_FILTERS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;
  const [driveFolderUrl, setDriveFolderUrl] = useState('');
  const [verifyingDrive, setVerifyingDrive] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [resubmitTarget, setResubmitTarget] = useState<CertRow | null>(null);
  const [decisionMode, setDecisionMode] = useState<'reject' | 'request_resubmission'>('reject');
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [historySubId, setHistorySubId] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [workspaceSub, setWorkspaceSub] = useState<{ sub: WorkspaceSubmission; slot?: number } | null>(null);
  const [driveMeta, setDriveMeta] = useState<{ expected: number; created: number }>({ expected: 0, created: 0 });
  const [searchParams, setSearchParams] = useSearchParams();
  const [driveFolders, setDriveFolders] = useState<Array<{ id: string; name: string; webViewLink?: string }>>([]);
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [changingFolder, setChangingFolder] = useState(false);

  useEffect(() => {
    const oauthState = searchParams.get('drive_oauth');
    if (!oauthState) return;
    if (oauthState === 'connected') {
      toast.success('Google Drive account connected via OAuth 2.0.');
      void queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } else if (oauthState === 'error') {
      toast.error(searchParams.get('msg') || 'Google Drive OAuth authorization failed.');
    }
    searchParams.delete('drive_oauth');
    searchParams.delete('msg');
    setSearchParams(searchParams, { replace: true });
  }, [searchParams, setSearchParams, queryClient]);

  const driveConfigQuery = useQuery({
    queryKey: ['google-drive-config', user?.id],
    enabled: Boolean(user?.id),
    staleTime: 10_000,
    queryFn: async () => {
      const { data: fnData, error: fnErr } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'get_status' },
      });
      if (!fnErr && fnData?.ok) {
        const cfg = fnData.config ?? null;
        setDriveMeta({
          expected: Number(fnData.expected_student_folders || 0),
          created: Number(fnData.created_student_folders || 0),
        });
        if (cfg?.folder_url) setDriveFolderUrl(cfg.folder_url);
        return cfg;
      }
      const { data, error } = await supabase
        .from('google_drive_configs')
        .select('*')
        .eq('oauth_connected', true)
        .is('event_id', null)
        .order('is_verified', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (data?.folder_url) setDriveFolderUrl(data.folder_url);
      return data;
    },
  });

  const certsQuery = useQuery({
    queryKey: ['faculty-cert-submissions', user?.id, isEventHead],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      let q = supabase
        .from('event_certificate_submissions')
        .select(
          '*, od_records(id, status, od_type, application_category), students(id, register_no, roll_no, full_name, section, year_of_study, user_id, departments(name), academic_years(label), semesters(label, semester_number)), responsible_profile:responsible_user_id(full_name), event_certificate_files(*)',
        )
        .order('updated_at', { ascending: false });
      if (!isEventHead) {
        q = q.eq('responsible_user_id', user!.id);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as CertRow[];
    },
  });

  const restrictionsQuery = useQuery({
    queryKey: ['faculty-cert-active-restrictions'],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('student_od_restrictions')
        .select('student_id, restriction_type, ends_at, is_active')
        .eq('is_active', true);
      if (error) return [];
      return data ?? [];
    },
  });

  const historyQuery = useQuery({
    queryKey: ['cert-history', historySubId],
    enabled: Boolean(historySubId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_history')
        .select('*')
        .eq('submission_id', historySubId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const allCerts = useMemo(() => certsQuery.data ?? [], [certsQuery.data]);

  const restrictedStudentIds = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const r of restrictionsQuery.data ?? []) {
      if (r.is_active && (!r.ends_at || new Date(r.ends_at).getTime() > now)) {
        set.add(String(r.student_id));
      }
    }
    for (const c of allCerts) {
      const st = normalizeCertStatus(c.status);
      if (
        ['awaiting_upload', 'pending_verification', 'rejected', 'resubmission_required'].includes(st) ||
        (c.penalty_until && new Date(c.penalty_until).getTime() > now)
      ) {
        set.add(c.student_id);
      }
    }
    return set;
  }, [restrictionsQuery.data, allCerts]);

  const filterOptions = useMemo(() => {
    const ay = new Set<string>();
    const yrs = new Set<string>();
    const sems = new Set<string>();
    const secs = new Set<string>();
    const evs = new Set<string>();
    const cats = new Set<string>();
    const facs = new Set<string>();
    const odStats = new Set<string>();
    for (const c of allCerts) {
      if (c.students?.academic_years?.label) ay.add(c.students.academic_years.label);
      if (c.students?.year_of_study) yrs.add(String(c.students.year_of_study));
      if (c.students?.semesters?.label) sems.add(c.students.semesters.label);
      if (c.students?.section) secs.add(c.students.section);
      if (c.event_name) evs.add(c.event_name);
      if (c.event_category) cats.add(c.event_category);
      if (c.responsible_profile?.full_name) facs.add(c.responsible_profile.full_name);
      if (c.od_records?.status) odStats.add(c.od_records.status);
    }
    return {
      academicYears: [...ay].sort(),
      yearsOfStudy: [...yrs].sort(),
      semesters: [...sems].sort(),
      sections: [...secs].sort(),
      eventNames: [...evs].sort(),
      eventCategories: [...cats].sort(),
      faculties: [...facs].sort(),
      odStatuses: [...odStats].sort(),
    };
  }, [allCerts]);

  const filteredCerts = useMemo(() => {
    const f = appliedFilters;
    const q = f.search.trim().toLowerCase();
    const now = Date.now();
    return allCerts.filter((c) => {
      const normStatus = normalizeCertStatus(c.status);
      if (f.status !== 'all' && normStatus !== f.status) return false;
      if (f.driveStatus !== 'all' && c.drive_sync_status !== f.driveStatus) return false;
      if (f.odStatus !== 'all' && (c.od_records?.status || '') !== f.odStatus) return false;
      if (f.academicYear !== 'all' && (c.students?.academic_years?.label || '') !== f.academicYear) return false;
      if (f.yearOfStudy !== 'all' && String(c.students?.year_of_study || '') !== f.yearOfStudy) return false;
      if (f.semester !== 'all' && (c.students?.semesters?.label || '') !== f.semester) return false;
      if (f.section !== 'all' && (c.students?.section || '') !== f.section) return false;
      if (f.eventName !== 'all' && c.event_name !== f.eventName) return false;
      if (f.eventCategory !== 'all' && (c.event_category || '') !== f.eventCategory) return false;
      if (f.organizingFaculty !== 'all' && (c.responsible_profile?.full_name || '') !== f.organizingFaculty) return false;
      if (f.eventDateFrom && c.event_date < f.eventDateFrom) return false;
      if (f.eventDateTo && c.event_date > f.eventDateTo) return false;
      const subDate = c.submitted_at ? c.submitted_at.slice(0, 10) : '';
      if (f.subDateFrom && (!subDate || subDate < f.subDateFrom)) return false;
      if (f.subDateTo && (!subDate || subDate > f.subDateTo)) return false;
      if (f.eligibilityStatus !== 'all') {
        const isRestr = restrictedStudentIds.has(c.student_id);
        const hasPenalty = Boolean(c.penalty_until && new Date(c.penalty_until).getTime() > now);
        if (f.eligibilityStatus === 'eligible' && isRestr) return false;
        if (f.eligibilityStatus === 'restricted' && !isRestr) return false;
        if (f.eligibilityStatus === 'penalty_active' && !hasPenalty) return false;
      }
      if (!q) return true;
      return (
        c.event_name.toLowerCase().includes(q) ||
        (c.event_category || '').toLowerCase().includes(q) ||
        (c.od_pass_id || '').toLowerCase().includes(q) ||
        (c.od_record_id || '').toLowerCase().includes(q) ||
        (c.responsible_profile?.full_name || '').toLowerCase().includes(q) ||
        (c.students?.full_name || '').toLowerCase().includes(q) ||
        (c.students?.register_no || '').toLowerCase().includes(q) ||
        (c.students?.roll_no || '').toLowerCase().includes(q) ||
        (c.students?.section || '').toLowerCase().includes(q)
      );
    });
  }, [allCerts, appliedFilters, restrictedStudentIds]);

  const totalPages = Math.max(1, Math.ceil(filteredCerts.length / PAGE_SIZE));
  const pagedCerts = useMemo(
    () => filteredCerts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filteredCerts, page],
  );

  const stats = useMemo(() => {
    const countOf = (st: string) => allCerts.filter((c) => normalizeCertStatus(c.status) === st).length;
    const uniqueStudents = new Set(allCerts.map((c) => c.student_id)).size;
    return {
      total: allCerts.length,
      uniqueStudents,
      awaiting_upload: countOf('awaiting_upload'),
      pending_submission: countOf('pending_submission'),
      pending_verification: countOf('pending_verification'),
      verified: countOf('verified'),
      rejected: countOf('rejected'),
      resubmission_required: countOf('resubmission_required'),
      exempted_by_admin: countOf('exempted_by_admin'),
      drive_synced: allCerts.filter((c) => c.drive_sync_status === 'synced').length,
      drive_pending: allCerts.filter((c) => ['pending', 'uploading', 'not_configured'].includes(c.drive_sync_status)).length,
      drive_failed: allCerts.filter((c) => c.drive_sync_status === 'failed').length,
    };
  }, [allCerts]);

  function getVisibleSubmittedFiles(row: CertRow) {
    const norm = normalizeCertStatus(row.status);
    if (['awaiting_upload', 'pending_submission'].includes(norm)) return [];
    return [...(row.event_certificate_files ?? [])]
      .filter((f) => !(f as { is_draft?: boolean }).is_draft)
      .sort((a, b) => a.file_slot - b.file_slot);
  }

  function applyCertFilterPatch(patch: Partial<CertFilterState>, immediate = false) {
    setDraftFilters((prev) => {
      const next = { ...prev, ...patch };
      if (immediate) {
        setAppliedFilters(next);
        setPage(1);
      }
      return next;
    });
  }

  function handleApplyFilters() {
    setAppliedFilters(draftFilters);
    setPage(1);
  }

  function handleClearFilters() {
    setDraftFilters(EMPTY_CERT_FILTERS);
    setAppliedFilters(EMPTY_CERT_FILTERS);
    setPage(1);
  }

  async function handleConnectGoogleDrive() {
    setDriveBusy('connect');
    try {
      const returnTo = `${window.location.origin}${window.location.pathname}`;
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'get_oauth_url', return_to: returnTo },
      });
      if (error) throw error;
      if (!data?.ok || !data?.auth_url) {
        toast.error(data?.error || 'Unable to start Google OAuth authorization.');
        return;
      }
      window.location.href = data.auth_url;
    } catch (err) {
      toast.error(extractErrorMessage(err));
      setDriveBusy(null);
    }
  }

  async function handleDisconnectDrive() {
    setDriveBusy('disconnect');
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'disconnect_oauth' },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'Failed to disconnect Google Drive.');
      setDriveFolderUrl('');
      setDriveFolders([]);
      toast.success('Disconnected Google Drive account.');
      await queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleLoadDriveFolders() {
    setDriveBusy('folders');
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'list_folders' },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'Unable to load Drive folders.');
      setDriveFolders(data.folders ?? []);
      toast.success(`Loaded ${(data.folders ?? []).length} Drive folder(s).`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleToggleAutoSync(enabled: boolean) {
    setDriveBusy('autosync');
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'toggle_auto_sync', enabled },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'Unable to update auto-sync setting.');
      toast.success(`Automatic Google Drive sync ${enabled ? 'enabled' : 'disabled'}.`);
      await queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleTestDummyUpload() {
    setDriveBusy('dummy');
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'test_dummy_upload' },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'Dummy upload test failed.');
      toast.success('Dummy test file uploaded and verified in your connected Google Drive folder.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleBulkDriveSync(mode: 'sync_all_pending' | 'retry_failed' | 'migrate_existing_to_student_folders') {
    setDriveBusy(mode);
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: mode },
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'Google Drive sync failed.');
      toast.success(`Drive sync complete: ${data.synced ?? 0} synced, ${data.failed ?? 0} failed.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] }),
        queryClient.invalidateQueries({ queryKey: ['google-drive-config'] }),
      ]);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleInitializeStudentFolders() {
    setDriveBusy('init_folders');
    try {
      let remaining = 1;
      let totalCreated = 0;
      let expected = 0;
      while (remaining > 0) {
        const { data, error } = await supabase.functions.invoke('google-drive-sync', {
          body: { action: 'initialize_student_folders', limit: 40 },
        });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || 'Failed to initialize student folders.');
        expected = Number(data.expected || 0);
        totalCreated = Number(data.total_created || 0);
        remaining = Number(data.remaining || 0);
        setDriveMeta({ expected, created: totalCreated });
        if (Number(data.created_this_batch || 0) === 0 && Number(data.failed_this_batch || 0) > 0) {
          break;
        }
      }
      toast.success(`Student-wise folders initialized: ${totalCreated}/${expected}.`);
      await queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDriveBusy(null);
    }
  }

  async function handleVerifyDriveFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!driveFolderUrl.trim()) return;
    setVerifyingDrive(true);
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'verify_folder', folder_url: driveFolderUrl.trim() },
      });
      if (error) throw error;
      if (!data?.ok) {
        toast.error(data?.error || 'Google Drive verification failed.');
        return;
      }
      toast.success(`Verified Google Drive folder: ${data.folder_name}`);
      if (data.config) {
        queryClient.setQueryData(['google-drive-config', user?.id], data.config);
      }
      setChangingFolder(false);
      await queryClient.invalidateQueries({ queryKey: ['google-drive-config'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setVerifyingDrive(false);
    }
  }

  async function handleRetryDriveSync(subId: string) {
    setSyncingId(subId);
    try {
      const { data, error } = await supabase.functions.invoke('google-drive-sync', {
        body: { action: 'sync_submission', submission_id: subId, force_manual: true },
      });
      if (error) throw error;
      if (data?.ok) {
        toast.success('Synced certificates to Google Drive.');
      } else {
        toast.error(data?.error || 'Drive sync not completed.');
      }
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSyncingId(null);
    }
  }

  async function handleVerifyCertificate(row: CertRow) {
    try {
      const { error } = await supabase.rpc('review_certificate_submission', {
        p_submission_id: row.id,
        p_decision: 'verify',
        p_remarks: 'Verified by Event Head.',
      });
      if (error) throw error;
      toast.success('Certificate verified.');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleRequestResubmission(e: React.FormEvent) {
    e.preventDefault();
    if (!resubmitTarget || !resubmitRemarks.trim()) {
      toast.error('A reason / remark is mandatory.');
      return;
    }
    try {
      const { error } = await supabase.rpc('review_certificate_submission', {
        p_submission_id: resubmitTarget.id,
        p_decision: decisionMode,
        p_remarks: resubmitRemarks.trim(),
      });
      if (error) throw error;
      toast.success(
        decisionMode === 'reject'
          ? 'Certificate rejected and 7-day OD eligibility penalty applied.'
          : 'Resubmission requested.',
      );
      setResubmitTarget(null);
      setResubmitRemarks('');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleExport(kind: 'pdf_online' | 'pdf_combined' | 'excel' | 'csv') {
    if (kind === 'csv') {
      exportRecordsToCsv(
        'rec_certificate_report',
        filteredCerts.map((c) => {
          const files = getVisibleSubmittedFiles(c);
          return {
            StudentName: c.students?.full_name || '-',
            RegisterNumber: c.students?.register_no || '-',
            RollNumber: c.students?.roll_no || '-',
            Section: c.students?.section || '-',
            Department: c.students?.departments?.name || 'Information Technology',
            AcademicYear: c.students?.academic_years?.label || '2026-2027',
            Semester: c.students?.semesters?.label || 'Semester 6',
            EventName: c.event_name,
            EventCategory: c.event_category || '-',
            EventDate: c.event_date,
            OrganizingFaculty: c.responsible_profile?.full_name || user?.full_name || 'Event Head',
            ODPassID: c.od_pass_id || '-',
            SubmissionDate: c.submitted_at ? c.submitted_at.slice(0, 10) : '-',
            VerificationStatus: c.status,
            DriveSyncStatus: c.drive_sync_status,
            Remarks: c.remarks || '-',
            Certificate1: files.find((f) => f.file_slot === 1)?.file_name || '-',
            Certificate2: files.find((f) => f.file_slot === 2)?.file_name || '-',
            Certificate3: files.find((f) => f.file_slot === 3)?.file_name || '-',
          };
        }),
      );
      return;
    }

    const columns = [
      { key: 'name', header: 'Student Name' },
      { key: 'reg', header: 'Register No', isTextId: true },
      { key: 'roll', header: 'Roll No', isTextId: true },
      { key: 'sec', header: 'Section' },
      { key: 'dept', header: 'Department' },
      { key: 'ay', header: 'Academic Year' },
      { key: 'sem', header: 'Semester' },
      { key: 'event', header: 'Event Name' },
      { key: 'cat', header: 'Category' },
      { key: 'date', header: 'Event Date' },
      { key: 'org', header: 'Organizing Faculty' },
      { key: 'pass', header: 'OD Pass ID', isTextId: true },
      { key: 'sub_date', header: 'Submission Date' },
      { key: 'status', header: 'Verification Status' },
      { key: 'drive', header: 'Drive Sync' },
      { key: 'remarks', header: 'Event Head Remarks' },
      { key: 'c1', header: 'Certificate 1' },
      { key: 'c2', header: 'Certificate 2' },
      { key: 'c3', header: 'Certificate 3' },
    ];
    const cellLinks: Record<number, Record<string, string>> = {};
    const rows = filteredCerts.map((c, idx) => {
      const files = getVisibleSubmittedFiles(c);
      const f1 = files.find((f) => f.file_slot === 1);
      const f2 = files.find((f) => f.file_slot === 2);
      const f3 = files.find((f) => f.file_slot === 3);
      if (kind === 'pdf_online') {
        const rowLinks: Record<string, string> = {};
        if (f1) rowLinks.c1 = `https://rec-od-pass.vercel.app/certificates/view/${c.id}?slot=1`;
        if (f2) rowLinks.c2 = `https://rec-od-pass.vercel.app/certificates/view/${c.id}?slot=2`;
        if (f3) rowLinks.c3 = `https://rec-od-pass.vercel.app/certificates/view/${c.id}?slot=3`;
        cellLinks[idx] = rowLinks;
      }
      const isPdfOnline = kind === 'pdf_online';
      const isPdfOffline = kind === 'pdf_combined';
      return {
        name: c.students?.full_name || '-',
        reg: c.students?.register_no || c.students?.roll_no || '-',
        roll: c.students?.roll_no || '-',
        sec: c.students?.section || '-',
        dept: c.students?.departments?.name || 'Information Technology',
        ay: c.students?.academic_years?.label || '2026–2027',
        sem: c.students?.semesters?.label || 'Semester 6',
        event: c.event_name,
        cat: c.event_category || '-',
        date: c.event_date,
        org: c.responsible_profile?.full_name || user?.full_name || 'Event Head',
        pass: c.od_pass_id || '-',
        sub_date: c.submitted_at ? c.submitted_at.slice(0, 10) : '-',
        status: normalizeCertStatus(c.status),
        drive: c.drive_sync_status,
        remarks: c.remarks || '-',
        c1: f1 ? (isPdfOffline ? 'View Certificate' : isPdfOnline ? 'Open Cert 1' : f1.file_name) : 'Not Uploaded',
        c2: f2 ? (isPdfOffline ? 'View Certificate' : isPdfOnline ? 'Open Cert 2' : f2.file_name) : 'Not Uploaded',
        c3: f3 ? (isPdfOffline ? 'View Certificate' : isPdfOnline ? 'Open Cert 3' : f3.file_name) : 'Not Uploaded',
      };
    });

    const attachments = filteredCerts.map((c) => ({
      submissionId: c.id,
      studentName: c.students?.full_name || '-',
      registerNo: c.students?.register_no || c.students?.roll_no || '-',
      odPassId: c.od_pass_id || '-',
      eventName: c.event_name,
      eventDate: c.event_date,
      files: getVisibleSubmittedFiles(c),
    }));

    const exportOpts = {
      reportTitle: 'Post-Event Certificates Report',
      filename:
        kind === 'excel'
          ? 'event_certificates_report.xlsx'
          : kind === 'pdf_combined'
            ? 'event_certificates_offline_embedded.pdf'
            : 'event_certificates_report.pdf',
      orientation: (kind === 'pdf_online' || kind === 'pdf_combined' ? 'landscape' : 'portrait') as
        | 'landscape'
        | 'portrait',
      paperSize: (kind === 'pdf_online' || kind === 'pdf_combined' ? 'a3' : 'a4') as 'a3' | 'a4',
      context: {
        role: user?.role || 'event_head',
        generatedBy: user?.full_name || 'Event Head',
        department: 'Information Technology',
        reportingPeriod: 'Semester 6 (2026–2027)',
        totalRecords: rows.length,
        appliedFilters:
          [
            appliedFilters.status !== 'all' ? `Status=${appliedFilters.status}` : null,
            appliedFilters.driveStatus !== 'all' ? `Drive=${appliedFilters.driveStatus}` : null,
            appliedFilters.odStatus !== 'all' ? `OD=${appliedFilters.odStatus}` : null,
            appliedFilters.search ? `Search="${appliedFilters.search}"` : null,
          ]
            .filter(Boolean)
            .join(', ') || 'None',
      },
      columns,
      rows,
      ...(kind === 'pdf_online' ? { cellLinks } : {}),
      ...(kind === 'pdf_combined'
        ? {
            customPdfBuilder: (studioOpts: Parameters<typeof buildOfflineEmbeddedCertificatesPdf>[0]) =>
              buildOfflineEmbeddedCertificatesPdf(studioOpts, attachments, (msg) => setZipProgress(msg)).finally(() =>
                setZipProgress(null),
              ),
          }
        : {}),
    };
    if (kind === 'excel') {
      await exportUnifiedReportExcel(exportOpts);
    } else {
      await exportUnifiedReportPdf(exportOpts);
    }
  }

  async function handleExportZip() {
    if (!isEventHead) {
      toast.error('Only authorized Event Heads can export certificate ZIP packages.');
      return;
    }
    if (filteredCerts.length === 0) {
      toast.error('No matching certificate records to export.');
      return;
    }

    setZipProgress('Preparing ZIP package...');
    try {
      const zip = new JSZip();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Certificate Report');
      const summaryWs = wb.addWorksheet('Summary');

      summaryWs.addRow(['Rajalakshmi Engineering College — Certificate Export Summary']);
      summaryWs.addRow(['Generated By', user?.full_name || 'Event Head']);
      summaryWs.addRow(['Total Matching Records', filteredCerts.length]);
      summaryWs.addRow(['Verified', filteredCerts.filter((c) => c.status === 'verified').length]);
      summaryWs.addRow(['Submitted', filteredCerts.filter((c) => c.status === 'submitted').length]);
      summaryWs.addRow(['Resubmission Required', filteredCerts.filter((c) => c.status === 'resubmission_required').length]);
      summaryWs.addRow(['Pending Upload', filteredCerts.filter((c) => c.status === 'pending_upload').length]);

      ws.addRow(['Rajalakshmi Engineering College — Post-Event Certificate Report & Files']);
      const headers = [
        'Student Name', 'Register Number', 'Roll Number', 'Section', 'Department',
        'Academic Year', 'Semester', 'Event Name', 'Category', 'Event Date',
        'Organizing Faculty', 'OD Pass ID', 'Submission Date', 'Verification Status',
        'Drive Sync', 'Remarks', 'Certificate 1', 'Certificate 2', 'Certificate 3', 'Open Online',
      ];
      const headerRow = ws.addRow(headers);
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
      });
      ws.autoFilter = { from: 'A2', to: 'T2' };

      const failedDownloads: string[] = [];
      let processed = 0;

      const cleanSeg = (s: string) =>
        s
          .replace(/[^A-Za-z0-9_-]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 32) || 'Item';

      for (const c of filteredCerts) {
        processed++;
        setZipProgress(`Packaging ${processed}/${filteredCerts.length}...`);

        const passSeg = cleanSeg(c.od_pass_id || `SUB_${String(c.id).slice(0, 8)}`);

        const files = getVisibleSubmittedFiles(c);
        const relPaths: Record<number, string> = {};

        for (const f of files) {
          const { data: blob, error: dlErr } = await supabase.storage
            .from('event-certificates')
            .download(f.storage_path);
          if (dlErr || !blob) {
            failedDownloads.push(`${c.students?.register_no || c.id} Slot ${f.file_slot}: ${dlErr?.message || 'Download failed'}`);
            continue;
          }
          const rawExt = f.file_name.split('.').pop()?.toLowerCase() || 'pdf';
          const ext = ['pdf', 'jpg', 'jpeg', 'png'].includes(rawExt) ? rawExt : 'pdf';
          const fileName = `${passSeg}_${String(f.file_slot).padStart(2, '0')}.${ext}`;
          const relPath = `Certificates/${fileName}`;
          zip.file(relPath, await blob.arrayBuffer());
          relPaths[f.file_slot] = `Certificates\\${fileName}`;
        }

        const makeOfflineCell = (winRelPath?: string) =>
          winRelPath
            ? {
                formula: `HYPERLINK(IFERROR(LEFT(CELL("filename",A1),FIND("[",CELL("filename",A1))-1),"")&"${winRelPath.replace(/\\/g, '\\\\')}","Open Offline")`,
              }
            : 'Not Uploaded';

        const row = ws.addRow([
          sanitizeSpreadsheetCell(c.students?.full_name || '-'),
          String(c.students?.register_no || '-'),
          String(c.students?.roll_no || '-'),
          c.students?.section || '-',
          c.students?.departments?.name || 'Information Technology',
          c.students?.academic_years?.label || '2026-2027',
          c.students?.semesters?.label || 'Semester 6',
          sanitizeSpreadsheetCell(c.event_name),
          c.event_category || '-',
          c.event_date,
          sanitizeSpreadsheetCell(c.responsible_profile?.full_name || user?.full_name || 'Event Head'),
          String(c.od_pass_id || '-'),
          c.submitted_at ? c.submitted_at.slice(0, 10) : '-',
          normalizeCertStatus(c.status),
          c.drive_sync_status,
          sanitizeSpreadsheetCell(c.remarks || '-'),
          makeOfflineCell(relPaths[1]),
          makeOfflineCell(relPaths[2]),
          makeOfflineCell(relPaths[3]),
          {
            formula: `HYPERLINK("https://rec-od-pass.vercel.app/certificates/view/${c.id}","Open Online")`,
          },
        ]);
        for (const colIdx of [17, 18, 19, 20]) {
          const slot = colIdx - 16;
          if (colIdx === 20 || relPaths[slot]) {
            const cell = row.getCell(colIdx);
            cell.font = { color: { argb: 'FF0563C1' }, underline: true, bold: true };
          }
        }
        row.getCell(2).numFmt = '@';
        row.getCell(3).numFmt = '@';
        row.getCell(12).numFmt = '@';
      }

      ws.columns.forEach((col) => {
        col.width = 22;
      });

      const instructionsTxt = [
        'REC PassProof — Post-Event Certificate Report Package',
        '====================================================',
        '',
        'IMPORTANT: Extract this entire ZIP file BEFORE opening Certificate_Report.xlsx.',
        '',
        'How to open certificates offline:',
        '1. Right-click REC_Certificate_Report.zip -> Properties -> check "Unblock" (if present) -> OK.',
        '2. Right-click REC_Certificate_Report.zip and select "Extract All..." (Windows) or double-click to unzip (macOS).',
        '3. Open the extracted folder and launch Certificate_Report.xlsx in Microsoft Excel or LibreOffice Calc.',
        '4. Click "Enable Editing" if Excel opens in Protected View.',
        '5. Click "Open Offline" to open the local file from Certificates\\, or "Open Online" to view inside REC PassProof.',
        '',
        'Folder Structure:',
        'Certificate_Report/',
        '├── Certificate_Report.xlsx',
        '├── Instructions.txt',
        '└── Certificates/',
        '    ├── <OD_Pass_ID>_01.pdf',
        '    ├── <OD_Pass_ID>_02.jpg',
        '    └── <OD_Pass_ID>_03.png',
      ].join('\r\n');
      zip.file('Instructions.txt', instructionsTxt);

      const xlsxBuf = await wb.xlsx.writeBuffer();
      zip.file('Certificate_Report.xlsx', xlsxBuf);

      setZipProgress('Compressing ZIP...');
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'REC_Certificate_Report.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      if (failedDownloads.length > 0) {
        toast.warning(`ZIP exported with ${failedDownloads.length} missing file(s): ${failedDownloads[0]}`);
      } else {
        toast.success('Downloaded REC_Certificate_Report.zip with Excel & original certificates.');
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setZipProgress(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Interactive Statistics Dashboard */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <span>Click any statistic card to filter matching records</span>
          <Badge variant="lavender">{stats.uniqueStudents} Unique Student(s)</Badge>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {[
            { label: 'Total Eligible', value: stats.total, patch: { status: 'all', driveStatus: 'all' }, active: appliedFilters.status === 'all' && appliedFilters.driveStatus === 'all' },
            { label: 'Awaiting Upload', value: stats.awaiting_upload, patch: { status: 'awaiting_upload', driveStatus: 'all' }, active: appliedFilters.status === 'awaiting_upload' },
            { label: 'Pending Submission', value: stats.pending_submission, patch: { status: 'pending_submission', driveStatus: 'all' }, active: appliedFilters.status === 'pending_submission' },
            { label: 'Pending Verification', value: stats.pending_verification, patch: { status: 'pending_verification', driveStatus: 'all' }, active: appliedFilters.status === 'pending_verification' },
            { label: 'Verified', value: stats.verified, patch: { status: 'verified', driveStatus: 'all' }, active: appliedFilters.status === 'verified' },
            { label: 'Rejected', value: stats.rejected, patch: { status: 'rejected', driveStatus: 'all' }, active: appliedFilters.status === 'rejected' },
            { label: 'Resubmission Req.', value: stats.resubmission_required, patch: { status: 'resubmission_required', driveStatus: 'all' }, active: appliedFilters.status === 'resubmission_required' },
            { label: 'Exempted (Admin)', value: stats.exempted_by_admin, patch: { status: 'exempted_by_admin', driveStatus: 'all' }, active: appliedFilters.status === 'exempted_by_admin' },
            { label: 'Drive Synced', value: stats.drive_synced, patch: { status: 'all', driveStatus: 'synced' }, active: appliedFilters.driveStatus === 'synced' },
            { label: 'Drive Pending', value: stats.drive_pending, patch: { status: 'all', driveStatus: 'pending' }, active: appliedFilters.driveStatus === 'pending' },
            { label: 'Drive Failed', value: stats.drive_failed, patch: { status: 'all', driveStatus: 'failed' }, active: appliedFilters.driveStatus === 'failed' },
          ].map((st) => (
            <button
              key={st.label}
              type="button"
              onClick={() => applyCertFilterPatch(st.patch, true)}
              className={`text-left rounded-xl border p-3 shadow-rec-card transition ${
                st.active
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-border-subtle bg-surface-white hover:border-primary/40'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-text-muted">{st.label}</div>
              <div className="text-xl font-extrabold text-primary-container mt-1">{st.value}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Google Drive OAuth 2.0 Connection Interface */}
      <div className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-primary-container" />
            <div>
              <h3 className="text-sm font-extrabold text-text-primary">Google Drive OAuth 2.0 Connection</h3>
              <p className="text-xs text-text-muted">
                {driveConfigQuery.isLoading
                  ? 'Checking Google Drive connection status...'
                  : driveConfigQuery.isError
                    ? 'Unable to load Drive connection status. Please retry.'
                    : driveConfigQuery.data?.oauth_connected
                      ? `Connected as ${driveConfigQuery.data.google_name || 'Google Account'} (${driveConfigQuery.data.google_email || 'Authorized'})`
                      : 'Connect your Google Drive account to verify a destination folder and synchronize certificates.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {driveConfigQuery.isLoading ? (
              <Badge variant="muted">Checking...</Badge>
            ) : driveConfigQuery.isError ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void driveConfigQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Status
              </Button>
            ) : driveConfigQuery.data?.oauth_connected ? (
              <Badge variant="approved">Connected: {driveConfigQuery.data.google_email || 'OAuth Active'}</Badge>
            ) : (
              <Badge variant="muted">Not Connected</Badge>
            )}
            {driveConfigQuery.data?.is_verified ? (
              <Badge variant="lavender">
                <FolderCheck className="h-3.5 w-3.5 mr-1" />
                Folder Verified: {driveConfigQuery.data.folder_name || 'Verified'}
              </Badge>
            ) : null}
          </div>
        </div>

        {driveConfigQuery.data?.is_verified && driveConfigQuery.data?.folder_url && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-bold text-emerald-900">Destination Folder: </span>
              <span className="font-semibold text-emerald-800">{driveConfigQuery.data.folder_name}</span>
              {driveConfigQuery.data.last_verified_at && (
                <span className="text-emerald-700 ml-2">
                  (Verified {new Date(driveConfigQuery.data.last_verified_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <a
                href={driveConfigQuery.data.folder_url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-primary hover:underline inline-flex items-center gap-1"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Drive Folder
              </a>
              <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setChangingFolder((v) => !v)}>
                {changingFolder ? 'Cancel' : 'Change Folder'}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {!driveConfigQuery.isLoading && !driveConfigQuery.isError && !driveConfigQuery.data?.oauth_connected ? (
            <Button type="button" size="sm" disabled={driveBusy === 'connect'} onClick={() => void handleConnectGoogleDrive()}>
              <Cloud className="h-4 w-4" />
              {driveBusy === 'connect' ? 'Redirecting...' : 'Connect Google Drive'}
            </Button>
          ) : driveConfigQuery.data?.oauth_connected ? (
            <>
              <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleConnectGoogleDrive()}>
                Reconnect / Switch Account
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleDisconnectDrive()}>
                Disconnect
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleLoadDriveFolders()}>
                Select Drive Folder
              </Button>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-border-subtle cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(driveConfigQuery.data?.auto_sync_enabled)}
                  disabled={Boolean(driveBusy) || !driveConfigQuery.data?.is_verified}
                  onChange={(e) => void handleToggleAutoSync(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Automatic Sync
              </label>
              {driveConfigQuery.data?.is_verified && (
                <>
                  <Badge variant="lavender">
                    Student Folders: {driveMeta.created}/{driveMeta.expected}
                  </Badge>
                  <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleInitializeStudentFolders()}>
                    {driveBusy === 'init_folders' ? 'Creating Folders...' : 'Initialize Student Folders'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleBulkDriveSync('migrate_existing_to_student_folders')}>
                    {driveBusy === 'migrate_existing_to_student_folders' ? 'Migrating...' : 'Migrate Existing'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleTestDummyUpload()}>
                    {driveBusy === 'dummy' ? 'Testing...' : 'Test Dummy Upload'}
                  </Button>
                  <Button type="button" size="sm" disabled={Boolean(driveBusy)} onClick={() => void handleBulkDriveSync('sync_all_pending')}>
                    {driveBusy === 'sync_all_pending' ? 'Syncing...' : 'Sync All Existing Certificates'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={Boolean(driveBusy)} onClick={() => void handleBulkDriveSync('retry_failed')}>
                    Retry Failed Synchronizations
                  </Button>
                </>
              )}
            </>
          ) : null}
        </div>

        {driveFolders.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select Google Drive Folder"
              value=""
              onChange={(e) => {
                const f = driveFolders.find((x) => x.id === e.target.value);
                if (f) {
                  setDriveFolderUrl(f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`);
                  setChangingFolder(true);
                }
              }}
              className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold min-w-[240px]"
            >
              <option value="">-- Choose from your Google Drive folders --</option>
              {driveFolders.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>
        )}

        {driveConfigQuery.data?.oauth_connected && (!driveConfigQuery.data?.is_verified || changingFolder) && (
          <form onSubmit={handleVerifyDriveFolder} className="flex flex-wrap items-end gap-2 pt-1">
            <div className="flex-1 min-w-[240px]">
              <Label htmlFor="drive-folder-url" className="text-xs">Destination Google Drive Folder URL or ID</Label>
              <Input
                id="drive-folder-url"
                placeholder="https://drive.google.com/drive/folders/..."
                value={driveFolderUrl}
                onChange={(e) => setDriveFolderUrl(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" disabled={verifyingDrive}>
              {verifyingDrive ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FolderCheck className="h-4 w-4" />}
              {verifyingDrive ? 'Verifying...' : 'Verify Folder Access'}
            </Button>
          </form>
        )}
      </div>

      {/* Certificate Status Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { key: 'all', label: `All (${stats.total})` },
          { key: 'awaiting_upload', label: `Awaiting Upload (${stats.awaiting_upload})` },
          { key: 'pending_verification', label: `Pending Verification (${stats.pending_verification})` },
          { key: 'verified', label: `Verified (${stats.verified})` },
          { key: 'rejected', label: `Rejected (${stats.rejected})` },
          { key: 'resubmission_required', label: `Resubmission Required (${stats.resubmission_required})` },
          { key: 'exempted_by_admin', label: `Exempted by Admin (${stats.exempted_by_admin})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => applyCertFilterPatch({ status: tab.key }, true)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
              appliedFilters.status === tab.key
                ? 'bg-primary text-white shadow-sm'
                : 'bg-surface-white border border-border-subtle text-text-secondary hover:bg-primary/5'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Dedicated Certificate Search & Advanced Filters */}
      <div className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              aria-label="Search certificates"
              placeholder="Search by Student Name, Register No (e.g. 132), Roll No, Event Name, OD Pass ID, or Faculty..."
              value={draftFilters.search}
              onChange={(e) => applyCertFilterPatch({ search: e.target.value }, true)}
              className="pl-9 w-full"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="lavender" className="h-9 px-3 text-xs font-bold">
              {filteredCerts.length} of {allCerts.length} matching
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Filters
              {advancedOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={handleClearFilters}>
              <X className="h-4 w-4" />
              Clear All
            </Button>
          </div>
        </div>

        {advancedOpen && (
          <div className="border-t border-border-subtle pt-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <Label className="text-[11px]">Certificate Status</Label>
                <select
                  aria-label="Certificate Verification Status"
                  value={draftFilters.status}
                  onChange={(e) => applyCertFilterPatch({ status: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Certificate Statuses</option>
                  <option value="awaiting_upload">Awaiting Upload</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                  <option value="resubmission_required">Resubmission Required</option>
                  <option value="exempted_by_admin">Exempted by Admin</option>
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Original OD Approval Status</Label>
                <select
                  aria-label="OD Approval Status"
                  value={draftFilters.odStatus}
                  onChange={(e) => applyCertFilterPatch({ odStatus: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All OD Statuses</option>
                  {filterOptions.odStatuses.map((s) => (
                    <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">OD Eligibility / Restriction</Label>
                <select
                  aria-label="OD Eligibility Status"
                  value={draftFilters.eligibilityStatus}
                  onChange={(e) => applyCertFilterPatch({ eligibilityStatus: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Eligibility States</option>
                  <option value="eligible">Eligible</option>
                  <option value="restricted">Restricted</option>
                  <option value="penalty_active">Active 7-Day Penalty</option>
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Google Drive Sync</Label>
                <select
                  aria-label="Drive Sync Status"
                  value={draftFilters.driveStatus}
                  onChange={(e) => applyCertFilterPatch({ driveStatus: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Drive States</option>
                  <option value="synced">Synced</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="not_configured">Not Configured</option>
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Academic Year</Label>
                <select
                  aria-label="Academic Year"
                  value={draftFilters.academicYear}
                  onChange={(e) => applyCertFilterPatch({ academicYear: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Academic Years</option>
                  {filterOptions.academicYears.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Year of Study</Label>
                <select
                  aria-label="Year of Study"
                  value={draftFilters.yearOfStudy}
                  onChange={(e) => applyCertFilterPatch({ yearOfStudy: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Years</option>
                  {filterOptions.yearsOfStudy.map((v) => (
                    <option key={v} value={v}>Year {v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Semester</Label>
                <select
                  aria-label="Semester"
                  value={draftFilters.semester}
                  onChange={(e) => applyCertFilterPatch({ semester: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Semesters</option>
                  {filterOptions.semesters.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Section</Label>
                <select
                  aria-label="Section"
                  value={draftFilters.section}
                  onChange={(e) => applyCertFilterPatch({ section: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Sections</option>
                  {filterOptions.sections.map((v) => (
                    <option key={v} value={v}>Section {v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Event Name</Label>
                <select
                  aria-label="Event Name"
                  value={draftFilters.eventName}
                  onChange={(e) => applyCertFilterPatch({ eventName: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Events</option>
                  {filterOptions.eventNames.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Event Category</Label>
                <select
                  aria-label="Event Category"
                  value={draftFilters.eventCategory}
                  onChange={(e) => applyCertFilterPatch({ eventCategory: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Categories</option>
                  {filterOptions.eventCategories.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px]">Organizing Faculty</Label>
                <select
                  aria-label="Organizing Faculty"
                  value={draftFilters.organizingFaculty}
                  onChange={(e) => applyCertFilterPatch({ organizingFaculty: e.target.value })}
                  className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Organizing Faculty</option>
                  {filterOptions.faculties.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <Label className="text-[11px]">Event From</Label>
                  <Input
                    type="date"
                    value={draftFilters.eventDateFrom}
                    onChange={(e) => applyCertFilterPatch({ eventDateFrom: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Event To</Label>
                  <Input
                    type="date"
                    value={draftFilters.eventDateTo}
                    onChange={(e) => applyCertFilterPatch({ eventDateTo: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <Label className="text-[11px]">Submitted From</Label>
                  <Input
                    type="date"
                    value={draftFilters.subDateFrom}
                    onChange={(e) => applyCertFilterPatch({ subDateFrom: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Submitted To</Label>
                  <Input
                    type="date"
                    value={draftFilters.subDateTo}
                    onChange={(e) => applyCertFilterPatch({ subDateTo: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={handleClearFilters}>
                Clear All
              </Button>
              <Button type="button" size="sm" onClick={handleApplyFilters}>
                Apply Filters
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Organized Export Toolbar */}
      <div className="rounded-2xl border border-border-subtle bg-surface-white px-4 py-3 shadow-rec-card flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-text-muted">
          Exports include all {filteredCerts.length} filtered record(s)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('csv')}>
            <Download className="h-4 w-4" />
            CSV
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('excel')}>
            <FileSpreadsheet className="h-4 w-4" />
            Excel
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('pdf_online')}>
            <FileText className="h-4 w-4" />
            PDF (Online Links)
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={Boolean(zipProgress)} onClick={() => void handleExport('pdf_combined')}>
            <FileText className="h-4 w-4" />
            {zipProgress || 'Offline PDF with Embedded Certificates'}
          </Button>
          <Button type="button" size="sm" disabled={Boolean(zipProgress)} onClick={() => void handleExportZip()}>
            <Archive className="h-4 w-4" />
            {zipProgress || 'Excel + Certificates (ZIP)'}
          </Button>
        </div>
      </div>

      {/* Submissions List */}
      {certsQuery.isLoading ? (
        <CardSkeleton count={3} />
      ) : certsQuery.isError ? (
        <ErrorStateCard message={extractErrorMessage(certsQuery.error)} onRetry={() => certsQuery.refetch()} />
      ) : filteredCerts.length === 0 ? (
        <EmptyStateCard
          title="No Certificate Submissions Found"
          description="Matching post-event certificate submissions will appear here."
        />
      ) : (
        <div className="space-y-3">
          {pagedCerts.map((row) => (
            <div
              key={row.id}
              className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-text-primary">{row.students?.full_name}</span>
                    <span className="text-xs font-mono text-primary-container">
                      ({row.students?.register_no || row.students?.roll_no})
                    </span>
                    {row.students?.section && <Badge variant="lavender">Sec {row.students.section}</Badge>}
                  </div>
                  <p className="text-xs text-text-muted mt-0.5">
                    <strong>{row.event_name}</strong> ({row.event_category || 'Event'}) •{' '}
                    {formatDateReadable(row.event_date)} • Pass: <strong>{row.od_pass_id || '-'}</strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={
                      row.status === 'verified'
                        ? 'approved'
                        : row.status === 'resubmission_required'
                          ? 'rejected'
                          : row.status === 'submitted'
                            ? 'pending'
                            : 'muted'
                    }
                  >
                    {row.status}
                  </Badge>
                  <Badge variant={row.drive_sync_status === 'synced' ? 'approved' : 'muted'}>
                    Drive: {row.drive_sync_status}
                  </Badge>
                </div>
              </div>

              {getVisibleSubmittedFiles(row).length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {getVisibleSubmittedFiles(row).map((f) => (
                    <Button
                      key={f.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setWorkspaceSub({ sub: row as unknown as WorkspaceSubmission, slot: f.file_slot })}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Slot {f.file_slot}: {f.file_name}
                    </Button>
                  ))}
                </div>
              ) : (
                <p className="text-xs italic text-text-muted">
                  Certificate Pending — Student has not submitted final certificate files yet.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setHistorySubId(row.id)}
                    className="font-bold text-primary-container hover:underline inline-flex items-center gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    History
                  </button>
                  {row.drive_folder_url && (
                    <a
                      href={row.drive_folder_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-primary-container hover:underline inline-flex items-center gap-1"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Drive Folder
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {getVisibleSubmittedFiles(row).length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setWorkspaceSub({ sub: row as unknown as WorkspaceSubmission })}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Verification Workspace
                    </Button>
                  )}
                  {getVisibleSubmittedFiles(row).length > 0 && row.drive_sync_status !== 'synced' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={syncingId === row.id}
                      onClick={() => handleRetryDriveSync(row.id)}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingId === row.id ? 'animate-spin' : ''}`} />
                      Sync to Drive
                    </Button>
                  )}
                  {(row.status === 'pending_verification' || row.status === 'submitted') && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDecisionMode('request_resubmission');
                          setResubmitTarget(row);
                          setResubmitRemarks('');
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-amber-600" />
                        Request Resubmission
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-red-300 text-red-700 hover:bg-red-50"
                        onClick={() => {
                          setDecisionMode('reject');
                          setResubmitTarget(row);
                          setResubmitRemarks('');
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5 text-red-600" />
                        Reject (7-Day Penalty)
                      </Button>
                      <Button type="button" size="sm" onClick={() => handleVerifyCertificate(row)}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verify
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <span className="text-xs text-text-muted">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredCerts.length)} of{' '}
                {filteredCerts.length}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <span className="text-xs font-bold">
                  Page {page} of {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PDF.js / Image Certificate Preview Modal (Q5) */}
      <ProofDocumentViewer
        open={Boolean(previewFile)}
        onOpenChange={(o) => !o && setPreviewFile(null)}
        fileName={previewFile?.name || 'Certificate'}
        mimeType={previewFile?.mime}
        url={previewFile?.url ?? null}
      />

      <CertificateVerificationWorkspaceModal
        open={Boolean(workspaceSub)}
        onOpenChange={(o) => !o && setWorkspaceSub(null)}
        submission={workspaceSub?.sub ?? null}
        initialSlot={workspaceSub?.slot}
        onVerifiedOrUpdated={() => queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] })}
      />

      {/* Reject / Resubmission Modal */}
      <Dialog open={Boolean(resubmitTarget)} onOpenChange={(o) => !o && setResubmitTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {decisionMode === 'reject'
                ? 'Reject Certificate & Apply 7-Day Penalty'
                : 'Request Certificate Resubmission'}
            </DialogTitle>
            <DialogDescription>
              {decisionMode === 'reject'
                ? `Rejecting ${resubmitTarget?.students?.full_name}'s certificate will restrict their OD eligibility for 7 days. Provide a clear mandatory reason.`
                : `Provide clear remarks for ${resubmitTarget?.students?.full_name}.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRequestResubmission} className="space-y-3">
            <Input
              placeholder={
                decisionMode === 'reject'
                  ? 'Mandatory rejection reason...'
                  : 'Reason for requesting resubmission...'
              }
              value={resubmitRemarks}
              onChange={(e) => setResubmitRemarks(e.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setResubmitTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant={decisionMode === 'reject' ? 'destructive' : 'default'}
              >
                {decisionMode === 'reject' ? 'Confirm Reject (7-Day Penalty)' : 'Send Request'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* History Modal */}
      <Dialog open={Boolean(historySubId)} onOpenChange={(o) => !o && setHistorySubId(null)}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Submission History</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {(historyQuery.data ?? []).map((h: Record<string, unknown>) => (
              <div key={String(h.id)} className="rounded-xl border border-border-subtle p-3">
                <div className="font-bold">{String(h.action)}</div>
                <div className="text-text-muted">
                  By {String(h.actor_name || 'System')} • {new Date(String(h.created_at)).toLocaleString()}
                </div>
                {Boolean(h.remarks) && <div>{String(h.remarks)}</div>}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

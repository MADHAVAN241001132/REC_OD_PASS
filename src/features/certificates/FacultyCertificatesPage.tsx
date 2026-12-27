import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { exportRecordsToCsv, sanitizeSpreadsheetCell } from '@/utils/spreadsheet';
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
import { AdvancedFilters, EMPTY_FILTERS, type FilterState } from '@/components/shared/AdvancedFilters';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';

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
  status: 'pending_upload' | 'submitted' | 'verified' | 'resubmission_required';
  remarks: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  drive_sync_status: string;
  drive_sync_error: string | null;
  drive_folder_url: string | null;
  students?: {
    register_no?: string;
    roll_no?: string;
    full_name?: string;
    section?: string;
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

  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [statusFilter, setStatusFilter] = useState('all');
  const [driveFilter, setDriveFilter] = useState('all');
  const [driveFolderUrl, setDriveFolderUrl] = useState('');
  const [verifyingDrive, setVerifyingDrive] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [resubmitTarget, setResubmitTarget] = useState<CertRow | null>(null);
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [historySubId, setHistorySubId] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);

  const driveConfigQuery = useQuery({
    queryKey: ['google-drive-config', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data } = await supabase
        .from('google_drive_configs')
        .select('*')
        .eq('owner_user_id', user!.id)
        .is('event_id', null)
        .maybeSingle();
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
          '*, students(register_no, roll_no, full_name, section, user_id, departments(name), academic_years(label), semesters(label, semester_number)), responsible_profile:responsible_user_id(full_name), event_certificate_files(*)',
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

  const filteredCerts = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return allCerts.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (driveFilter !== 'all' && c.drive_sync_status !== driveFilter) return false;
      if (!q) return true;
      return (
        c.event_name.toLowerCase().includes(q) ||
        (c.event_category || '').toLowerCase().includes(q) ||
        (c.students?.full_name || '').toLowerCase().includes(q) ||
        (c.students?.register_no || '').toLowerCase().includes(q) ||
        (c.students?.roll_no || '').toLowerCase().includes(q) ||
        (c.students?.section || '').toLowerCase().includes(q)
      );
    });
  }, [allCerts, filters.search, statusFilter, driveFilter]);

  const stats = useMemo(() => {
    return {
      total: allCerts.length,
      pending: allCerts.filter((c) => c.status === 'pending_upload').length,
      submitted: allCerts.filter((c) => c.status === 'submitted').length,
      verified: allCerts.filter((c) => c.status === 'verified').length,
      resubmission: allCerts.filter((c) => c.status === 'resubmission_required').length,
    };
  }, [allCerts]);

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
        body: { action: 'sync_submission', submission_id: subId },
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
      const { error } = await supabase
        .from('event_certificate_submissions')
        .update({
          status: 'verified',
          reviewed_by: user!.id,
          reviewed_at: new Date().toISOString(),
          remarks: 'Verified by authority.',
        })
        .eq('id', row.id);
      if (error) throw error;

      await supabase.from('event_certificate_history').insert({
        submission_id: row.id,
        action: 'Certificate Verified',
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: 'Approved & verified',
      });

      if (row.students?.user_id) {
        await supabase.from('notifications').insert({
          user_id: row.students.user_id,
          category: 'event_status',
          title: 'Event Certificate Verified',
          message: `Your certificate submission for "${row.event_name}" has been verified.`,
          action_url: '/student/certificates',
          related_entity_type: 'event_certificate_submissions',
          related_entity_id: row.id,
        });
      }
      toast.success('Certificate verified.');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function handleRequestResubmission(e: React.FormEvent) {
    e.preventDefault();
    if (!resubmitTarget || !resubmitRemarks.trim()) {
      toast.error('Remarks are required when requesting resubmission.');
      return;
    }
    try {
      const { error } = await supabase
        .from('event_certificate_submissions')
        .update({
          status: 'resubmission_required',
          reviewed_by: user!.id,
          reviewed_at: new Date().toISOString(),
          remarks: resubmitRemarks.trim(),
        })
        .eq('id', resubmitTarget.id);
      if (error) throw error;

      await supabase.from('event_certificate_history').insert({
        submission_id: resubmitTarget.id,
        action: 'Resubmission Requested',
        actor_user_id: user!.id,
        actor_name: user!.full_name,
        remarks: resubmitRemarks.trim(),
      });

      if (resubmitTarget.students?.user_id) {
        await supabase.from('notifications').insert({
          user_id: resubmitTarget.students.user_id,
          category: 'event_status',
          title: 'Certificate Resubmission Required',
          message: `Resubmission requested for "${resubmitTarget.event_name}": ${resubmitRemarks.trim()}`,
          action_url: '/student/certificates',
          related_entity_type: 'event_certificate_submissions',
          related_entity_id: resubmitTarget.id,
        });
      }
      toast.success('Resubmission requested.');
      setResubmitTarget(null);
      setResubmitRemarks('');
      await queryClient.invalidateQueries({ queryKey: ['faculty-cert-submissions'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  async function openPreview(storagePath: string, name: string, mime: string) {
    const { data, error } = await supabase.storage
      .from('event-certificates')
      .createSignedUrl(storagePath, 300);
    if (error || !data?.signedUrl) {
      toast.error('Unable to open file preview.');
      return;
    }
    setPreviewFile({ name, mime, url: data.signedUrl });
  }

  async function handleExport(kind: 'pdf' | 'excel' | 'csv') {
    if (kind === 'csv') {
      exportRecordsToCsv(
        'rec_certificate_report',
        filteredCerts.map((c) => {
          const files = [...(c.event_certificate_files ?? [])].sort((a, b) => a.file_slot - b.file_slot);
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
    const rows = filteredCerts.map((c) => {
      const files = [...(c.event_certificate_files ?? [])].sort((a, b) => a.file_slot - b.file_slot);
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
        status: c.status,
        drive: c.drive_sync_status,
        remarks: c.remarks || '-',
        c1: files.find((f) => f.file_slot === 1)?.file_name || '-',
        c2: files.find((f) => f.file_slot === 2)?.file_name || '-',
        c3: files.find((f) => f.file_slot === 3)?.file_name || '-',
      };
    });
    const exportOpts = {
      reportTitle: 'Post-Event Certificates Report',
      filename: kind === 'excel' ? 'event_certificates_report.xlsx' : 'event_certificates_report.pdf',
      context: {
        role: user?.role || 'event_head',
        generatedBy: user?.full_name || 'Event Head',
        department: 'Information Technology',
        reportingPeriod: 'Semester 6 (2026–2027)',
        totalRecords: rows.length,
        appliedFilters: [statusFilter !== 'all' ? `Status=${statusFilter}` : null, driveFilter !== 'all' ? `Drive=${driveFilter}` : null]
          .filter(Boolean)
          .join(', ') || 'None',
      },
      columns,
      rows,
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

      const usedEventFolders = new Map<string, string>();
      const usedStudentFolders = new Map<string, string>();
      const cleanSeg = (s: string) =>
        s
          .replace(/[^A-Za-z0-9_-]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 32) || 'Item';

      for (const c of filteredCerts) {
        processed++;
        setZipProgress(`Packaging ${processed}/${filteredCerts.length}...`);

        const baseEvKey = `${cleanSeg(c.event_name)}_${cleanSeg(c.event_date)}`;
        const evKeyId = String(c.event_id || c.id);
        let evFolder = baseEvKey;
        if (usedEventFolders.has(baseEvKey) && usedEventFolders.get(baseEvKey) !== evKeyId) {
          evFolder = `${baseEvKey}_${evKeyId.slice(0, 6)}`;
        } else {
          usedEventFolders.set(baseEvKey, evKeyId);
        }

        const regOrRoll = cleanSeg(c.students?.register_no || c.students?.roll_no || 'STUDENT');
        const stuName = cleanSeg(c.students?.full_name || 'Student');
        const baseStuKey = `${evFolder}/${regOrRoll}_${stuName}`;
        let stuFolder = `${regOrRoll}_${stuName}`;
        if (usedStudentFolders.has(baseStuKey) && usedStudentFolders.get(baseStuKey) !== String(c.id)) {
          stuFolder = `${stuFolder}_${String(c.id).slice(0, 6)}`;
        } else {
          usedStudentFolders.set(baseStuKey, String(c.id));
        }

        const files = [...(c.event_certificate_files ?? [])].sort((a, b) => a.file_slot - b.file_slot);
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
          const fileName = `Certificate_${String(f.file_slot).padStart(2, '0')}.${ext}`;
          const relPath = `Certificates/${evFolder}/${stuFolder}/${fileName}`;
          zip.file(relPath, await blob.arrayBuffer());
          // Store Windows-native relative backslash path (no URI encoding) matching Microsoft Excel OOXML output
          relPaths[f.file_slot] = relPath.replace(/\//g, '\\');
        }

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
          c.status,
          c.drive_sync_status,
          sanitizeSpreadsheetCell(c.remarks || '-'),
          relPaths[1] ? { text: 'Open Offline', hyperlink: relPaths[1] } : '-',
          relPaths[2] ? { text: 'Open Offline', hyperlink: relPaths[2] } : '-',
          relPaths[3] ? { text: 'Open Offline', hyperlink: relPaths[3] } : '-',
          { text: 'Open Online', hyperlink: `https://rec-od-pass.vercel.app/certificates/view/${c.id}` },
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
        'REC_Certificate_Report.zip',
        '├── Certificate_Report.xlsx',
        '├── Instructions.txt',
        '└── Certificates/',
        '    └── <Event_Name_Event_Date>/',
        '        └── <Register_Number_Student_Name>/',
        '            ├── Certificate_01.pdf',
        '            ├── Certificate_02.jpg',
        '            └── Certificate_03.png',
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
      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Eligible', value: stats.total },
          { label: 'Pending Upload', value: stats.pending },
          { label: 'Submitted', value: stats.submitted },
          { label: 'Verified', value: stats.verified },
          { label: 'Resubmission', value: stats.resubmission },
        ].map((st) => (
          <div key={st.label} className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card">
            <div className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{st.label}</div>
            <div className="text-2xl font-extrabold text-primary-container mt-1">{st.value}</div>
          </div>
        ))}
      </div>

      {/* Google Drive Destination Configuration */}
      <form
        onSubmit={handleVerifyDriveFolder}
        className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-primary-container" />
            <div>
              <h3 className="text-sm font-extrabold text-text-primary">Google Drive Certificate Destination</h3>
              <p className="text-xs text-text-muted">
                Configure a shared Google Drive folder URL. Backend verifies folder access before enabling auto-sync.
              </p>
            </div>
          </div>
          {driveConfigQuery.data?.is_verified ? (
            <Badge variant="approved">
              <FolderCheck className="h-3.5 w-3.5 mr-1" />
              Verified: {driveConfigQuery.data.folder_name || 'Drive Folder'}
            </Badge>
          ) : (
            <Badge variant="muted">Not Configured / Unverified</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[240px]">
            <Label htmlFor="drive-folder-url" className="text-xs">Google Drive Folder Link</Label>
            <Input
              id="drive-folder-url"
              placeholder="https://drive.google.com/drive/folders/..."
              value={driveFolderUrl}
              onChange={(e) => setDriveFolderUrl(e.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={verifyingDrive}>
            {verifyingDrive ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FolderCheck className="h-4 w-4" />}
            {verifyingDrive ? 'Verifying...' : 'Verify & Save Folder'}
          </Button>
        </div>
      </form>

      {/* Filters & Exports */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[260px]">
          <AdvancedFilters
            value={filters}
            onChange={setFilters}
            matchingCount={filteredCerts.length}
            extraContent={
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Submission Status Filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Statuses</option>
                  <option value="pending_upload">Pending Upload</option>
                  <option value="submitted">Submitted</option>
                  <option value="verified">Verified</option>
                  <option value="resubmission_required">Resubmission Required</option>
                </select>
                <select
                  aria-label="Drive Sync Status Filter"
                  value={driveFilter}
                  onChange={(e) => setDriveFilter(e.target.value)}
                  className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                >
                  <option value="all">All Drive States</option>
                  <option value="synced">Synced</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="not_configured">Not Configured</option>
                </select>
              </div>
            }
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('csv')}>
            <Download className="h-4 w-4" />
            CSV
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('excel')}>
            <FileSpreadsheet className="h-4 w-4" />
            Excel
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('pdf')}>
            <FileText className="h-4 w-4" />
            PDF
          </Button>
          <Button type="button" size="sm" disabled={Boolean(zipProgress)} onClick={() => void handleExportZip()}>
            <Archive className="h-4 w-4" />
            {zipProgress || 'Download Report & Certificates (ZIP)'}
          </Button>
        </div>
      </div>

      {/* Submissions List */}
      {certsQuery.isLoading ? (
        <CardSkeleton count={3} />
      ) : filteredCerts.length === 0 ? (
        <EmptyStateCard
          title="No Certificate Submissions Found"
          description="Matching post-event certificate submissions will appear here."
        />
      ) : (
        <div className="space-y-3">
          {filteredCerts.map((row) => (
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

              {(row.event_certificate_files ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(row.event_certificate_files ?? []).map((f) => (
                    <Button
                      key={f.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openPreview(f.storage_path, f.file_name, f.mime_type)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Slot {f.file_slot}: {f.file_name}
                    </Button>
                  ))}
                </div>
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
                  {(row.event_certificate_files ?? []).length > 0 && row.drive_sync_status !== 'synced' && (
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
                  {row.status === 'submitted' && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setResubmitTarget(row);
                          setResubmitRemarks('');
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5 text-red-600" />
                        Request Resubmission
                      </Button>
                      <Button type="button" size="sm" onClick={() => handleVerifyCertificate(row)}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verify Certificate
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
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

      {/* Resubmission Modal */}
      <Dialog open={Boolean(resubmitTarget)} onOpenChange={(o) => !o && setResubmitTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Certificate Resubmission</DialogTitle>
            <DialogDescription>
              Provide clear remarks for {resubmitTarget?.students?.full_name}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRequestResubmission} className="space-y-3">
            <Input
              placeholder="Reason for requesting resubmission..."
              value={resubmitRemarks}
              onChange={(e) => setResubmitRemarks(e.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setResubmitTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Send Request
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

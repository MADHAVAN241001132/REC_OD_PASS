import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { CardSkeleton, EmptyStateCard, ErrorStateCard } from '@/components/shared/cards';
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
import {
  AdminComplianceModal,
  type ComplianceCertRecord,
  type ComplianceExemptionRecord,
  type ComplianceRestrictionRecord,
} from '@/features/admin/AdminComplianceModal';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { extractErrorMessage, formatDateReadable } from '@/lib/utils';

type ConsoleTab =
  | 'overview'
  | 'all'
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'restricted'
  | 'penalties'
  | 'exemptions'
  | 'history';

interface AdminCertFilters {
  search: string;
  certStatus: string;
  odStatus: string;
  restrictionStatus: string;
  penaltyStatus: string;
  exemptionStatus: string;
  overdueStatus: string;
  yearOfStudy: string;
  semester: string;
  section: string;
  dateFrom: string;
  dateTo: string;
}

const EMPTY_ADMIN_FILTERS: AdminCertFilters = {
  search: '',
  certStatus: 'all',
  odStatus: 'all',
  restrictionStatus: 'all',
  penaltyStatus: 'all',
  exemptionStatus: 'all',
  overdueStatus: 'all',
  yearOfStudy: 'all',
  semester: 'all',
  section: 'all',
  dateFrom: '',
  dateTo: '',
};

function normStatus(s: string): string {
  if (s === 'pending_upload') return 'awaiting_upload';
  if (s === 'submitted') return 'pending_verification';
  return s;
}

export function AdminCertificateControlCentre() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ConsoleTab>('overview');
  const [filters, setFilters] = useState<AdminCertFilters>(EMPTY_ADMIN_FILTERS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByStudent, setGroupByStudent] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewFile, setPreviewFile] = useState<{ name: string; mime: string; url: string } | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [manageModal, setManageModal] = useState<{
    open: boolean;
    submission?: ComplianceCertRecord | null;
    restriction?: ComplianceRestrictionRecord | null;
    exemption?: ComplianceExemptionRecord | null;
    initialAction?: string;
  }>({ open: false });

  const [bulkModal, setBulkModal] = useState<{
    open: boolean;
    action: string;
    title: string;
  } | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkEndsAt, setBulkEndsAt] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const subsQuery = useQuery({
    queryKey: ['admin-cert-control-submissions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_certificate_submissions')
        .select(
          '*, od_records(id, status, od_type, application_category), responsible_profile:responsible_user_id(full_name), students(id, full_name, register_no, roll_no, section, year_of_study, academic_years(label), semesters(label, semester_number)), event_certificate_files(*)',
        )
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as ComplianceCertRecord[];
    },
  });

  const restrictionsQuery = useQuery({
    queryKey: ['admin-cert-control-restrictions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('student_od_restrictions')
        .select('*, students(full_name, register_no, roll_no, section)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as ComplianceRestrictionRecord[];
    },
  });

  const exemptionsQuery = useQuery({
    queryKey: ['admin-cert-control-exemptions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('student_od_exemptions')
        .select('*, students(full_name, register_no, section)')
        .order('created_at', { ascending: false });
      if (error) return [];
      return (data ?? []) as unknown as ComplianceExemptionRecord[];
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['od-categories'],
    queryFn: async () => {
      const { data } = await supabase.from('od_categories').select('name').order('display_order');
      return (data ?? []).map((c) => c.name);
    },
  });

  const auditHistoryQuery = useQuery({
    queryKey: ['admin-cert-audit-history'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .in('entity_type', ['event_certificate_submissions', 'student_od_restrictions', 'system_settings'])
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return [];
      return data ?? [];
    },
  });

  const subs = useMemo(() => subsQuery.data ?? [], [subsQuery.data]);
  const allRestrictions = useMemo(() => restrictionsQuery.data ?? [], [restrictionsQuery.data]);
  const allExemptions = useMemo(() => exemptionsQuery.data ?? [], [exemptionsQuery.data]);

  const activeRestrictions = useMemo(() => {
    const now = Date.now();
    return allRestrictions.filter((r) => r.is_active && (!r.ends_at || new Date(r.ends_at).getTime() > now));
  }, [allRestrictions]);

  const activeExemptions = useMemo(() => {
    const now = Date.now();
    return allExemptions.filter((e) => e.is_active && (e.until_revoked || !e.ends_at || new Date(e.ends_at).getTime() > now));
  }, [allExemptions]);

  const restrictedStudentIds = useMemo(() => {
    const now = Date.now();
    const set = new Set<string>();
    for (const r of activeRestrictions) {
      if (!r.is_suspended) set.add(r.student_id);
    }
    for (const s of subs) {
      const st = normStatus(s.status);
      if (
        ['awaiting_upload', 'pending_verification', 'rejected', 'resubmission_required'].includes(st) ||
        (s.penalty_until && new Date(s.penalty_until).getTime() > now)
      ) {
        set.add(s.student_id);
      }
    }
    return set;
  }, [activeRestrictions, subs]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return {
      total: subs.length,
      pending: subs.filter((s) => ['awaiting_upload', 'pending_verification'].includes(normStatus(s.status))).length,
      verified: subs.filter((s) => normStatus(s.status) === 'verified').length,
      rejected: subs.filter((s) => ['rejected', 'resubmission_required'].includes(normStatus(s.status))).length,
      restrictedStudents: restrictedStudentIds.size,
      activePenalties: subs.filter((s) => s.penalty_until && new Date(s.penalty_until).getTime() > now).length,
      exempted: subs.filter((s) => normStatus(s.status) === 'exempted_by_admin').length + activeExemptions.length,
      overdue: subs.filter((s) => normStatus(s.status) === 'awaiting_upload' && s.due_date && s.due_date < todayIst).length,
    };
  }, [subs, restrictedStudentIds, activeExemptions]);

  const filterOptions = useMemo(() => {
    const yrs = new Set<string>();
    const sems = new Set<string>();
    const secs = new Set<string>();
    const odStats = new Set<string>();
    for (const s of subs) {
      if (s.students?.year_of_study) yrs.add(String(s.students.year_of_study));
      if (s.students?.semesters?.label) sems.add(s.students.semesters.label);
      if (s.students?.section) secs.add(s.students.section);
      if (s.od_records?.status) odStats.add(s.od_records.status);
    }
    return {
      years: [...yrs].sort(),
      semesters: [...sems].sort(),
      sections: [...secs].sort(),
      odStatuses: [...odStats].sort(),
    };
  }, [subs]);

  const filteredSubs = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const now = Date.now();
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

    return subs.filter((s) => {
      const st = normStatus(s.status);
      if (activeTab === 'pending' && !['awaiting_upload', 'pending_verification'].includes(st)) return false;
      if (activeTab === 'verified' && st !== 'verified') return false;
      if (activeTab === 'rejected' && !['rejected', 'resubmission_required'].includes(st)) return false;
      if (activeTab === 'penalties' && !(s.penalty_until && new Date(s.penalty_until).getTime() > now)) return false;
      if (activeTab === 'exemptions' && st !== 'exempted_by_admin') return false;

      if (filters.certStatus !== 'all' && st !== filters.certStatus) return false;
      if (filters.odStatus !== 'all' && (s.od_records?.status || '') !== filters.odStatus) return false;
      if (filters.yearOfStudy !== 'all' && String(s.students?.year_of_study || '') !== filters.yearOfStudy) return false;
      if (filters.semester !== 'all' && (s.students?.semesters?.label || '') !== filters.semester) return false;
      if (filters.section !== 'all' && (s.students?.section || '') !== filters.section) return false;
      if (filters.dateFrom && s.event_date < filters.dateFrom) return false;
      if (filters.dateTo && s.event_date > filters.dateTo) return false;

      const isRestr = restrictedStudentIds.has(s.student_id);
      if (filters.restrictionStatus === 'restricted' && !isRestr) return false;
      if (filters.restrictionStatus === 'eligible' && isRestr) return false;

      const hasPenalty = Boolean(s.penalty_until && new Date(s.penalty_until).getTime() > now);
      if (filters.penaltyStatus === 'active' && !hasPenalty) return false;
      if (filters.penaltyStatus === 'none' && hasPenalty) return false;

      if (filters.exemptionStatus === 'exempted' && st !== 'exempted_by_admin') return false;
      if (filters.exemptionStatus === 'not_exempted' && st === 'exempted_by_admin') return false;

      const isOverdue = st === 'awaiting_upload' && Boolean(s.due_date && s.due_date < todayIst);
      if (filters.overdueStatus === 'overdue' && !isOverdue) return false;
      if (filters.overdueStatus === 'on_time' && isOverdue) return false;

      if (!q) return true;
      return (
        (s.students?.full_name || '').toLowerCase().includes(q) ||
        (s.students?.register_no || '').toLowerCase().includes(q) ||
        (s.students?.roll_no || '').toLowerCase().includes(q) ||
        (s.od_pass_id || '').toLowerCase().includes(q) ||
        s.event_name.toLowerCase().includes(q)
      );
    });
  }, [subs, activeTab, filters, restrictedStudentIds]);

  const studentGroups = useMemo(() => {
    const map = new Map<string, { student: ComplianceCertRecord['students']; items: ComplianceCertRecord[] }>();
    for (const s of filteredSubs) {
      const existing = map.get(s.student_id);
      if (existing) existing.items.push(s);
      else map.set(s.student_id, { student: s.students, items: [s] });
    }
    return [...map.entries()];
  }, [filteredSubs]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-cert-control-submissions'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-cert-control-restrictions'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-cert-control-exemptions'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-cert-audit-history'] }),
      queryClient.invalidateQueries({ queryKey: ['student-od-eligibility'] }),
    ]);
  };

  async function handleSyncNow() {
    setSyncing(true);
    try {
      const { data, error } = await supabase.rpc('sync_completed_od_certificate_requirements', { p_student_id: null });
      if (error) throw error;
      toast.success(`Synced completed OD passes (${Number(data || 0)} new requirement(s) activated).`);
      await invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  }

  async function handlePreview(storagePath: string, name: string, mime: string) {
    const { data, error } = await supabase.storage.from('event-certificates').createSignedUrl(storagePath, 300);
    if (error || !data?.signedUrl) {
      toast.error('Unable to open certificate preview.');
      return;
    }
    setPreviewFile({ name, mime, url: data.signedUrl });
  }

  async function handleConfirmBulk(e: React.FormEvent) {
    e.preventDefault();
    if (!bulkModal || !bulkReason.trim() || selectedIds.length === 0) {
      toast.error('Select records and enter a mandatory administrative reason.');
      return;
    }
    setBulkSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('admin_manage_certificate_compliance', {
        p_payload: {
          action: bulkModal.action,
          submission_ids: selectedIds,
          reason: bulkReason.trim(),
          ends_at: bulkModal.action === 'bulk_adjust_expiry' && bulkEndsAt ? new Date(bulkEndsAt).toISOString() : null,
          notify_student: true,
        },
      });
      if (error) throw error;
      toast.success(`Bulk action applied to ${Number((data as { count?: number })?.count || selectedIds.length)} record(s).`);
      setBulkModal(null);
      setBulkReason('');
      setBulkEndsAt('');
      setSelectedIds([]);
      await invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Bulk action failed.'));
    } finally {
      setBulkSubmitting(false);
    }
  }

  async function handleExport(kind: 'csv' | 'excel' | 'pdf') {
    const rows = filteredSubs.map((s) => ({
      name: s.students?.full_name || '-',
      reg: s.students?.register_no || '-',
      sec: s.students?.section || '-',
      event: s.event_name,
      date: s.event_date,
      pass: s.od_pass_id || '-',
      certStatus: normStatus(s.status),
      odStatus: s.od_records?.status || '-',
      restricted: restrictedStudentIds.has(s.student_id) ? 'Restricted' : 'Eligible',
      penaltyUntil: s.penalty_until ? s.penalty_until.slice(0, 10) : '-',
      remarks: s.exemption_reason || s.rejection_reason || s.remarks || '-',
    }));
    if (kind === 'csv') {
      exportRecordsToCsv('admin_certificate_compliance', rows);
      return;
    }
    const opts = {
      reportTitle: `Admin Certificate Compliance (${activeTab})`,
      filename: kind === 'excel' ? 'admin_certificate_compliance.xlsx' : 'admin_certificate_compliance.pdf',
      context: {
        role: 'admin' as const,
        generatedBy: user?.full_name || 'Admin',
        department: 'Information Technology',
        reportingPeriod: 'Semester 6 (2026–2027)',
        totalRecords: rows.length,
        appliedFilters: `Tab=${activeTab}`,
      },
      columns: [
        { key: 'name', header: 'Student Name' },
        { key: 'reg', header: 'Register No', isTextId: true },
        { key: 'sec', header: 'Section' },
        { key: 'event', header: 'Event Name' },
        { key: 'date', header: 'Event Date' },
        { key: 'pass', header: 'OD Pass ID', isTextId: true },
        { key: 'certStatus', header: 'Certificate Status' },
        { key: 'odStatus', header: 'OD Status' },
        { key: 'restricted', header: 'Eligibility' },
        { key: 'penaltyUntil', header: 'Penalty Until' },
        { key: 'remarks', header: 'Reason / Remarks' },
      ],
      rows,
    };
    if (kind === 'excel') await exportUnifiedReportExcel(opts);
    else await exportUnifiedReportPdf(opts);
  }

  const tabs: Array<{ key: ConsoleTab; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'all', label: `All Records (${metrics.total})` },
    { key: 'pending', label: `Pending (${metrics.pending})` },
    { key: 'verified', label: `Verified (${metrics.verified})` },
    { key: 'rejected', label: `Rejected (${metrics.rejected})` },
    { key: 'restricted', label: `Restricted Students (${metrics.restrictedStudents})` },
    { key: 'penalties', label: `Active Penalties (${metrics.activePenalties})` },
    { key: 'exemptions', label: `Exemptions & Overrides (${metrics.exempted})` },
    { key: 'history', label: 'Restriction History' },
  ];

  return (
    <AppShell
      title="Certificate & OD Restriction Control Centre"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Certificate & OD Restrictions' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Certificate & OD Restriction Control Centre"
          description="Full administrative governance for post-OD certificates, verification overrides, 7-day penalties, exemptions, and student OD eligibility."
          roleLabel="Admin Compliance"
          icon={ShieldCheck}
          actions={
            <Button type="button" size="sm" variant="secondary" disabled={syncing} onClick={() => void handleSyncNow()}>
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              Sync Completed ODs
            </Button>
          }
        />

        {/* Clickable 8 Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { tab: 'pending' as ConsoleTab, label: 'Pending Certificates', value: metrics.pending, icon: FileCheck2 },
            { tab: 'verified' as ConsoleTab, label: 'Verified Certificates', value: metrics.verified, icon: CheckCircle2 },
            { tab: 'rejected' as ConsoleTab, label: 'Rejected / Resubmit', value: metrics.rejected, icon: XCircle },
            { tab: 'restricted' as ConsoleTab, label: 'Restricted Students', value: metrics.restrictedStudents, icon: ShieldAlert },
            { tab: 'penalties' as ConsoleTab, label: 'Active Penalties', value: metrics.activePenalties, icon: CalendarClock },
            { tab: 'exemptions' as ConsoleTab, label: 'Exemptions & Overrides', value: metrics.exempted, icon: ShieldOff },
            { tab: 'pending' as ConsoleTab, label: 'Overdue Uploads', value: metrics.overdue, icon: AlertTriangle },
            { tab: 'all' as ConsoleTab, label: 'Total Records', value: metrics.total, icon: Users },
          ].map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => setActiveTab(m.tab)}
              className={`text-left rounded-2xl border p-4 shadow-rec-card transition ${
                activeTab === m.tab
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-border-subtle bg-surface-white hover:border-primary/40'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-text-muted">
                <span>{m.label}</span>
                <m.icon className="h-4 w-4 text-primary-container" />
              </div>
              <div className="text-2xl font-extrabold text-primary-container mt-1">{m.value}</div>
            </button>
          ))}
        </div>

        {/* 9 Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                activeTab === t.key
                  ? 'bg-primary text-white shadow-sm'
                  : 'bg-surface-white border border-border-subtle text-text-secondary hover:bg-primary/5'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Search, Advanced Filters & Export Toolbar */}
        {activeTab !== 'history' && (
          <div className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search student name, register no, roll no, event name, or OD Pass ID..."
                  value={filters.search}
                  onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                  className="pl-9 w-full"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="lavender" className="h-9 px-3 text-xs font-bold">
                  {filteredSubs.length} matching
                </Badge>
                <Button type="button" size="sm" variant={groupByStudent ? 'default' : 'outline'} onClick={() => setGroupByStudent((v) => !v)}>
                  <Users className="h-4 w-4" />
                  {groupByStudent ? 'Grouped by Student' : 'Group by Student'}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setAdvancedOpen((v) => !v)}>
                  <SlidersHorizontal className="h-4 w-4" />
                  Filters
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setFilters(EMPTY_ADMIN_FILTERS)}>
                  <X className="h-4 w-4" />
                  Clear
                </Button>
              </div>
            </div>

            {advancedOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-3 border-t border-border-subtle">
                <div>
                  <Label className="text-[11px]">Certificate Status</Label>
                  <select value={filters.certStatus} onChange={(e) => setFilters((f) => ({ ...f, certStatus: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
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
                  <Label className="text-[11px]">Original OD Status</Label>
                  <select value={filters.odStatus} onChange={(e) => setFilters((f) => ({ ...f, odStatus: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All OD Statuses</option>
                    {filterOptions.odStatuses.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Restriction Status</Label>
                  <select value={filters.restrictionStatus} onChange={(e) => setFilters((f) => ({ ...f, restrictionStatus: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All Students</option>
                    <option value="restricted">Currently Restricted</option>
                    <option value="eligible">Currently Eligible</option>
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Penalty / Exemption</Label>
                  <select value={filters.penaltyStatus} onChange={(e) => setFilters((f) => ({ ...f, penaltyStatus: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All Penalty States</option>
                    <option value="active">Active 7-Day Penalty</option>
                    <option value="none">No Active Penalty</option>
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Year of Study</Label>
                  <select value={filters.yearOfStudy} onChange={(e) => setFilters((f) => ({ ...f, yearOfStudy: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All Years</option>
                    {filterOptions.years.map((y) => <option key={y} value={y}>Year {y}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Semester</Label>
                  <select value={filters.semester} onChange={(e) => setFilters((f) => ({ ...f, semester: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All Semesters</option>
                    {filterOptions.semesters.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Section</Label>
                  <select value={filters.section} onChange={(e) => setFilters((f) => ({ ...f, section: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All Sections</option>
                    {filterOptions.sections.map((s) => <option key={s} value={s}>Section {s}</option>)}
                  </select>
                </div>
                <div>
                  <Label className="text-[11px]">Overdue Upload</Label>
                  <select value={filters.overdueStatus} onChange={(e) => setFilters((f) => ({ ...f, overdueStatus: e.target.value }))} className="h-9 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold">
                    <option value="all">All</option>
                    <option value="overdue">Overdue Only</option>
                    <option value="on_time">Not Overdue</option>
                  </select>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setSelectedIds(filteredSubs.map((s) => s.id))}>
                  Select All Filtered ({filteredSubs.length})
                </Button>
                {selectedIds.length > 0 && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                    Clear Selection ({selectedIds.length})
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('csv')}>
                  <Download className="h-3.5 w-3.5" /> CSV
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('excel')}>
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void handleExport('pdf')}>
                  <FileText className="h-3.5 w-3.5" /> PDF Report
                </Button>
              </div>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-primary/5 border border-primary/20 p-2.5">
                <span className="text-xs font-extrabold text-primary">{selectedIds.length} selected:</span>
                {[
                  { action: 'bulk_exempt', label: 'Grant Exemptions' },
                  { action: 'bulk_verify', label: 'Verify Certificates' },
                  { action: 'bulk_request_resubmission', label: 'Request Resubmission' },
                  { action: 'bulk_remove_restrictions', label: 'Remove Restrictions' },
                  { action: 'bulk_revoke_exemptions', label: 'Revoke Exemptions' },
                  { action: 'bulk_adjust_expiry', label: 'Adjust Expiry Dates' },
                  { action: 'bulk_restore_eligibility', label: 'Restore Eligibility' },
                ].map((b) => (
                  <Button
                    key={b.action}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => {
                      setBulkReason('');
                      setBulkEndsAt('');
                      setBulkModal({ open: true, action: b.action, title: `${b.label} (${selectedIds.length} records)` });
                    }}
                  >
                    {b.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab Content: Restricted Students / Active Restrictions */}
        {(activeTab === 'overview' || activeTab === 'restricted') && activeRestrictions.length > 0 && (
          <div className="rounded-2xl border border-red-200 bg-red-50/40 p-4 space-y-2">
            <h3 className="text-sm font-extrabold text-red-800 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" />
              Active OD Eligibility Restrictions ({activeRestrictions.length})
            </h3>
            <div className="space-y-2">
              {activeRestrictions.map((r) => (
                <div key={r.id} className="rounded-xl border border-red-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-text-primary">{r.students?.full_name}</span>{' '}
                    <span className="font-mono text-primary">({r.students?.register_no})</span>
                    {r.is_suspended && <Badge variant="pending" className="ml-2">Suspended</Badge>}
                    <p className="text-text-muted mt-0.5">{r.reason}</p>
                    {r.ends_at && (
                      <p className="text-red-700 font-semibold mt-0.5">
                        Ends: {new Date(r.ends_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setManageModal({ open: true, restriction: r, initialAction: 'edit_restriction' })}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Manage Restriction
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab Content: Student-Level Exemptions */}
        {(activeTab === 'overview' || activeTab === 'exemptions') && activeExemptions.length > 0 && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
            <h3 className="text-sm font-extrabold text-emerald-800 flex items-center gap-2">
              <ShieldOff className="h-4 w-4" />
              Active Student &amp; Category Exemptions ({activeExemptions.length})
            </h3>
            <div className="space-y-2">
              {activeExemptions.map((ex) => (
                <div key={ex.id} className="rounded-xl border border-emerald-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold">{ex.students?.full_name}</span>{' '}
                    <span className="font-mono text-primary">({ex.students?.register_no})</span>
                    <Badge variant="approved" className="ml-2">{ex.exemption_scope.replace(/_/g, ' ')}</Badge>
                    <p className="text-text-muted mt-0.5">{ex.reason}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setManageModal({ open: true, exemption: ex, initialAction: 'edit_exemption' })}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Manage Exemption
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab Content: Restriction & Audit History */}
        {activeTab === 'history' ? (
          <div className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2">
            <h3 className="text-sm font-extrabold text-primary flex items-center gap-2">
              <History className="h-4 w-4" />
              Administrative Compliance &amp; Policy Audit Trail
            </h3>
            {(auditHistoryQuery.data ?? []).length === 0 ? (
              <EmptyStateCard title="No Audit History Yet" description="All Admin exemptions, overrides, and policy edits appear here." />
            ) : (
              <div className="space-y-2 text-xs">
                {(auditHistoryQuery.data ?? []).map((a: Record<string, unknown>) => (
                  <div key={String(a.id)} className="rounded-xl border border-border-subtle p-3 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-bold text-text-primary">{String(a.human_message || a.action)}</span>
                      <span className="text-text-muted">{new Date(String(a.created_at)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>
                    </div>
                    <div className="text-text-muted">
                      Admin: <strong>{String(a.actor_name_snapshot || 'Admin')}</strong> • Reason: {String(a.reason || '-')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : subsQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : subsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(subsQuery.error)} onRetry={() => subsQuery.refetch()} />
        ) : filteredSubs.length === 0 ? (
          <EmptyStateCard title="No Compliance Records Found" description="Try adjusting your search or filter selections." />
        ) : groupByStudent ? (
          <div className="space-y-3">
            {studentGroups.map(([stuId, grp]) => (
              <div key={stuId} className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <div>
                    <span className="font-extrabold text-text-primary">{grp.student?.full_name}</span>{' '}
                    <span className="text-xs font-mono text-primary">({grp.student?.register_no})</span>
                    {grp.student?.section && <Badge variant="lavender" className="ml-2">Sec {grp.student.section}</Badge>}
                  </div>
                  <Badge variant={restrictedStudentIds.has(stuId) ? 'rejected' : 'approved'}>
                    {restrictedStudentIds.has(stuId) ? 'OD Restricted' : 'OD Eligible'} • {grp.items.length} OD(s)
                  </Badge>
                </div>
                <div className="space-y-2">
                  {grp.items.map((s) => (
                    <div key={s.id} className="rounded-xl border border-border-subtle p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold">{s.event_name} ({formatDateReadable(s.event_date)})</p>
                        <p className="text-text-muted">Pass: {s.od_pass_id || '-'} • Status: <strong>{normStatus(s.status).replace(/_/g, ' ')}</strong></p>
                      </div>
                      <Button size="sm" onClick={() => setManageModal({ open: true, submission: s })}>
                        <Edit3 className="h-3.5 w-3.5" />
                        Manage
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredSubs.map((s) => {
              const checked = selectedIds.includes(s.id);
              const st = normStatus(s.status);
              const otherIssues = subs.filter(
                (o) =>
                  o.student_id === s.student_id &&
                  o.id !== s.id &&
                  ['awaiting_upload', 'pending_verification', 'rejected', 'resubmission_required'].includes(normStatus(o.status)),
              ).length;
              return (
                <div key={s.id} className="rounded-2xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)))
                        }
                        className="mt-1 h-4 w-4 accent-primary"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-text-primary">{s.students?.full_name}</span>
                          <span className="text-xs font-mono text-primary-container">({s.students?.register_no})</span>
                          {s.students?.section && <Badge variant="lavender">Sec {s.students.section}</Badge>}
                        </div>
                        <p className="text-xs text-text-muted mt-0.5">
                          <strong>{s.event_name}</strong> • {formatDateReadable(s.event_date)} • Pass: <strong>{s.od_pass_id || '-'}</strong>
                        </p>
                        {(s.rejection_reason || s.exemption_reason || s.remarks) && (
                          <p className="text-xs text-text-secondary mt-1">
                            Note: {s.exemption_reason || s.rejection_reason || s.remarks}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          st === 'verified' || st === 'exempted_by_admin'
                            ? 'approved'
                            : st === 'rejected' || st === 'resubmission_required'
                              ? 'rejected'
                              : 'pending'
                        }
                      >
                        {st.replace(/_/g, ' ')}
                      </Badge>
                      {s.penalty_until && new Date(s.penalty_until).getTime() > Date.now() && (
                        <Badge variant="rejected">
                          Penalty until {new Date(s.penalty_until).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {(s.event_certificate_files ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {(s.event_certificate_files ?? []).map((f) => (
                        <Button
                          key={f.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handlePreview(f.storage_path, f.file_name, f.mime_type)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Slot {f.file_slot}: {f.file_name}
                        </Button>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border-subtle">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setManageModal({
                          open: true,
                          submission: s,
                          initialAction: st === 'exempted_by_admin' ? 'restore_exempted_submission' : 'exempt_submission',
                        })
                      }
                      data-other-issues={otherIssues}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Manage / Edit Compliance
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <ProofDocumentViewer
          open={Boolean(previewFile)}
          onOpenChange={(o) => !o && setPreviewFile(null)}
          fileName={previewFile?.name || 'Certificate'}
          mimeType={previewFile?.mime}
          url={previewFile?.url ?? null}
        />

        <AdminComplianceModal
          open={manageModal.open}
          onOpenChange={(o) => setManageModal((m) => ({ ...m, open: o }))}
          submission={manageModal.submission}
          restriction={manageModal.restriction}
          exemption={manageModal.exemption}
          categories={categoriesQuery.data ?? []}
          studentOtherIssuesCount={
            manageModal.submission
              ? subs.filter(
                  (o) =>
                    o.student_id === manageModal.submission!.student_id &&
                    o.id !== manageModal.submission!.id &&
                    ['awaiting_upload', 'pending_verification', 'rejected', 'resubmission_required'].includes(normStatus(o.status)),
                ).length
              : 0
          }
          initialAction={manageModal.initialAction}
          onSuccess={invalidateAll}
          onPreviewFile={handlePreview}
        />

        {/* Bulk Action Modal */}
        <Dialog open={Boolean(bulkModal?.open)} onOpenChange={(o) => !o && setBulkModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{bulkModal?.title}</DialogTitle>
              <DialogDescription>
                Applies atomically to all {selectedIds.length} selected record(s) with individual audit logs.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleConfirmBulk} className="space-y-3">
              {bulkModal?.action === 'bulk_adjust_expiry' && (
                <div>
                  <Label className="text-xs">New Expiry Date &amp; Time (IST)</Label>
                  <Input type="datetime-local" value={bulkEndsAt} onChange={(e) => setBulkEndsAt(e.target.value)} required />
                </div>
              )}
              <div>
                <Label className="text-xs">Mandatory Administrative Reason *</Label>
                <Input
                  placeholder="Enter reason for bulk action..."
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setBulkModal(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={bulkSubmitting}>
                  {bulkSubmitting ? 'Applying...' : 'Confirm Bulk Action'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  History,
  KeyRound,
  Loader2,
  Mail,
  MailCheck,
  MailWarning,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  User,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { CardSkeleton, ErrorStateCard, ResponsiveCardGrid, StatCard } from '@/components/shared/cards';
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
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  adminApproveReset,
  adminCancelReset,
  adminRejectReset,
  adminResendConfirmationEmail,
  adminResendResetEmail,
} from '@/services/passwordRecoveryService';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

interface ResetRequestRow {
  id: string;
  request_code: string;
  user_id: string;
  user_email: string;
  user_name: string;
  identifier_snapshot: string | null;
  department_name: string | null;
  year_of_study: number | null;
  section: string | null;
  roles_snapshot: string[];
  status: string;
  reset_method: string | null;
  validity_minutes: number;
  admin_remarks: string | null;
  processed_by_name: string | null;
  processed_at: string | null;
  token_expires_at: string | null;
  temp_password_expires_at: string | null;
  email_status: string;
  last_email_error: string | null;
  completed_at: string | null;
  created_at: string;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending_approval: { label: 'Pending Approval', cls: 'bg-[#FFF8E1] text-[#8A5A00] border-[#FFE082]' },
  approved: { label: 'Approved', cls: 'bg-[#E3F2FD] text-[#1565C0] border-[#BBDEFB]' },
  email_queued: { label: 'Email Queued', cls: 'bg-[#EDE7F6] text-[#4A0072] border-[#D1C4E9]' },
  email_sent: { label: 'Email Sent', cls: 'bg-[#E8F5E9] text-[#2E7D32] border-[#C8E6C9]' },
  awaiting_password_change: {
    label: 'Awaiting Password Change',
    cls: 'bg-[#EDE7F6] text-[#4A0072] border-[#D1C4E9]',
  },
  completed: { label: 'Completed', cls: 'bg-[#E8F5E9] text-[#1B5E20] border-[#A5D6A7]' },
  rejected: { label: 'Rejected', cls: 'bg-[#FFEBEE] text-[#C62828] border-[#FFCDD2]' },
  cancelled: { label: 'Cancelled', cls: 'bg-[#F5F5F5] text-[#616161] border-[#E0E0E0]' },
  expired: { label: 'Expired', cls: 'bg-[#FFF3E0] text-[#E65100] border-[#FFCC80]' },
  email_failed: { label: 'Email Failed', cls: 'bg-[#FFEBEE] text-[#B71C1C] border-[#EF9A9A]' },
};

const EMAIL_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  not_sent: { label: 'Not Sent', cls: 'bg-[#F5F5F5] text-[#616161]' },
  queued: { label: 'Queued', cls: 'bg-[#EDE7F6] text-[#4A0072]' },
  sending: { label: 'Sending', cls: 'bg-[#E3F2FD] text-[#1565C0]' },
  accepted_by_smtp: { label: 'Accepted by SMTP', cls: 'bg-[#E8F5E9] text-[#2E7D32]' },
  failed: { label: 'Failed', cls: 'bg-[#FFEBEE] text-[#C62828]' },
  retry_scheduled: { label: 'Retry Scheduled', cls: 'bg-[#FFF8E1] text-[#8A5A00]' },
  delivered: { label: 'Delivered', cls: 'bg-[#E8F5E9] text-[#1B5E20]' },
};

const ACTIVE_STATUSES = new Set([
  'pending_approval',
  'approved',
  'email_queued',
  'email_sent',
  'awaiting_password_change',
  'email_failed',
]);

export function PasswordResetRequestsPage() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const highlightedId = searchParams.get('request');

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [emailStatusFilter, setEmailStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [yearFilter, setYearFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Dialog states
  const [approveTarget, setApproveTarget] = useState<ResetRequestRow | null>(null);
  const [resetMethod, setResetMethod] = useState<'secure_link' | 'temporary_password'>('secure_link');
  const [validityMinutes, setValidityMinutes] = useState(60);
  const [approveRemarks, setApproveRemarks] = useState('');
  const [customTempPw, setCustomTempPw] = useState('');
  const [issuedTempCred, setIssuedTempCred] = useState<{
    userName: string;
    email: string;
    password: string;
    expiresAt: string;
  } | null>(null);

  const [rejectTarget, setRejectTarget] = useState<ResetRequestRow | null>(null);
  const [rejectRemarks, setRejectRemarks] = useState('');

  const [historyTarget, setHistoryTarget] = useState<ResetRequestRow | null>(null);
  const [profileTarget, setProfileTarget] = useState<ResetRequestRow | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const requestsQuery = useQuery({
    queryKey: ['admin-password-reset-requests'],
    enabled: isSupabaseConfigured,
    refetchInterval: 20_000,
    queryFn: async () => {
      try {
        await supabase.rpc('expire_stale_password_reset_requests');
      } catch {
        // Non-fatal
      }
      const { data, error } = await supabase
        .from('password_reset_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as ResetRequestRow[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ['pwd-reset-audit', historyTarget?.id],
    enabled: Boolean(historyTarget?.id),
    queryFn: async () => {
      const [auditRes, emailRes] = await Promise.all([
        supabase
          .from('password_reset_audit_logs')
          .select('*')
          .eq('request_id', historyTarget!.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('email_delivery_logs')
          .select('*')
          .eq('request_id', historyTarget!.id)
          .order('created_at', { ascending: false }),
      ]);
      return {
        audit: auditRes.data ?? [],
        emails: emailRes.data ?? [],
      };
    },
  });

  const requests = requestsQuery.data ?? [];

  const historyCountByUser = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of requests) {
      map.set(r.user_id, (map.get(r.user_id) ?? 0) + 1);
    }
    return map;
  }, [requests]);

  const metrics = useMemo(() => {
    return {
      total: requests.length,
      pending: requests.filter((r) => r.status === 'pending_approval').length,
      approved: requests.filter((r) =>
        ['approved', 'email_queued', 'email_sent', 'awaiting_password_change'].includes(r.status),
      ).length,
      emailSent: requests.filter((r) =>
        ['accepted_by_smtp', 'delivered'].includes(r.email_status),
      ).length,
      completed: requests.filter((r) => r.status === 'completed').length,
      rejected: requests.filter((r) => r.status === 'rejected').length,
      expired: requests.filter((r) => r.status === 'expired').length,
      emailFailed: requests.filter(
        (r) => r.status === 'email_failed' || r.email_status === 'failed',
      ).length,
    };
  }, [requests]);

  const filterOptions = useMemo(() => {
    const roles = new Set<string>();
    const depts = new Set<string>();
    const years = new Set<number>();
    const sections = new Set<string>();
    for (const r of requests) {
      r.roles_snapshot?.forEach((role) => roles.add(role));
      if (r.department_name) depts.add(r.department_name);
      if (r.year_of_study) years.add(r.year_of_study);
      if (r.section) sections.add(r.section);
    }
    return {
      roles: Array.from(roles).sort(),
      depts: Array.from(depts).sort(),
      years: Array.from(years).sort((a, b) => a - b),
      sections: Array.from(sections).sort(),
    };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = requests.filter((r) => {
      if (q) {
        const hay = [
          r.user_name,
          r.user_email,
          r.identifier_snapshot ?? '',
          r.request_code,
          r.department_name ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (emailStatusFilter !== 'all' && r.email_status !== emailStatusFilter) return false;
      if (roleFilter !== 'all' && !(r.roles_snapshot ?? []).includes(roleFilter)) return false;
      if (deptFilter !== 'all' && r.department_name !== deptFilter) return false;
      if (yearFilter !== 'all' && String(r.year_of_study ?? '') !== yearFilter) return false;
      if (sectionFilter !== 'all' && (r.section ?? '') !== sectionFilter) return false;
      if (dateFrom && r.created_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && r.created_at.slice(0, 10) > dateTo) return false;
      return true;
    });

    // Pending requests first, then newest first
    return [...list].sort((a, b) => {
      const aPending = a.status === 'pending_approval' ? 0 : 1;
      const bPending = b.status === 'pending_approval' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [
    requests,
    searchTerm,
    statusFilter,
    emailStatusFilter,
    roleFilter,
    deptFilter,
    yearFilter,
    sectionFilter,
    dateFrom,
    dateTo,
  ]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-password-reset-requests'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-pending-password-resets-count'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-dashboard-stats'] });
  };

  const handleApproveSubmit = async () => {
    if (!approveTarget) return;
    setActionBusyId(approveTarget.id);
    try {
      const res = await adminApproveReset({
        requestId: approveTarget.id,
        resetMethod,
        validityMinutes,
        adminRemarks: approveRemarks.trim() || undefined,
        customTempPassword:
          resetMethod === 'temporary_password' && customTempPw.trim()
            ? customTempPw.trim()
            : undefined,
      });

      if (resetMethod === 'temporary_password' && res.temporary_password) {
        setIssuedTempCred({
          userName: approveTarget.user_name,
          email: approveTarget.user_email,
          password: res.temporary_password,
          expiresAt: res.expires_at || '',
        });
        toast.success('Temporary password generated. Deliver it securely to the user.');
      } else if (res.email_sent) {
        toast.success('Request approved and official reset email sent from recpassproof@gmail.com.');
      } else {
        toast.warning(
          `Request approved, but email delivery failed: ${res.email_error || 'Check SMTP configuration.'}`,
        );
      }

      setApproveTarget(null);
      setApproveRemarks('');
      setCustomTempPw('');
      invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRejectSubmit = async () => {
    if (!rejectTarget) return;
    if (!rejectRemarks.trim()) {
      toast.error('Please enter mandatory rejection remarks.');
      return;
    }
    setActionBusyId(rejectTarget.id);
    try {
      await adminRejectReset(rejectTarget.id, rejectRemarks.trim());
      toast.success('Password reset request rejected and user notified.');
      setRejectTarget(null);
      setRejectRemarks('');
      invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleResendEmail = async (row: ResetRequestRow) => {
    setActionBusyId(row.id);
    try {
      await adminResendResetEmail(row.id);
      toast.success('Official password reset email sent from recpassproof@gmail.com.');
      invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleResendConfirmation = async (row: ResetRequestRow) => {
    setActionBusyId(row.id);
    try {
      await adminResendConfirmationEmail(row.id);
      toast.success('Password change confirmation email sent from recpassproof@gmail.com.');
      invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCancelRequest = async (row: ResetRequestRow) => {
    setActionBusyId(row.id);
    try {
      await adminCancelReset(row.id);
      toast.success('Active password reset request cancelled.');
      invalidateAll();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setEmailStatusFilter('all');
    setRoleFilter('all');
    setDeptFilter('all');
    setYearFilter('all');
    setSectionFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  return (
    <AppShell title="Password Reset Requests">
      <div className="space-y-6">
        <PageHeaderBanner
          roleLabel="Admin Security Control"
          title="Password Reset Requests"
          description="Review, approve, reject, and audit all institutional password recovery requests. Official emails are dispatched from recpassproof@gmail.com."
          icon={KeyRound}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void requestsQuery.refetch()}
              disabled={requestsQuery.isFetching}
            >
              <RefreshCw className={`h-4 w-4 ${requestsQuery.isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          }
        />

        {/* Summary Cards */}
        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Total Requests" value={metrics.total} icon={KeyRound} />
          <StatCard
            label="Pending Requests"
            value={metrics.pending}
            icon={Clock}
            accentTone={metrics.pending > 0 ? 'gold' : 'purple'}
          />
          <StatCard label="Approved / Active" value={metrics.approved} icon={ShieldCheck} />
          <StatCard label="Email Sent" value={metrics.emailSent} icon={MailCheck} accentTone="green" />
          <StatCard label="Completed Requests" value={metrics.completed} icon={CheckCircle2} accentTone="green" />
          <StatCard label="Rejected Requests" value={metrics.rejected} icon={XCircle} accentTone="red" />
          <StatCard label="Expired Requests" value={metrics.expired} icon={AlertTriangle} accentTone="gold" />
          <StatCard
            label="Email Delivery Failed"
            value={metrics.emailFailed}
            icon={MailWarning}
            accentTone={metrics.emailFailed > 0 ? 'red' : 'purple'}
          />
        </ResponsiveCardGrid>

        {/* Search & Advanced Filters */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by user name, email ID, register number, staff ID, or request ID..."
                className="pl-9"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-semibold text-primary bg-rec-lavender px-3 py-1.5 rounded-full">
                {filteredRequests.length} matching
              </span>
              <Button variant="outline" size="sm" onClick={clearFilters}>
                <RotateCcw className="h-3.5 w-3.5" />
                Clear All
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Request Status</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                {Object.entries(STATUS_BADGE).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Email Delivery Status</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={emailStatusFilter}
                onChange={(e) => setEmailStatusFilter(e.target.value)}
              >
                <option value="all">All Email Statuses</option>
                {Object.entries(EMAIL_STATUS_BADGE).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Role</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
              >
                <option value="all">All Roles</option>
                {filterOptions.roles.map((r) => (
                  <option key={r} value={r}>
                    {r.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Department</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
              >
                <option value="all">All Departments</option>
                {filterOptions.depts.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Year</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
              >
                <option value="all">All Years</option>
                {filterOptions.years.map((y) => (
                  <option key={y} value={String(y)}>
                    Year {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Section</Label>
              <select
                className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
              >
                <option value="all">All Sections</option>
                {filterOptions.sections.map((s) => (
                  <option key={s} value={s}>
                    Section {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">From Date</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">To Date</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>
          </div>
        </div>

        {/* Requests List */}
        {requestsQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : requestsQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(requestsQuery.error)}
            onRetry={() => void requestsQuery.refetch()}
          />
        ) : filteredRequests.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-10 text-center space-y-2">
            <KeyRound className="h-10 w-10 text-primary/40 mx-auto" />
            <p className="text-sm font-semibold text-primary">No Password Reset Requests Found</p>
            <p className="text-xs text-text-muted">
              Requests submitted via Forgot Password will appear here for Administrator review.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredRequests.map((req) => {
              const statusMeta = STATUS_BADGE[req.status] ?? {
                label: req.status,
                cls: 'bg-surface-container-low text-text-primary',
              };
              const emailMeta = EMAIL_STATUS_BADGE[req.email_status] ?? {
                label: req.email_status,
                cls: 'bg-surface-container-low text-text-primary',
              };
              const prevCount = Math.max(0, (historyCountByUser.get(req.user_id) ?? 1) - 1);
              const isBusy = actionBusyId === req.id;
              const isHighlighted = highlightedId === req.id;

              return (
                <div
                  key={req.id}
                  className={`rounded-xl border bg-surface-white p-4 sm:p-5 shadow-rec-card space-y-3 ${
                    isHighlighted
                      ? 'border-secondary ring-2 ring-secondary/40'
                      : req.status === 'pending_approval'
                        ? 'border-l-4 border-l-secondary border-border-subtle'
                        : 'border-border-subtle'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-primary bg-rec-lavender px-2 py-0.5 rounded">
                          {req.request_code}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusMeta.cls}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${emailMeta.cls}`}
                        >
                          Email: {emailMeta.label}
                        </span>
                      </div>

                      <h3 className="text-base font-bold text-text-primary">
                        {req.user_name}{' '}
                        {req.identifier_snapshot && (
                          <span className="text-xs font-mono font-semibold text-text-muted">
                            ({req.identifier_snapshot})
                          </span>
                        )}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3.5 w-3.5 text-primary" />
                          {req.user_email}
                        </span>
                        {req.department_name && <span>Dept: {req.department_name}</span>}
                        {req.year_of_study && (
                          <span>
                            Year {req.year_of_study}
                            {req.section ? ` • Sec ${req.section}` : ''}
                          </span>
                        )}
                        <span>Requested: {formatDateTimeIST(req.created_at)}</span>
                        <span>Previous resets: {prevCount}</span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(req.roles_snapshot ?? []).map((role) => (
                          <span
                            key={role}
                            className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-surface-container-low text-primary border border-border-subtle"
                          >
                            {role.replace(/_/g, ' ')}
                          </span>
                        ))}
                      </div>

                      {req.last_email_error && (
                        <div className="rounded-lg bg-[#FFEBEE] border border-[#FFCDD2] px-3 py-2 text-xs text-[#B71C1C]">
                          <strong>Email Error:</strong> {req.last_email_error}
                        </div>
                      )}
                      {req.admin_remarks && (
                        <div className="text-xs text-text-secondary">
                          <strong>Admin Remarks:</strong> {req.admin_remarks}
                          {req.processed_by_name ? ` (by ${req.processed_by_name})` : ''}
                        </div>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {req.status === 'pending_approval' && (
                        <>
                          <Button
                            size="sm"
                            disabled={isBusy}
                            onClick={() => {
                              setApproveTarget(req);
                              setResetMethod('secure_link');
                              setValidityMinutes(60);
                              setApproveRemarks('');
                              setCustomTempPw('');
                            }}
                          >
                            <ShieldCheck className="h-4 w-4" />
                            Approve & Reset Password
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectTarget(req);
                              setRejectRemarks('');
                            }}
                          >
                            <XCircle className="h-4 w-4" />
                            Reject Request
                          </Button>
                        </>
                      )}

                      {(req.status === 'email_failed' ||
                        (req.email_status === 'failed' &&
                          ['approved', 'awaiting_password_change', 'email_sent'].includes(req.status))) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={() => void handleResendEmail(req)}
                        >
                          <RefreshCw className={`h-4 w-4 ${isBusy ? 'animate-spin' : ''}`} />
                          Retry Failed Email
                        </Button>
                      )}

                      {['approved', 'awaiting_password_change', 'email_sent', 'expired'].includes(
                        req.status,
                      ) &&
                        req.email_status !== 'failed' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void handleResendEmail(req)}
                          >
                            <Send className="h-4 w-4" />
                            {req.email_status === 'not_sent' ? 'Send Reset Email' : 'Resend Reset Email'}
                          </Button>
                        )}

                      {req.status === 'completed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleResendConfirmation(req)}
                        >
                          <Send className="h-4 w-4" />
                          Resend Confirmation Email
                        </Button>
                      )}

                      {ACTIVE_STATUSES.has(req.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleCancelRequest(req)}
                        >
                          <Ban className="h-4 w-4" />
                          Cancel Request
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setProfileTarget(req)}
                      >
                        <User className="h-4 w-4" />
                        View Profile
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setHistoryTarget(req)}
                      >
                        <History className="h-4 w-4" />
                        History
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Approve & Reset Password Dialog */}
      <Dialog open={Boolean(approveTarget)} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Approve & Process Password Reset</DialogTitle>
            <DialogDescription>
              Verify user details and select a secure password reset method.
            </DialogDescription>
          </DialogHeader>

          {approveTarget && (
            <div className="space-y-4">
              <div className="rounded-lg bg-rec-lavender/60 border border-primary/15 p-3 text-xs space-y-1">
                <div className="font-bold text-primary text-sm">{approveTarget.user_name}</div>
                <div>Email: {approveTarget.user_email}</div>
                <div>
                  ID: {approveTarget.identifier_snapshot || '—'} • Dept:{' '}
                  {approveTarget.department_name || '—'}
                </div>
                <div>Roles: {(approveTarget.roles_snapshot ?? []).join(', ').toUpperCase()}</div>
              </div>

              <div className="space-y-2">
                <Label>Password Reset Method</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('secure_link');
                      setValidityMinutes(60);
                    }}
                    className={`rounded-lg border p-3 text-left text-xs space-y-1 ${
                      resetMethod === 'secure_link'
                        ? 'border-primary bg-rec-lavender/50 ring-1 ring-primary'
                        : 'border-border-subtle'
                    }`}
                  >
                    <div className="font-bold text-primary">Option A: Secure Reset Link</div>
                    <div className="text-text-muted">
                      Recommended. Sends single-use link via recpassproof@gmail.com.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('temporary_password');
                      setValidityMinutes(24 * 60);
                    }}
                    className={`rounded-lg border p-3 text-left text-xs space-y-1 ${
                      resetMethod === 'temporary_password'
                        ? 'border-primary bg-rec-lavender/50 ring-1 ring-primary'
                        : 'border-border-subtle'
                    }`}
                  >
                    <div className="font-bold text-primary">Option B: Temporary Password</div>
                    <div className="text-text-muted">
                      Generates unique one-time credential; forces change on next login.
                    </div>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Reset Validity Duration</Label>
                <select
                  className="w-full h-10 rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                  value={validityMinutes}
                  onChange={(e) => setValidityMinutes(Number(e.target.value))}
                >
                  {resetMethod === 'secure_link' ? (
                    <>
                      <option value={30}>30 Minutes</option>
                      <option value={60}>1 Hour (Recommended)</option>
                      <option value={120}>2 Hours</option>
                      <option value={360}>6 Hours</option>
                      <option value={1440}>24 Hours</option>
                    </>
                  ) : (
                    <>
                      <option value={240}>4 Hours</option>
                      <option value={720}>12 Hours</option>
                      <option value={1440}>24 Hours (Recommended)</option>
                      <option value={2880}>48 Hours</option>
                    </>
                  )}
                </select>
              </div>

              {resetMethod === 'temporary_password' && (
                <div className="space-y-1.5">
                  <Label>Custom Temporary Password (Optional)</Label>
                  <Input
                    placeholder="Leave blank to auto-generate secure REC-XXXX-XXXX credential"
                    value={customTempPw}
                    onChange={(e) => setCustomTempPw(e.target.value)}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label>Admin Remarks (Optional)</Label>
                <Input
                  placeholder="Optional verification notes..."
                  value={approveRemarks}
                  onChange={(e) => setApproveRemarks(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!approveTarget || actionBusyId === approveTarget?.id}
              onClick={() => void handleApproveSubmit()}
            >
              {actionBusyId === approveTarget?.id ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : (
                'Confirm & Process Reset'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* One-Time Temporary Credential Display */}
      <Dialog open={Boolean(issuedTempCred)} onOpenChange={(o) => !o && setIssuedTempCred(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>One-Time Temporary Credential Issued</DialogTitle>
            <DialogDescription>
              Copy and deliver this temporary password securely. It will not be shown again or
              stored in plaintext.
            </DialogDescription>
          </DialogHeader>
          {issuedTempCred && (
            <div className="space-y-3">
              <div className="rounded-lg bg-[#FFF8E1] border border-[#FFE082] p-3 text-xs text-[#795900] flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  The user will be forced to change this password on their next login before
                  accessing any dashboard.
                </span>
              </div>
              <div className="rounded-lg border border-border-subtle p-3 space-y-2 text-xs">
                <div>
                  <strong>User:</strong> {issuedTempCred.userName} ({issuedTempCred.email})
                </div>
                <div className="flex items-center justify-between gap-2 bg-surface-container-low p-2.5 rounded font-mono text-sm font-bold text-primary">
                  <span>{issuedTempCred.password}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(issuedTempCred.password);
                      toast.success('Temporary password copied.');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </Button>
                </div>
                {issuedTempCred.expiresAt && (
                  <div className="text-text-muted">
                    Expires: {formatDateTimeIST(issuedTempCred.expiresAt)}
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setIssuedTempCred(null)}>Done</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Password Reset Request</DialogTitle>
            <DialogDescription>
              Provide a clear reason. An official rejection notice will be sent from
              recpassproof@gmail.com.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-remarks">Rejection Reason (Mandatory)</Label>
            <Input
              id="reject-remarks"
              placeholder="e.g. Unverified request or contact IT department office"
              value={rejectRemarks}
              onChange={(e) => setRejectRemarks(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectRemarks.trim() || actionBusyId === rejectTarget?.id}
              onClick={() => void handleRejectSubmit()}
            >
              {actionBusyId === rejectTarget?.id ? 'Rejecting...' : 'Reject & Notify User'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* User Profile Snapshot Modal */}
      <Dialog open={Boolean(profileTarget)} onOpenChange={(o) => !o && setProfileTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>User Account Details</DialogTitle>
          </DialogHeader>
          {profileTarget && (
            <div className="space-y-2 text-xs">
              <div><strong>Name:</strong> {profileTarget.user_name}</div>
              <div><strong>Email:</strong> {profileTarget.user_email}</div>
              <div><strong>Register / Staff ID:</strong> {profileTarget.identifier_snapshot || '—'}</div>
              <div><strong>Department:</strong> {profileTarget.department_name || '—'}</div>
              <div><strong>Year / Section:</strong> {profileTarget.year_of_study ? `Year ${profileTarget.year_of_study} ${profileTarget.section || ''}` : '—'}</div>
              <div><strong>Assigned Roles:</strong> {(profileTarget.roles_snapshot ?? []).join(', ').toUpperCase()}</div>
              <div><strong>Total Requests Submitted:</strong> {historyCountByUser.get(profileTarget.user_id) ?? 1}</div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button asChild variant="outline">
              <a href={`/admin/users?search=${encodeURIComponent(profileTarget?.user_email || '')}`}>
                <Eye className="h-4 w-4" />
                Open in User Management
              </a>
            </Button>
            <Button onClick={() => setProfileTarget(null)}>Close</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Request Audit & Email History Modal */}
      <Dialog open={Boolean(historyTarget)} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Request Audit & Email History — {historyTarget?.request_code}</DialogTitle>
          </DialogHeader>
          {historyQuery.isLoading ? (
            <div className="py-6 text-center text-xs text-text-muted">Loading history...</div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <h4 className="font-bold text-primary">Lifecycle Audit Trail</h4>
                {(historyQuery.data?.audit ?? []).length === 0 ? (
                  <p className="text-text-muted">No audit events recorded.</p>
                ) : (
                  <div className="space-y-1.5">
                    {historyQuery.data!.audit.map((a: Record<string, unknown>) => (
                      <div
                        key={String(a.id)}
                        className="rounded-lg border border-border-subtle p-2.5 flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold uppercase text-primary">
                            {String(a.event_type)}
                          </span>{' '}
                          <span className="text-text-muted">by {String(a.actor_name || 'System')}</span>
                        </div>
                        <span className="text-text-muted">
                          {formatDateTimeIST(String(a.created_at))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-primary">Email Delivery Attempts</h4>
                {(historyQuery.data?.emails ?? []).length === 0 ? (
                  <p className="text-text-muted">No email transmissions recorded for this request.</p>
                ) : (
                  <div className="space-y-1.5">
                    {historyQuery.data!.emails.map((e: Record<string, unknown>) => (
                      <div
                        key={String(e.id)}
                        className="rounded-lg border border-border-subtle p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{String(e.subject)}</span>
                          <span className="font-bold uppercase text-[10px]">
                            {String(e.status)}
                          </span>
                        </div>
                        <div className="text-text-muted">
                          To: {String(e.recipient_email)} • {formatDateTimeIST(String(e.attempted_at))}
                        </div>
                        {Boolean(e.error_message) && (
                          <div className="text-[#B71C1C]">{String(e.error_message)}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

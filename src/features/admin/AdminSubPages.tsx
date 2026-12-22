import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import {
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  EventCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAuditLogs, fetchOdApplications } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST, getISTParts } from '@/lib/utils';
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';
import type { AuditLogEntry, OdStatus } from '@/types/domain';

interface EnrichedAuditEntry extends AuditLogEntry {
  actor_name_snapshot?: string | null;
  actor_identifier?: string | null;
  activity_category?: string | null;
  target_user_id?: string | null;
  target_name_snapshot?: string | null;
  human_message?: string | null;
  result?: string | null;
  parent_audit_id?: string | null;
  batch_id?: string | null;
}

const AUDIT_CATEGORIES = [
  'All Activities',
  'Authentication',
  'Role Switching',
  'OD Applications',
  'OD Approvals',
  'Rejections and Revocations',
  'Event Management',
  'Academic Management',
  'User Management',
  'Support Management',
  'Reports and Exports',
  'Security and Errors',
] as const;

export function AdminOdRecordsPage() {
  const [searchParams] = useSearchParams();
  const initialStatus = searchParams.get('status') as OdStatus | null;
  const [filters, setFilters] = useState<FilterState>({
    ...EMPTY_FILTERS,
    statuses: initialStatus ? [initialStatus] : [],
  });

  const odQuery = useQuery({
    queryKey: ['admin-od-records'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchOdApplications(),
  });

  const filtered = applyOdFilters(odQuery.data ?? [], filters);

  return (
    <AppShell
      title="All OD Records"
      hideAutoHeader
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'OD Records' }]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="IT Department OD Records Register"
          description="Monitor, filter, and audit all student and event OD applications across the Department of Information Technology."
          roleLabel="Admin OD Control"
          icon={ClipboardList}
          metrics={[{ label: 'Matching Records', value: filtered.length }]}
        />
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showStatus
          showAcademicFilters
        />
        {odQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : odQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No matching OD records"
            description="Adjust your filters to view OD applications."
          />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard key={od.id} od={od} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function AdminEventsPage() {
  const eventsQuery = useQuery({
    queryKey: ['admin-events'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <AppShell
      title="Institutional Event Records"
      hideAutoHeader
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Events' }]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Institutional Event Records"
          description="Overview of all department and institutional events, registration windows, and group OD submissions."
          roleLabel="Admin Event Oversight"
          icon={Sparkles}
          metrics={[{ label: 'Total Events', value: (eventsQuery.data ?? []).length }]}
        />
        {eventsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : eventsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(eventsQuery.error)} onRetry={() => eventsQuery.refetch()} />
        ) : (eventsQuery.data ?? []).length === 0 ? (
          <EmptyStateCard title="No events recorded" description="Events created by Event Heads will appear here." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {(eventsQuery.data ?? []).map((ev) => (
              <EventCard key={ev.id} event={ev} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

export function AuditLogsPage(_props: { basePath?: '/admin' | '/hod' }) {
  const { user } = useAuth();
  const [category, setCategory] = useState<(typeof AUDIT_CATEGORIES)[number]>('All Activities');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [page, setPage] = useState(1);
  const [selectedEntry, setSelectedEntry] = useState<EnrichedAuditEntry | null>(null);
  const pageSize = 25;

  const logsQuery = useQuery({
    queryKey: ['admin-audit-logs'],
    enabled: isSupabaseConfigured && user?.role === 'admin',
    queryFn: () => fetchAuditLogs(500) as Promise<EnrichedAuditEntry[]>,
  });

  const logs = logsQuery.data ?? [];
  const todayIso = getISTParts().dateStr;

  const stats = useMemo(() => {
    const todayCount = logs.filter((l) => l.created_at.slice(0, 10) === todayIso).length;
    const logins = logs.filter((l) => l.action === 'login').length;
    const approvals = logs.filter((l) => l.activity_category === 'OD Approvals').length;
    const revocations = logs.filter((l) => l.activity_category === 'Rejections and Revocations').length;
    return { todayCount, logins, approvals, revocations };
  }, [logs, todayIso]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (category !== 'All Activities' && l.activity_category !== category) return false;
      if (roleFilter !== 'all' && l.actor_role !== roleFilter) return false;
      const d = l.created_at.slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      if (!q) return true;
      return (
        (l.human_message ?? '').toLowerCase().includes(q) ||
        (l.actor_name_snapshot ?? '').toLowerCase().includes(q) ||
        (l.target_name_snapshot ?? '').toLowerCase().includes(q) ||
        (l.actor_identifier ?? '').toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        (l.entity_id ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, category, roleFilter, fromDate, toDate, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const exportRows = filtered.map((l, idx) => ({
    sno: idx + 1,
    timestamp: formatDateTimeIST(l.created_at),
    actor: l.actor_name_snapshot || 'System',
    role: l.actor_role.replace(/_/g, ' ').toUpperCase(),
    identifier: l.actor_identifier || '-',
    category: l.activity_category || 'General',
    description: l.human_message || l.action,
    target: l.target_name_snapshot || '-',
    result: (l.result || 'success').toUpperCase(),
  }));

  const exportCols = [
    { key: 'sno', header: 'S.No.' },
    { key: 'timestamp', header: 'Timestamp (IST)' },
    { key: 'actor', header: 'Actor Name' },
    { key: 'role', header: 'Active Role' },
    { key: 'identifier', header: 'ID / Reg No' },
    { key: 'category', header: 'Category' },
    { key: 'description', header: 'Activity Description' },
    { key: 'target', header: 'Affected User / Record' },
    { key: 'result', header: 'Result' },
  ];

  const logAuditExport = () => {
    void supabase.rpc('log_auth_or_workspace_event', {
      p_action: 'export_audit_logs',
      p_active_role: 'admin',
      p_details: { count: filtered.length, category, roleFilter },
    });
  };

  return (
    <AppShell
      title="System Activity & Audit Control Centre"
      hideAutoHeader
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Audit Logs' }]}
    >
      <div className="space-y-5">
        <PageHeaderBanner
          title="Centralized System Activity & Audit Control Centre"
          description="Immutable, human-readable activity trail across authentication, role switches, OD approvals, revocations, events, academic updates, and support."
          roleLabel="Admin-Only Audit Control"
          icon={Activity}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="bg-white/10 text-white border-[#E9B949]/50 hover:bg-white/20"
                onClick={() => {
                  logAuditExport();
                  void exportUnifiedReportPdf({
                    reportTitle: 'REC PassProof — Centralized System Audit Report',
                    filename: 'rec_audit_logs',
                    context: {
                      role: 'admin',
                      generatedBy: user?.full_name || 'Admin',
                      department: 'Information Technology',
                      reportingPeriod: fromDate && toDate ? `${fromDate} to ${toDate}` : 'All Recorded Dates',
                      appliedFilters: `Category: ${category}, Role: ${roleFilter}`,
                      totalRecords: exportRows.length,
                    },
                    columns: exportCols,
                    rows: exportRows,
                  });
                }}
              >
                <FileText className="h-3.5 w-3.5" />
                PDF
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="bg-white/10 text-white border-[#E9B949]/50 hover:bg-white/20"
                onClick={() => {
                  logAuditExport();
                  void exportUnifiedReportExcel({
                    reportTitle: 'REC PassProof — Centralized System Audit Report',
                    filename: 'rec_audit_logs',
                    context: {
                      role: 'admin',
                      generatedBy: user?.full_name || 'Admin',
                      department: 'Information Technology',
                      reportingPeriod: fromDate && toDate ? `${fromDate} to ${toDate}` : 'All Recorded Dates',
                      appliedFilters: `Category: ${category}, Role: ${roleFilter}`,
                      totalRecords: exportRows.length,
                    },
                    columns: exportCols,
                    rows: exportRows,
                  });
                }}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="bg-white/10 text-white border-[#E9B949]/50 hover:bg-white/20"
                onClick={() => {
                  logAuditExport();
                  exportRecordsToCsv('rec_audit_logs', exportRows);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </Button>
            </div>
          }
        />

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard label="Today's Activities" value={stats.todayCount} icon={Activity} />
          <StatCard label="Recorded Logins" value={stats.logins} icon={UserCheck} />
          <StatCard label="OD Approvals" value={stats.approvals} icon={CheckCircle2} />
          <StatCard label="Rejections & Revocations" value={stats.revocations} icon={ShieldAlert} />
        </div>

        <div className="rounded-2xl border border-border/70 bg-white p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {AUDIT_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(cat);
                  setPage(1);
                }}
                className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                  category === cat
                    ? 'bg-primary text-white'
                    : 'bg-surface-subtle text-text-muted hover:bg-primary-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search actor, affected student, ID, action..."
              className="lg:col-span-2"
            />
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="student">Student</option>
              <option value="faculty">Faculty</option>
              <option value="class_incharge">Class Incharge</option>
              <option value="mentor">Mentor</option>
              <option value="ahod">AHOD</option>
              <option value="hod">HOD</option>
              <option value="event_head">Event Head</option>
            </select>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
            <Input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
            <span className="font-semibold text-text-muted">
              Showing {paged.length} of {filtered.length} matching records
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setCategory('All Activities');
                  setSearch('');
                  setRoleFilter('all');
                  setFromDate('');
                  setToDate('');
                  setPage(1);
                }}
              >
                Reset Filters
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === 'table' ? 'default' : 'outline'}
                onClick={() => setViewMode('table')}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === 'cards' ? 'default' : 'outline'}
                onClick={() => setViewMode('cards')}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Cards
              </Button>
            </div>
          </div>
        </div>

        {logsQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : logsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(logsQuery.error)} onRetry={() => logsQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No matching audit entries"
            description="Adjust the category or search filters to view recorded activities."
          />
        ) : viewMode === 'table' ? (
          <div className="rounded-2xl border border-border/70 bg-white overflow-x-auto shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-subtle text-text-muted uppercase text-[11px] font-bold">
                <tr>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Role</th>
                  <th className="px-3 py-2.5">Activity Description</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Time (IST)</th>
                  <th className="px-3 py-2.5">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {paged.map((entry) => (
                  <tr
                    key={entry.id}
                    onClick={() => setSelectedEntry(entry)}
                    className="hover:bg-primary-50/40 cursor-pointer transition"
                  >
                    <td className="px-3 py-2.5 font-semibold text-text-primary">
                      {entry.actor_name_snapshot || 'System'}
                      {entry.actor_identifier && (
                        <span className="block text-[10px] font-mono text-text-muted">
                          {entry.actor_identifier}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant="lavender">
                        {entry.actor_role.replace(/_/g, ' ').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 max-w-md">{entry.human_message || entry.action}</td>
                    <td className="px-3 py-2.5 text-text-muted">
                      {entry.activity_category || 'General'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {formatDateTimeIST(entry.created_at)}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                        {(entry.result || 'success').toUpperCase()}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ResponsiveCardGrid variant="detail">
            {paged.map((entry) => (
              <div
                key={entry.id}
                onClick={() => setSelectedEntry(entry)}
                className="rounded-2xl border border-border/70 bg-white p-4 shadow-sm space-y-2 cursor-pointer hover:border-primary/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-text-primary">
                    {entry.actor_name_snapshot || 'System'}
                  </span>
                  <Badge variant="lavender">
                    {entry.actor_role.replace(/_/g, ' ').toUpperCase()}
                  </Badge>
                </div>
                <p className="text-xs text-text-primary">{entry.human_message || entry.action}</p>
                <div className="flex items-center justify-between text-[11px] text-text-muted pt-1 border-t border-border/40">
                  <span>{entry.activity_category || 'General'}</span>
                  <span>{formatDateTimeIST(entry.created_at)}</span>
                </div>
              </div>
            ))}
          </ResponsiveCardGrid>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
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
        )}
      </div>

      <Dialog open={Boolean(selectedEntry)} onOpenChange={(o) => !o && setSelectedEntry(null)}>
        <DialogContent className="max-w-xl max-h-[85dvh] overflow-y-auto">
          {selectedEntry && (
            <>
              <DialogHeader>
                <DialogTitle>Audit Record Details</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-surface-subtle p-3 grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-text-muted block">Actor Name</span>
                    <span className="font-bold">{selectedEntry.actor_name_snapshot || 'System'}</span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Active Role</span>
                    <span className="font-bold">{selectedEntry.actor_role.toUpperCase()}</span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Identifier</span>
                    <span className="font-mono">{selectedEntry.actor_identifier || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Timestamp (IST)</span>
                    <span className="font-bold">{formatDateTimeIST(selectedEntry.created_at)}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-border p-3 space-y-1">
                  <span className="text-text-muted block">Description</span>
                  <p className="font-semibold text-sm">{selectedEntry.human_message || selectedEntry.action}</p>
                  {selectedEntry.reason && (
                    <p className="text-text-muted pt-1">Reason: {selectedEntry.reason}</p>
                  )}
                </div>
                {(selectedEntry.before_state || selectedEntry.after_state) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-xl border border-border p-2.5 bg-slate-50">
                      <span className="font-bold block mb-1">Previous State</span>
                      <pre className="text-[10px] overflow-x-auto">
                        {JSON.stringify(selectedEntry.before_state ?? {}, null, 2)}
                      </pre>
                    </div>
                    <div className="rounded-xl border border-border p-2.5 bg-slate-50">
                      <span className="font-bold block mb-1">Updated State</span>
                      <pre className="text-[10px] overflow-x-auto">
                        {JSON.stringify(selectedEntry.after_state ?? {}, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export { SystemSettingsPage } from './SystemSettingsPage';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { AppShell } from '@/layouts/AppShell';
import {
  AuditActivityCard,
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  EventCard,
  ODApplicationCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { fetchAuditLogs, fetchOdApplications } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { OdStatus } from '@/types/domain';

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

  const filtered = (odQuery.data ?? []).filter((r) => {
    if (filters.department && r.department_name !== filters.department) return false;
    if (filters.odType && r.od_type !== filters.odType) return false;
    if (filters.statuses.length > 0 && !filters.statuses.includes(r.status)) return false;
    if (filters.fromDate && r.end_date < filters.fromDate) return false;
    if (filters.toDate && r.start_date > filters.toDate) return false;
    const q = filters.search.trim().toLowerCase();
    if (
      q &&
      !`${r.student_name} ${r.roll_no} ${r.event_or_activity_name} ${r.reason}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });

  return (
    <AppShell
      title="All OD Records"
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'OD Records' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
        />
        {odQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : odQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odQuery.error)} onRetry={() => odQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No matching OD records"
            description="Adjust your filters to view OD applications across departments."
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
      breadcrumbs={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Events' }]}
    >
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
    </AppShell>
  );
}

export function AuditLogsPage({ basePath = '/admin' }: { basePath?: '/admin' | '/hod' }) {
  const logsQuery = useQuery({
    queryKey: ['audit-logs'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchAuditLogs(100),
  });

  return (
    <AppShell
      title="Audit Logs"
      breadcrumbs={[
        { label: basePath === '/hod' ? 'HOD' : 'Admin', to: `${basePath}/dashboard` },
        { label: 'Audit Logs' },
      ]}
    >
      {logsQuery.isLoading ? (
        <CardSkeleton count={6} />
      ) : logsQuery.isError ? (
        <ErrorStateCard message={extractErrorMessage(logsQuery.error)} onRetry={() => logsQuery.refetch()} />
      ) : (logsQuery.data ?? []).length === 0 ? (
        <EmptyStateCard title="No audit entries yet" description="Critical system and approval events are recorded automatically." />
      ) : (
        <ResponsiveCardGrid variant="detail">
          {(logsQuery.data ?? []).map((entry) => (
            <AuditActivityCard key={entry.id} entry={entry} />
          ))}
        </ResponsiveCardGrid>
      )}
    </AppShell>
  );
}

export { SystemSettingsPage } from './SystemSettingsPage';

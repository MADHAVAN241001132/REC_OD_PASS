import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Layers,
  Pencil,
  ShieldAlert,
  User,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  ApprovalRequestCard,
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  FeatureCard,
  ODApplicationCard,
  ResponsiveCardGrid,
  StatCard,
} from '@/components/shared/cards';
import {
  fetchMentorAssignments,
  fetchMentorGroups,
  fetchOdApplications,
} from '@/services/passproofService';
import {
  AdvancedFilters,
  applyOdFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { EditStudentModal, type EditableStudentRecord } from '@/components/shared/EditStudentModal';
import { BulkApprovalBar } from '@/components/shared/BulkApprovalBar';
import { ProofDocumentViewer } from '@/components/shared/ProofDocumentViewer';
import { RevokeOdDialog } from '@/components/shared/RevokeOdDialog';
import { useProofReviewAndBulk } from '@/hooks/useProofReviewAndBulk';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

function useMentorRealtimeSync(userId?: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId || !isSupabaseConfigured) return;

    const channel = supabase
      .channel(`mentor-sync-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mentor_assignments' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['my-mentee-assignments'] });
          void queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
          void queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
          void queryClient.invalidateQueries({ queryKey: ['mentor-history-ods'] });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mentor_groups' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['my-mentor-groups'] });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'od_records' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
          void queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
          void queryClient.invalidateQueries({ queryKey: ['mentor-history-ods'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient, userId]);
}

function useMyMenteeIds(userId?: string) {
  useMentorRealtimeSync(userId);
  return useQuery({
    queryKey: ['my-mentee-assignments', userId],
    enabled: Boolean(userId && isSupabaseConfigured),
    queryFn: async () => {
      const all = await fetchMentorAssignments();
      return all.filter((m) => m.mentor_user_id === userId);
    },
  });
}

function useMyMentorGroups(userId?: string) {
  return useQuery({
    queryKey: ['my-mentor-groups', userId],
    enabled: Boolean(userId && isSupabaseConfigured),
    queryFn: async () => {
      const all = await fetchMentorGroups();
      return all.filter((g) => g.mentor_user_id === userId);
    },
  });
}

export function MentorDashboard() {
  const { user } = useAuth();
  const menteesQuery = useMyMenteeIds(user?.id);
  const groupsQuery = useMyMentorGroups(user?.id);
  const mentees = menteesQuery.data ?? [];
  const groups = groupsQuery.data ?? [];
  const menteeIds = new Set(mentees.map((m) => m.student_id));

  const odsQuery = useQuery({
    queryKey: ['mentor-ods', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const menteeOds = (odsQuery.data ?? []).filter((o) => menteeIds.has(o.student_id));
  const pending = menteeOds.filter((o) => o.status === 'pending_mentor');
  const approvedByMe = menteeOds.filter((o) => o.mentor_id === user?.id && o.mentor_approved_at);
  const rejectedByMe = menteeOds.filter((o) => o.status === 'rejected' && o.rejected_role === 'mentor');

  return (
    <AppShell title="Mentor Dashboard">
      <div className="space-y-6">
        {(menteesQuery.isError || groupsQuery.isError) && (
          <ErrorStateCard
            message={extractErrorMessage(menteesQuery.error || groupsQuery.error)}
            onRetry={() => {
              void menteesQuery.refetch();
              void groupsQuery.refetch();
            }}
          />
        )}

        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Assigned Mentees" value={menteeIds.size} icon={UserCheck} />
          <StatCard label="Active Mentor Groups" value={groups.length} icon={Layers} />
          <StatCard label="Pending Mentor Review" value={pending.length} icon={CheckSquare} accentTone="gold" />
          <StatCard
            label="Approved / Rejected"
            value={`${approvedByMe.length} / ${rejectedByMe.length}`}
            icon={CheckCircle2}
            accentTone="green"
          />
        </ResponsiveCardGrid>

        {/* Quick Preview of Assigned Mentees */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
              My Assigned Mentees ({mentees.length})
            </h2>
            <Link to="/mentor/mentees" className="text-xs font-bold text-primary-container hover:underline">
              View All Mentees →
            </Link>
          </div>
          {menteesQuery.isLoading ? (
            <CardSkeleton count={3} />
          ) : mentees.length === 0 ? (
            <EmptyStateCard
              title="No mentees assigned yet"
              description="Students assigned to you by the Administrator will appear here automatically."
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {mentees.slice(0, 6).map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-text-primary">{m.student_name}</h3>
                    {m.group_name && (
                      <span className="rounded-full bg-[#F3E8FA] px-2 py-0.5 text-[10px] font-bold text-[#681B91]">
                        {m.group_name}
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-xs text-primary-container">{m.roll_no}</p>
                  <p className="text-xs text-text-muted">
                    {m.department_name || 'Department'} {m.class_name ? `• ${m.class_name}` : ''}
                  </p>
                </div>
              ))}
            </ResponsiveCardGrid>
          )}
        </section>

        <ResponsiveCardGrid variant="feature">
          <FeatureCard
            title="Pending Mentor ODs (Level 2)"
            description="Review Advance OD applications cleared by Class Incharge for your mentees."
            icon={CheckSquare}
            to="/mentor/pending"
            count={pending.length}
            pendingCount={pending.length}
            primaryEmphasis
          />
          <FeatureCard
            title="My Mentees"
            description="View all students assigned to your mentorship groups."
            icon={UserCheck}
            to="/mentor/mentees"
            count={menteeIds.size}
            countLabel="mentees"
          />
          <FeatureCard
            title="Mentee OD History"
            description="Inspect all past, approved, and rejected OD applications of your mentees."
            icon={ClipboardList}
            to="/mentor/history"
            count={menteeOds.length}
            countLabel="records"
          />
          <FeatureCard title="Notifications" description="Updates and alerts." icon={Bell} to="/notifications" />
          <FeatureCard title="Profile" description="View your staff profile." icon={User} to="/profile" />
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

export function MentorPendingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const menteesQuery = useMyMenteeIds(user?.id);
  const menteeIds = useMemo(
    () => new Set((menteesQuery.data ?? []).map((m) => m.student_id)),
    [menteesQuery.data],
  );
  const deptName = menteesQuery.data?.[0]?.department_name;

  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [rejectTarget, setRejectTarget] = useState<OdApplication | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const odsQuery = useQuery({
    queryKey: ['mentor-pending-ods', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ statuses: ['pending_mentor'] }),
  });

  const pendingList = useMemo(
    () => (odsQuery.data ?? []).filter((o) => menteeIds.has(o.student_id)),
    [odsQuery.data, menteeIds],
  );
  const prb = useProofReviewAndBulk(user?.id, 'mentor');
  const reviewedMap = useMemo(
    () => Object.fromEntries(pendingList.map((o) => [o.id, prb.isProofViewed(o)])),
    [pendingList, prb],
  );
  const filteredList = useMemo(
    () => applyOdFilters(pendingList, filters, reviewedMap),
    [pendingList, filters, reviewedMap],
  );
  const selectedList = filteredList.filter((o) => prb.selectedIds[o.id]);

  const handleViewProof = (od: OdApplication) => {
    void prb.openProofViewer(od);
  };

  const handleApprove = async (od: OdApplication) => {
    setBusyId(od.id);
    try {
      const { error } = await supabase.rpc('mentor_decide_od', {
        p_od_record_id: od.id,
        p_decision: 'approve',
        p_remarks: 'Accepted & Forwarded to AHOD',
      });
      if (error) throw error;
      toast.success('Accepted & Forwarded to AHOD.');
      await queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
      await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget || rejectReason.trim().length < 3) {
      toast.error('Enter a rejection reason.');
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      const { error } = await supabase.rpc('mentor_decide_od', {
        p_od_record_id: rejectTarget.id,
        p_decision: 'reject',
        p_remarks: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success('Advance OD rejected.');
      setRejectTarget(null);
      setRejectReason('');
      await queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
      await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell
      title="Mentor — Pending Advance ODs"
      breadcrumbs={[{ label: 'Mentor', to: '/mentor/dashboard' }, { label: 'Pending ODs' }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filteredList.length}
          showDepartment={false}
          lockedDepartmentName={deptName}
          showProofStatus
          showAcademicFilters
          placeholder="Search mentee, roll no, event, or purpose..."
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : odsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(odsQuery.error)} onRetry={() => odsQuery.refetch()} />
        ) : filteredList.length === 0 ? (
          <EmptyStateCard
            title="No pending Mentor ODs"
            description="No Advance OD applications from your mentees match the current filters."
          />
        ) : (
          <>
            <BulkApprovalBar
              selectedCount={selectedList.length}
              filteredCount={filteredList.length}
              eligibleSelectedCount={selectedList.filter((o) => prb.isProofViewed(o)).length}
              eligibleFilteredCount={filteredList.filter((o) => prb.isProofViewed(o)).length}
              allPageSelected={filteredList.length > 0 && filteredList.every((o) => prb.selectedIds[o.id])}
              onSelectAllPage={(c) => prb.selectAllPage(filteredList, c)}
              onSelectAllFiltered={() => prb.selectAllFiltered(filteredList)}
              onClearSelection={prb.clearSelection}
              candidates={filteredList}
              isProofViewed={prb.isProofViewed}
              busy={prb.bulkBusy}
              actionLabel="Accept & Forward to AHOD"
              onApproveSelected={async () => {
                const res = await prb.runBulkApprove(selectedList);
                await queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
                return res;
              }}
              onApproveAllFiltered={async () => {
                const res = await prb.runBulkApprove(filteredList);
                await queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
                return res;
              }}
              onIntelligentApprove={async (ids, opts) => {
                const res = await prb.runIntelligentBulkApprove(ids, opts);
                await queryClient.invalidateQueries({ queryKey: ['mentor-pending-ods'] });
                await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
                return res;
              }}
            />
            <ResponsiveCardGrid variant="detail">
              {filteredList.map((od) => (
                <ApprovalRequestCard
                  key={od.id}
                  od={od}
                  mode="mentor"
                  proofViewed={prb.isProofViewed(od)}
                  selectable
                  selected={Boolean(prb.selectedIds[od.id])}
                  onSelectChange={(c) => prb.toggleSelect(od.id, c)}
                  busy={busyId === od.id || prb.bulkBusy}
                  onViewProof={() => handleViewProof(od)}
                  onApprove={() => handleApprove(od)}
                  onReject={() => setRejectTarget(od)}
                />
              ))}
            </ResponsiveCardGrid>
          </>
        )}

        <ProofDocumentViewer
          open={prb.viewerState.open}
          onOpenChange={prb.setViewerOpen}
          fileName={prb.viewerState.fileName}
          mimeType={prb.viewerState.mimeType}
          url={prb.viewerState.url}
          onViewed={() => void prb.handleViewerViewed()}
        />

        <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reject Advance OD</DialogTitle>
              <DialogDescription>
                Provide a reason for rejecting {rejectTarget?.student_name}&apos;s application.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="mentor-reject-reason">Rejection Reason</Label>
              <textarea
                id="mentor-reject-reason"
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-surface-container-low p-3 text-sm"
                placeholder="Reason for rejection..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleReject} disabled={busyId !== null}>
                Confirm Rejection
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

export function MentorMenteesPage() {
  const { user } = useAuth();
  const menteesQuery = useMyMenteeIds(user?.id);
  const groupsQuery = useMyMentorGroups(user?.id);
  const [menteeSearch, setMenteeSearch] = useState<FilterState>(EMPTY_FILTERS);
  const [editTarget, setEditTarget] = useState<EditableStudentRecord | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);

  const filteredMentees = useMemo(() => {
    const q = menteeSearch.search.trim().toLowerCase();
    const list = (menteesQuery.data ?? []).filter((m) => {
      if (!q) return true;
      return (
        (m.student_name ?? '').toLowerCase().includes(q) ||
        (m.roll_no ?? '').toLowerCase().includes(q) ||
        (m.group_name ?? '').toLowerCase().includes(q) ||
        (m.class_name ?? '').toLowerCase().includes(q)
      );
    });
    if (menteeSearch.sortBy === 'student_az') {
      return [...list].sort((a, b) => (a.student_name ?? '').localeCompare(b.student_name ?? ''));
    }
    return list;
  }, [menteesQuery.data, menteeSearch]);

  const handleOpenEditMentee = async (studentId: string) => {
    setLoadingEditId(studentId);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('*')
        .eq('id', studentId)
        .single();
      if (error) throw error;
      setEditTarget(data as EditableStudentRecord);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setLoadingEditId(null);
    }
  };

  return (
    <AppShell
      title="My Mentees & Mentor Groups"
      breadcrumbs={[{ label: 'Mentor', to: '/mentor/dashboard' }, { label: 'My Mentees' }]}
    >
      <div className="space-y-6">
        {(groupsQuery.data ?? []).length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
              Active Mentor Groups ({groupsQuery.data?.length ?? 0})
            </h2>
            <ResponsiveCardGrid variant="detail">
              {(groupsQuery.data ?? []).map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-border-subtle bg-surface-white p-4 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-text-primary">{g.group_name}</span>
                    {g.academic_year_label && (
                      <span className="rounded-full bg-[#F3E8FA] px-2 py-0.5 text-[10px] font-bold text-[#681B91]">
                        {g.academic_year_label}
                      </span>
                    )}
                  </div>
                  <p className="text-text-muted">{g.department_name}</p>
                </div>
              ))}
            </ResponsiveCardGrid>
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-primary">
            Assigned Mentees ({filteredMentees.length})
          </h2>
          <AdvancedFilters
            value={menteeSearch}
            onChange={setMenteeSearch}
            matchingCount={filteredMentees.length}
            showDepartment={false}
            showStatus={false}
            showAcademicFilters={false}
            showOdFields={false}
            placeholder="Search mentees by name, register no, group, or class..."
          />
          {menteesQuery.isLoading ? (
            <CardSkeleton count={6} />
          ) : menteesQuery.isError ? (
            <ErrorStateCard message={extractErrorMessage(menteesQuery.error)} onRetry={() => menteesQuery.refetch()} />
          ) : filteredMentees.length === 0 ? (
            <EmptyStateCard
              title="No mentees found"
              description="No assigned mentees match your search criteria."
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {filteredMentees.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-text-primary">{m.student_name}</h3>
                      <p className="font-mono text-xs text-primary-container">{m.roll_no}</p>
                    </div>
                    {m.group_name && (
                      <span className="rounded-full bg-[#F3E8FA] px-2 py-0.5 text-[10px] font-bold text-[#681B91]">
                        {m.group_name}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-text-muted space-y-0.5">
                    <p>{m.department_name || 'Department'}</p>
                    <p>{m.class_name || 'Assigned Class'}</p>
                    {m.academic_year_label && <p>Academic Year: {m.academic_year_label}</p>}
                  </div>
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                    <Link
                      to={`/mentor/mentees/${m.student_id}`}
                      className="text-xs font-bold text-primary-container hover:underline"
                    >
                      View Mentee OD History →
                    </Link>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={loadingEditId === m.student_id}
                      onClick={() => void handleOpenEditMentee(m.student_id)}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <Pencil className="h-3 w-3" />
                      {loadingEditId === m.student_id ? 'Loading...' : 'Edit Details'}
                    </Button>
                  </div>
                </div>
              ))}
            </ResponsiveCardGrid>
          )}
          <EditStudentModal
            student={editTarget}
            roleScope="mentor"
            open={Boolean(editTarget)}
            onOpenChange={(o) => !o && setEditTarget(null)}
            onSaved={() => void menteesQuery.refetch()}
          />
        </section>
      </div>
    </AppShell>
  );
}

export function MentorIndividualHistoryPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const menteesQuery = useMyMenteeIds(user?.id);
  const mentee = (menteesQuery.data ?? []).find((m) => m.student_id === studentId);
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['mentor-individual-history', studentId],
    enabled: Boolean(user?.id && studentId && isSupabaseConfigured),
    queryFn: () => fetchOdApplications({ studentId }),
  });

  const studentOds = useMemo(() => odsQuery.data ?? [], [odsQuery.data]);
  const filtered = useMemo(() => applyOdFilters(studentOds, filters), [studentOds, filters]);

  return (
    <AppShell
      title={mentee ? `${mentee.student_name} — OD History` : 'Mentee OD History'}
      breadcrumbs={[
        { label: 'Mentor', to: '/mentor/dashboard' },
        { label: 'My Mentees', to: '/mentor/mentees' },
        { label: mentee?.student_name ?? 'Student History' },
      ]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card">
          <div>
            <h2 className="text-base font-extrabold text-text-primary">
              {mentee?.student_name ?? 'Mentee'} ({mentee?.roll_no ?? '—'})
            </h2>
            <p className="text-xs text-text-muted">
              {mentee?.department_name || 'Department'} • {mentee?.class_name || 'Class'}
              {mentee?.group_name ? ` • Group: ${mentee.group_name}` : ''}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/mentor/mentees')}>
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back to My Mentees
          </Button>
        </div>

        <ResponsiveCardGrid variant="metrics">
          <StatCard label="Total ODs" value={studentOds.length} icon={ClipboardList} />
          <StatCard
            label="HOD Approved"
            value={studentOds.filter((o) => o.status === 'hod_approved').length}
            icon={CheckCircle2}
            accentTone="green"
          />
          <StatCard
            label="Rejected"
            value={studentOds.filter((o) => o.status === 'rejected').length}
            icon={XCircle}
            accentTone="red"
          />
          <StatCard
            label="Revoked"
            value={studentOds.filter((o) => o.status === 'revoked').length}
            icon={ShieldAlert}
            accentTone="gold"
          />
        </ResponsiveCardGrid>

        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          lockedDepartmentName={mentee?.department_name}
          showStatus
          showAcademicFilters={false}
        />

        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard title="No OD records" description="This mentee has no OD records matching your filters." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard
                key={od.id}
                od={od}
                actions={
                  od.status === 'hod_approved' ? (
                    <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Revoke Pass
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ResponsiveCardGrid>
        )}

        <RevokeOdDialog
          od={revokeTarget}
          actingRole="mentor"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['mentor-individual-history', studentId] });
            await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
          }}
        />
      </div>
    </AppShell>
  );
}

export function MentorRecordsPage({
  mode,
}: {
  mode: 'approved' | 'rejected' | 'revoked';
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const menteesQuery = useMyMenteeIds(user?.id);
  const menteeIds = useMemo(
    () => new Set((menteesQuery.data ?? []).map((m) => m.student_id)),
    [menteesQuery.data],
  );
  const deptName = menteesQuery.data?.[0]?.department_name;
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [revokeTarget, setRevokeTarget] = useState<OdApplication | null>(null);

  const odsQuery = useQuery({
    queryKey: ['mentor-records', mode, user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const scoped = useMemo(() => {
    const menteeOds = (odsQuery.data ?? []).filter((o) => menteeIds.has(o.student_id));
    if (mode === 'approved') {
      return menteeOds.filter((o) =>
        ['mentor_approved', 'ahod_approved', 'hod_approved'].includes(o.status),
      );
    }
    if (mode === 'rejected') return menteeOds.filter((o) => o.status === 'rejected');
    return menteeOds.filter((o) => o.status === 'revoked');
  }, [odsQuery.data, menteeIds, mode]);

  const filtered = useMemo(() => applyOdFilters(scoped, filters), [scoped, filters]);
  const title =
    mode === 'approved'
      ? 'Approved Mentee ODs'
      : mode === 'rejected'
        ? 'Rejected Mentee ODs'
        : 'Revoked Mentee Passes';

  return (
    <AppShell
      title={title}
      breadcrumbs={[{ label: 'Mentor', to: '/mentor/dashboard' }, { label: title }]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={filtered.length}
          showDepartment={false}
          lockedDepartmentName={deptName}
          showAcademicFilters
        />
        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : filtered.length === 0 ? (
          <EmptyStateCard title={`No ${mode} records`} description="No mentee OD records match your filters." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((od) => (
              <ODApplicationCard
                key={od.id}
                od={od}
                actions={
                  mode === 'approved' && od.status === 'hod_approved' ? (
                    <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(od)}>
                      <XCircle className="mr-1 h-3.5 w-3.5" />
                      Revoke Pass
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ResponsiveCardGrid>
        )}

        <RevokeOdDialog
          od={revokeTarget}
          actingRole="mentor"
          onClose={() => setRevokeTarget(null)}
          onRevoked={async () => {
            await queryClient.invalidateQueries({ queryKey: ['mentor-records'] });
            await queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
          }}
        />
      </div>
    </AppShell>
  );
}

export function MentorHistoryPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [selectedStudentId, setSelectedStudentId] = useState(searchParams.get('student') ?? '');
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const menteesQuery = useMyMenteeIds(user?.id);
  const mentees = menteesQuery.data ?? [];
  const menteeIds = useMemo(() => new Set(mentees.map((m) => m.student_id)), [mentees]);

  const odsQuery = useQuery({
    queryKey: ['mentor-history-ods', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchOdApplications(),
  });

  const history = useMemo(() => {
    const base = (odsQuery.data ?? []).filter((o) => {
      if (!menteeIds.has(o.student_id)) return false;
      if (selectedStudentId && o.student_id !== selectedStudentId) return false;
      return true;
    });
    return applyOdFilters(base, filters);
  }, [odsQuery.data, menteeIds, selectedStudentId, filters]);

  return (
    <AppShell
      title="Mentee OD History"
      breadcrumbs={[{ label: 'Mentor', to: '/mentor/dashboard' }, { label: 'History' }]}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <select
            aria-label="Filter by mentee"
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="h-11 rounded-lg border border-border-subtle bg-surface-white px-3 text-sm"
          >
            <option value="">All Assigned Mentees</option>
            {mentees.map((m) => (
              <option key={m.student_id} value={m.student_id}>
                {m.student_name} ({m.roll_no})
              </option>
            ))}
          </select>
        </div>

        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={history.length}
          showDepartment={false}
          lockedDepartmentName={mentees[0]?.department_name}
          showStatus
          showAcademicFilters
        />

        {odsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : history.length === 0 ? (
          <EmptyStateCard title="No OD history" description="No OD records found for the selected mentee." />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {history.map((od) => (
              <ODApplicationCard key={od.id} od={od} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

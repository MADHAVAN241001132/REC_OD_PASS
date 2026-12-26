import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import {
  CardSkeleton,
  EmptyStateCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import {
  fetchAcademicYears,
  fetchClasses,
  fetchDepartments,
  fetchMentorAssignments,
  fetchMentorGroups,
  fetchStudentsList,
} from '@/services/passproofService';
import { ROLE_LABELS } from '@/lib/constants';
import { extractErrorMessage } from '@/lib/utils';
import type { AppRole } from '@/types/domain';

const STAFF_ROLES: AppRole[] = [
  'faculty',
  'class_incharge',
  'mentor',
  'ahod',
  'hod',
  'event_head',
  'admin',
];

export function RoleAssignmentsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'roles' | 'mentors'>('roles');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Mentor group creation state
  const [groupName, setGroupName] = useState('');
  const [groupMentorId, setGroupMentorId] = useState('');
  const [groupDeptId, setGroupDeptId] = useState('');
  const [groupAcademicYearId, setGroupAcademicYearId] = useState('');

  // Student-to-mentor assignment state
  const [assignMentorId, setAssignMentorId] = useState('');
  const [assignGroupId, setAssignGroupId] = useState('');
  const [assignAcademicYearId, setAssignAcademicYearId] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [filterClassId, setFilterClassId] = useState('');

  const staffQuery = useQuery({
    queryKey: ['admin-staff-role-matrix'],
    queryFn: async () => {
      const [{ data: profiles, error: pErr }, { data: userRoles, error: rErr }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, email, is_active')
          .eq('is_active', true)
          .order('full_name'),
        supabase
          .from('user_roles')
          .select('id, user_id, role, department_id, class_id, is_primary, is_active')
          .eq('is_active', true),
      ]);
      if (pErr) throw pErr;
      if (rErr) throw rErr;

      const rolesByUser = new Map<
        string,
        Array<{ role: AppRole; department_id: string | null; class_id: string | null; is_primary: boolean }>
      >();
      for (const ur of userRoles ?? []) {
        const list = rolesByUser.get(ur.user_id) ?? [];
        list.push({
          role: ur.role as AppRole,
          department_id: ur.department_id,
          class_id: ur.class_id,
          is_primary: ur.is_primary,
        });
        rolesByUser.set(ur.user_id, list);
      }

      return (profiles ?? [])
        .map((p) => ({
          ...p,
          roles: rolesByUser.get(p.id) ?? [],
        }))
        .filter((p) => !p.roles.every((r) => r.role === 'student') && p.roles.length > 0);
    },
  });

  const academicYearsQuery = useQuery({
    queryKey: ['academic-years'],
    queryFn: fetchAcademicYears,
  });
  const deptsQuery = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: fetchClasses });
  const mentorGroupsQuery = useQuery({ queryKey: ['mentor-groups'], queryFn: fetchMentorGroups });
  const mentorAssignmentsQuery = useQuery({
    queryKey: ['mentor-assignments'],
    queryFn: fetchMentorAssignments,
  });
  const studentsQuery = useQuery({ queryKey: ['students-all'], queryFn: () => fetchStudentsList() });

  const activeAcademicYears = useMemo(
    () => (academicYearsQuery.data ?? []).filter((ay) => !ay.is_archived),
    [academicYearsQuery.data],
  );

  // Auto-select current active academic year once loaded
  useEffect(() => {
    if (activeAcademicYears.length === 0) return;
    const currentAy = activeAcademicYears.find((ay) => ay.is_current) ?? activeAcademicYears[0]!;
    if (!groupAcademicYearId) {
      setGroupAcademicYearId(currentAy.id);
    }
    if (!assignAcademicYearId) {
      setAssignAcademicYearId(currentAy.id);
    }
  }, [activeAcademicYears, assignAcademicYearId, groupAcademicYearId]);

  const invalidateMentorQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['mentor-groups'] });
    void queryClient.invalidateQueries({ queryKey: ['mentor-assignments'] });
    void queryClient.invalidateQueries({ queryKey: ['my-mentee-assignments'] });
    void queryClient.invalidateQueries({ queryKey: ['my-mentor-groups'] });
    void queryClient.invalidateQueries({ queryKey: ['mentor-ods'] });
  };

  const toggleRoleMutation = useMutation({
    mutationFn: async ({
      userId,
      role,
      currentlyActive,
    }: {
      userId: string;
      role: AppRole;
      currentlyActive: boolean;
    }) => {
      if (currentlyActive) {
        const { error } = await supabase
          .from('user_roles')
          .update({ is_active: false })
          .eq('user_id', userId)
          .eq('role', role);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('user_roles').upsert(
          {
            user_id: userId,
            role,
            is_active: true,
            is_primary: false,
          },
          { onConflict: 'user_id,role' },
        );
        if (error) throw error;
      }
    },
    onSuccess: () => {
      setSaveError(null);
      setFeedback('Staff role assignment updated.');
      toast.success('Staff role assignment updated.');
      void queryClient.invalidateQueries({ queryKey: ['admin-staff-role-matrix'] });
      void queryClient.invalidateQueries({ queryKey: ['profile-student-academic'] });
      void queryClient.invalidateQueries({ queryKey: ['default-event-head'] });
    },
    onError: (err) => {
      const msg = extractErrorMessage(err, 'Unable to update staff role assignment.');
      setSaveError(msg);
      toast.error(msg);
    },
  });

  const createGroupMutation = useMutation({
    mutationFn: async () => {
      if (!groupName.trim()) {
        throw new Error('Enter a mentor group name.');
      }
      if (!groupAcademicYearId) {
        throw new Error('Select an academic year before creating the mentor group.');
      }
      if (!groupMentorId) {
        throw new Error('Select an assigned mentor.');
      }
      if (!groupDeptId) {
        throw new Error('Select a department.');
      }

      const yearExists = activeAcademicYears.some((ay) => ay.id === groupAcademicYearId);
      if (!yearExists) {
        throw new Error('The selected academic year is invalid or archived.');
      }

      const { error } = await supabase.from('mentor_groups').insert({
        group_name: groupName.trim(),
        mentor_user_id: groupMentorId,
        department_id: groupDeptId,
        academic_year_id: groupAcademicYearId,
        is_active: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setGroupName('');
      setSaveError(null);
      setFeedback('Mentor group created successfully.');
      toast.success('Mentor group created.');
      invalidateMentorQueries();
    },
    onError: (err) => {
      const msg = extractErrorMessage(err, 'Unable to save the mentor group.');
      setSaveError(msg);
      toast.error(msg);
    },
  });

  const assignStudentsMutation = useMutation({
    mutationFn: async () => {
      if (!assignMentorId) {
        throw new Error('Select a target mentor.');
      }
      if (selectedStudentIds.length === 0) {
        throw new Error('Select at least one student to assign.');
      }
      const selectedGroup = (mentorGroupsQuery.data ?? []).find((g) => g.id === assignGroupId);
      const resolvedAcademicYearId = selectedGroup?.academic_year_id || assignAcademicYearId;
      if (!resolvedAcademicYearId) {
        throw new Error('Select an academic year before assigning students.');
      }

      // Deactivate previous active mentor mappings for selected students (clean transfer)
      const { error: deactErr } = await supabase
        .from('mentor_assignments')
        .update({ is_active: false })
        .in('student_id', selectedStudentIds)
        .eq('is_active', true);
      if (deactErr) throw deactErr;

      const rows = selectedStudentIds.map((studentId) => ({
        mentor_user_id: assignMentorId,
        mentor_group_id: assignGroupId || null,
        academic_year_id: resolvedAcademicYearId,
        student_id: studentId,
        is_active: true,
      }));
      const { error } = await supabase.from('mentor_assignments').insert(rows);
      if (error) throw error;
    },
    onSuccess: () => {
      setSelectedStudentIds([]);
      setSaveError(null);
      setFeedback('Selected students assigned to mentor.');
      toast.success('Students assigned to mentor.');
      invalidateMentorQueries();
    },
    onError: (err) => {
      const msg = extractErrorMessage(err, 'Unable to save the mentor assignment.');
      setSaveError(msg);
      toast.error(msg);
    },
  });

  const removeAssignmentMutation = useMutation({
    mutationFn: async (assignmentId: string) => {
      const { error } = await supabase
        .from('mentor_assignments')
        .update({ is_active: false })
        .eq('id', assignmentId);
      if (error) throw error;
    },
    onSuccess: () => {
      setSaveError(null);
      setFeedback('Mentee unassigned from mentor.');
      toast.success('Mentee unassigned.');
      invalidateMentorQueries();
    },
    onError: (err) => {
      const msg = extractErrorMessage(err, 'Unable to remove mentee assignment.');
      setSaveError(msg);
      toast.error(msg);
    },
  });

  const mentorStaff = useMemo(
    () => (staffQuery.data ?? []).filter((s) => s.roles.some((r) => r.role === 'mentor')),
    [staffQuery.data],
  );

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (staffQuery.data ?? []).filter(
      (s) => !q || s.full_name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q),
    );
  }, [staffQuery.data, search]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (studentsQuery.data ?? []).filter((st) => {
      if (filterClassId && st.class_id !== filterClassId) return false;
      if (!q) return true;
      return st.full_name.toLowerCase().includes(q) || st.roll_no.toLowerCase().includes(q);
    });
  }, [studentsQuery.data, filterClassId, search]);

  return (
    <AppShell
      title="Role & Mentor Assignments"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Role & Mentor Assignments' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="IT Department Role & Mentor Assignments"
          description="Manage Class Incharges, Mentor–Mentee allocations, AHOD/HOD authorities, and multi-role staff assignments."
          roleLabel="Admin Role Control"
          icon={UserCheck}
        />
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={tab === 'roles' ? 'default' : 'outline'}
              onClick={() => setTab('roles')}
            >
              <ShieldCheck className="h-4 w-4" />
              Staff Multi-Role Matrix
            </Button>
            <Button
              type="button"
              variant={tab === 'mentors' ? 'default' : 'outline'}
              onClick={() => setTab('mentors')}
            >
              <UserCheck className="h-4 w-4" />
              Mentor Groups &amp; Students
            </Button>
          </div>

          <Input
            placeholder="Search staff or students..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-64"
          />
        </div>

        {feedback && (
          <div
            role="status"
            className="rounded-xl border border-[#C8E6C9] bg-[#E8F5E9] px-4 py-3 text-xs font-semibold text-[#1E7E34] flex items-center gap-2"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {saveError && (
          <div
            role="alert"
            className="rounded-xl border border-[#FFCDD2] bg-[#FFEBEE] px-4 py-3 text-xs text-[#D32F2F] flex items-start gap-2.5"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Unable to save changes</p>
              <p className="mt-0.5">{saveError}</p>
            </div>
          </div>
        )}

        {tab === 'roles' ? (
          staffQuery.isLoading ? (
            <CardSkeleton count={6} />
          ) : filteredStaff.length === 0 ? (
            <EmptyStateCard
              title="No matching staff accounts"
              description="Create staff accounts in User Management first."
            />
          ) : (
            <ResponsiveCardGrid variant="detail">
              {filteredStaff.map((staff) => (
                <div
                  key={staff.id}
                  className="rounded-xl border border-border-subtle bg-surface-white p-4 space-y-3"
                >
                  <div>
                    <h3 className="text-sm font-bold text-text-primary">{staff.full_name}</h3>
                    <p className="text-xs text-text-muted">{staff.email}</p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {STAFF_ROLES.map((role) => {
                      const active = staff.roles.some((r) => r.role === role);
                      const isPrimary = staff.roles.some((r) => r.role === role && r.is_primary);
                      return (
                        <button
                          key={role}
                          type="button"
                          disabled={toggleRoleMutation.isPending || (isPrimary && staff.roles.length === 1)}
                          onClick={() =>
                            toggleRoleMutation.mutate({
                              userId: staff.id,
                              role,
                              currentlyActive: active,
                            })
                          }
                          className={`rounded-full px-3 py-1 text-xs font-bold border transition-colors min-h-[32px] ${
                            active
                              ? 'bg-[#681B91] text-white border-[#681B91]'
                              : 'bg-surface-container-low text-text-muted border-border-subtle hover:border-[#681B91]'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}
                          {ROLE_LABELS[role]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </ResponsiveCardGrid>
          )
        ) : (
          <div className="space-y-6">
            {!academicYearsQuery.isLoading && activeAcademicYears.length === 0 && (
              <div className="rounded-xl border border-[#FFE082] bg-[#FFF8E1] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#795900]">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 shrink-0" />
                  <span>
                    <strong>No Academic Year Found:</strong> Create and activate an Academic Year before creating Mentor Groups.
                  </span>
                </div>
                <Link
                  to="/admin/academic/periods"
                  className="rounded-lg bg-[#681B91] text-white px-3 py-2 font-bold"
                >
                  Go to Academic Year Management
                </Link>
              </div>
            )}

            {/* Create Mentor Group */}
            <div className="rounded-xl border border-border-subtle bg-surface-white p-5 space-y-4">
              <h2 className="text-base font-bold text-primary">Create Mentor Group</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="mg-name">Group Name</Label>
                  <Input
                    id="mg-name"
                    placeholder="e.g. CSE-III-A Mentor Batch 1"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mg-ay">Academic Year</Label>
                  <select
                    id="mg-ay"
                    value={groupAcademicYearId}
                    onChange={(e) => setGroupAcademicYearId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">Select Academic Year</option>
                    {activeAcademicYears.map((ay) => (
                      <option key={ay.id} value={ay.id}>
                        {ay.label} {ay.is_current ? '(Active)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mg-mentor">Assigned Mentor</Label>
                  <select
                    id="mg-mentor"
                    value={groupMentorId}
                    onChange={(e) => setGroupMentorId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">Select Mentor</option>
                    {mentorStaff.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mg-dept">Department</Label>
                  <select
                    id="mg-dept"
                    value={groupDeptId}
                    onChange={(e) => setGroupDeptId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">Select Department</option>
                    {(deptsQuery.data ?? []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Button
                type="button"
                onClick={() => createGroupMutation.mutate()}
                disabled={createGroupMutation.isPending || activeAcademicYears.length === 0}
              >
                <Plus className="h-4 w-4" />
                {createGroupMutation.isPending ? 'Saving...' : 'Create Mentor Group'}
              </Button>
            </div>

            {/* Active Mentor Groups */}
            <div className="space-y-3">
              <h2 className="text-base font-bold text-primary">
                Active Mentor Groups ({mentorGroupsQuery.data?.length ?? 0})
              </h2>
              {mentorGroupsQuery.isLoading ? (
                <CardSkeleton count={3} />
              ) : (mentorGroupsQuery.data ?? []).length === 0 ? (
                <EmptyStateCard
                  title="No mentor groups created yet"
                  description="Create a mentor group above to organize student mentorship batches."
                />
              ) : (
                <ResponsiveCardGrid variant="detail">
                  {(mentorGroupsQuery.data ?? []).map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-border-subtle bg-surface-white p-4 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-text-primary">{g.group_name}</h3>
                        {g.academic_year_label && (
                          <span className="rounded-full bg-[#F3E8FA] px-2.5 py-0.5 text-[10px] font-bold text-[#681B91]">
                            {g.academic_year_label}
                          </span>
                        )}
                      </div>
                      <p className="text-text-muted">{g.department_name}</p>
                      <p className="font-semibold text-[#681B91]">Mentor: {g.mentor_name}</p>
                    </div>
                  ))}
                </ResponsiveCardGrid>
              )}
            </div>

            {/* Bulk / Individual Assign Students to Mentor */}
            <div className="rounded-xl border border-border-subtle bg-surface-white p-5 space-y-4">
              <h2 className="text-base font-bold text-primary">Assign or Transfer Students to Mentor</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="assign-mentor">Target Mentor</Label>
                  <select
                    id="assign-mentor"
                    value={assignMentorId}
                    onChange={(e) => setAssignMentorId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">Select Mentor</option>
                    {mentorStaff.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="assign-group">Mentor Group (Optional)</Label>
                  <select
                    id="assign-group"
                    value={assignGroupId}
                    onChange={(e) => {
                      const gid = e.target.value;
                      setAssignGroupId(gid);
                      const grp = (mentorGroupsQuery.data ?? []).find((g) => g.id === gid);
                      if (grp) {
                        setAssignMentorId(grp.mentor_user_id);
                        if (grp.academic_year_id) setAssignAcademicYearId(grp.academic_year_id);
                      }
                    }}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">No Group</option>
                    {(mentorGroupsQuery.data ?? []).map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.group_name} ({g.mentor_name})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="assign-ay">Academic Year</Label>
                  <select
                    id="assign-ay"
                    value={assignAcademicYearId}
                    onChange={(e) => setAssignAcademicYearId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">Select Academic Year</option>
                    {activeAcademicYears.map((ay) => (
                      <option key={ay.id} value={ay.id}>
                        {ay.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="filter-class">Filter Students by Class</Label>
                  <select
                    id="filter-class"
                    value={filterClassId}
                    onChange={(e) => setFilterClassId(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">All Classes</option>
                    {(classesQuery.data ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.department_name} — {c.display_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-lg border border-border-subtle divide-y divide-border-subtle">
                {filteredStudents.slice(0, 80).map((st) => {
                  const checked = selectedStudentIds.includes(st.id);
                  return (
                    <label
                      key={st.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-surface-container-low cursor-pointer min-h-[40px]"
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedStudentIds((prev) =>
                              e.target.checked ? [...prev, st.id] : prev.filter((id) => id !== st.id),
                            )
                          }
                        />
                        <span className="font-bold text-text-primary">{st.full_name}</span>
                        <span className="font-mono text-text-muted">{st.roll_no}</span>
                      </span>
                      <span className="text-text-muted">{st.class_name}</span>
                    </label>
                  );
                })}
              </div>

              <Button
                type="button"
                onClick={() => assignStudentsMutation.mutate()}
                disabled={assignStudentsMutation.isPending || selectedStudentIds.length === 0}
              >
                {assignStudentsMutation.isPending
                  ? 'Assigning...'
                  : `Assign ${selectedStudentIds.length} Selected Student(s)`}
              </Button>
            </div>

            {/* Active Mentor Assignments */}
            <div className="space-y-3">
              <h2 className="text-base font-bold text-primary">
                Active Mentor-Student Mappings ({mentorAssignmentsQuery.data?.length ?? 0})
              </h2>
              {mentorAssignmentsQuery.isLoading ? (
                <CardSkeleton count={3} />
              ) : (mentorAssignmentsQuery.data ?? []).length === 0 ? (
                <EmptyStateCard
                  title="No active mentee assignments"
                  description="Select students above and assign them to a mentor."
                />
              ) : (
                <ResponsiveCardGrid variant="detail">
                  {(mentorAssignmentsQuery.data ?? []).map((ma) => (
                    <div
                      key={ma.id}
                      className="rounded-xl border border-border-subtle bg-surface-white p-3.5 text-xs flex items-start justify-between gap-2"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="font-bold text-text-primary truncate">{ma.student_name}</p>
                        <p className="font-mono text-text-muted">
                          {ma.roll_no} {ma.class_name ? `• ${ma.class_name}` : ''}
                        </p>
                        <p className="font-semibold text-[#681B91]">
                          Mentor: {ma.mentor_name}
                          {ma.group_name ? ` (${ma.group_name})` : ''}
                        </p>
                        {ma.academic_year_label && (
                          <p className="text-[11px] text-text-muted">AY: {ma.academic_year_label}</p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${ma.student_name}`}
                        disabled={removeAssignmentMutation.isPending}
                        onClick={() => removeAssignmentMutation.mutate(ma.id)}
                        className="text-status-rejected hover:bg-[#FFEBEE] shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </ResponsiveCardGrid>
              )}
            </div>
          </div>
        )}
      </div>
      </div>
    </AppShell>
  );
}

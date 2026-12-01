import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Plus, Search, ShieldCheck, ShieldOff, UserCog } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  CardSkeleton,
  EmptyStateCard,
  ErrorStateCard,
  ResponsiveCardGrid,
} from '@/components/shared/cards';
import { ViewModeToggle, useViewModePreference } from '@/components/shared/ViewModeToggle';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  fetchAcademicYears,
  fetchClasses,
  fetchDepartments,
  fetchSemesters,
} from '@/services/passproofService';
import { DEFAULT_CLASS_SECTIONS, ROLE_LABELS } from '@/lib/constants';
import { extractErrorMessage } from '@/lib/utils';
import type { AppRole } from '@/types/domain';

const createUserSchema = z
  .object({
    role: z.enum([
      'student',
      'faculty',
      'class_incharge',
      'mentor',
      'ahod',
      'hod',
      'event_head',
      'admin',
    ]),
    full_name: z.string().trim().min(2, 'Full name is required'),
    email: z.string().trim().optional(),
    roll_no: z.string().trim().optional(),
    staff_id: z.string().trim().optional(),
    department_id: z.string().optional(),
    academic_year_id: z.string().optional(),
    semester_id: z.string().optional(),
    year_of_study: z.coerce.number().optional(),
    section: z.string().optional(),
    class_id: z.string().optional(),
    date_of_birth: z.string().optional(),
    password: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.role === 'student') {
      if (!val.roll_no) ctx.addIssue({ code: 'custom', path: ['roll_no'], message: 'Roll number is required' });
      if (!val.department_id) ctx.addIssue({ code: 'custom', path: ['department_id'], message: 'Department is required' });
      if (!val.academic_year_id) ctx.addIssue({ code: 'custom', path: ['academic_year_id'], message: 'Academic year is required' });
      if (!val.year_of_study) ctx.addIssue({ code: 'custom', path: ['year_of_study'], message: 'Year of study is required' });
      if (!val.section) ctx.addIssue({ code: 'custom', path: ['section'], message: 'Class section is required' });
    } else if (val.role === 'admin') {
      if (!val.email || !val.email.includes('@')) {
        ctx.addIssue({ code: 'custom', path: ['email'], message: 'Valid admin email is required' });
      }
      if (!val.password || val.password.length < 8) {
        ctx.addIssue({ code: 'custom', path: ['password'], message: 'Admin password (min 8 chars) is required' });
      }
    } else {
      if (!val.staff_id) ctx.addIssue({ code: 'custom', path: ['staff_id'], message: 'Staff ID is required' });
      if (!val.email || !val.email.includes('@')) {
        ctx.addIssue({ code: 'custom', path: ['email'], message: 'Official email is required' });
      }
      if (!val.department_id) ctx.addIssue({ code: 'custom', path: ['department_id'], message: 'Department is required' });
      if (val.role === 'class_incharge' && !val.class_id) {
        ctx.addIssue({ code: 'custom', path: ['class_id'], message: 'Assigned class is required' });
      }
    }
  });

type CreateUserValues = z.infer<typeof createUserSchema>;

export function UserManagementPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [viewMode, setViewMode] = useViewModePreference('admin-users', 'card');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalOpen, setModalOpen] = useState(searchParams.get('action') === 'create');
  const [createdTempInfo, setCreatedTempInfo] = useState<{ email: string; tempPw?: string } | null>(null);

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, email, is_active, must_change_password, created_at, user_roles(role)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []).map((p) => {
        const roles = (p as { user_roles?: Array<{ role: AppRole }> }).user_roles ?? [];
        return {
          ...p,
          role: (roles[0]?.role ?? 'student') as AppRole,
        };
      });
    },
  });

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const yearsQuery = useQuery({ queryKey: ['academic-years'], enabled: isSupabaseConfigured, queryFn: fetchAcademicYears });
  const semestersQuery = useQuery({ queryKey: ['semesters'], enabled: isSupabaseConfigured, queryFn: () => fetchSemesters() });
  const classesQuery = useQuery({ queryKey: ['classes'], enabled: isSupabaseConfigured, queryFn: fetchClasses });

  const {
    register,
    handleSubmit,
    watch,
    resetField,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: { role: 'student', year_of_study: 1, section: 'A' },
  });

  const selectedRole = watch('role');

  // Clear hidden role-specific fields when role changes
  useEffect(() => {
    if (selectedRole === 'student') {
      resetField('staff_id');
      resetField('password');
    } else if (selectedRole === 'admin') {
      resetField('roll_no');
      resetField('staff_id');
      resetField('date_of_birth');
      resetField('class_id');
    } else {
      resetField('roll_no');
      resetField('date_of_birth');
      resetField('password');
      if (selectedRole !== 'class_incharge') resetField('class_id');
    }
  }, [selectedRole, resetField]);

  const onCreateSubmit = async (values: CreateUserValues) => {
    try {
      const { data, error } = await supabase.functions.invoke('admin-create-user', {
        body: values,
      });
      if (error) throw error;
      const result = data as { email: string; temporary_password?: string; error?: string };
      if (result.error) throw new Error(result.error);

      setCreatedTempInfo({ email: result.email, tempPw: result.temporary_password });
      toast.success(`User ${values.full_name} provisioned.`);
      reset();
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const toggleActiveStatus = async (userId: string, currentlyActive: boolean) => {
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ is_active: !currentlyActive })
        .eq('id', userId);
      if (error) throw error;
      toast.success(currentlyActive ? 'Account deactivated.' : 'Account reactivated.');
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const filtered = (usersQuery.data ?? []).filter((u) => {
    if (roleFilter && u.role !== roleFilter) return false;
    if (statusFilter === 'active' && !u.is_active) return false;
    if (statusFilter === 'inactive' && u.is_active) return false;
    const q = search.trim().toLowerCase();
    if (q && !u.full_name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return (
    <AppShell
      title="User Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'User Management' },
      ]}
    >
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search by name or email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-11"
              />
            </div>
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="h-11 rounded-lg border border-[#E0E0E0] bg-surface-white px-3 text-sm"
            >
              <option value="">All Roles</option>
              {(Object.keys(ROLE_LABELS) as AppRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="h-11 rounded-lg border border-[#E0E0E0] bg-surface-white px-3 text-sm"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Deactivated</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <ViewModeToggle mode={viewMode} onChange={setViewMode} />
            <Button
              onClick={() => {
                setCreatedTempInfo(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Create User
            </Button>
          </div>
        </div>

        {usersQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : usersQuery.isError ? (
          <ErrorStateCard
            message={extractErrorMessage(usersQuery.error)}
            onRetry={() => usersQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyStateCard
            title="No user accounts found"
            description="Adjust your filters or provision a new institutional account."
            actionLabel="Create User"
            onAction={() => setModalOpen(true)}
          />
        ) : viewMode === 'card' ? (
          <ResponsiveCardGrid variant="detail">
            {filtered.map((u) => (
              <div
                key={u.id}
                className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
                      <UserCog className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-text-primary truncate">{u.full_name}</h4>
                      <p className="text-xs text-text-muted truncate">{u.email}</p>
                    </div>
                  </div>
                  <Badge variant={u.is_active ? 'approved' : 'rejected'}>
                    {u.is_active ? 'Active' : 'Inactive'}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-surface-container">
                  <Badge variant="lavender">{ROLE_LABELS[u.role]}</Badge>
                  <Button
                    size="sm"
                    variant={u.is_active ? 'destructive' : 'outline'}
                    onClick={() => toggleActiveStatus(u.id, u.is_active)}
                  >
                    {u.is_active ? (
                      <>
                        <ShieldOff className="h-3.5 w-3.5" />
                        Deactivate
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Reactivate
                      </>
                    )}
                  </Button>
                </div>
              </div>
            ))}
          </ResponsiveCardGrid>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-white shadow-rec-card">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-container-low text-xs uppercase text-text-muted">
                <tr>
                  <th className="p-3.5">Full Name</th>
                  <th className="p-3.5">Email</th>
                  <th className="p-3.5">Role</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {filtered.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3.5 font-semibold">{u.full_name}</td>
                    <td className="p-3.5 text-text-muted">{u.email}</td>
                    <td className="p-3.5">
                      <Badge variant="lavender">{ROLE_LABELS[u.role]}</Badge>
                    </td>
                    <td className="p-3.5">
                      <Badge variant={u.is_active ? 'approved' : 'rejected'}>
                        {u.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="p-3.5 text-right">
                      <Button
                        size="sm"
                        variant={u.is_active ? 'destructive' : 'outline'}
                        onClick={() => toggleActiveStatus(u.id, u.is_active)}
                      >
                        {u.is_active ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Provision User Dialog */}
      <Dialog
        open={modalOpen}
        onOpenChange={(open) => {
          setModalOpen(open);
          if (!open && searchParams.has('action')) {
            searchParams.delete('action');
            setSearchParams(searchParams, { replace: true });
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Provision New Account</DialogTitle>
            <DialogDescription>
              Create an institutional user via trusted server-side Supabase Auth administration.
            </DialogDescription>
          </DialogHeader>

          {createdTempInfo && (
            <div className="rounded-xl bg-[#E8F5E9] border border-[#C8E6C9] p-3.5 text-xs text-[#1E7E34] space-y-1">
              <p className="font-bold">Account Created: {createdTempInfo.email}</p>
              {createdTempInfo.tempPw && (
                <p>
                  Temporary Initial Password (shown once, user must replace on first login):{' '}
                  <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded">
                    {createdTempInfo.tempPw}
                  </code>
                </p>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit(onCreateSubmit)} className="space-y-3.5 mt-2">
            <div className="space-y-1">
              <Label htmlFor="user-role">Role</Label>
              <select
                id="user-role"
                {...register('role')}
                className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm font-semibold"
              >
                {(Object.keys(ROLE_LABELS) as AppRole[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="full-name">Full Name</Label>
              <Input id="full-name" {...register('full_name')} />
              {errors.full_name && <p className="text-xs text-status-rejected">{errors.full_name.message}</p>}
            </div>

            {selectedRole === 'student' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="roll-no">Roll Number</Label>
                    <Input id="roll-no" placeholder="e.g. 241001001" {...register('roll_no')} />
                    {errors.roll_no && <p className="text-xs text-status-rejected">{errors.roll_no.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="dob">Date of Birth</Label>
                    <Input id="dob" type="date" {...register('date_of_birth')} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="ay-id">Academic Year</Label>
                    <select
                      id="ay-id"
                      {...register('academic_year_id')}
                      className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                    >
                      <option value="">Select Year</option>
                      {(yearsQuery.data ?? []).map((ay) => (
                        <option key={ay.id} value={ay.id}>
                          {ay.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sem-id">Semester</Label>
                    <select
                      id="sem-id"
                      {...register('semester_id')}
                      className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                    >
                      <option value="">Select Semester</option>
                      {(semestersQuery.data ?? []).map((sem) => (
                        <option key={sem.id} value={sem.id}>
                          {sem.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="yos">Year of Study</Label>
                    <select
                      id="yos"
                      {...register('year_of_study')}
                      className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                    >
                      {[1, 2, 3, 4].map((y) => (
                        <option key={y} value={y}>
                          Year {y}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="section">Class Section</Label>
                    <select
                      id="section"
                      {...register('section')}
                      className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                    >
                      {DEFAULT_CLASS_SECTIONS.map((s) => (
                        <option key={s} value={s}>
                          Section {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {selectedRole !== 'student' && selectedRole !== 'admin' && (
              <div className="space-y-1">
                <Label htmlFor="staff-id">Staff ID</Label>
                <Input id="staff-id" placeholder="e.g. FAC-101" {...register('staff_id')} />
                {errors.staff_id && <p className="text-xs text-status-rejected">{errors.staff_id.message}</p>}
              </div>
            )}

            {selectedRole !== 'student' && (
              <div className="space-y-1">
                <Label htmlFor="email">Official Email</Label>
                <Input id="email" type="email" placeholder="user@rajalakshmi.edu.in" {...register('email')} />
                {errors.email && <p className="text-xs text-status-rejected">{errors.email.message}</p>}
              </div>
            )}

            {selectedRole !== 'admin' && (
              <div className="space-y-1">
                <Label htmlFor="dept-id">Department</Label>
                <select
                  id="dept-id"
                  {...register('department_id')}
                  className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                >
                  <option value="">Select Department</option>
                  {(deptsQuery.data ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
                {errors.department_id && <p className="text-xs text-status-rejected">{errors.department_id.message}</p>}
              </div>
            )}

            {selectedRole === 'class_incharge' && (
              <div className="space-y-1">
                <Label htmlFor="class-id">Assigned Class</Label>
                <select
                  id="class-id"
                  {...register('class_id')}
                  className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                >
                  <option value="">Select Class</option>
                  {(classesQuery.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.department_name} — {c.display_name}
                    </option>
                  ))}
                </select>
                {errors.class_id && <p className="text-xs text-status-rejected">{errors.class_id.message}</p>}
              </div>
            )}

            {selectedRole === 'admin' && (
              <div className="space-y-1">
                <Label htmlFor="admin-pw">Initial Password (min 8 chars)</Label>
                <Input id="admin-pw" type="password" {...register('password')} />
                {errors.password && <p className="text-xs text-status-rejected">{errors.password.message}</p>}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Provisioning...' : 'Provision Account'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Eye, EyeOff, KeyRound, Pencil, Plus, RefreshCw, Save, ShieldCheck, ShieldOff, UserCog } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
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
import { DesignationDropdown } from '@/components/shared/DesignationDropdown';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  SearchableSelect,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  fetchAcademicYears,
  fetchClasses,
  fetchDepartments,
  fetchSemesters,
} from '@/services/passproofService';
import { DEFAULT_CLASS_SECTIONS, ROLE_LABELS } from '@/lib/constants';
import { extractErrorMessage, mapLegacyRole } from '@/lib/utils';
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
    designation: z.string().optional(),
    password: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.role === 'student') {
      if (!val.roll_no) ctx.addIssue({ code: 'custom', path: ['roll_no'], message: 'Roll number is required' });
      if (!val.department_id) ctx.addIssue({ code: 'custom', path: ['department_id'], message: 'Department is required' });
      if (!val.academic_year_id) ctx.addIssue({ code: 'custom', path: ['academic_year_id'], message: 'Academic year is required' });
      if (!val.year_of_study) ctx.addIssue({ code: 'custom', path: ['year_of_study'], message: 'Year of study is required' });
      if (!val.section) ctx.addIssue({ code: 'custom', path: ['section'], message: 'Class section is required' });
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
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 24;
  const [modalOpen, setModalOpen] = useState(searchParams.get('action') === 'create');
  const [createdTempInfo, setCreatedTempInfo] = useState<{ email: string; tempPw?: string } | null>(null);
  const [editUser, setEditUser] = useState<{
    id: string;
    full_name: string;
    email: string;
    phone_number?: string | null;
    address?: string | null;
    designation?: string | null;
    isStaff?: boolean;
  } | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [resetTarget, setResetTarget] = useState<{
    id: string;
    full_name: string;
    identifierCode?: string | null;
    roles: AppRole[];
  } | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [resettingPw, setResettingPw] = useState(false);

  const generateStrongTempPassword = () => {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghjkmnpqrstuvwxyz';
    const digits = '23456789';
    const special = '!@#$%';
    const all = upper + lower + digits + special;
    const arr = [
      upper[Math.floor(Math.random() * upper.length)]!,
      lower[Math.floor(Math.random() * lower.length)]!,
      digits[Math.floor(Math.random() * digits.length)]!,
      special[Math.floor(Math.random() * special.length)]!,
    ];
    for (let i = 0; i < 8; i++) arr.push(all[Math.floor(Math.random() * all.length)]!);
    setResetPassword(arr.sort(() => Math.random() - 0.5).join(''));
    setShowResetPw(true);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPassword.length < 8) {
      toast.error('Temporary password must be at least 8 characters.');
      return;
    }
    setResettingPw(true);
    try {
      const { data, error } = await supabase.functions.invoke('admin-reset-password', {
        body: {
          target_user_id: resetTarget.id,
          new_password: resetPassword,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data?.email_sent) {
        toast.success(
          `Password reset for ${resetTarget.full_name} and notification email sent from recpassproof@gmail.com.`,
        );
      } else {
        toast.warning(
          `Password reset for ${resetTarget.full_name}, but email delivery failed: ${data?.email_error || 'Check SMTP logs.'}`,
        );
      }
      setResetTarget(null);
      setResetPassword('');
      setShowResetPw(false);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setResettingPw(false);
    }
  };

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const [{ data, error }, { data: stuIds }, { data: facIds }] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, email, phone_number, address, is_active, must_change_password, created_at, user_roles(role, is_active, is_primary)')
          .order('created_at', { ascending: false }),
        supabase.from('students').select('user_id, roll_no'),
        supabase.from('faculty').select('user_id, staff_id, designation'),
      ]);
      if (error) throw error;

      const codeByUser = new Map<string, string>();
      const desigByUser = new Map<string, string>();
      for (const s of stuIds ?? []) {
        if (s.user_id && s.roll_no) codeByUser.set(s.user_id, s.roll_no);
      }
      for (const f of facIds ?? []) {
        if (f.user_id && f.staff_id) codeByUser.set(f.user_id, f.staff_id);
        if (f.user_id && f.designation) desigByUser.set(f.user_id, f.designation);
      }

      return (data ?? [])
        .map((p) => {
          const rawRoles =
            (p as { user_roles?: Array<{ role: string; is_active?: boolean; is_primary?: boolean }> })
              .user_roles ?? [];
          const activeRoles = rawRoles
            .filter((r) => r.is_active !== false)
            .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)))
            .map((r) => mapLegacyRole(r.role) as AppRole);
          const uniqueRoles = Array.from(new Set(activeRoles));
          return {
            ...p,
            role: (uniqueRoles[0] ?? 'student') as AppRole,
            roles: uniqueRoles.length > 0 ? uniqueRoles : (['student'] as AppRole[]),
            identifierCode: codeByUser.get(p.id) ?? '',
            designation: desigByUser.get(p.id) ?? '',
            isStaff: !uniqueRoles.includes('student'),
          };
        })
        // Requirement 1: Exclude Admin accounts completely from User Management
        .filter((u) => !u.roles.includes('admin'));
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
    setValue,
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
    } else {
      resetField('roll_no');
      resetField('date_of_birth');
      resetField('password');
      if (selectedRole !== 'class_incharge') resetField('class_id');
    }
  }, [selectedRole, resetField]);

  const onCreateSubmit = async (values: CreateUserValues) => {
    try {
      const { data, error } = await supabase.rpc('admin_create_user_rpc', {
        p_payload: values,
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
      const { error } = await supabase.rpc('admin_set_user_active', {
        p_user_id: userId,
        p_is_active: !currentlyActive,
      });
      if (error) throw error;
      toast.success(currentlyActive ? 'Account deactivated.' : 'Account reactivated.');
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    setEditSaving(true);
    try {
      const { error } = await supabase.rpc('admin_update_user_profile', {
        p_user_id: editUser.id,
        p_full_name: editUser.full_name,
        p_email: editUser.email,
        p_phone_number: editUser.phone_number || null,
        p_address: editUser.address || null,
      });
      if (error) throw error;

      if (editUser.isStaff && editUser.designation?.trim()) {
        const { error: dErr } = await supabase.rpc('admin_update_faculty_designation', {
          p_user_id: editUser.id,
          p_designation: editUser.designation.trim(),
        });
        if (dErr) throw dErr;
      }

      toast.success(`Profile updated for ${editUser.full_name}.`);
      setEditUser(null);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setEditSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return (usersQuery.data ?? []).filter((u) => {
      if (roleFilter && !u.roles.includes(roleFilter as AppRole)) return false;
      if (statusFilter === 'active' && !u.is_active) return false;
      if (statusFilter === 'inactive' && u.is_active) return false;
      if (q) {
        const hay = [
          u.full_name,
          u.email,
          u.identifierCode,
          ...u.roles.map((r) => `${r} ${ROLE_LABELS[r] ?? ''}`),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [usersQuery.data, roleFilter, statusFilter, filters.search]);

  useEffect(() => {
    setPage(1);
  }, [roleFilter, statusFilter, filters.search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedUsers = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );

  return (
    <AppShell
      title="User Management"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'User Management' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="IT Department User Management"
          description="Provision, search, filter, and manage student and staff accounts, designations, and active status."
          roleLabel="Admin User Control"
          icon={UserCog}
          metrics={[{ label: 'Matching Users', value: filtered.length }]}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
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
        <AdvancedFilters
          value={filters}
          onChange={(next) => {
            setFilters(next);
            if (!next.search && !next.department && !next.odType && next.statuses.length === 0) {
              // Resetting from AdvancedFilters Clear All also clears role/status if user cleared everything
            }
          }}
          matchingCount={filtered.length}
          showDepartment={false}
          showStatus={false}
          showAcademicFilters={false}
          showOdFields={false}
          placeholder="Search by name, email, register no, or Staff ID..."
          extraContent={
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <SearchableSelect
                label="Role (Includes Secondary Roles)"
                value={roleFilter}
                onChange={setRoleFilter}
                options={[
                  { value: '', label: 'All Roles' },
                  ...(Object.keys(ROLE_LABELS) as AppRole[])
                    .filter((r) => r !== 'admin')
                    .map((r) => ({
                      value: r,
                      label: ROLE_LABELS[r],
                    })),
                ]}
              />
              <SearchableSelect
                label="Account Status"
                searchable={false}
                value={statusFilter}
                onChange={(v) => setStatusFilter((v || 'all') as 'all' | 'active' | 'inactive')}
                options={[
                  { value: 'all', label: 'All Status' },
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: 'Deactivated' },
                ]}
              />
              {(roleFilter || statusFilter !== 'all' || filters.search) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRoleFilter('');
                    setStatusFilter('all');
                    setFilters(EMPTY_FILTERS);
                  }}
                  className="h-11"
                >
                  Clear Role &amp; Status Filters
                </Button>
              )}
            </div>
          }
        />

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
            {pagedUsers.map((u) => (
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
                      {u.identifierCode && (
                        <p className="font-mono text-[11px] font-bold text-primary-container">
                          {u.identifierCode}
                        </p>
                      )}
                      <p className="text-xs text-text-muted truncate">{u.email}</p>
                    </div>
                  </div>
                  <Badge variant={u.is_active ? 'approved' : 'rejected'}>
                    {u.is_active ? 'Active' : 'Inactive'}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-surface-container flex-wrap">
                  <div className="flex flex-wrap gap-1">
                    {u.roles.map((r) => (
                      <Badge key={r} variant="lavender">
                        {ROLE_LABELS[r]}
                      </Badge>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setResetTarget({
                          id: u.id,
                          full_name: u.full_name,
                          identifierCode: u.identifierCode,
                          roles: u.roles,
                        });
                        setResetPassword('');
                        setShowResetPw(false);
                      }}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Reset Password
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEditUser({
                          id: u.id,
                          full_name: u.full_name,
                          email: u.email,
                          phone_number: (u as { phone_number?: string | null }).phone_number ?? '',
                          address: (u as { address?: string | null }).address ?? '',
                          designation: (u as { designation?: string }).designation ?? '',
                          isStaff: (u as { isStaff?: boolean }).isStaff ?? false,
                        })
                      }
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </Button>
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
                {pagedUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3.5 font-semibold">
                      {u.full_name}
                      {u.identifierCode && (
                        <span className="block font-mono text-[11px] text-primary-container">
                          {u.identifierCode}
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-text-muted">{u.email}</td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.map((r) => (
                          <Badge key={r} variant="lavender">
                            {ROLE_LABELS[r]}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <Badge variant={u.is_active ? 'approved' : 'rejected'}>
                        {u.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setResetTarget({
                            id: u.id,
                            full_name: u.full_name,
                            identifierCode: u.identifierCode,
                            roles: u.roles,
                          });
                          setResetPassword('');
                          setShowResetPw(false);
                        }}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Reset Password
                      </Button>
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

        {filtered.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-white px-4 py-3 text-xs">
            <span className="text-text-muted">
              Showing <strong>{(page - 1) * PAGE_SIZE + 1}</strong>–
              <strong>{Math.min(page * PAGE_SIZE, filtered.length)}</strong> of{' '}
              <strong>{filtered.length}</strong> accounts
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
              <span className="font-semibold text-primary">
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
                {(Object.keys(ROLE_LABELS) as AppRole[])
                  .filter((r) => r !== 'admin')
                  .map((r) => (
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

            {selectedRole !== 'student' && (
              <div className="space-y-1">
                <Label htmlFor="staff-id">Staff ID</Label>
                <Input id="staff-id" placeholder="e.g. FAC-101" {...register('staff_id')} />
                {errors.staff_id && <p className="text-xs text-status-rejected">{errors.staff_id.message}</p>}
              </div>
            )}

            {selectedRole !== 'student' && (
              <div className="space-y-1">
                <Label>Staff Designation</Label>
                <DesignationDropdown
                  value={watch('designation') ?? ''}
                  onChange={(next) => setValue('designation', next)}
                />
              </div>
            )}

            {selectedRole !== 'student' && (
              <div className="space-y-1">
                <Label htmlFor="email">Official Email</Label>
                <Input id="email" type="email" placeholder="user@rajalakshmi.edu.in" {...register('email')} />
                {errors.email && <p className="text-xs text-status-rejected">{errors.email.message}</p>}
              </div>
            )}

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

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Provisioning...' : 'Provision Account'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Centralized Admin Profile Edit Dialog */}
      <Dialog open={Boolean(editUser)} onOpenChange={(o) => !o && setEditUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit User Profile (Admin)</DialogTitle>
            <DialogDescription>
              Centralized profile management. Changes synchronize across profiles, student/faculty directories, and login identifiers.
            </DialogDescription>
          </DialogHeader>
          {editUser && (
            <form onSubmit={handleSaveUserEdit} className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label htmlFor="admin-edit-name">Full Name</Label>
                <Input
                  id="admin-edit-name"
                  value={editUser.full_name}
                  onChange={(e) => setEditUser({ ...editUser, full_name: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-edit-email">Institutional Email</Label>
                <Input
                  id="admin-edit-email"
                  type="email"
                  value={editUser.email}
                  onChange={(e) => setEditUser({ ...editUser, email: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-edit-phone">Phone Number</Label>
                <Input
                  id="admin-edit-phone"
                  value={editUser.phone_number ?? ''}
                  onChange={(e) => setEditUser({ ...editUser, phone_number: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-edit-addr">Address</Label>
                <Input
                  id="admin-edit-addr"
                  value={editUser.address ?? ''}
                  onChange={(e) => setEditUser({ ...editUser, address: e.target.value })}
                />
              </div>
              {editUser.isStaff && (
                <div className="space-y-1">
                  <Label>Staff Designation</Label>
                  <DesignationDropdown
                    value={editUser.designation ?? ''}
                    onChange={(next) => setEditUser({ ...editUser, designation: next })}
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditUser(null)} disabled={editSaving}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={editSaving}>
                  <Save className="h-3.5 w-3.5" />
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Admin Reset Password Modal */}
      <Dialog
        open={Boolean(resetTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setResetTarget(null);
            setResetPassword('');
            setShowResetPw(false);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary-container">
              <KeyRound className="h-5 w-5" />
              Reset User Password
            </DialogTitle>
            <DialogDescription>
              Resets the Supabase Auth password, invalidates active sessions, and enforces password change on next login.
            </DialogDescription>
          </DialogHeader>
          {resetTarget && (
            <form onSubmit={handleConfirmResetPassword} className="space-y-4">
              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3 space-y-1.5 text-xs">
                <div className="font-extrabold text-sm text-text-primary">{resetTarget.full_name}</div>
                {resetTarget.identifierCode && (
                  <div className="font-mono text-primary-container font-bold">
                    ID: {resetTarget.identifierCode}
                  </div>
                )}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {resetTarget.roles.map((r) => (
                    <Badge key={r} variant="lavender">
                      {ROLE_LABELS[r]}
                    </Badge>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="admin-reset-pw">Temporary Password</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={generateStrongTempPassword}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Generate Temporary Password
                  </Button>
                </div>
                <div className="relative">
                  <Input
                    id="admin-reset-pw"
                    type={showResetPw ? 'text' : 'password'}
                    placeholder="Enter custom or generated temporary password..."
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    required
                    minLength={8}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    aria-label={showResetPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowResetPw((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
                  >
                    {showResetPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-text-muted">
                  Min 8 chars with uppercase, lowercase, number, and special character.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={resettingPw}
                  onClick={() => {
                    setResetTarget(null);
                    setResetPassword('');
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={resettingPw}>
                  <KeyRound className="h-3.5 w-3.5" />
                  {resettingPw ? 'Resetting...' : 'Confirm Reset'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

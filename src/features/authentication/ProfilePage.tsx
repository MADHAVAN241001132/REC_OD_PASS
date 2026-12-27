import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BellRing, BookOpen, Building2, GraduationCap, Info, KeyRound, LifeBuoy, Pencil, Phone, Save, ShieldCheck, User, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { ROLE_LABELS } from '@/lib/constants';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { AvatarUploadCard } from '@/components/shared/AvatarUploadCard';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { InstallAppSection } from '@/components/shared/PwaInstallPrompt';
import { PhoneInput, toNormalizedIndianPhone } from '@/components/shared/PhoneInput';
import { fetchMyTeachingAssignments } from '@/services/passproofService';
import { extractErrorMessage, getAvatarInitials } from '@/lib/utils';

export function ProfilePage() {
  const { user, refreshProfile } = useAuth();
  const [phone, setPhone] = useState(user?.phone_number || '');
  const [otp, setOtp] = useState('');
  const [otpPending, setOtpPending] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [editFullName, setEditFullName] = useState(user?.full_name || '');
  const [editPhone, setEditPhone] = useState(user?.phone_number || '');
  const [editAddress, setEditAddress] = useState(user?.address || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [pushStatus, setPushStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const isStudent = user?.role === 'student';
  const isAdmin = user?.role === 'admin';
  const hasTeachingRole = Boolean(
    user?.roles.some((r) =>
      ['faculty', 'class_incharge', 'mentor', 'ahod', 'hod', 'event_head'].includes(r.role),
    ),
  );

  const studentAcademicQuery = useQuery({
    queryKey: ['profile-student-academic', user?.id],
    enabled: Boolean(user?.id && isStudent && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_student_academic_profile_details', {
        p_student_id: null,
      });
      if (error || !data) return null;
      const d = data as {
        found?: boolean;
        student?: {
          roll_no: string;
          register_no?: string;
          year_of_study: number;
          section: string;
          class_name?: string;
          department_name?: string;
          academic_year_label?: string;
          semester_label?: string;
          semester_number?: number;
          departments?: { name?: string | null } | null;
          academic_years?: { label?: string | null } | null;
          semesters?: { label?: string | null; semester_number?: number | null } | null;
          classes?: { display_name?: string | null } | null;
        };
        authorities?: {
          ci?: string | null;
          mentor?: string | null;
          ahod?: string | null;
          hod?: string | null;
        };
        subjectFaculty?: Array<{
          code: string;
          name: string;
          facultyName: string;
          staffId: string;
          designation?: string;
          facultyEmail?: string;
          teachingGroup?: string;
        }>;
      };
      if (!d.found || !d.student) return null;
      const resolvedDept = d.student.departments?.name || d.student.department_name || '-';
      const resolvedAy = d.student.academic_years?.label || d.student.academic_year_label || '-';
      const resolvedSemNum = d.student.semesters?.semester_number ?? d.student.semester_number;
      const resolvedSemLabel = d.student.semesters?.label || d.student.semester_label || '-';
      const resolvedClass =
        d.student.classes?.display_name ||
        d.student.class_name ||
        `Year ${d.student.year_of_study} - Sec ${d.student.section}`;
      return {
        student: {
          roll_no: d.student.roll_no,
          register_no: d.student.register_no || d.student.roll_no,
          year_of_study: d.student.year_of_study,
          section: d.student.section,
          class_name: resolvedClass,
          departments: { name: resolvedDept },
          academic_years: { label: resolvedAy },
          semesters: {
            label: resolvedSemLabel,
            semester_number: resolvedSemNum ?? undefined,
          },
        },
        authorities: {
          ci: d.authorities?.ci || 'Unassigned',
          mentor: d.authorities?.mentor || 'Unassigned',
          ahod: d.authorities?.ahod || 'Unassigned',
          hod: d.authorities?.hod || 'Unassigned',
          ciDetails: (d.authorities as Record<string, unknown> | undefined)?.ciDetails as {
            name?: string; designation?: string; department?: string; email?: string; avatar_url?: string | null;
          } | null,
          mentorDetails: (d.authorities as Record<string, unknown> | undefined)?.mentorDetails as {
            name?: string; designation?: string; department?: string; email?: string; avatar_url?: string | null;
          } | null,
          ahodDetails: (d.authorities as Record<string, unknown> | undefined)?.ahodDetails as {
            name?: string; designation?: string; department?: string; email?: string; avatar_url?: string | null;
          } | null,
          hodDetails: (d.authorities as Record<string, unknown> | undefined)?.hodDetails as {
            name?: string; designation?: string; department?: string; email?: string; avatar_url?: string | null;
          } | null,
          eventHeads: ((d.authorities as Record<string, unknown> | undefined)?.eventHeads as Array<{
            user_id: string;
            staff_id?: string | null;
            name: string;
            designation?: string;
            department?: string;
            email?: string;
            avatar_url?: string | null;
            event_name?: string | null;
            events?: Array<{ id: string; event_name: string }>;
          }>) ?? [],
        },
        subjectFaculty: d.subjectFaculty ?? [],
      };
    },
  });

  const staffIdentityQuery = useQuery({
    queryKey: ['profile-staff-identity', user?.id],
    enabled: Boolean(user?.id && !isStudent && isSupabaseConfigured),
    queryFn: async () => {
      const { data } = await supabase
        .from('faculty')
        .select('staff_id, designation, departments(name)')
        .eq('user_id', user!.id)
        .maybeSingle();
      return data as { staff_id?: string; designation?: string; departments?: { name?: string } | null } | null;
    },
  });

  const teachingQuery = useQuery({
    queryKey: ['profile-teaching-assignments', user?.id],
    enabled: Boolean(user?.id && !isStudent && hasTeachingRole && isSupabaseConfigured),
    queryFn: fetchMyTeachingAssignments,
  });

  const staffProfileQuery = useQuery({
    queryKey: ['profile-staff-meta', user?.id],
    enabled: Boolean(user?.id && !isStudent && isSupabaseConfigured),
    queryFn: async () => {
      const [{ data: fac }, { count: menteeCount }, { data: ciRows }, { count: eventCount }] = await Promise.all([
        supabase
          .from('faculty')
          .select('staff_id, designation, departments(name, code)')
          .eq('user_id', user!.id)
          .maybeSingle(),
        supabase
          .from('mentor_assignments')
          .select('id', { count: 'exact', head: true })
          .eq('mentor_user_id', user!.id)
          .eq('is_active', true),
        supabase
          .from('class_admin_assignments')
          .select('class_id, classes(id, display_name, year_of_study, section, departments(name, code), academic_years(label), semesters(label, semester_number))')
          .eq('user_id', user!.id)
          .eq('is_active', true),
        supabase
          .from('events')
          .select('id', { count: 'exact', head: true })
          .eq('event_head_id', user!.id),
      ]);
      const ciClassList = (ciRows ?? [])
        .map((row) => row.classes as {
          id?: string;
          display_name?: string;
          year_of_study?: number;
          section?: string;
          departments?: { name?: string; code?: string } | null;
          academic_years?: { label?: string } | null;
          semesters?: { label?: string; semester_number?: number } | null;
        } | null)
        .filter((c): c is NonNullable<typeof c> & { id: string } => Boolean(c?.id));

      const classIds = ciClassList.map((c) => c.id);
      const countByClass = new Map<string, number>();
      if (classIds.length > 0) {
        const { data: stRows } = await supabase
          .from('students')
          .select('class_id')
          .in('class_id', classIds)
          .eq('is_active', true);
        for (const st of (stRows ?? []) as Array<{ class_id?: string | null }>) {
          if (st.class_id) countByClass.set(st.class_id, (countByClass.get(st.class_id) ?? 0) + 1);
        }
      }

      const deptObj = fac?.departments as { name?: string; code?: string } | null;
      return {
        staffId: fac?.staff_id ?? null,
        designation: fac?.designation ?? null,
        departmentName: deptObj?.name ?? 'Information Technology',
        menteeCount: menteeCount ?? 0,
        ciClasses: ciClassList.map((c) => ({
          id: c.id,
          displayName: c.display_name || `Year ${c.year_of_study ?? ''} - Sec ${c.section ?? ''}`.trim(),
          department: c.departments?.name || 'Information Technology',
          yearOfStudy: c.year_of_study,
          semester: c.semesters?.semester_number ? `Sem ${c.semesters.semester_number}` : (c.semesters?.label || '—'),
          section: c.section || '—',
          academicYear: c.academic_years?.label || '—',
          studentCount: countByClass.get(c.id) ?? 0,
        })),
        eventCount: eventCount ?? 0,
      };
    },
  });

  const pushSyncQuery = useQuery({
    queryKey: ['my-push-subscription-state', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data: rows } = await supabase
        .from('push_subscriptions')
        .select('id, endpoint, is_active')
        .eq('user_id', user!.id);
      const activeRows = (rows ?? []).filter((r) => r.is_active);
      const anyInactive = (rows ?? []).some((r) => !r.is_active);
      let browserSubEndpoint: string | null = null;
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        browserSubEndpoint = sub?.endpoint ?? null;
      }
      return {
        activeCount: activeRows.length,
        hasInactiveOnly: activeRows.length === 0 && anyInactive,
        browserSubEndpoint,
      };
    },
  });

  if (!user) return null;

  const handleEnrollPhone = async () => {
    const normalized = toNormalizedIndianPhone(phone);
    if (!normalized) {
      toast.error('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    try {
      const { error } = await supabase.auth.updateUser({ phone: normalized });
      if (error) {
        toast.error(
          `Phone OTP could not be dispatched (${error.message}). Verify SMS provider configuration.`,
        );
        return;
      }
      setOtpPending(true);
      toast.success(`Verification OTP sent to ${normalized}.`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleVerifyPhone = async () => {
    const normalized = toNormalizedIndianPhone(phone);
    if (!normalized) return;
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: normalized,
        token: otp.trim(),
        type: 'phone_change',
      });
      if (error) throw error;
      await supabase
        .from('profiles')
        .update({ phone_number: normalized, phone_verified: true })
        .eq('id', user.id);
      setOtpPending(false);
      await refreshProfile();
      toast.success('Phone number verified.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const syncPushSubscription = async (requestPermissionIfNeeded: boolean): Promise<boolean> => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      toast.error('Web Push is not supported in this browser. On iPhone, add PassProof to Home Screen first.');
      return false;
    }

    let vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim();
    if (!vapidPublicKey) {
      const { data: cfg } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'vapid_public_key')
        .maybeSingle();
      if (cfg?.value) vapidPublicKey = String(cfg.value).replace(/"/g, '').trim();
    }
    if (!vapidPublicKey) {
      toast.error('VAPID public key is not configured.');
      return false;
    }

    const perm = requestPermissionIfNeeded ? await Notification.requestPermission() : Notification.permission;
    setPushStatus(perm);
    if (perm !== 'granted') {
      if (requestPermissionIfNeeded) toast.error('Notification permission was not granted.');
      return false;
    }

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    }

    const subJson = sub.toJSON();
    const { error: upErr } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: user.id,
        endpoint: sub.endpoint,
        p256dh: subJson.keys?.p256dh || '',
        auth_secret: subJson.keys?.auth || '',
        user_agent: navigator.userAgent,
        platform: navigator.platform || 'web',
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,endpoint' },
    );
    if (upErr) throw upErr;
    await pushSyncQuery.refetch();
    return true;
  };

  const handleEnableWebPush = async () => {
    setPushBusy(true);
    try {
      const ok = await syncPushSubscription(true);
      if (ok) toast.success('Background push notifications enabled for this device.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableWebPush = async () => {
    setPushBusy(true);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await supabase
            .from('push_subscriptions')
            .update({ is_active: false })
            .eq('user_id', user.id)
            .eq('endpoint', sub.endpoint);
          await sub.unsubscribe();
        }
      }
      await supabase
        .from('push_subscriptions')
        .update({ is_active: false })
        .eq('user_id', user.id);
      await pushSyncQuery.refetch();
      toast.success('Push notifications disabled on this device.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushBusy(true);
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        await syncPushSubscription(false);
      }

      const { data, error } = await supabase.functions.invoke('send-web-push', {
        body: {
          action: 'test',
          title: 'REC PassProof — Test Alert',
          body: 'Background Web Push notifications are active on this device.',
          url: 'https://rec-od-pass.vercel.app/notifications',
        },
      });
      if (error) throw error;
      if (data?.sent > 0) {
        toast.success(`Test push accepted by push service for ${data.sent} active device(s).`);
      } else {
        toast.warning(
          data?.message ||
            'Setup Required: Click Enable / Reconnect Notifications to register this device.',
        );
      }
      await pushSyncQuery.refetch();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editFullName.trim() || editFullName.trim().length < 2) {
      toast.error('Full name must be at least 2 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      const { error } = await supabase.rpc('update_my_profile', {
        p_full_name: editFullName.trim(),
        p_phone_number: editPhone.trim() || null,
        p_address: editAddress.trim() || null,
      });
      if (error) throw error;
      await refreshProfile();
      setEditingProfile(false);
      toast.success('Profile updated successfully.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <AppShell title="My Profile & Security" hideAutoHeader>
      <div className="space-y-4">
        <PageHeaderBanner
          title={user.full_name}
          description="Institutional profile, academic assignments, password security, and notification preferences."
          roleLabel={`${ROLE_LABELS[user.role]} Profile`}
          icon={User}
          variant="compact"
        />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Identity & Profile Photo Card */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            {isAdmin ? (
              <AvatarUploadCard
                userId={user.id}
                fullName={user.full_name}
                avatarUrl={user.avatar_url}
                onUpdated={refreshProfile}
              />
            ) : (
              <div className="flex items-center gap-3">
                {user.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.full_name}
                    className="h-14 w-14 rounded-full object-cover border-2 border-[#E9B949]"
                  />
                ) : (
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-container text-base font-extrabold text-white">
                    {getAvatarInitials(user.full_name)}
                  </span>
                )}
                <div>
                  <p className="text-sm font-extrabold text-text-primary">{user.full_name}</p>
                  <p className="text-[11px] text-text-muted">{ROLE_LABELS[user.role]}</p>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Badge variant="lavender">{ROLE_LABELS[user.role]}</Badge>
              {isAdmin && !editingProfile && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditFullName(user.full_name || '');
                    setEditPhone(user.phone_number || '');
                    setEditAddress(user.address || '');
                    setEditingProfile(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Profile
                </Button>
              )}
            </div>
          </div>

          {!isAdmin && (
            <div className="rounded-lg border border-[#E7B4FF]/70 bg-[#FBF7FE] px-3 py-2 text-[11px] font-medium text-[#681B91] flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>Contact the administrator to update your profile information.</span>
            </div>
          )}

          {isAdmin && editingProfile && (
            <form onSubmit={handleSaveProfile} className="rounded-xl border border-[#E7B4FF] bg-[#FBF7FE] p-3.5 space-y-3">
              <div className="space-y-1">
                <Label htmlFor="edit-profile-name">Full Name</Label>
                <Input
                  id="edit-profile-name"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-profile-phone">Contact Phone</Label>
                <Input
                  id="edit-profile-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+91 9876543210"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-profile-address">Address</Label>
                <Input
                  id="edit-profile-address"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  placeholder="City / Residential address"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setEditingProfile(false)} disabled={savingProfile}>
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={savingProfile}>
                  <Save className="h-3.5 w-3.5" />
                  {savingProfile ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-[10px] uppercase text-text-muted block">Full Name</span>
              <span className="font-bold text-text-primary">{user.full_name}</span>
            </div>
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-[10px] uppercase text-text-muted block">Institutional Email</span>
              <span className="font-semibold text-text-primary break-all">{user.email}</span>
            </div>

            {isStudent && studentAcademicQuery.data?.student ? (
              <>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Register Number</span>
                  <span className="font-mono font-bold text-primary-container">
                    {studentAcademicQuery.data.student.register_no}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Roll Number</span>
                  <span className="font-mono font-bold text-text-primary">
                    {studentAcademicQuery.data.student.roll_no}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Department</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.departments?.name ?? '-'}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Academic Year</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.academic_years?.label ?? '-'}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Year of Study</span>
                  <span className="font-semibold text-text-primary">
                    {['', 'I Year', 'II Year', 'III Year', 'IV Year'][studentAcademicQuery.data.student.year_of_study] || `Year ${studentAcademicQuery.data.student.year_of_study}`}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Semester</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.semesters?.semester_number
                      ? `Semester ${studentAcademicQuery.data.student.semesters.semester_number} (${studentAcademicQuery.data.student.semesters.semester_number % 2 === 0 ? 'Even' : 'Odd'})`
                      : studentAcademicQuery.data.student.semesters?.label ?? '-'}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Class</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.class_name}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Section</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.section}
                  </span>
                </div>
              </>
            ) : (
              <>
                {staffIdentityQuery.data?.staff_id && (
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-[10px] uppercase text-text-muted block">Faculty / Staff ID</span>
                    <span className="font-mono font-bold text-primary-container">
                      {staffIdentityQuery.data.staff_id}
                    </span>
                  </div>
                )}
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Department</span>
                  <span className="font-semibold text-text-primary">
                    {staffIdentityQuery.data?.departments?.name ?? 'Institutional Administration'}
                  </span>
                </div>
                <div className="sm:col-span-2 rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block mb-1">Assigned Roles</span>
                  <div className="flex flex-wrap gap-1.5">
                    {user.roles.map((r) => (
                      <Badge key={r.role} variant={r.role === user.role ? 'gold' : 'lavender'}>
                        {ROLE_LABELS[r.role]}
                      </Badge>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg bg-surface-container-low p-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-status-approved">
              <ShieldCheck className="h-4 w-4" />
              Account Active
            </span>
            <Link to="/change-password">
              <Button variant="outline" size="sm">
                <KeyRound className="h-4 w-4" />
                Change Password
              </Button>
            </Link>
          </div>
        </div>

        {/* Student-Only: My Academic Authorities & My Subject Faculty */}
        {isStudent && studentAcademicQuery.data && (
          <>
            <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-primary-container" />
                <h3 className="text-sm font-bold text-text-primary">My Academic Authorities</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {[
                  { roleTitle: 'HOD', fallbackName: studentAcademicQuery.data.authorities.hod, details: studentAcademicQuery.data.authorities.hodDetails },
                  { roleTitle: 'AHOD', fallbackName: studentAcademicQuery.data.authorities.ahod, details: studentAcademicQuery.data.authorities.ahodDetails },
                  { roleTitle: 'Class Incharge', fallbackName: studentAcademicQuery.data.authorities.ci, details: studentAcademicQuery.data.authorities.ciDetails },
                  { roleTitle: 'Mentor', fallbackName: studentAcademicQuery.data.authorities.mentor, details: studentAcademicQuery.data.authorities.mentorDetails },
                ].map((auth) => {
                  const displayName = auth.details?.name || auth.fallbackName || 'Unassigned';
                  return (
                    <div key={auth.roleTitle} className="rounded-xl border border-border-subtle bg-surface-container-low p-3 space-y-1.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-container text-xs font-bold text-white">
                          {getAvatarInitials(displayName)}
                        </span>
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#681B91] block">
                            {auth.roleTitle}
                          </span>
                          <span className="font-bold text-text-primary block truncate">{displayName}</span>
                        </div>
                      </div>
                      {auth.details?.designation && (
                        <p className="text-[11px] text-text-muted">{auth.details.designation}</p>
                      )}
                      {auth.details?.department && (
                        <p className="text-[11px] text-text-muted truncate">{auth.details.department}</p>
                      )}
                      {auth.details?.email && (
                        <p className="text-[11px] font-mono text-primary-container truncate">{auth.details.email}</p>
                      )}
                    </div>
                  );
                })}

                {studentAcademicQuery.data.authorities.eventHeads.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border-subtle bg-surface-container-low p-3 space-y-1 flex flex-col justify-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#681B91]">Event Head</span>
                    <span className="font-semibold text-text-muted">No Event Head currently assigned</span>
                  </div>
                ) : (
                  studentAcademicQuery.data.authorities.eventHeads.map((eh) => (
                    <EventHeadAuthorityCard key={eh.user_id} eh={eh} />
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3 lg:col-span-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary-container" />
                <h3 className="text-sm font-bold text-text-primary">My Subject Faculty</h3>
              </div>
              {studentAcademicQuery.data.subjectFaculty.length === 0 ? (
                <p className="text-xs text-text-muted">No subject mappings found for the current semester.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  {studentAcademicQuery.data.subjectFaculty.map((sf, idx) => (
                    <div key={`${sf.code}-${idx}`} className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-primary-container">{sf.code}</span>
                        <div className="flex items-center gap-1.5">
                          {sf.teachingGroup && (
                            <Badge variant="lavender">{sf.teachingGroup}</Badge>
                          )}
                          <span className="text-[10px] font-mono text-text-muted">{sf.staffId}</span>
                        </div>
                      </div>
                      <p className="font-bold text-text-primary">{sf.name}</p>
                      <p className="text-text-primary font-semibold flex items-center gap-1">
                        <Building2 className="h-3 w-3 text-[#681B91]" />
                        {sf.facultyName}
                      </p>
                      {sf.designation && (
                        <p className="text-[11px] text-text-muted">{sf.designation}</p>
                      )}
                      {sf.facultyEmail && (
                        <p className="text-[11px] font-mono text-primary-container truncate">{sf.facultyEmail}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* Staff-Only Right Column: Professional Designation, Roles & Responsibilities */}
        {!isStudent && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-4 w-4 text-primary-container" />
                  <h3 className="text-sm font-bold text-text-primary">
                    Professional Details &amp; Responsibilities
                  </h3>
                </div>
                <Badge variant="gold">{ROLE_LABELS[user.role]}</Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Staff ID</span>
                  <span className="font-mono font-bold text-primary-container">
                    {staffProfileQuery.data?.staffId || (isAdmin ? 'ADMIN' : 'Not Assigned')}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Designation</span>
                  <span className="font-bold text-text-primary">
                    {staffProfileQuery.data?.designation || (isAdmin ? 'System Administrator' : 'Not Configured')}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5 sm:col-span-2">
                  <span className="text-[10px] uppercase text-text-muted block">Department</span>
                  <span className="font-semibold text-text-primary">
                    {staffProfileQuery.data?.departmentName || 'Information Technology'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted block">
                  Assigned System Roles ({user.roles.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {user.roles.map((r) => (
                    <Badge
                      key={r.role}
                      variant={r.role === user.role ? 'approved' : 'lavender'}
                    >
                      {ROLE_LABELS[r.role]}
                      {r.role === user.role ? ' (Active)' : ''}
                    </Badge>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface-container-low p-3 space-y-1.5 text-xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#681B91] block">
                  Active Academic Responsibilities
                </span>
                {staffProfileQuery.isError ? (
                  <p className="text-red-700">Unable to load responsibility summary.</p>
                ) : (
                  <ul className="space-y-1 text-text-primary">
                    {hasTeachingRole && teachingQuery.data && (
                      <li>• Teaching Assignments: <strong>{teachingQuery.data.length}</strong> mapped session(s)</li>
                    )}
                    {user.roles.some((r) => r.role === 'class_incharge') && (
                      <li className="space-y-1">
                        <div>
                          • Class Incharge:{' '}
                          {staffProfileQuery.data?.ciClasses.length ? (
                            <strong>
                              {staffProfileQuery.data.ciClasses.map((c) => c.displayName).join(', ')}
                            </strong>
                          ) : (
                            <strong className="text-text-muted">No Class Assigned</strong>
                          )}
                        </div>
                        {staffProfileQuery.data?.ciClasses.map((c) => (
                          <div
                            key={c.id}
                            className="ml-3 rounded-lg border border-border-subtle bg-white px-2.5 py-1.5 text-[11px] text-text-secondary flex flex-wrap gap-x-3 gap-y-0.5"
                          >
                            <span>Dept: <strong>{c.department}</strong></span>
                            <span>Year: <strong>{c.yearOfStudy ?? '—'}</strong></span>
                            <span>{c.semester}</span>
                            <span>Sec: <strong>{c.section}</strong></span>
                            <span>AY: <strong>{c.academicYear}</strong></span>
                            <span>Students: <strong>{c.studentCount}</strong></span>
                          </div>
                        ))}
                      </li>
                    )}
                    {user.roles.some((r) => r.role === 'mentor') && (
                      <li>
                        • Assigned Mentees: <strong>{staffProfileQuery.data?.menteeCount ?? 0}</strong> student(s)
                      </li>
                    )}
                    {user.roles.some((r) => r.role === 'event_head') && (
                      <li>
                        • Managed Events: <strong>{staffProfileQuery.data?.eventCount ?? 0}</strong> event(s)
                      </li>
                    )}
                    {user.roles.some((r) => r.role === 'ahod' || r.role === 'hod') && (
                      <li>• Department Authority: <strong>Information Technology Approval Oversight</strong></li>
                    )}
                    {isAdmin && (
                      <li>• System Administration: <strong>IT Users, Academic Setup, Support &amp; Audit Control</strong></li>
                    )}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border-subtle">
              <Link to="/support">
                <Button variant="outline" size="sm">
                  <LifeBuoy className="h-4 w-4" />
                  Help &amp; Support
                </Button>
              </Link>
              <Link to="/change-password">
                <Button variant="outline" size="sm">
                  <KeyRound className="h-4 w-4" />
                  Change Password
                </Button>
              </Link>
            </div>
          </div>
        )}

        {/* Faculty & Staff: My Teaching Assignments (Req 10) */}
        {!isStudent && hasTeachingRole && (
          <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GraduationCap className="h-4 w-4 text-primary-container" />
                <h3 className="text-sm font-bold text-text-primary">My Teaching Assignments</h3>
              </div>
              {teachingQuery.data && teachingQuery.data.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <Badge variant="lavender">
                    {new Set(teachingQuery.data.map((t) => t.subject_code)).size} Subjects
                  </Badge>
                  <Badge variant="gold">
                    {new Set(teachingQuery.data.map((t) => t.class_name || t.section || 'Class')).size} Classes
                  </Badge>
                  <Badge variant="muted">
                    {new Set(teachingQuery.data.map((t) => t.teaching_group)).size} Teaching Groups
                  </Badge>
                </div>
              )}
            </div>
            {teachingQuery.isLoading ? (
              <p className="text-xs text-text-muted">Loading teaching assignments...</p>
            ) : (teachingQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-text-muted">No active subject teaching assignments mapped for your Staff ID.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {(teachingQuery.data ?? []).map((ta, idx) => (
                  <div
                    key={`${ta.subject_code}-${ta.teaching_group}-${ta.class_name || ''}-${idx}`}
                    className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-primary-container">{ta.subject_code}</span>
                      <div className="flex items-center gap-1">
                        <Badge variant="gold">{ta.subject_type}</Badge>
                        <Badge variant="lavender">{ta.teaching_group}</Badge>
                      </div>
                    </div>
                    <p className="font-bold text-text-primary">{ta.subject_name}</p>
                    <p className="text-[11px] text-text-muted">{ta.department_name}</p>
                    <p className="text-[11px] font-semibold text-text-primary">
                      {ta.academic_year_label} • {ta.year_of_study ? `Year ${ta.year_of_study} • ` : ''}
                      {ta.semester_label || `Sem ${ta.semester_number}`}
                    </p>
                    {(ta.class_name || ta.section) && (
                      <p className="text-[11px] text-text-muted">
                        Class: {ta.class_name || `Sec ${ta.section}`}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Phone OTP Verification Card */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Phone className="h-4 w-4 text-primary-container" />
              <h3 className="text-sm font-bold text-text-primary">Phone OTP Enrollment</h3>
            </div>
            <Badge variant={user.phone_verified ? 'approved' : 'muted'}>
              {user.phone_verified ? 'Verified' : 'Not Verified'}
            </Badge>
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-phone">Mobile Number (India +91)</Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <PhoneInput
                id="profile-phone"
                value={phone}
                onChange={setPhone}
              />
              <Button type="button" variant="outline" onClick={handleEnrollPhone} className="shrink-0">
                Send OTP
              </Button>
            </div>
          </div>
          {otpPending && (
            <div className="flex gap-2">
              <Input
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
              />
              <Button type="button" onClick={handleVerifyPhone}>
                Verify
              </Button>
            </div>
          )}
        </div>

        {/* Background Web Push Card */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
          {(() => {
            const activeCount = pushSyncQuery.data?.activeCount ?? 0;
            const hasInactiveOnly = pushSyncQuery.data?.hasInactiveOnly ?? false;
            const statusLabel =
              pushStatus === 'denied'
                ? 'Blocked'
                : pushStatus === 'granted' && activeCount > 0
                  ? 'Active'
                  : pushStatus === 'granted'
                    ? 'Setup Required'
                    : hasInactiveOnly
                      ? 'Disabled'
                      : 'Setup Required';
            const badgeVariant =
              statusLabel === 'Active'
                ? 'approved'
                : statusLabel === 'Blocked'
                  ? 'rejected'
                  : 'pending';
            return (
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <BellRing className="h-4 w-4 text-primary-container" />
                    <h3 className="text-sm font-bold text-text-primary">Background Web Push</h3>
                  </div>
                  <Badge variant={badgeVariant}>{statusLabel}</Badge>
                </div>
                <p className="text-xs text-text-muted">
                  Receive real-time approval, pass issuance, and timetable-specific OD alerts even when
                  PassProof is closed.
                </p>
                {statusLabel === 'Blocked' && (
                  <p className="text-[11px] text-red-700 bg-red-50 rounded-lg px-2.5 py-1.5">
                    Notifications are blocked in browser settings. Enable notifications for this site in your browser/device settings.
                  </p>
                )}
                {statusLabel === 'Setup Required' && (
                  <p className="text-[11px] text-[#795900] bg-[#FFF8E1] rounded-lg px-2.5 py-1.5">
                    Permission is granted, or subscription is not yet linked to this session. Click{' '}
                    <strong>{pushStatus === 'granted' ? 'Reconnect Notifications' : 'Enable Push Notifications'}</strong>.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" onClick={handleEnableWebPush} disabled={pushBusy}>
                    {pushBusy
                      ? 'Working...'
                      : pushStatus === 'granted' && activeCount === 0
                        ? 'Reconnect Notifications'
                        : 'Enable Push Notifications'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={handleSendTestPush} disabled={pushBusy}>
                    Send Test Notification
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={handleDisableWebPush} disabled={pushBusy}>
                    Disable
                  </Button>
                </div>
              </>
            );
          })()}
        </div>

        {/* Install App & iOS Guide */}
        <InstallAppSection />
      </div>
      </div>
    </AppShell>
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function EventHeadAuthorityCard({
  eh,
}: {
  eh: {
    user_id: string;
    name: string;
    designation?: string;
    department?: string;
    email?: string;
    avatar_url?: string | null;
    event_name?: string | null;
    events?: Array<{ id: string; event_name: string }>;
  };
}) {
  const [expanded, setExpanded] = useState(false);
  const eventsList = useMemo(() => {
    if (Array.isArray(eh.events) && eh.events.length > 0) {
      const seen = new Set<string>();
      return eh.events.filter((ev) => {
        if (!ev?.id || seen.has(ev.id)) return false;
        seen.add(ev.id);
        return true;
      });
    }
    if (eh.event_name) {
      return eh.event_name
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name, i) => ({ id: `${eh.user_id}-${i}`, event_name: name }));
    }
    return [];
  }, [eh.events, eh.event_name, eh.user_id]);

  const visibleEvents = expanded ? eventsList : eventsList.slice(0, 3);

  return (
    <div className="rounded-xl border border-[#E7B4FF] bg-[#FBF7FE] p-3 space-y-1.5">
      <div className="flex items-center gap-2.5">
        {eh.avatar_url ? (
          <img
            src={eh.avatar_url}
            alt={eh.name}
            className="h-9 w-9 shrink-0 rounded-full object-cover border border-[#E9B949]"
          />
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#B78103] text-xs font-bold text-white">
            {getAvatarInitials(eh.name)}
          </span>
        )}
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#B78103] block">
            Event Head
          </span>
          <span className="font-bold text-text-primary block truncate">{eh.name}</span>
        </div>
      </div>
      {eh.designation && <p className="text-[11px] text-text-muted">{eh.designation}</p>}
      {eh.department && <p className="text-[11px] text-text-muted truncate">{eh.department}</p>}
      {eh.email && (
        <p className="text-[11px] font-mono text-primary-container truncate">{eh.email}</p>
      )}
      <div className="pt-1 border-t border-[#E7B4FF]/60 space-y-1">
        <p className="text-[11px] font-bold text-primary">
          Associated Events: {eventsList.length}
        </p>
        <ul className="space-y-0.5 text-[11px] text-text-primary">
          {visibleEvents.map((ev: { id: string; event_name: string }) => (
            <li key={ev.id} className="leading-snug">
              • {ev.event_name}
            </li>
          ))}
        </ul>
        {eventsList.length > 3 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[11px] font-bold text-primary-container hover:underline"
          >
            {expanded ? 'Show fewer events' : `View All Events (${eventsList.length})`}
          </button>
        )}
      </div>
    </div>
  );
}

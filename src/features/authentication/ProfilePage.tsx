import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BellRing, BookOpen, Building2, KeyRound, Phone, ShieldCheck, Users } from 'lucide-react';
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
import { InstallAppSection } from '@/components/shared/PwaInstallPrompt';
import { PhoneInput, toNormalizedIndianPhone } from '@/components/shared/PhoneInput';
import { extractErrorMessage } from '@/lib/utils';

export function ProfilePage() {
  const { user, refreshProfile } = useAuth();
  const [phone, setPhone] = useState(user?.phone_number || '');
  const [otp, setOtp] = useState('');
  const [otpPending, setOtpPending] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const isStudent = user?.role === 'student';

  const studentAcademicQuery = useQuery({
    queryKey: ['profile-student-academic', user?.id],
    enabled: Boolean(user?.id && isStudent && isSupabaseConfigured),
    queryFn: async () => {
      const { data: st, error } = await supabase
        .from('students')
        .select('id, roll_no, year_of_study, section, department_id, class_id, departments(name), academic_years(label), semesters(label, semester_number)')
        .eq('user_id', user!.id)
        .maybeSingle();
      if (error || !st) return null;

      const [ciRes, menRes, authRes, subjRes] = await Promise.all([
        st.class_id
          ? supabase
              .from('class_admin_assignments')
              .select('profiles!class_admin_assignments_user_id_fkey(full_name)')
              .eq('class_id', st.class_id)
              .eq('is_active', true)
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from('mentor_assignments')
          .select('profiles!mentor_assignments_mentor_user_id_fkey(full_name)')
          .eq('student_id', st.id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('department_authority_assignments')
          .select('authority_role, profiles!department_authority_assignments_user_id_fkey(full_name)')
          .eq('department_id', st.department_id)
          .eq('is_active', true),
        supabase
          .from('student_subject_assignments')
          .select('subject_offering_id, subject_offerings(subjects(subject_code, subject_name), faculty_subject_assignments(faculty(full_name, staff_id)))')
          .eq('student_id', st.id),
      ]);

      const authRows = (authRes.data ?? []) as Array<{
        authority_role: string;
        profiles?: { full_name?: string } | null;
      }>;

      const subjectFaculty = ((subjRes.data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const off = row.subject_offerings as {
          subjects?: { subject_code?: string; subject_name?: string } | null;
          faculty_subject_assignments?: Array<{ faculty?: { full_name?: string; staff_id?: string } | null }> | null;
        } | null;
        const fac = off?.faculty_subject_assignments?.[0]?.faculty;
        return {
          code: off?.subjects?.subject_code ?? '-',
          name: off?.subjects?.subject_name ?? 'Subject',
          facultyName: fac?.full_name ?? 'Assigned Faculty',
          staffId: fac?.staff_id ?? '-',
        };
      });

      return {
        student: st as unknown as {
          roll_no: string;
          year_of_study: number;
          section: string;
          departments?: { name?: string } | null;
          academic_years?: { label?: string } | null;
          semesters?: { label?: string; semester_number?: number } | null;
        },
        authorities: {
          ci: (ciRes.data as { profiles?: { full_name?: string } | null } | null)?.profiles?.full_name ?? 'Unassigned',
          mentor: (menRes.data as { profiles?: { full_name?: string } | null } | null)?.profiles?.full_name ?? 'Unassigned',
          ahod: authRows.find((r) => r.authority_role === 'ahod' || r.authority_role === 'department_head')?.profiles?.full_name ?? 'Unassigned',
          hod: authRows.find((r) => r.authority_role === 'hod')?.profiles?.full_name ?? 'Unassigned',
        },
        subjectFaculty,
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

  const handleEnableWebPush = async () => {
    const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim();
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      toast.error('Web Push is not supported in this browser.');
      return;
    }
    if (!vapidPublicKey) {
      toast.error(
        'VITE_VAPID_PUBLIC_KEY is not configured. See DEPLOYMENT.md for VAPID Web Push setup.',
      );
      return;
    }

    setPushBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPushStatus(perm);
      if (perm !== 'granted') {
        toast.error('Notification permission was not granted.');
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });

      const subJson = sub.toJSON();
      await supabase.from('push_subscriptions').upsert(
        {
          user_id: user.id,
          endpoint: sub.endpoint,
          p256dh: subJson.keys?.p256dh || '',
          auth_secret: subJson.keys?.auth || '',
          user_agent: navigator.userAgent,
          is_active: true,
        },
        { onConflict: 'user_id,endpoint' },
      );

      toast.success('Background push notifications enabled for this device.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <AppShell title="My Profile & Security">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Identity & Profile Photo Card */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <AvatarUploadCard
              userId={user.id}
              fullName={user.full_name}
              avatarUrl={user.avatar_url}
              onUpdated={refreshProfile}
            />
            <Badge variant="lavender">{ROLE_LABELS[user.role]}</Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-[10px] uppercase text-text-muted block">Full Name</span>
              <span className="font-bold text-text-primary">{user.full_name}</span>
            </div>
            <div className="rounded-lg bg-surface-container-low p-2.5">
              <span className="text-[10px] uppercase text-text-muted block">Email</span>
              <span className="font-semibold text-text-primary break-all">{user.email}</span>
            </div>

            {isStudent && studentAcademicQuery.data?.student ? (
              <>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Register Number</span>
                  <span className="font-mono font-bold text-primary-container">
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
                  <span className="text-[10px] uppercase text-text-muted block">Academic Year &amp; Year</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.academic_years?.label ?? '-'} • Year{' '}
                    {studentAcademicQuery.data.student.year_of_study}
                  </span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Semester &amp; Section</span>
                  <span className="font-semibold text-text-primary">
                    {studentAcademicQuery.data.student.semesters?.label ?? '-'} • Sec{' '}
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
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Class Incharge</span>
                  <span className="font-bold text-text-primary">{studentAcademicQuery.data.authorities.ci}</span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">Mentor</span>
                  <span className="font-bold text-text-primary">{studentAcademicQuery.data.authorities.mentor}</span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">AHOD</span>
                  <span className="font-bold text-text-primary">{studentAcademicQuery.data.authorities.ahod}</span>
                </div>
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <span className="text-[10px] uppercase text-text-muted block">HOD</span>
                  <span className="font-bold text-text-primary">{studentAcademicQuery.data.authorities.hod}</span>
                </div>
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
                    <div key={`${sf.code}-${idx}`} className="rounded-lg border border-border-subtle bg-surface-container-low p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-primary-container">{sf.code}</span>
                        <span className="text-[10px] font-mono text-text-muted">{sf.staffId}</span>
                      </div>
                      <p className="font-bold text-text-primary mt-0.5">{sf.name}</p>
                      <p className="text-text-muted mt-0.5 flex items-center gap-1">
                        <Building2 className="h-3 w-3" />
                        {sf.facultyName}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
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
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-primary-container" />
              <h3 className="text-sm font-bold text-text-primary">Background Web Push</h3>
            </div>
            <Badge variant={pushStatus === 'granted' ? 'approved' : 'muted'}>
              {pushStatus}
            </Badge>
          </div>
          <p className="text-xs text-text-muted">
            Receive real-time approval, pass issuance, and timetable-specific OD alerts even when
            PassProof is closed.
          </p>
          <Button type="button" onClick={handleEnableWebPush} disabled={pushBusy}>
            {pushBusy ? 'Subscribing...' : 'Enable Push Notifications on This Device'}
          </Button>
        </div>

        {/* Install App & iOS Guide */}
        <InstallAppSection />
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

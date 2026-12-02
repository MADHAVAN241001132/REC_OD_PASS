import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, KeyRound, Phone, ShieldCheck, User } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/layouts/AppShell';
import { useAuth } from '@/contexts/AuthContext';
import { ROLE_LABELS } from '@/lib/constants';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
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
        {/* Identity Card */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-rec-lavender text-primary-container">
                <User className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-bold text-text-primary">{user.full_name}</h2>
                <p className="text-xs text-text-muted">{user.email}</p>
              </div>
            </div>
            <Badge variant="lavender">{ROLE_LABELS[user.role]}</Badge>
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

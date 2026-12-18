import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, Phone, ShieldAlert } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { extractErrorMessage } from '@/lib/utils';

export function ForgotPasswordPage() {
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleEmailReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!isSupabaseConfigured) {
      setErrorMsg('Supabase is not configured in this environment.');
      return;
    }
    setBusy(true);
    try {
      const redirectTo = `${window.location.origin}/change-password`;
      await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
      // Generic message so we never leak whether an account exists
      setStatusMsg(
        'If an active institutional account matches that email, a password recovery link has been dispatched.',
      );
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!isSupabaseConfigured) {
      setErrorMsg('SMS Phone OTP provider is not configured in this environment.');
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone: phone.trim() });
      if (error) {
        setErrorMsg(
          `Phone OTP unavailable: ${error.message}. Please use institutional email recovery or contact your Administrator.`,
        );
        return;
      }
      setOtpSent(true);
      setCountdown(60);
      const timer = window.setInterval(() => {
        setCountdown((c) => {
          if (c <= 1) {
            window.clearInterval(timer);
            return 0;
          }
          return c - 1;
        });
      }, 1000);
      setStatusMsg('OTP dispatched to your verified phone number.');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: phone.trim(),
        token: otpCode.trim(),
        type: 'sms',
      });
      if (error) throw error;
      window.location.href = '/change-password';
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip overflow-y-auto bg-canvas-base flex items-center justify-center px-4 py-6 pt-safe pb-safe">
      <div className="w-full max-w-[440px] space-y-4">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-container hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Sign In
        </Link>

        <div className="rounded-xl bg-surface-white border border-border-subtle p-6 shadow-rec-card space-y-4">
          <div className="flex items-center gap-3">
            <img src="/icons/icon-192.png" alt="REC" className="h-10 w-10 rounded-lg" />
            <div>
              <h1 className="text-lg font-bold text-primary">Account Recovery</h1>
              <p className="text-xs text-text-muted">Reset your PassProof password securely</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-1">
            <button
              type="button"
              onClick={() => setMode('email')}
              className={`rounded-md py-2 text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px] ${
                mode === 'email' ? 'bg-primary-container text-white' : 'text-text-muted'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Email Recovery
            </button>
            <button
              type="button"
              onClick={() => setMode('phone')}
              className={`rounded-md py-2 text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[40px] ${
                mode === 'phone' ? 'bg-primary-container text-white' : 'text-text-muted'
              }`}
            >
              <Phone className="h-3.5 w-3.5" />
              Phone OTP
            </button>
          </div>

          {mode === 'email' ? (
            <form onSubmit={handleEmailReset} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="recovery-email">Official Institutional Email</Label>
                <Input
                  id="recovery-email"
                  type="email"
                  required
                  placeholder="name@rajalakshmi.edu.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Sending...' : 'Send Recovery Link'}
              </Button>
            </form>
          ) : (
            <form onSubmit={otpSent ? handleVerifyOtp : handleSendOtp} className="space-y-4">
              <div className="rounded-lg bg-surface-container-low p-3 text-xs text-text-muted flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 text-secondary shrink-0 mt-0.5" />
                <span>
                  Phone OTP requires a verified phone number on your profile and an active Supabase
                  SMS provider. If unavailable, use Email Recovery or Administrator reset.
                </span>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="recovery-phone">Verified Phone Number (E.164)</Label>
                <Input
                  id="recovery-phone"
                  type="tel"
                  required
                  placeholder="+919876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={otpSent}
                />
              </div>
              {otpSent && (
                <div className="space-y-1.5">
                  <Label htmlFor="otp-code">6-Digit OTP</Label>
                  <Input
                    id="otp-code"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="Enter 6-digit OTP"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                  />
                </div>
              )}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Processing...' : otpSent ? 'Verify OTP & Continue' : 'Send OTP'}
              </Button>
              {otpSent && countdown > 0 && (
                <p className="text-center text-xs text-text-muted">
                  Resend available in {countdown}s
                </p>
              )}
            </form>
          )}

          {statusMsg && (
            <div className="rounded-lg bg-[#E8F5E9] border border-[#C8E6C9] p-3 text-xs text-[#1E7E34]">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div role="alert" className="rounded-lg bg-[#FFEBEE] border border-[#FFCDD2] p-3 text-xs text-[#D32F2F]">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  completeResetWithToken,
  retrieveTempPassword,
  validateResetToken,
  type RetrieveTempPasswordResponse,
  type ValidateTokenResponse,
} from '@/services/passwordRecoveryService';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/shared/PasswordInput';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = (searchParams.get('token') || '').trim();
  const tempToken = (searchParams.get('temp_token') || '').trim();

  const [checking, setChecking] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<ValidateTokenResponse | null>(null);
  const [tempInfo, setTempInfo] = useState<RetrieveTempPasswordResponse | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    if (tempToken) {
      retrieveTempPassword(tempToken)
        .then((res) => {
          if (active) setTempInfo(res);
        })
        .catch(() => {
          if (active) setTempInfo({ valid: false, reason: 'invalid' });
        })
        .finally(() => {
          if (active) setChecking(false);
        });
      return () => {
        active = false;
      };
    }

    if (!token) {
      setTokenInfo({ valid: false, reason: 'missing' });
      setChecking(false);
      return;
    }
    validateResetToken(token)
      .then((res) => {
        if (active) setTokenInfo(res);
      })
      .catch(() => {
        if (active) setTokenInfo({ valid: false, reason: 'invalid' });
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [token, tempToken]);

  const policy = tokenInfo?.policy ?? {
    minLength: 8,
    requireUpper: true,
    requireLower: true,
    requireNumber: true,
    requireSpecial: true,
  };

  const checks = useMemo(() => {
    return [
      { label: `At least ${policy.minLength} characters`, ok: newPassword.length >= policy.minLength },
      ...(policy.requireUpper ? [{ label: 'One uppercase letter (A-Z)', ok: /[A-Z]/.test(newPassword) }] : []),
      ...(policy.requireLower ? [{ label: 'One lowercase letter (a-z)', ok: /[a-z]/.test(newPassword) }] : []),
      ...(policy.requireNumber ? [{ label: 'One number (0-9)', ok: /[0-9]/.test(newPassword) }] : []),
      ...(policy.requireSpecial
        ? [{ label: 'One special character (!@#$...)', ok: /[^A-Za-z0-9]/.test(newPassword) }]
        : []),
      {
        label: 'Passwords match',
        ok: Boolean(newPassword) && newPassword === confirmPassword,
      },
    ];
  }, [newPassword, confirmPassword, policy]);

  const passedCount = checks.filter((c) => c.ok).length;
  const strengthPct = Math.round((passedCount / checks.length) * 100);
  const allValid = checks.every((c) => c.ok);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !allValid) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await completeResetWithToken(token, newPassword);
      setDone(true);
      toast.success('Password updated successfully. You can now log in.');
      window.setTimeout(() => {
        navigate('/login', { replace: true });
      }, 2200);
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip overflow-y-auto bg-canvas-base flex flex-col items-center justify-center px-4 py-6 pt-safe pb-safe">
      <div className="w-full max-w-[460px] space-y-4">
        <div className="rounded-xl bg-surface-white border border-border-subtle p-6 shadow-rec-card space-y-5">
          <div className="flex flex-col items-center text-center space-y-2">
            <RECLogo variant="login" />
            <div className="w-10 h-1 rounded-full bg-secondary-container" />
            <h1 className="text-xl font-bold text-primary">
              {tempToken ? 'Temporary Login Credential' : 'Reset Your Password'}
            </h1>
          </div>

          {checking ? (
            <div className="py-8 flex flex-col items-center gap-3 text-xs text-text-muted">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span>Verifying your secure recovery link...</span>
            </div>
          ) : tempToken ? (
            tempInfo?.valid && tempInfo.temporary_password ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#E8F5E9] border border-[#C8E6C9] p-4 text-xs text-[#1E5E24] space-y-1">
                  <p className="font-bold">One-Time Temporary Credential Retrieved</p>
                  <p>
                    Use this temporary password to log in as{' '}
                    <strong>{tempInfo.user_email}</strong>. You will be required to set a new
                    permanent password immediately after signing in.
                  </p>
                </div>

                <div className="rounded-lg border border-border-subtle bg-surface-container-low p-3.5 space-y-2">
                  <div className="text-[11px] text-text-muted font-semibold uppercase">
                    Temporary Password (Single-Use View)
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-surface-white border border-border-subtle rounded-lg px-3 py-2.5">
                    <span className="font-mono text-base font-bold text-primary select-all">
                      {tempInfo.temporary_password}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(tempInfo.temporary_password || '');
                        toast.success('Temporary password copied.');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </Button>
                  </div>
                  {tempInfo.expires_at && (
                    <div className="text-[11px] text-text-muted">
                      Expires: {formatDateTimeIST(tempInfo.expires_at)}
                    </div>
                  )}
                </div>

                <Button asChild className="w-full">
                  <Link to="/login">Proceed to Login</Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div
                  role="alert"
                  className="rounded-xl bg-[#FFEBEE] border border-[#FFCDD2] p-4 text-xs sm:text-sm text-[#B71C1C] flex items-start gap-3"
                >
                  <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">Temporary Credential Link Unavailable</p>
                    <p>
                      {tempInfo?.error ||
                        'This temporary credential link is invalid, expired, or has already been viewed.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Button asChild className="flex-1">
                    <Link to="/forgot-password">Request New Reset</Link>
                  </Button>
                  <Button asChild variant="outline" className="flex-1">
                    <Link to="/login">
                      <ArrowLeft className="h-4 w-4" />
                      Back to Login
                    </Link>
                  </Button>
                </div>
              </div>
            )
          ) : done ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#E8F5E9] border border-[#C8E6C9] p-4 text-xs sm:text-sm text-[#1E5E24] flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-[#2E7D32] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Password Changed Successfully</p>
                  <p>
                    Your REC PassProof password has been updated and a confirmation email has been
                    dispatched. Redirecting to login...
                  </p>
                </div>
              </div>
              <Button asChild className="w-full">
                <Link to="/login">Proceed to Login</Link>
              </Button>
            </div>
          ) : !tokenInfo?.valid ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-xl bg-[#FFEBEE] border border-[#FFCDD2] p-4 text-xs sm:text-sm text-[#B71C1C] flex items-start gap-3"
              >
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">
                    {tokenInfo?.reason === 'expired'
                      ? 'Password Reset Link Expired'
                      : tokenInfo?.reason === 'used'
                        ? 'Password Reset Link Already Used'
                        : 'Invalid Recovery Link'}
                  </p>
                  <p>
                    {tokenInfo?.reason === 'expired'
                      ? 'This password reset link has expired. Please request a new password reset or contact the Administrator.'
                      : tokenInfo?.reason === 'used'
                        ? 'This single-use password reset link has already been used. Please log in or submit a new request.'
                        : 'This password reset link is invalid or has been revoked. Please request a new password reset or contact the Administrator.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Button asChild className="flex-1">
                  <Link to="/forgot-password">Request New Reset</Link>
                </Button>
                <Button asChild variant="outline" className="flex-1">
                  <Link to="/login">
                    <ArrowLeft className="h-4 w-4" />
                    Back to Login
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="rounded-lg bg-rec-lavender/60 border border-primary/15 p-3 text-xs space-y-0.5">
                <div className="font-semibold text-primary">
                  {tokenInfo.user_name} ({tokenInfo.masked_email})
                </div>
                <div className="text-text-muted">Request ID: {tokenInfo.request_code}</div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reset-new-pw">New Password</Label>
                <PasswordInput
                  id="reset-new-pw"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={busy}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reset-confirm-pw">Confirm New Password</Label>
                <PasswordInput
                  id="reset-confirm-pw"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={busy}
                />
              </div>

              {/* Strength meter & policy checklist */}
              <div className="rounded-lg border border-border-subtle bg-surface-container-low p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span className="text-text-muted">Password Strength</span>
                  <span
                    className={
                      strengthPct === 100
                        ? 'text-[#2E7D32]'
                        : strengthPct >= 60
                          ? 'text-[#B26A00]'
                          : 'text-[#D32F2F]'
                    }
                  >
                    {strengthPct === 100 ? 'Strong' : strengthPct >= 60 ? 'Moderate' : 'Weak'}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-border-subtle overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      strengthPct === 100
                        ? 'bg-[#2E7D32]'
                        : strengthPct >= 60
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#D32F2F]'
                    }`}
                    style={{ width: `${strengthPct}%` }}
                  />
                </div>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-1">
                  {checks.map((c) => (
                    <li
                      key={c.label}
                      className={`text-[11px] flex items-center gap-1.5 ${
                        c.ok ? 'text-[#2E7D32] font-medium' : 'text-text-muted'
                      }`}
                    >
                      <KeyRound className="h-3 w-3 shrink-0" />
                      <span>{c.label}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-lg bg-[#FFEBEE] p-3 text-xs text-[#D32F2F]">
                  {errorMsg}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={busy || !allValid}>
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Resetting Password...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    Reset Password
                  </>
                )}
              </Button>
            </form>
          )}
        </div>

        <div className="flex justify-center pt-1">
          <ZentroBranding />
        </div>
      </div>
    </div>
  );
}

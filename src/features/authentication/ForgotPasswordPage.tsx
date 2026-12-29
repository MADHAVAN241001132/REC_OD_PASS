import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { requestPasswordReset } from '@/services/passwordRecoveryService';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { extractErrorMessage } from '@/lib/utils';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg(null);
    setSubmittedMsg(null);

    if (!isSupabaseConfigured) {
      setErrorMsg('Supabase is not configured in this environment.');
      return;
    }

    const normalized = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalized)) {
      setErrorMsg('Please enter a valid registered email address.');
      return;
    }

    setBusy(true);
    try {
      const res = await requestPasswordReset(normalized);
      setSubmittedMsg(res.message);
      setEmail('');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip overflow-y-auto bg-canvas-base flex flex-col items-center justify-center px-4 py-6 pt-safe pb-safe">
      <div className="w-full max-w-[440px] space-y-4">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-container hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Login
        </Link>

        <div className="rounded-xl bg-surface-white border border-border-subtle p-6 shadow-rec-card space-y-5">
          <div className="flex flex-col items-center text-center space-y-2">
            <RECLogo variant="login" />
            <div className="w-10 h-1 rounded-full bg-secondary-container" />
            <h1 className="text-xl font-bold text-primary">Forgot Password</h1>
            <p className="text-xs text-text-muted">
              Submit a password reset request for Administrator review and official email approval.
            </p>
          </div>

          <div className="rounded-lg bg-rec-lavender/60 border border-primary/15 p-3 text-xs text-text-secondary flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <span>
              For institutional security, all password resets are reviewed by the REC PassProof
              Administrator before a recovery link is dispatched from{' '}
              <strong className="text-primary">recpassproof@gmail.com</strong>.
            </span>
          </div>

          {submittedMsg ? (
            <div className="space-y-4">
              <div
                role="status"
                className="rounded-xl bg-[#E8F5E9] border border-[#C8E6C9] p-4 text-xs sm:text-sm text-[#1E5E24] flex items-start gap-3"
              >
                <CheckCircle2 className="h-5 w-5 text-[#2E7D32] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Request Submitted</p>
                  <p className="leading-relaxed">{submittedMsg}</p>
                </div>
              </div>
              <Button asChild variant="outline" className="w-full">
                <Link to="/login">
                  <ArrowLeft className="h-4 w-4" />
                  Back to Login
                </Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="recovery-email">Registered Email ID</Label>
                <div className="relative flex items-center">
                  <Mail className="h-4 w-4 text-text-muted absolute left-3 pointer-events-none" />
                  <Input
                    id="recovery-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="name@rajalakshmi.edu.in"
                    className="pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={busy}
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-lg bg-[#FFEBEE] border border-[#FFCDD2] p-3 text-xs font-medium text-[#D32F2F]"
                >
                  {errorMsg}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting Request...
                  </>
                ) : (
                  'Request Password Reset'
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

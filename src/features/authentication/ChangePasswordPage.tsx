import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { ROLE_HOME_ROUTES } from '@/lib/constants';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/shared/PasswordInput';
import { setGlobalLoader } from '@/components/shared/RecLoader';
import { notifyPasswordChanged } from '@/services/passwordRecoveryService';
import { extractErrorMessage } from '@/lib/utils';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current or temporary password'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[a-z]/, 'Include at least one lowercase letter')
      .regex(/[0-9]/, 'Include at least one number')
      .refine((v) => v !== 'Rec@2026', 'Temporary password Rec@2026 cannot be reused as your new password'),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'New password must differ from current password',
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

type FormValues = z.infer<typeof schema>;

export function ChangePasswordPage() {
  const { user, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: FormValues) => {
    setErrorMsg(null);
    setGlobalLoader(true, 'Updating your password...', 'Securing your PassProof credentials');
    try {
      const { data: sessData } = await supabase.auth.getSession();
      const activeEmail = user?.email ?? sessData.session?.user?.email;
      const activeUserId = user?.id ?? sessData.session?.user?.id;

      if (!activeEmail || !activeUserId) {
        setErrorMsg('Your session has expired. Please sign in again with your temporary password.');
        return;
      }

      // Re-verify current/temporary password and guarantee a fresh, valid Supabase Auth session
      // before calling updateUser() (prevents "Auth session missing!" on stale/missing sessions).
      const { data: reauthData, error: reauthErr } = await supabase.auth.signInWithPassword({
        email: activeEmail,
        password: values.currentPassword,
      });
      if (reauthErr || !reauthData.session) {
        throw new Error(
          reauthErr?.message?.toLowerCase().includes('invalid')
            ? 'Current / temporary password is incorrect.'
            : reauthErr?.message || 'Unable to verify your session. Please sign in again.',
        );
      }

      const { error } = await supabase.auth.updateUser({ password: values.newPassword });
      if (error) throw error;

      const { error: completeErr } = await supabase.rpc('complete_first_login_password_change');
      if (completeErr) throw completeErr;

      await notifyPasswordChanged();

      await refreshProfile();
      if (user?.role) {
        navigate(ROLE_HOME_ROUTES[user.role], { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setGlobalLoader(false);
    }
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip overflow-y-auto bg-canvas-base flex flex-col items-center justify-center px-4 py-6 pt-safe pb-safe">
      <div className="w-full max-w-[440px] rounded-xl border border-border-subtle bg-surface-white p-5 sm:p-6 shadow-rec-card space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-primary">
              {user?.must_change_password ? 'Set Your New Password' : 'Change Password'}
            </h1>
            <p className="text-xs text-text-muted">
              {user?.must_change_password
                ? 'Your password has been reset by the Administrator or requires first-login activation. Please create a new password to continue.'
                : 'Update your PassProof account credentials.'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="current-pw">Current / Temporary Password</Label>
            <PasswordInput id="current-pw" {...register('currentPassword')} />
            {errors.currentPassword && (
              <p className="text-xs text-status-rejected">{errors.currentPassword.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-pw">New Password</Label>
            <PasswordInput id="new-pw" {...register('newPassword')} />
            {errors.newPassword && (
              <p className="text-xs text-status-rejected">{errors.newPassword.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirm-pw">Confirm Password</Label>
            <PasswordInput id="confirm-pw" {...register('confirmPassword')} />
            {errors.confirmPassword && (
              <p className="text-xs text-status-rejected">{errors.confirmPassword.message}</p>
            )}
          </div>

          {errorMsg && (
            <div role="alert" className="rounded-lg bg-[#FFEBEE] p-3 text-xs text-[#D32F2F]">
              {errorMsg}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            <ShieldCheck className="h-4 w-4" />
            {isSubmitting ? 'Updating...' : 'Save New Password'}
          </Button>
        </form>
      </div>
    </div>
  );
}

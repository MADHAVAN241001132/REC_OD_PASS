import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, Eye, EyeOff, GraduationCap, Lock, ShieldCheck, UserCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ROLE_HOME_ROUTES } from '@/lib/constants';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { extractErrorMessage } from '@/lib/utils';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { setGlobalLoader } from '@/components/shared/RecLoader';
import { AutoPwaInstallBanner } from '@/components/shared/PwaInstallPrompt';

const loginSchema = z.object({
  identifier: z.string().trim().min(2, 'Enter your Email, Roll Number, or Staff ID'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { user, signInWithIdentifier, isConfigured } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  if (user) {
    const destination = user.must_change_password
      ? '/change-password'
      : user.roles.length > 1
        ? '/select-role'
        : ROLE_HOME_ROUTES[user.role];
    return <Navigate to={destination} replace />;
  }

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    setGlobalLoader(true, 'Verifying your credentials...', 'Secure authentication in progress');
    try {
      const result = await signInWithIdentifier(values.identifier, values.password);
      setGlobalLoader(true, 'Preparing your dashboard...', 'Loading your workspace and permissions');
      if (result.mustChangePassword) {
        navigate('/change-password', { replace: true });
      } else if (result.roles.length > 1) {
        navigate('/select-role', { replace: true });
      } else {
        navigate(ROLE_HOME_ROUTES[result.role], { replace: true });
      }
    } catch (err) {
      setServerError(extractErrorMessage(err));
    } finally {
      setGlobalLoader(false);
    }
  };

  return (
    <div className="min-h-dvh w-full overflow-x-clip overflow-y-auto bg-canvas-base flex flex-col justify-between px-4 py-6 pt-safe pb-safe">
      <div className="w-full max-w-[440px] mx-auto space-y-4">
        {/* Top Institutional Strip (from Stitch institutional_login) */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-secondary-container" />
            <span className="font-inter text-[11px] font-bold uppercase tracking-wider text-text-muted">
              Rajalakshmi Engineering College
            </span>
          </div>
          <div className="inline-flex items-center gap-1 rounded-full bg-surface-container-high px-2.5 py-1">
            <Lock className="h-3.5 w-3.5 text-primary" />
            <span className="font-inter text-[11px] font-bold text-primary">TLS SECURED</span>
          </div>
        </div>

        {/* Institutional Branding Card */}
        <div className="rounded-xl bg-surface-white shadow-rec-card p-5 text-center flex flex-col items-center border border-border-subtle">
          <RECLogo variant="login" className="mb-3" />
          <div className="w-12 h-1 rounded-full bg-secondary-container mb-3" />
          <h1 className="text-2xl font-bold text-primary tracking-tight">PassProof</h1>
          <p className="text-xs sm:text-sm text-text-muted mt-1">
            Smart On-Duty Pass Management System
          </p>
        </div>

        <AutoPwaInstallBanner />

        {/* Configuration Notice when Supabase env vars are missing */}
        {!isConfigured && (
          <div
            role="status"
            className="rounded-xl border border-[#FFE082] bg-[#FFF8E1] p-3.5 text-xs text-[#795900]"
          >
            <p className="font-bold">Supabase Configuration Required</p>
            <p className="mt-1">
              Set <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> in{' '}
              <code className="font-mono">.env</code> to connect authentication and database
              services.
            </p>
          </div>
        )}

        {/* Unified Login Card (No role-selection controls per Security Policy) */}
        <div className="rounded-xl bg-surface-white shadow-rec-card p-5 border border-border-subtle">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="identifier-input" className="flex items-center justify-between">
                <span>Email / Roll Number / Staff ID</span>
                <span className="text-[10px] uppercase text-primary font-bold">
                  Auto-Detected Role
                </span>
              </Label>
              <div className="relative flex items-center">
                <UserCircle className="h-5 w-5 text-text-muted absolute left-3 pointer-events-none" />
                <Input
                  id="identifier-input"
                  autoComplete="username"
                  placeholder="e.g. IT001, FAC-A, or email@rajalakshmi.edu.in"
                  className="pl-10"
                  {...register('identifier')}
                />
              </div>
              {errors.identifier && (
                <p className="text-xs text-status-rejected">{errors.identifier.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password-input">Password</Label>
                <Link
                  to="/forgot-password"
                  className="font-inter text-xs font-semibold text-primary-container hover:underline"
                >
                  Forgot Password?
                </Link>
              </div>
              <div className="relative flex items-center">
                <Lock className="h-5 w-5 text-text-muted absolute left-3 pointer-events-none" />
                <Input
                  id="password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  className="pl-10 pr-12"
                  {...register('password')}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 h-9 w-9 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="text-xs text-status-rejected">{errors.password.message}</p>
              )}
            </div>

            {serverError && (
              <div
                role="alert"
                className="rounded-lg bg-[#FFEBEE] border border-[#FFCDD2] px-3 py-2.5 text-xs font-semibold text-[#D32F2F]"
              >
                {serverError}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={isSubmitting}
            >
              <span>{isSubmitting ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        </div>

        {/* Mandatory Restricted Access Notice */}
        <div className="rounded-xl bg-surface-container-low border border-border-subtle p-3.5 flex items-start gap-2.5">
          <ShieldCheck className="h-5 w-5 text-secondary shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-text-primary">Access restricted to authorized users only.</p>
            <p className="text-text-muted mt-0.5">
              Accounts are provisioned by the REC System Administrator. Public registration is
              disabled.
            </p>
          </div>
        </div>
      </div>

      {/* Institutional Footer */}
      <footer className="w-full max-w-[440px] mx-auto pt-6 text-center space-y-1 text-text-muted">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider">
          <GraduationCap className="h-3.5 w-3.5" />
          <span>Autonomous Institution</span>
        </div>
        <p className="text-[11px]">
          Affiliated to Anna University | Approved by AICTE, NBA &amp; NAAC
        </p>
        <div className="pt-2">
          <ZentroBranding />
        </div>
      </footer>
    </div>
  );
}

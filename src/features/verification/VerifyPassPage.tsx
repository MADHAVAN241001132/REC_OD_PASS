import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, ShieldAlert, ShieldCheck, WifiOff } from 'lucide-react';
import { verifyPassByTokenPublic } from '@/services/passproofService';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { PASS_VALIDITY_META } from '@/lib/constants';
import { formatDateReadable, formatDateTimeIST, formatTime12h, cn } from '@/lib/utils';
import { CardSkeleton } from '@/components/shared/cards';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';

export function VerifyPassPage() {
  const { token = '' } = useParams();
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const verifyQuery = useQuery({
    queryKey: ['public-verify-pass', token],
    enabled: Boolean(token && isOnline && isSupabaseConfigured),
    retry: false,
    queryFn: () => verifyPassByTokenPublic(token),
  });

  const data = verifyQuery.data;
  const validity = data?.found ? data.validity : 'invalid';
  const meta = PASS_VALIDITY_META[validity];

  return (
    <div className="min-h-screen bg-canvas-base flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-[460px] space-y-4">
        <div className="text-center space-y-2">
          <RECLogo variant="header" className="mx-auto" />
          <h1 className="text-xl font-bold text-primary">PassProof Live Pass Verification</h1>
        </div>

        {!isOnline ? (
          <div className="rounded-2xl border border-[#FFE082] bg-[#FFF8E1] p-6 text-center space-y-2 shadow-rec-card">
            <WifiOff className="h-10 w-10 text-[#B78103] mx-auto" />
            <h2 className="text-base font-bold text-[#B78103]">Live Connection Required</h2>
            <p className="text-xs text-text-muted">
              Offline passes cannot be treated as verified. Connect to the internet to verify
              current pass validity and revocation status.
            </p>
          </div>
        ) : !isSupabaseConfigured ? (
          <div className="rounded-2xl border border-border-subtle bg-surface-white p-6 text-center text-xs text-text-muted">
            Verification service requires Supabase environment configuration.
          </div>
        ) : verifyQuery.isLoading ? (
          <CardSkeleton count={1} />
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface-white overflow-hidden shadow-rec-pass">
            <div className={cn('px-5 py-6 text-center space-y-2', meta.bannerClass)}>
              <div className="h-14 w-14 rounded-full bg-white/20 mx-auto flex items-center justify-center">
                {validity === 'active_today_in_window' ? (
                  <ShieldCheck className="h-8 w-8 text-white" />
                ) : validity === 'upcoming' || validity === 'active_today_outside_window' ? (
                  <Clock className="h-8 w-8 text-white" />
                ) : (
                  <ShieldAlert className="h-8 w-8 text-white" />
                )}
              </div>
              <h2 className="text-lg font-extrabold uppercase tracking-wide">{meta.label}</h2>
              {data?.pass_id && (
                <span className="inline-block rounded-full bg-white/20 px-3 py-0.5 font-inter text-xs font-bold">
                  {data.pass_id}
                </span>
              )}
              {data?.application_category === 'retrospective' && (
                <div className="pt-1">
                  <span className="inline-block rounded-full bg-[#E9B949] text-[#252525] px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider">
                    RETROSPECTIVE OD — ATTENDANCE VERIFIED
                  </span>
                </div>
              )}
            </div>

            {data?.found ? (
              <div className="p-5 space-y-4 text-sm">
                {/* Minimized Public Institutional Fields ONLY */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Student Name</span>
                    <span className="font-bold text-text-primary">{data.student_name}</span>
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Roll Number</span>
                    <span className="font-inter font-bold text-text-primary">{data.roll_no}</span>
                  </div>
                  <div className="col-span-2 rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Department &amp; Class</span>
                    <span className="font-semibold text-text-primary">
                      {data.department} • Year {data.year_of_study} {data.section ? `(${data.section})` : ''}
                    </span>
                  </div>
                  <div className="col-span-2 rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Authorized Activity</span>
                    <span className="font-bold text-primary-container">
                      {data.event_or_activity_name}
                    </span>
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Approved Dates</span>
                    <span className="font-semibold">
                      {data.start_date === data.end_date
                        ? formatDateReadable(data.start_date)
                        : `${formatDateReadable(data.start_date)} – ${formatDateReadable(data.end_date)}`}
                    </span>
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">Daily Window</span>
                    <span className="font-semibold">
                      {formatTime12h(data.start_time)} – {formatTime12h(data.end_time)}
                    </span>
                  </div>
                  <div className="col-span-2 rounded-lg bg-surface-container-low p-2.5">
                    <span className="text-text-muted block">HOD Digital Signature &amp; Approval</span>
                    <span className="font-semibold">
                      {data.hod_name}
                      {data.hod_designation ? ` (${data.hod_designation})` : ''} • {formatDateTimeIST(data.approved_at)}
                    </span>
                    {data.approval_reference && (
                      <span className="block font-mono text-[11px] text-text-muted mt-0.5">
                        Ref: {data.approval_reference}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-text-muted">
                The scanned QR code or verification token is invalid or unrecognized.
              </div>
            )}

            <div className="border-t border-surface-container px-5 py-3 flex items-center justify-between text-[11px] text-text-muted">
              <span>REC PassProof Live Verification</span>
              <Link to="/login" className="font-semibold text-primary-container hover:underline">
                Staff Portal
              </Link>
            </div>
          </div>
        )}

        <div className="pt-2 text-center">
          <ZentroBranding variant="compact" />
        </div>
      </div>
    </div>
  );
}

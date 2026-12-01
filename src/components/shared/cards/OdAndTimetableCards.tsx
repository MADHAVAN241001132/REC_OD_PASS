import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusBadge, PassValidityBadge } from '@/components/shared/StatusBadge';
import { RECLogo } from '@/components/shared/RECLogo';
import { computePassValidity } from '@/utils/passValidity';
import { buildVerificationUrl } from '@/utils/pdfPass';
import { formatDateReadable, formatTime12h, cn } from '@/lib/utils';
import type { OdApplication, OdPass, TimetablePeriod } from '@/types/domain';

export function ODApplicationCard({
  od,
  onViewDetails,
  actions,
}: {
  od: OdApplication;
  onViewDetails?: () => void;
  actions?: React.ReactNode;
}) {
  const dateText =
    od.start_date === od.end_date
      ? formatDateReadable(od.start_date)
      : `${formatDateReadable(od.start_date)} – ${formatDateReadable(od.end_date)}`;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={od.application_category === 'retrospective' ? 'gold' : 'lavender'}>
              {od.application_category === 'retrospective' ? 'RETROSPECTIVE OD' : 'ADVANCE OD'}
            </Badge>
            <Badge variant="muted">{od.od_type.toUpperCase()}</Badge>
            {od.reapply_count > 0 && (
              <Badge variant="gold">Reapply #{od.reapply_count}</Badge>
            )}
          </div>
          <h4 className="mt-2 text-sm sm:text-base font-bold text-text-primary leading-snug">
            {od.event_or_activity_name}
          </h4>
          {od.student_name && (
            <p className="mt-0.5 text-xs text-text-muted">
              {od.student_name} {od.roll_no ? `(${od.roll_no})` : ''}
            </p>
          )}
        </div>
        <StatusBadge status={od.status} />
      </div>

      <p className="text-xs text-on-surface-variant line-clamp-2">{od.reason}</p>

      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <Calendar className="h-3.5 w-3.5 text-primary-container shrink-0" />
          <span className="truncate font-medium">{dateText}</span>
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <Clock className="h-3.5 w-3.5 text-primary-container shrink-0" />
          <span className="truncate font-medium">
            {formatTime12h(od.start_time)} – {formatTime12h(od.end_time)}
          </span>
        </div>
      </div>

      {od.rejection_reason && (
        <div className="rounded-lg bg-[#FFEBEE] border border-[#FFCDD2] p-2.5 text-xs text-[#D32F2F]">
          <span className="font-bold">Rejection Reason: </span>
          {od.rejection_reason}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-container">
        {onViewDetails && (
          <Button variant="ghost" size="sm" onClick={onViewDetails}>
            <Eye className="h-4 w-4" />
            Details
          </Button>
        )}
        <div className="flex flex-wrap items-center gap-2 ml-auto">{actions}</div>
      </div>
    </div>
  );
}

export function ApprovalRequestCard({
  od,
  mode,
  proofViewed,
  hasActiveSignature,
  onViewProof,
  onApprove,
  onReject,
  busy = false,
}: {
  od: OdApplication;
  mode: 'class_incharge' | 'mentor' | 'event_head' | 'ahod' | 'hod';
  proofViewed?: boolean;
  hasActiveSignature?: boolean;
  onViewProof?: () => void;
  onApprove: () => void;
  onReject: () => void;
  busy?: boolean;
}) {
  const canHodFinalApprove = mode === 'hod' ? Boolean(proofViewed && hasActiveSignature) : true;
  const approveLabel =
    mode === 'hod'
      ? 'Sign & Approve'
      : mode === 'event_head'
        ? 'Verify Attendance'
        : 'Approve';

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-card overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-primary-container via-rec-gold to-primary-container" />
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-base font-bold text-text-primary">{od.student_name}</h4>
              <Badge variant="lavender">{od.roll_no}</Badge>
              <Badge variant="muted">{od.od_type.toUpperCase()}</Badge>
            </div>
            <p className="text-xs text-text-muted mt-0.5">
              {od.department_name} {od.class_name ? `• ${od.class_name}` : ''}
            </p>
          </div>
          <StatusBadge status={od.status} />
        </div>

        <div className="rounded-lg bg-surface-container-low p-3 space-y-1.5 text-xs">
          <div className="font-bold text-primary-container text-sm">
            {od.event_or_activity_name}
          </div>
          <p className="text-on-surface-variant">{od.reason}</p>
          <div className="flex flex-wrap gap-4 pt-1 text-text-primary font-medium">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-primary-container" />
              {od.start_date === od.end_date
                ? formatDateReadable(od.start_date)
                : `${formatDateReadable(od.start_date)} – ${formatDateReadable(od.end_date)}`}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-primary-container" />
              {formatTime12h(od.start_time)} – {formatTime12h(od.end_time)}
            </span>
          </div>
        </div>

        {/* HOD Precondition Indicators (Proof + Digital Signature) */}
        {mode === 'hod' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div
              className={cn(
                'flex items-center justify-between rounded-lg px-3 py-2 border',
                proofViewed
                  ? 'bg-[#E8F5E9] border-[#C8E6C9] text-[#1E7E34]'
                  : 'bg-[#FFF8E1] border-[#FFE082] text-[#B78103]',
              )}
            >
              <span className="font-semibold">
                {proofViewed ? 'Supporting Proof Viewed' : 'Proof Review Required'}
              </span>
              {proofViewed ? <CheckCircle2 className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </div>
            <div
              className={cn(
                'flex items-center justify-between rounded-lg px-3 py-2 border',
                hasActiveSignature
                  ? 'bg-[#E8F5E9] border-[#C8E6C9] text-[#1E7E34]'
                  : 'bg-[#FFF8E1] border-[#FFE082] text-[#B78103]',
              )}
            >
              <span className="font-semibold">
                {hasActiveSignature ? 'HOD Digital Signature Active' : 'Configure HOD Signature First'}
              </span>
              <FileCheck2 className="h-4 w-4" />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-surface-container">
          {onViewProof && (
            <Button
              variant={proofViewed ? 'secondary' : 'outline'}
              size="sm"
              onClick={onViewProof}
            >
              <Eye className="h-4 w-4" />
              {proofViewed ? 'Viewed' : 'View Proof'}
            </Button>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="destructive" size="sm" onClick={onReject} disabled={busy}>
              <XCircle className="h-4 w-4" />
              Reject
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={onApprove}
              disabled={busy || !canHodFinalApprove}
            >
              <CheckCircle2 className="h-4 w-4" />
              {approveLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DigitalPassCard({
  pass,
  onDownloadPdf,
  onOpenFullScreen,
  onRevoke,
  compact = false,
}: {
  pass: OdPass;
  onDownloadPdf?: () => void;
  onOpenFullScreen?: () => void;
  onRevoke?: () => void;
  compact?: boolean;
}) {
  const validity = computePassValidity({
    startDate: pass.start_date,
    endDate: pass.end_date,
    startTime: pass.start_time,
    endTime: pass.end_time,
    isRevoked: pass.is_revoked,
  });
  const verifyUrl = buildVerificationUrl(pass.verification_token);

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-pass overflow-hidden">
      {/* Stitch Royal Purple & Golden Yellow Pass Header */}
      <div className="bg-primary-container px-4 py-3 text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="h-4 w-4 text-secondary-container shrink-0" />
          <span className="font-inter text-xs font-bold uppercase tracking-wider truncate">
            REC Official On-Duty Pass
          </span>
        </div>
        <span className="font-inter text-xs font-bold text-secondary-container shrink-0">
          {pass.pass_id}
        </span>
      </div>
      <div className="h-1 bg-secondary-container" />

      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <RECLogo variant="pass" />
          <PassValidityBadge validity={validity} />
        </div>

        {pass.application_category === 'retrospective' && (
          <div className="rounded-lg bg-[#FFF8E1] border border-[#E9B949] px-3 py-1.5 text-center text-[11px] font-extrabold uppercase tracking-wider text-[#795900]">
            RETROSPECTIVE OD — ATTENDANCE VERIFIED
          </div>
        )}

        {/* Genuine QR Block with Golden Yellow Corner Brackets */}
        {!compact && (
          <div className="flex flex-col items-center justify-center rounded-xl bg-surface-container-low p-4">
            <div className="relative rounded-lg bg-white p-3 shadow-sm">
              <span className="absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-secondary-container" />
              <span className="absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-secondary-container" />
              <span className="absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-secondary-container" />
              <span className="absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-secondary-container" />
              <QRCodeSVG
                value={verifyUrl}
                size={164}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#252525"
              />
            </div>
            <p className="mt-2 font-inter text-[11px] text-text-muted text-center">
              Live Verification QR • Scan for real-time status
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-surface-container-low p-2.5">
            <span className="block text-[10px] uppercase text-text-muted">Student</span>
            <span className="font-bold text-text-primary">{pass.student_name || '-'}</span>
          </div>
          <div className="rounded-lg bg-surface-container-low p-2.5">
            <span className="block text-[10px] uppercase text-text-muted">Roll Number</span>
            <span className="font-inter font-bold text-text-primary">{pass.roll_no || '-'}</span>
          </div>
          <div className="col-span-2 rounded-lg bg-surface-container-low p-2.5">
            <span className="block text-[10px] uppercase text-text-muted">Event / Purpose</span>
            <span className="font-bold text-primary-container">{pass.event_or_activity_name}</span>
          </div>
          <div className="rounded-lg bg-surface-container-low p-2.5">
            <span className="block text-[10px] uppercase text-text-muted">Approved Dates</span>
            <span className="font-semibold text-text-primary">
              {pass.start_date === pass.end_date
                ? formatDateReadable(pass.start_date)
                : `${formatDateReadable(pass.start_date)} – ${formatDateReadable(pass.end_date)}`}
            </span>
          </div>
          <div className="rounded-lg bg-surface-container-low p-2.5">
            <span className="block text-[10px] uppercase text-text-muted">Daily Window</span>
            <span className="font-semibold text-text-primary">
              {formatTime12h(pass.start_time)} – {formatTime12h(pass.end_time)}
            </span>
          </div>
          <div className="col-span-2 rounded-lg bg-surface-container-low p-2.5 flex items-center justify-between gap-3">
            <div>
              <span className="block text-[10px] uppercase text-text-muted">HOD Digital Authorization</span>
              <span className="font-bold text-text-primary">{pass.hod_name}</span>
              {pass.hod_designation && (
                <span className="block text-[11px] text-text-muted">{pass.hod_designation}</span>
              )}
              {pass.approval_reference && (
                <span className="block font-mono text-[10px] text-text-muted">
                  Ref: {pass.approval_reference}
                </span>
              )}
            </div>
            {pass.hod_signature_url && (
              <img
                src={pass.hod_signature_url}
                alt="HOD Digital Signature"
                className="h-10 w-auto max-w-[110px] object-contain bg-white rounded border border-border-subtle px-1.5 py-0.5"
              />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onDownloadPdf && (
            <Button size="sm" onClick={onDownloadPdf} className="flex-1">
              <Download className="h-4 w-4" />
              Download PDF
            </Button>
          )}
          {onOpenFullScreen && (
            <Button variant="accent" size="sm" onClick={onOpenFullScreen} className="flex-1">
              Present QR
            </Button>
          )}
          {onRevoke && !pass.is_revoked && (
            <Button variant="destructive" size="sm" onClick={onRevoke}>
              Revoke Pass
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function TimetablePeriodCard({
  period,
  isCurrent = false,
  odCount,
  onViewOdList,
}: {
  period: TimetablePeriod;
  isCurrent?: boolean;
  odCount?: number;
  onViewOdList?: () => void;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border p-4 shadow-rec-card transition-all',
        isCurrent
          ? 'border-primary-container bg-rec-lavender/50 ring-2 ring-primary-container/20'
          : 'border-border-subtle bg-surface-white',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-container text-white font-inter text-xs font-bold">
            P{period.period_number}
          </span>
          <div>
            <span className="font-inter text-xs font-bold text-primary-container">
              {period.subject_code}
            </span>
            <h4 className="text-sm font-bold text-text-primary leading-snug">
              {period.subject_name}
            </h4>
          </div>
        </div>
        {isCurrent && <Badge variant="gold">Current Period</Badge>}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
        <span className="inline-flex items-center gap-1 font-medium text-text-primary">
          <Clock className="h-3.5 w-3.5 text-primary-container" />
          {formatTime12h(period.start_time)} – {formatTime12h(period.end_time)}
        </span>
        <span>
          {period.class_name || ''} {period.faculty_name ? `• ${period.faculty_name}` : ''}
        </span>
      </div>

      {odCount !== undefined && (
        <div className="mt-3 flex items-center justify-between border-t border-surface-container pt-2.5">
          <Badge variant={odCount > 0 ? 'pending' : 'approved'}>
            {odCount} {odCount === 1 ? 'Student' : 'Students'} on OD
          </Badge>
          {onViewOdList && (
            <Button variant="ghost" size="sm" onClick={onViewOdList}>
              View OD List
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function ApprovalTimelineCard({ od }: { od: OdApplication }) {
  const isRetro = od.application_category === 'retrospective';

  const stages = isRetro
    ? [
        { label: 'Submitted', done: true, actorAt: od.created_at },
        {
          label: 'Event Head Attendance',
          done: Boolean(od.event_head_verified_at) || ['pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
          active: od.status === 'pending_event_head',
          actorAt: od.event_head_verified_at,
        },
        {
          label: 'AHOD Review',
          done: Boolean(od.ahod_approved_at) || ['pending_hod', 'hod_approved'].includes(od.status),
          active: od.status === 'pending_ahod',
          actorAt: od.ahod_approved_at,
        },
        {
          label: 'HOD Digital Signature',
          done: od.status === 'hod_approved',
          active: od.status === 'pending_hod',
          actorAt: od.hod_approved_at,
        },
        {
          label: 'Retrospective Pass',
          done: od.status === 'hod_approved' && Boolean(od.pass),
          active: false,
          actorAt: od.pass?.approved_at,
        },
      ]
    : [
        { label: 'Submitted', done: true, actorAt: od.created_at },
        {
          label: 'Class Incharge',
          done:
            Boolean(od.class_incharge_approved_at) ||
            ['pending_mentor', 'pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
          active: od.status === 'pending_class_incharge',
          actorAt: od.class_incharge_approved_at,
        },
        {
          label: 'Mentor',
          done:
            Boolean(od.mentor_approved_at) ||
            ['pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
          active: od.status === 'pending_mentor',
          actorAt: od.mentor_approved_at,
        },
        {
          label: 'AHOD Review',
          done: Boolean(od.ahod_approved_at) || ['pending_hod', 'hod_approved'].includes(od.status),
          active: od.status === 'pending_ahod',
          actorAt: od.ahod_approved_at,
        },
        {
          label: 'HOD Digital Signature',
          done: od.status === 'hod_approved',
          active: od.status === 'pending_hod',
          actorAt: od.hod_approved_at,
        },
        {
          label: 'Digital Pass Issued',
          done: od.status === 'hod_approved' && Boolean(od.pass),
          active: false,
          actorAt: od.pass?.approved_at,
        },
      ];

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-primary">
          {isRetro ? 'Retrospective OD Workflow (5 Stages)' : 'Advance OD Workflow (6 Stages)'}
        </h4>
        <StatusBadge status={od.status} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {stages.map((st, idx) => (
          <div
            key={st.label}
            className={cn(
              'rounded-lg border p-2.5 text-xs',
              st.done
                ? 'bg-[#E8F5E9] border-[#C8E6C9] text-[#1E7E34]'
                : st.active
                  ? 'bg-[#F3E8FA] border-[#681B91] text-[#681B91]'
                  : 'bg-surface-container-low border-border-subtle text-text-muted',
            )}
          >
            <div className="font-bold">
              {idx + 1}. {st.label}
            </div>
            <div className="text-[10px] mt-0.5">
              {st.done ? 'Completed' : st.active ? 'In Progress' : 'Pending'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { StatusBadge, PassValidityBadge } from '@/components/shared/StatusBadge';
import { RECLogo } from '@/components/shared/RECLogo';
import { ReviewerTimeline } from '@/components/shared/ReviewerTimeline';
import { computePassValidity } from '@/utils/passValidity';
import { getOdPriorityMeta } from '@/utils/odPriority';
import { buildVerificationUrl } from '@/utils/pdfPass';
import { processTransparentSignature } from '@/utils/signatureImage';
import { ROLE_LABELS } from '@/lib/constants';
import { formatDateReadable, formatDateTimeIST, formatTime12h, mapLegacyRole, cn } from '@/lib/utils';
import type { AppRole, OdApplication, OdPass, TimetablePeriod } from '@/types/domain';
import type { AuthorityCardInfo } from '@/utils/authorityRecords';

function CompactApprovalProgress({ od }: { od: OdApplication }) {
  const stages =
    od.od_type === 'event'
      ? [
          { key: 'eh', label: 'Event Head', done: Boolean(od.event_head_verified_at || od.status !== 'draft') },
          { key: 'ahod', label: 'AHOD', done: Boolean(od.ahod_approved_at || od.status === 'pending_hod' || od.status === 'hod_approved') },
          { key: 'hod', label: 'HOD', done: od.status === 'hod_approved' },
        ]
      : od.application_category === 'retrospective'
        ? [
            { key: 'stu', label: 'Student', done: true },
            { key: 'eh', label: 'Event Head', done: Boolean(od.event_head_verified_at || od.status === 'pending_ahod' || od.status === 'pending_hod' || od.status === 'hod_approved') },
            { key: 'ahod', label: 'AHOD', done: Boolean(od.ahod_approved_at || od.status === 'pending_hod' || od.status === 'hod_approved') },
            { key: 'hod', label: 'HOD', done: od.status === 'hod_approved' },
          ]
        : [
            { key: 'stu', label: 'Student', done: true },
            { key: 'ci', label: 'CI', done: Boolean(od.class_incharge_approved_at) },
            { key: 'men', label: 'Mentor', done: Boolean(od.mentor_approved_at) },
            { key: 'ahod', label: 'AHOD', done: Boolean(od.ahod_approved_at) },
            { key: 'hod', label: 'HOD', done: od.status === 'hod_approved' },
          ];

  return (
    <div className="flex flex-wrap items-center gap-1 text-[10px]">
      {stages.map((st, idx) => (
        <span key={st.key} className="inline-flex items-center gap-1">
          {idx > 0 && <span className="text-text-muted">→</span>}
          <span
            className={cn(
              'rounded px-1.5 py-0.5 font-bold',
              st.done
                ? 'bg-[#E8F5E9] text-[#1E7E34]'
                : od.status === 'rejected' || od.status === 'revoked'
                  ? 'bg-[#FFEBEE] text-[#D32F2F]'
                  : 'bg-surface-container-low text-text-muted',
            )}
          >
            {st.label}
          </span>
        </span>
      ))}
    </div>
  );
}

function ApprovalForwardingHistory({ od }: { od: OdApplication }) {
  const [open, setOpen] = useState(false);
  const stages = od.approvals ?? [];
  if (stages.length === 0) return null;

  const formatAction = (newStatus: string, roleKey: string) => {
    if (newStatus === 'pending_mentor') return 'Accepted & Forwarded to Mentor';
    if (newStatus === 'pending_ahod') return 'Accepted & Forwarded to AHOD';
    if (newStatus === 'pending_hod') return 'Accepted & Forwarded to HOD';
    if (newStatus === 'hod_approved') return 'Approved & Digitally Signed';
    if (newStatus === 'rejected') return 'Rejected';
    if (newStatus === 'revoked') return 'Revoked';
    return roleKey === 'event_head' ? 'Verified & Forwarded' : 'Accepted & Forwarded';
  };

  return (
    <div className="rounded-lg border border-[#E7B4FF]/70 bg-[#FBF7FE] p-2.5 text-[11px]">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between gap-2 font-extrabold uppercase tracking-wider text-[#681B91]"
      >
        <span>View Approval History ({stages.length})</span>
        <span className="text-[10px] font-bold">{open ? 'Hide ▲' : 'Show ▼'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-1">
          {stages.map((st) => {
            const roleLabel = ROLE_LABELS[mapLegacyRole(st.actor_role) as AppRole] || st.actor_role;
            return (
              <div
                key={st.id}
                className="flex flex-wrap items-center justify-between gap-1.5 rounded bg-white/90 px-2 py-1 border border-border-subtle"
              >
                <div className="min-w-0">
                  <span className="font-bold text-text-primary">{st.actor_name || roleLabel}</span>{' '}
                  <span className="text-[#681B91] font-semibold">
                    ({roleLabel}{st.actor_designation ? ` • ${st.actor_designation}` : ''})
                  </span>
                  <span className="text-text-muted"> • {formatAction(st.new_status, st.actor_role)}</span>
                  {st.remarks && (
                    <span className="block text-[10px] text-text-muted italic">
                      Remarks: {st.remarks}
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-text-muted shrink-0">
                  {formatDateTimeIST(st.created_at)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ODApplicationCard({
  od,
  onViewDetails,
  actions,
  authoritySummary,
}: {
  od: OdApplication;
  onViewDetails?: () => void;
  actions?: React.ReactNode;
  authoritySummary?: AuthorityCardInfo | null;
}) {
  const [timelineOpen, setTimelineOpen] = useState(false);
  const dateText =
    od.start_date === od.end_date
      ? formatDateReadable(od.start_date)
      : `${formatDateReadable(od.start_date)} – ${formatDateReadable(od.end_date)}`;
  const isPendingStage =
    od.status === 'pending_class_incharge' ||
    od.status === 'pending_mentor' ||
    od.status === 'pending_ahod' ||
    od.status === 'pending_department' ||
    od.status === 'pending_hod' ||
    od.status === 'pending_event_head';
  const priorityMeta = isPendingStage ? getOdPriorityMeta(od.start_date, od.end_date) : null;

  return (
    <div
      className={cn(
        'rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3',
        priorityMeta?.cardBorderClass,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={od.application_category === 'retrospective' ? 'gold' : 'lavender'}>
              {od.application_category === 'retrospective' ? 'RETROSPECTIVE OD' : 'ADVANCE OD'}
            </Badge>
            <Badge variant="muted">{od.od_type.toUpperCase()}</Badge>
            {priorityMeta && (
              <span
                className={cn(
                  'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold',
                  priorityMeta.badgeClass,
                )}
              >
                {priorityMeta.label}
              </span>
            )}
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
          <span className="truncate font-medium">
            {dateText}
            {priorityMeta ? ` • ${priorityMeta.remainingText}` : ''}
          </span>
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

      {authoritySummary && (
        <div className="rounded-lg border border-primary/20 bg-rec-lavender/25 p-2.5 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={
                authoritySummary.yourStatusTone === 'approved'
                  ? 'font-bold text-emerald-700'
                  : 'font-bold text-red-700'
              }
            >
              Your Action: {authoritySummary.yourStatusLabel}
            </span>
            {authoritySummary.actedAt && (
              <span className="text-[11px] font-mono text-text-muted">
                {formatDateTimeIST(authoritySummary.actedAt)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-text-primary">
              Overall Status: <strong>{authoritySummary.overallStatusLabel}</strong>
            </span>
            {authoritySummary.nextAuthorityLabel && (
              <span className="text-primary font-semibold">
                Next Authority: {authoritySummary.nextAuthorityLabel}
              </span>
            )}
          </div>
        </div>
      )}

      <CompactApprovalProgress od={od} />
      <ApprovalForwardingHistory od={od} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-container">
        <div className="flex items-center gap-1.5">
          {onViewDetails && (
            <Button variant="ghost" size="sm" onClick={onViewDetails}>
              <Eye className="h-4 w-4" />
              Details
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setTimelineOpen(true)}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Timeline</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 ml-auto">{actions}</div>
      </div>

      <Dialog open={timelineOpen} onOpenChange={setTimelineOpen}>
        <DialogContent className="w-[95vw] max-w-5xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">
              Approval Flowchart — {od.event_or_activity_name}
            </DialogTitle>
            <DialogDescription>
              {od.student_name ? `${od.student_name} (${od.roll_no || '-'})` : 'OD Application'} •{' '}
              Tap any stage card to inspect remarks and timestamps.
            </DialogDescription>
          </DialogHeader>
          <ReviewerTimeline od={od} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function ApprovalRequestCard({
  od,
  mode,
  proofViewed,
  hasActiveSignature,
  selectable = false,
  selected = false,
  onSelectChange,
  onViewProof,
  onApprove,
  onReject,
  busy = false,
}: {
  od: OdApplication;
  mode: 'class_incharge' | 'mentor' | 'event_head' | 'ahod' | 'hod';
  proofViewed?: boolean;
  hasActiveSignature?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onSelectChange?: (checked: boolean) => void;
  onViewProof?: () => void;
  onApprove: () => void;
  onReject: () => void;
  busy?: boolean;
}) {
  const hasProofAttachment = Boolean(
    od.attachments?.some(
      (a) =>
        a.is_current &&
        (a.attachment_kind === 'supporting_proof' || a.attachment_kind === 'event_document'),
    ),
  );
  const proofRequirementMet = !hasProofAttachment || Boolean(proofViewed);
  const canAct = proofRequirementMet && (mode === 'hod' ? Boolean(hasActiveSignature) : true);
  const canReject = proofRequirementMet;
  const approveLabel =
    mode === 'hod'
      ? 'Approve & Digitally Sign'
      : mode === 'event_head'
        ? 'Verify Attendance'
        : mode === 'class_incharge'
          ? 'Accept & Forward to Mentor'
          : mode === 'mentor'
            ? 'Accept & Forward to AHOD'
            : 'Accept & Forward to HOD';

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-card overflow-hidden">
      <div className="h-1 bg-gradient-to-r from-primary-container via-rec-gold to-primary-container" />
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            {selectable && onSelectChange && (
              <input
                type="checkbox"
                checked={selected}
                onChange={(e) => onSelectChange(e.target.checked)}
                aria-label={`Select OD for ${od.student_name}`}
                className="h-4 w-4 mt-1 accent-[#681B91] shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-base font-bold text-text-primary">{od.student_name}</h4>
                <Badge variant="lavender">{od.roll_no}</Badge>
                <Badge variant="muted">{od.od_type.toUpperCase()}</Badge>
                <Badge variant={od.application_category === 'retrospective' ? 'gold' : 'lavender'}>
                  {od.application_category === 'retrospective' ? 'RETROSPECTIVE' : 'ADVANCE'}
                </Badge>
              </div>
              <p className="text-xs text-text-muted mt-0.5">
                {od.department_name} {od.class_name ? `• ${od.class_name}` : ''}
              </p>
            </div>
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

        {/* Previous Acceptance & Forwarding History for current reviewer */}
        <CompactApprovalProgress od={od} />
      <ApprovalForwardingHistory od={od} />

        {/* Mandatory Proof Review & HOD Signature Indicators */}
        <div className={cn('grid gap-2 text-xs', mode === 'hod' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
          <div
            className={cn(
              'flex items-center justify-between rounded-lg px-3 py-2 border',
              proofRequirementMet
                ? 'bg-[#E8F5E9] border-[#C8E6C9] text-[#1E7E34]'
                : 'bg-[#FFF8E1] border-[#FFE082] text-[#B78103]',
            )}
          >
            <span className="font-semibold">
              {!hasProofAttachment
                ? 'No Supporting Proof Attached'
                : proofViewed
                  ? 'Supporting Proof Reviewed'
                  : 'Open & review supporting proof before approving or rejecting'}
            </span>
            {proofRequirementMet ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Eye className="h-4 w-4 shrink-0" />}
          </div>
          {mode === 'hod' && (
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
              <FileCheck2 className="h-4 w-4 shrink-0" />
            </div>
          )}
        </div>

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
            <Button variant="destructive" size="sm" onClick={onReject} disabled={busy || !canReject}>
              <XCircle className="h-4 w-4" />
              Reject
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={onApprove}
              disabled={busy || !canAct}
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
  const [cleanSigUrl, setCleanSigUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!pass.hod_signature_url) {
      setCleanSigUrl(null);
      return;
    }
    void processTransparentSignature(pass.hod_signature_url).then((res) => {
      if (active) setCleanSigUrl(res?.dataUrl ?? pass.hod_signature_url ?? null);
    });
    return () => {
      active = false;
    };
  }, [pass.hod_signature_url]);

  const verifyUrl = buildVerificationUrl(pass.pass_id || pass.verification_token);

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
          <div className="col-span-2 rounded-lg bg-surface-container-low p-3 space-y-1.5">
            <span className="block text-[10px] uppercase text-text-muted">HOD Digital Authorization</span>
            {(cleanSigUrl || pass.hod_signature_url) && (
              <div className="pt-1 pb-0.5">
                <img
                  src={cleanSigUrl || pass.hod_signature_url || ''}
                  alt="HOD Digital Signature"
                  className="h-12 w-auto max-w-[180px] object-contain"
                />
              </div>
            )}
            <div className="border-t border-border-subtle/70 pt-1.5">
              <span className="font-bold text-text-primary block">{pass.hod_name}</span>
              {pass.hod_designation && (
                <span className="block text-[11px] text-text-muted">{pass.hod_designation}</span>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-text-muted mt-0.5">
                <span>Approved: {formatDateReadable(pass.approved_at.slice(0, 10))}</span>
                {pass.approval_reference && (
                  <span className="font-mono">Ref: {pass.approval_reference}</span>
                )}
              </div>
            </div>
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
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex shrink-0 items-center justify-center rounded-lg bg-primary-container px-2 py-1 text-white font-inter text-[10px] font-bold">
            {formatTime12h(period.start_time)}
          </span>
          <div className="min-w-0">
            <span className="font-inter text-xs font-bold text-primary-container">
              {period.subject_code}
            </span>
            <h4 className="text-sm font-bold text-text-primary leading-snug">
              {period.subject_name}
            </h4>
          </div>
        </div>
        {isCurrent && <Badge variant="gold">Current Session</Badge>}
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
  return <ReviewerTimeline od={od} />;
}

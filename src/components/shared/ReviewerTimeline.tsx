import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { cn, formatDateTimeIST } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

interface TimelineStage {
  key: string;
  designation: string;
  reviewerName: string | null;
  unassignedWarning?: boolean;
  status: 'completed' | 'pending' | 'rejected' | 'awaiting';
  timestamp?: string | null;
  remarks?: string | null;
}

export function ReviewerTimeline({ od }: { od: OdApplication }) {
  const isRetro = od.application_category === 'retrospective';
  const isEvent = od.od_type === 'event';
  const [selectedStageKey, setSelectedStageKey] = useState<string | null>(null);

  const reviewersQuery = useQuery({
    queryKey: ['od-reviewer-names', od.id, od.status, od.class_incharge_id, od.mentor_id, od.ahod_id, od.hod_id],
    enabled: Boolean(od.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_od_reviewer_details', { p_od_id: od.id });
      if (error || !data) {
        return {
          ciName: null,
          mentorName: null,
          ahodName: null,
          hodName: od.pass?.hod_name ?? null,
          eventHeadName: null,
          revokedByName: null,
          revokedByRole: null,
          revocationReason: null,
          revokedAt: null,
        };
      }
      const d = data as Record<string, string | null>;
      return {
        ciName: d.ci_name ?? null,
        mentorName: d.mentor_name ?? null,
        ahodName: d.ahod_name ?? null,
        hodName: d.hod_name ?? od.pass?.hod_name ?? null,
        eventHeadName: d.event_head_name ?? null,
        revokedByName: d.revoked_by_name ?? null,
        revokedByRole: d.revoked_by_role ?? null,
        revocationReason: d.revocation_reason ?? null,
        revokedAt: d.revoked_at ?? null,
      };
    },
  });

  const names = reviewersQuery.data;

  const resolveStatus = (
    done: boolean,
    isCurrentPending: boolean,
    rejectedAtThisRole: boolean,
  ): TimelineStage['status'] => {
    if (rejectedAtThisRole) return 'rejected';
    if (done) return 'completed';
    if (isCurrentPending) return 'pending';
    return 'awaiting';
  };

  const studentStage: TimelineStage = {
    key: 'student',
    designation: isEvent ? 'Student Registration' : 'Student',
    reviewerName: od.student_name ? `${od.student_name}${od.roll_no ? ` (${od.roll_no})` : ''}` : 'Student',
    status: 'completed',
    timestamp: od.created_at,
    remarks: isEvent ? `Registered for ${od.event_or_activity_name}` : od.reason,
  };

  const passStage: TimelineStage = {
    key: 'pass',
    designation: 'OD Pass Generated',
    reviewerName: od.pass?.pass_id ? `Pass ${od.pass.pass_id}` : 'Digital QR Pass',
    status: od.status === 'hod_approved' ? 'completed' : od.status === 'rejected' ? 'rejected' : 'awaiting',
    timestamp: od.pass?.approved_at ?? od.hod_approved_at ?? null,
    remarks: od.pass?.is_revoked
      ? 'Pass Revoked'
      : od.status === 'hod_approved'
        ? `Issued with HOD digital signature${od.pass?.approval_reference ? ` (${od.pass.approval_reference})` : ''}`
        : 'Issued automatically upon HOD final approval',
  };

  const middleStages: TimelineStage[] = isEvent
    ? [
        {
          key: 'event_head',
          designation: 'Event Head Submission',
          reviewerName: names?.eventHeadName ?? 'Event Head',
          status: 'completed',
          timestamp: od.event_head_verified_at ?? od.created_at,
          remarks: 'Submitted Event Group OD to AHOD',
        },
        {
          key: 'ahod',
          designation: 'AHOD Approval',
          reviewerName: names?.ahodName ?? null,
          unassignedWarning: !names?.ahodName && od.status === 'pending_ahod',
          status: resolveStatus(
            Boolean(od.ahod_approved_at),
            od.status === 'pending_ahod' || od.status === 'pending_department',
            od.status === 'rejected' && od.rejected_role === 'ahod',
          ),
          timestamp: od.ahod_approved_at ?? (od.rejected_role === 'ahod' ? od.rejected_at : null),
          remarks: od.rejected_role === 'ahod' ? od.rejection_reason : od.ahod_remarks,
        },
        {
          key: 'hod',
          designation: 'HOD (Final Digital Signature)',
          reviewerName: names?.hodName ?? null,
          unassignedWarning: !names?.hodName && od.status === 'pending_hod',
          status: resolveStatus(
            od.status === 'hod_approved',
            od.status === 'pending_hod',
            od.status === 'rejected' && od.rejected_role === 'hod',
          ),
          timestamp: od.hod_approved_at ?? (od.rejected_role === 'hod' ? od.rejected_at : null),
          remarks: od.rejected_role === 'hod' ? od.rejection_reason : od.hod_remarks,
        },
      ]
    : isRetro
      ? [
          {
            key: 'event_head',
            designation: 'Event Head (Attendance)',
            reviewerName: names?.eventHeadName ?? 'Event Head',
            status: resolveStatus(
              Boolean(od.event_head_verified_at) || ['pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
              od.status === 'pending_event_head',
              od.status === 'rejected' && od.rejected_role === 'event_head',
            ),
            timestamp: od.event_head_verified_at ?? (od.rejected_role === 'event_head' ? od.rejected_at : null),
            remarks: od.rejected_role === 'event_head' ? od.rejection_reason : od.event_head_remarks,
          },
          {
            key: 'ahod',
            designation: 'AHOD',
            reviewerName: names?.ahodName ?? null,
            unassignedWarning: !names?.ahodName && od.status === 'pending_ahod',
            status: resolveStatus(
              Boolean(od.ahod_approved_at) || ['pending_hod', 'hod_approved'].includes(od.status),
              od.status === 'pending_ahod',
              od.status === 'rejected' && od.rejected_role === 'ahod',
            ),
            timestamp: od.ahod_approved_at ?? (od.rejected_role === 'ahod' ? od.rejected_at : null),
            remarks: od.rejected_role === 'ahod' ? od.rejection_reason : od.ahod_remarks,
          },
          {
            key: 'hod',
            designation: 'HOD (Final Digital Signature)',
            reviewerName: names?.hodName ?? null,
            unassignedWarning: !names?.hodName && od.status === 'pending_hod',
            status: resolveStatus(
              od.status === 'hod_approved',
              od.status === 'pending_hod',
              od.status === 'rejected' && od.rejected_role === 'hod',
            ),
            timestamp: od.hod_approved_at ?? (od.rejected_role === 'hod' ? od.rejected_at : null),
            remarks: od.rejected_role === 'hod' ? od.rejection_reason : od.hod_remarks,
          },
        ]
      : [
          {
            key: 'class_incharge',
            designation: 'Class Incharge',
            reviewerName: names?.ciName ?? null,
            unassignedWarning: !names?.ciName && od.status === 'pending_class_incharge',
            status: resolveStatus(
              Boolean(od.class_incharge_approved_at) ||
                ['pending_mentor', 'pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
              od.status === 'pending_class_incharge',
              od.status === 'rejected' && od.rejected_role === 'class_incharge',
            ),
            timestamp:
              od.class_incharge_approved_at ?? (od.rejected_role === 'class_incharge' ? od.rejected_at : null),
            remarks: od.rejected_role === 'class_incharge' ? od.rejection_reason : od.class_incharge_remarks,
          },
          {
            key: 'mentor',
            designation: 'Mentor',
            reviewerName: names?.mentorName ?? null,
            unassignedWarning: !names?.mentorName && od.status === 'pending_mentor',
            status: resolveStatus(
              Boolean(od.mentor_approved_at) ||
                ['pending_ahod', 'pending_hod', 'hod_approved'].includes(od.status),
              od.status === 'pending_mentor',
              od.status === 'rejected' && od.rejected_role === 'mentor',
            ),
            timestamp: od.mentor_approved_at ?? (od.rejected_role === 'mentor' ? od.rejected_at : null),
            remarks: od.rejected_role === 'mentor' ? od.rejection_reason : od.mentor_remarks,
          },
          {
            key: 'ahod',
            designation: 'AHOD',
            reviewerName: names?.ahodName ?? null,
            unassignedWarning: !names?.ahodName && od.status === 'pending_ahod',
            status: resolveStatus(
              Boolean(od.ahod_approved_at) || ['pending_hod', 'hod_approved'].includes(od.status),
              od.status === 'pending_ahod',
              od.status === 'rejected' && od.rejected_role === 'ahod',
            ),
            timestamp: od.ahod_approved_at ?? (od.rejected_role === 'ahod' ? od.rejected_at : null),
            remarks: od.rejected_role === 'ahod' ? od.rejection_reason : od.ahod_remarks,
          },
          {
            key: 'hod',
            designation: 'HOD (Final Digital Signature)',
            reviewerName: names?.hodName ?? null,
            unassignedWarning: !names?.hodName && od.status === 'pending_hod',
            status: resolveStatus(
              od.status === 'hod_approved',
              od.status === 'pending_hod',
              od.status === 'rejected' && od.rejected_role === 'hod',
            ),
            timestamp: od.hod_approved_at ?? (od.rejected_role === 'hod' ? od.rejected_at : null),
            remarks: od.rejected_role === 'hod' ? od.rejection_reason : od.hod_remarks,
          },
        ];

  const revokedStage: TimelineStage | null =
    od.status === 'revoked'
      ? {
          key: 'revoked',
          designation: `Revoked (${(names?.revokedByRole || 'Authority').toUpperCase()})`,
          reviewerName: names?.revokedByName ?? 'Authorized Authority',
          status: 'rejected',
          timestamp: names?.revokedAt ?? od.pass?.revoked_at ?? null,
          remarks: names?.revocationReason ?? 'OD / Pass Revoked',
        }
      : null;

  const stages: TimelineStage[] = revokedStage
    ? [studentStage, ...middleStages, passStage, revokedStage]
    : [studentStage, ...middleStages, passStage];
  const activeStage =
    stages.find((s) => s.key === selectedStageKey) ??
    stages.find((s) => s.status === 'pending' || s.status === 'rejected') ??
    stages[stages.length - 1]!;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-primary">
          {isEvent
            ? 'Event-Based OD Approval Flowchart'
            : isRetro
              ? 'Retrospective OD Approval Flowchart'
              : 'Advance OD Approval Flowchart'}
        </h4>
        <StatusBadge status={od.status} />
      </div>

      {/* Horizontal Left-to-Right Flowchart (all viewports with smooth touch swipe) */}
      <div className="overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar">
        <div className="inline-flex flex-row items-stretch gap-2 min-w-full">
          {stages.map((st, idx) => {
            const isSelected = activeStage.key === st.key;
            const toneClass =
              st.status === 'completed'
                ? 'bg-[#E8F5E9] border-[#2E7D32] text-[#1B5E20]'
                : st.status === 'pending'
                  ? 'bg-[#FFF8E1] border-[#E9B949] text-[#795900] ring-2 ring-[#E9B949]/50'
                  : st.status === 'rejected'
                    ? 'bg-[#FFEBEE] border-[#D32F2F] text-[#B71C1C]'
                    : 'bg-[#F5F5F5] border-[#D4D4D4] text-[#525252]';

            return (
              <div key={st.key} className="flex flex-row items-center gap-2 shrink-0 snap-start">
                <button
                  type="button"
                  onClick={() => setSelectedStageKey(st.key)}
                  className={cn(
                    'w-[178px] sm:w-[192px] h-full text-left rounded-xl border p-3 transition-all flex flex-col justify-between gap-2',
                    toneClass,
                    isSelected && 'shadow-md scale-[1.01] border-primary-container',
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wide leading-tight">
                      {idx + 1}. {st.designation}
                    </span>
                    {st.status === 'completed' ? (
                      st.key === 'pass' ? (
                        <FileCheck2 className="h-4 w-4 text-[#1E7E34] shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-[#1E7E34] shrink-0" />
                      )
                    ) : st.status === 'pending' ? (
                      <Clock className="h-4 w-4 text-[#B78103] shrink-0" />
                    ) : st.status === 'rejected' ? (
                      <XCircle className="h-4 w-4 text-[#D32F2F] shrink-0" />
                    ) : (
                      <UserCheck className="h-4 w-4 text-[#757575] shrink-0" />
                    )}
                  </div>

                  <div>
                    <p className="text-xs font-bold truncate text-text-primary">
                      {st.reviewerName ?? 'Unassigned'}
                    </p>
                    <p className="text-[10px] font-semibold mt-0.5">
                      {st.status === 'completed'
                        ? 'Approved'
                        : st.status === 'pending'
                          ? 'Pending'
                          : st.status === 'rejected'
                            ? 'Rejected'
                            : 'Upcoming'}
                    </p>
                  </div>

                  <p className="text-[10px] opacity-80 truncate">
                    {st.timestamp ? formatDateTimeIST(st.timestamp) : 'Awaiting action'}
                  </p>
                </button>

                {idx < stages.length - 1 && (
                  <ArrowRight className="h-4 w-4 text-primary-container shrink-0" aria-hidden="true" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Stage Details Panel */}
      <div className="rounded-xl border border-primary-container/25 bg-rec-lavender/35 p-3.5 text-xs space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-extrabold text-primary">
            Stage Details: {activeStage.designation} — {activeStage.reviewerName ?? 'Unassigned'}
          </span>
          <span className="font-bold uppercase text-[10px] px-2 py-0.5 rounded-full bg-white border border-border-subtle">
            {activeStage.status === 'completed'
              ? 'Approved'
              : activeStage.status === 'pending'
                ? 'Current Pending Stage'
                : activeStage.status === 'rejected'
                  ? 'Rejected'
                  : 'Upcoming Stage'}
          </span>
        </div>
        {activeStage.unassignedWarning && (
          <p className="flex items-center gap-1 text-[11px] font-semibold text-[#B78103]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Required reviewer not assigned — contact Administrator.
          </p>
        )}
        <p className="text-[11px] text-text-muted">
          Timestamp:{' '}
          <strong>
            {activeStage.timestamp ? formatDateTimeIST(activeStage.timestamp) : 'Pending'}
          </strong>
        </p>
        {activeStage.remarks && (
          <p className="text-[11px] text-on-surface-variant italic">
            Remarks: &ldquo;{activeStage.remarks}&rdquo;
          </p>
        )}
      </div>
    </div>
  );
}

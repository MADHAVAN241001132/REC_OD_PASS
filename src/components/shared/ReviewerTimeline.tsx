import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { cn, formatDateTimeIST } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

interface TimelineStage {
  key: string;
  designation: string;
  reviewerName: string | null;
  unassignedWarning?: boolean;
  status: 'completed' | 'pending' | 'awaiting' | 'rejected';
  timestamp?: string | null;
  remarks?: string | null;
}

export function ReviewerTimeline({ od }: { od: OdApplication }) {
  const isRetro = od.application_category === 'retrospective';
  const isEvent = od.od_type === 'event';

  const reviewersQuery = useQuery({
    queryKey: ['od-reviewer-names', od.id, od.class_id, od.student_id, od.department_id],
    enabled: Boolean(od.id && isSupabaseConfigured),
    queryFn: async () => {
      const actorIds = [
        od.class_incharge_id,
        od.mentor_id,
        od.ahod_id,
        od.hod_id,
        od.event_head_id,
      ].filter((x): x is string => Boolean(x));

      const [actorsRes, ciRes, menRes, deptAuthRes] = await Promise.all([
        actorIds.length > 0
          ? supabase.from('profiles').select('id, full_name').in('id', actorIds)
          : Promise.resolve({ data: [] }),
        od.class_id
          ? supabase
              .from('class_admin_assignments')
              .select('user_id, profiles!class_admin_assignments_user_id_fkey(full_name)')
              .eq('class_id', od.class_id)
              .eq('is_active', true)
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from('mentor_assignments')
          .select('mentor_user_id, profiles!mentor_assignments_mentor_user_id_fkey(full_name)')
          .eq('student_id', od.student_id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('department_authority_assignments')
          .select('authority_role, profiles!department_authority_assignments_user_id_fkey(full_name)')
          .eq('department_id', od.department_id)
          .eq('is_active', true),
      ]);

      const byId = new Map<string, string>();
      for (const p of (actorsRes.data ?? []) as Array<{ id: string; full_name: string }>) {
        byId.set(p.id, p.full_name);
      }

      const ciName =
        (od.class_incharge_id ? byId.get(od.class_incharge_id) : null) ??
        ((ciRes.data as { profiles?: { full_name?: string } | null } | null)?.profiles?.full_name ?? null);

      const mentorName =
        (od.mentor_id ? byId.get(od.mentor_id) : null) ??
        ((menRes.data as { profiles?: { full_name?: string } | null } | null)?.profiles?.full_name ?? null);

      const authRows = (deptAuthRes.data ?? []) as Array<{
        authority_role: string;
        profiles?: { full_name?: string } | null;
      }>;
      const ahodName =
        (od.ahod_id ? byId.get(od.ahod_id) : null) ??
        authRows.find((r) => r.authority_role === 'ahod' || r.authority_role === 'department_head')?.profiles?.full_name ??
        null;

      const hodName =
        od.pass?.hod_name ??
        (od.hod_id ? byId.get(od.hod_id) : null) ??
        authRows.find((r) => r.authority_role === 'hod')?.profiles?.full_name ??
        null;

      const eventHeadName = od.event_head_id ? byId.get(od.event_head_id) ?? 'Event Head' : 'Event Head';

      return { ciName, mentorName, ahodName, hodName, eventHeadName };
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

  const stages: TimelineStage[] = isEvent
    ? [
        {
          key: 'event_head',
          designation: 'Event Head',
          reviewerName: names?.eventHeadName ?? 'Event Head',
          status: 'completed',
          timestamp: od.created_at,
          remarks: 'Consolidated Event OD Submitted',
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

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-primary">
          {isEvent
            ? 'Event Group OD Approval Timeline'
            : isRetro
              ? 'Retrospective OD Approval Timeline'
              : 'Advance OD Approval Timeline'}
        </h4>
        <StatusBadge status={od.status} />
      </div>

      <div className="space-y-2.5">
        {stages.map((st, idx) => (
          <div
            key={st.key}
            className={cn(
              'rounded-xl border p-3 text-xs space-y-1',
              st.status === 'completed'
                ? 'bg-[#E8F5E9]/70 border-[#C8E6C9]'
                : st.status === 'pending'
                  ? 'bg-[#F3E8FA]/80 border-[#681B91]'
                  : st.status === 'rejected'
                    ? 'bg-[#FFEBEE]/80 border-[#FFCDD2]'
                    : 'bg-surface-container-low border-border-subtle',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-text-primary">
                {st.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-[#1E7E34] shrink-0" />
                ) : st.status === 'rejected' ? (
                  <XCircle className="h-4 w-4 text-[#D32F2F] shrink-0" />
                ) : (
                  <Clock className="h-4 w-4 text-[#681B91] shrink-0" />
                )}
                <span>
                  {idx + 1}. {st.designation}:{' '}
                  <span className="text-primary-container">
                    {st.reviewerName ?? 'Unassigned'}
                  </span>
                </span>
              </div>
              <span className="font-semibold uppercase text-[10px]">
                {st.status === 'completed'
                  ? 'Approved'
                  : st.status === 'pending'
                    ? 'Pending Review'
                    : st.status === 'rejected'
                      ? 'Rejected'
                      : 'Awaiting Previous Stage'}
              </span>
            </div>

            {st.unassignedWarning && (
              <p className="flex items-center gap-1 text-[11px] font-semibold text-[#B78103]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Required reviewer not assigned — contact Administrator.
              </p>
            )}

            {st.timestamp && (
              <p className="text-[11px] text-text-muted">{formatDateTimeIST(st.timestamp)}</p>
            )}

            {st.remarks && (
              <p className="text-[11px] text-on-surface-variant italic">&ldquo;{st.remarks}&rdquo;</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

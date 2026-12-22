import type { OdApplication } from '@/types/domain';

export type AuthorityRoleKey = 'class_incharge' | 'mentor' | 'ahod' | 'hod' | 'event_head';

export interface AuthorityCardInfo {
  yourStatusLabel: string;
  yourStatusTone: 'approved' | 'rejected';
  overallStatusLabel: string;
  actedAt: string | null;
  nextAuthorityLabel: string | null;
  canWithdraw: boolean;
}

function roleMatches(actorRole: string | undefined | null, role: AuthorityRoleKey): boolean {
  const r = (actorRole || '').toLowerCase();
  if (role === 'ahod') return r === 'ahod' || r === 'department_head';
  return r === role;
}

/**
 * Returns the latest approval/rejection action performed by the given user & acting role.
 */
function getLatestActorAction(
  od: OdApplication,
  userId: string,
  role: AuthorityRoleKey,
) {
  const list = (od.approvals ?? [])
    .filter((a) => a.actor_id === userId && roleMatches(a.actor_role, role))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return list[0] ?? null;
}

export function formatOverallOdStatus(od: OdApplication): string {
  switch (od.status) {
    case 'pending_class_incharge':
      return 'Pending Class Incharge Approval';
    case 'pending_mentor':
      return 'Pending Mentor Approval';
    case 'pending_event_head':
      return 'Pending Event Head Verification';
    case 'pending_ahod':
    case 'pending_department':
      return 'Pending AHOD Approval';
    case 'pending_hod':
    case 'department_approved':
      return 'Pending HOD Approval';
    case 'hod_approved':
      return 'Approved (Digital Pass Issued)';
    case 'rejected':
      return od.rejected_role
        ? `Rejected by ${od.rejected_role.replace(/_/g, ' ').toUpperCase()}`
        : 'Rejected';
    case 'revoked':
      return 'Revoked';
    case 'cancelled':
      return 'Cancelled / Withdrawn';
    default:
      return od.status.replace(/_/g, ' ').toUpperCase();
  }
}

export function getNextApprovingAuthority(od: OdApplication): string | null {
  switch (od.status) {
    case 'pending_class_incharge':
      return 'Class Incharge';
    case 'pending_mentor':
      return 'Mentor';
    case 'pending_event_head':
      return 'Event Head';
    case 'pending_ahod':
    case 'pending_department':
      return 'AHOD';
    case 'pending_hod':
    case 'department_approved':
      return 'HOD';
    default:
      return null;
  }
}

/**
 * Checks whether the given user (acting in `role`) actively approved & forwarded this OD.
 * Never includes Event Head-created Event ODs for CI or Mentor.
 * Preserves approved records even if a later authority subsequently rejected the OD,
 * and removes records if the authority withdrew their own approval.
 */
export function isApprovedByAuthority(
  od: OdApplication,
  userId: string | undefined,
  role: AuthorityRoleKey,
): boolean {
  if (!userId) return false;
  if ((role === 'class_incharge' || role === 'mentor') && od.od_type === 'event') {
    return false;
  }
  if (od.status === 'revoked' || od.status === 'cancelled') return false;

  const latest = getLatestActorAction(od, userId, role);

  if (role === 'class_incharge') {
    if (latest) return latest.new_status === 'pending_mentor';
    return od.class_incharge_id === userId && Boolean(od.class_incharge_approved_at);
  }
  if (role === 'mentor') {
    if (latest) return latest.new_status === 'pending_ahod';
    return od.mentor_id === userId && Boolean(od.mentor_approved_at);
  }
  if (role === 'ahod') {
    if (latest) return latest.new_status === 'pending_hod';
    return od.ahod_id === userId && Boolean(od.ahod_approved_at);
  }
  if (role === 'hod') {
    if (od.status !== 'hod_approved') return false;
    if (latest) return latest.new_status === 'hod_approved';
    return od.hod_id === userId && Boolean(od.hod_approved_at);
  }
  // event_head: retrospective ODs verified & forwarded OR event ODs submitted by this Event Head
  if (latest) return latest.new_status === 'pending_ahod';
  return od.event_head_verified_by === userId && Boolean(od.event_head_verified_at);
}

/**
 * Checks whether the given user (acting in `role`) rejected this OD.
 */
export function isRejectedByAuthority(
  od: OdApplication,
  userId: string | undefined,
  role: AuthorityRoleKey,
): boolean {
  if (!userId) return false;
  if ((role === 'class_incharge' || role === 'mentor') && od.od_type === 'event') {
    return false;
  }
  if (od.status !== 'rejected') return false;

  const latest = getLatestActorAction(od, userId, role);
  if (latest && latest.new_status === 'rejected') return true;

  return (
    od.rejected_by === userId &&
    (!od.rejected_role || roleMatches(od.rejected_role, role))
  );
}

export function getAuthorityCardInfo(
  od: OdApplication,
  userId: string | undefined,
  role: AuthorityRoleKey,
  mode: 'approved' | 'rejected',
): AuthorityCardInfo | null {
  if (!userId) return null;
  const latest = getLatestActorAction(od, userId, role);

  if (mode === 'rejected') {
    return {
      yourStatusLabel: 'Rejected by You',
      yourStatusTone: 'rejected',
      overallStatusLabel: formatOverallOdStatus(od),
      actedAt: latest?.created_at ?? od.rejected_at ?? null,
      nextAuthorityLabel: null,
      canWithdraw: false,
    };
  }

  let yourStatusLabel = 'Approved & Forwarded by You';
  let actedAt = latest?.created_at ?? null;
  let canWithdraw = false;

  if (role === 'class_incharge') {
    actedAt = actedAt ?? od.class_incharge_approved_at ?? null;
    canWithdraw = od.od_type !== 'event' && od.status === 'pending_mentor';
  } else if (role === 'mentor') {
    actedAt = actedAt ?? od.mentor_approved_at ?? null;
    canWithdraw =
      od.od_type !== 'event' &&
      od.application_category === 'advance' &&
      od.status === 'pending_ahod';
  } else if (role === 'ahod') {
    actedAt = actedAt ?? od.ahod_approved_at ?? null;
    canWithdraw = od.status === 'pending_hod';
  } else if (role === 'hod') {
    yourStatusLabel = 'Approved & Digitally Signed by You';
    actedAt = actedAt ?? od.hod_approved_at ?? null;
    canWithdraw = false;
  } else if (role === 'event_head') {
    yourStatusLabel =
      od.application_category === 'retrospective'
        ? 'Verified & Forwarded by You'
        : 'Submitted to AHOD by You';
    actedAt = actedAt ?? od.event_head_verified_at ?? null;
    canWithdraw = od.status === 'pending_ahod';
  }

  return {
    yourStatusLabel,
    yourStatusTone: 'approved',
    overallStatusLabel: formatOverallOdStatus(od),
    actedAt,
    nextAuthorityLabel: getNextApprovingAuthority(od),
    canWithdraw,
  };
}

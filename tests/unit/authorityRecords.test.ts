import { describe, expect, it } from 'vitest';
import {
  getAuthorityCardInfo,
  isApprovedByAuthority,
  isRejectedByAuthority,
} from '@/utils/authorityRecords';
import type { OdApplication } from '@/types/domain';

function makeOd(overrides: Partial<OdApplication> = {}): OdApplication {
  return {
    id: 'od-1',
    od_type: 'individual',
    application_category: 'advance',
    student_id: 'stu-1',
    department_id: 'dept-1',
    class_id: 'cls-1',
    event_id: null,
    event_or_activity_name: 'Symposium',
    reason: 'Paper presentation',
    start_date: '2026-12-28',
    end_date: '2026-12-28',
    start_time: '09:00:00',
    end_time: '16:00:00',
    status: 'pending_mentor',
    current_revision: 1,
    reapply_count: 0,
    parent_od_record_id: null,
    root_od_record_id: null,
    department_head_id: null,
    department_approved_at: null,
    hod_id: null,
    hod_approved_at: null,
    hod_letter_path: null,
    rejection_reason: null,
    rejected_role: null,
    rejected_at: null,
    created_at: '2026-12-20T09:00:00Z',
    approvals: [],
    ...overrides,
  };
}

describe('authorityRecords (P5)', () => {
  it('shows CI approved OD immediately in CI Approved Records while pending mentor, and removes after withdrawal', () => {
    const od = makeOd({
      status: 'pending_mentor',
      class_incharge_id: 'ci-1',
      class_incharge_approved_at: '2026-12-20T10:00:00Z',
      approvals: [
        {
          id: 'a1',
          actor_id: 'ci-1',
          actor_role: 'class_incharge',
          previous_status: 'pending_class_incharge',
          new_status: 'pending_mentor',
          remarks: 'Forwarded',
          created_at: '2026-12-20T10:00:00Z',
        },
      ],
    });
    expect(isApprovedByAuthority(od, 'ci-1', 'class_incharge')).toBe(true);
    const info = getAuthorityCardInfo(od, 'ci-1', 'class_incharge', 'approved');
    expect(info?.yourStatusLabel).toBe('Approved & Forwarded by You');
    expect(info?.overallStatusLabel).toBe('Pending Mentor Approval');
    expect(info?.nextAuthorityLabel).toBe('Mentor');
    expect(info?.canWithdraw).toBe(true);

    // After withdrawal
    const withdrawn = makeOd({
      status: 'pending_class_incharge',
      approvals: [
        ...od.approvals!,
        {
          id: 'a2',
          actor_id: 'ci-1',
          actor_role: 'class_incharge',
          previous_status: 'pending_mentor',
          new_status: 'pending_class_incharge',
          remarks: 'Approval Withdrawn: mistake',
          created_at: '2026-12-20T10:05:00Z',
        },
      ],
    });
    expect(isApprovedByAuthority(withdrawn, 'ci-1', 'class_incharge')).toBe(false);
  });

  it('preserves CI approved record if Mentor later rejects, and keeps it out of CI Rejected Records', () => {
    const od = makeOd({
      status: 'rejected',
      rejected_by: 'mentor-1',
      rejected_role: 'mentor',
      rejected_at: '2026-12-20T11:00:00Z',
      class_incharge_id: 'ci-1',
      class_incharge_approved_at: '2026-12-20T10:00:00Z',
      approvals: [
        {
          id: 'a1',
          actor_id: 'ci-1',
          actor_role: 'class_incharge',
          previous_status: 'pending_class_incharge',
          new_status: 'pending_mentor',
          remarks: null,
          created_at: '2026-12-20T10:00:00Z',
        },
        {
          id: 'a2',
          actor_id: 'mentor-1',
          actor_role: 'mentor',
          previous_status: 'pending_mentor',
          new_status: 'rejected',
          remarks: 'Not eligible',
          created_at: '2026-12-20T11:00:00Z',
        },
      ],
    });

    expect(isApprovedByAuthority(od, 'ci-1', 'class_incharge')).toBe(true);
    expect(isRejectedByAuthority(od, 'ci-1', 'class_incharge')).toBe(false);
    expect(isRejectedByAuthority(od, 'mentor-1', 'mentor')).toBe(true);
    const info = getAuthorityCardInfo(od, 'ci-1', 'class_incharge', 'approved');
    expect(info?.overallStatusLabel).toBe('Rejected by MENTOR');
    expect(info?.canWithdraw).toBe(false);
  });

  it('strictly excludes Event Head-created Event ODs from CI and Mentor records', () => {
    const eventOd = makeOd({
      od_type: 'event',
      event_id: 'ev-1',
      status: 'pending_ahod',
      class_incharge_id: 'ci-1',
      class_incharge_approved_at: '2026-12-20T10:00:00Z',
    });
    expect(isApprovedByAuthority(eventOd, 'ci-1', 'class_incharge')).toBe(false);
    expect(isApprovedByAuthority(eventOd, 'ci-1', 'mentor')).toBe(false);
  });
});

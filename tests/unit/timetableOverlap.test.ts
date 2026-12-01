import { describe, expect, it } from 'vitest';
import {
  evaluateSmartOdNotifications,
  hasStrictTimeOverlap,
  type TimetableSlotInput,
} from '@/utils/timetableOverlap';

const NOV_30_2026_IT_A_SLOTS: TimetableSlotInput[] = [
  {
    id: 'slot-1',
    timetableVersionId: 'tv-it-a',
    classId: 'class-it-a',
    dayOfWeek: 1, // Monday (2026-11-30 is Monday)
    periodNumber: 1,
    startTime: '09:00',
    endTime: '09:40',
    subjectId: 'sub-1',
    subjectCode: 'IT3501',
    subjectName: 'Web Engineering',
    facultyId: 'fac-a',
    facultyName: 'Faculty A',
    facultyActive: true,
    studentGroup: 'ALL',
  },
  {
    id: 'slot-2',
    timetableVersionId: 'tv-it-a',
    classId: 'class-it-a',
    dayOfWeek: 1,
    periodNumber: 2,
    startTime: '10:00',
    endTime: '10:40',
    subjectId: 'sub-2',
    subjectCode: 'IT3502',
    subjectName: 'Computer Networks',
    facultyId: 'fac-b',
    facultyName: 'Faculty B',
    facultyActive: true,
    studentGroup: 'ALL',
  },
  {
    id: 'slot-3',
    timetableVersionId: 'tv-it-a',
    classId: 'class-it-a',
    dayOfWeek: 1,
    periodNumber: 3,
    startTime: '13:00',
    endTime: '13:50',
    subjectId: 'sub-3',
    subjectCode: 'IT3503',
    subjectName: 'Distributed Systems',
    facultyId: 'fac-c',
    facultyName: 'Faculty C',
    facultyActive: true,
    studentGroup: 'ALL',
  },
  {
    id: 'slot-4',
    timetableVersionId: 'tv-it-a',
    classId: 'class-it-a',
    dayOfWeek: 1,
    periodNumber: 4,
    startTime: '14:00',
    endTime: '14:50',
    subjectId: 'sub-4',
    subjectCode: 'IT3504',
    subjectName: 'Cloud Architecture',
    facultyId: 'fac-d',
    facultyName: 'Faculty D',
    facultyActive: true,
    studentGroup: 'ALL',
  },
  {
    id: 'slot-5',
    timetableVersionId: 'tv-it-a',
    classId: 'class-it-a',
    dayOfWeek: 1,
    periodNumber: 5,
    startTime: '15:00',
    endTime: '15:50',
    subjectId: 'sub-5',
    subjectCode: 'IT3505',
    subjectName: 'Information Security',
    facultyId: 'fac-e',
    facultyName: 'Faculty E',
    facultyActive: true,
    studentGroup: 'ALL',
  },
];

describe('Smart Timetable-Based OD Notification Engine', () => {
  it('Mandatory Scenario 1: IT001 on 2026-11-30 (08:30–15:30) notifies Faculty A, B, C, D, AND E', () => {
    const report = evaluateSmartOdNotifications({
      od: {
        odRecordId: 'od-it001-1530',
        status: 'hod_approved',
        startDate: '2026-11-30',
        endDate: '2026-11-30',
        startTime: '08:30',
        endTime: '15:30',
        enrolledSubjectIds: ['sub-1', 'sub-2', 'sub-3', 'sub-4', 'sub-5'],
      },
      getTimetableForDate: (_date, dow) => (dow === 1 ? NOV_30_2026_IT_A_SLOTS : []),
    });

    const notifiedFaculty = report.notifications.map((n) => n.facultyId);
    expect(notifiedFaculty).toEqual(['fac-a', 'fac-b', 'fac-c', 'fac-d', 'fac-e']);

    const facENotif = report.notifications.find((n) => n.facultyId === 'fac-e');
    expect(facENotif?.overlapStart).toBe('15:00');
    expect(facENotif?.overlapEnd).toBe('15:30');
  });

  it('Mandatory Scenario 2: IT001 on 2026-11-30 (08:30–15:00) notifies A, B, C, D and excludes E (exact boundary)', () => {
    const report = evaluateSmartOdNotifications({
      od: {
        odRecordId: 'od-it001-1500',
        status: 'hod_approved',
        startDate: '2026-11-30',
        endDate: '2026-11-30',
        startTime: '08:30',
        endTime: '15:00',
        enrolledSubjectIds: ['sub-1', 'sub-2', 'sub-3', 'sub-4', 'sub-5'],
      },
      getTimetableForDate: (_date, dow) => (dow === 1 ? NOV_30_2026_IT_A_SLOTS : []),
    });

    const notifiedFaculty = report.notifications.map((n) => n.facultyId);
    expect(notifiedFaculty).toEqual(['fac-a', 'fac-b', 'fac-c', 'fac-d']);
    expect(notifiedFaculty).not.toContain('fac-e');
  });

  it('Handles partial-period overlap and strict boundary non-overlap', () => {
    expect(hasStrictTimeOverlap('09:15', '09:30', '09:00', '09:40')).toEqual({
      overlaps: true,
      overlapStart: '09:15',
      overlapEnd: '09:30',
    });
    expect(hasStrictTimeOverlap('09:40', '10:00', '09:00', '09:40').overlaps).toBe(false);
    expect(hasStrictTimeOverlap('08:00', '09:00', '09:00', '09:40').overlaps).toBe(false);
  });

  it('Generates zero notifications for pending or rejected applications', () => {
    for (const status of ['pending_department', 'department_approved', 'rejected']) {
      const report = evaluateSmartOdNotifications({
        od: {
          odRecordId: `od-${status}`,
          status,
          startDate: '2026-11-30',
          endDate: '2026-11-30',
          startTime: '08:30',
          endTime: '15:30',
        },
        getTimetableForDate: () => NOV_30_2026_IT_A_SLOTS,
      });
      expect(report.notifications).toHaveLength(0);
    }
  });

  it('Handles multi-day OD, holidays, faculty substitutions, electives, inactive faculty, and missing data', () => {
    const report = evaluateSmartOdNotifications({
      od: {
        odRecordId: 'od-complex',
        status: 'hod_approved',
        startDate: '2026-11-29', // Sunday -> skipped
        endDate: '2026-12-01',   // Mon Nov 30 + Tue Dec 1 (holiday!)
        startTime: '08:30',
        endTime: '15:30',
        enrolledSubjectIds: ['sub-1', 'sub-2', 'sub-4', 'sub-5'], // Not enrolled in sub-3
      },
      getTimetableForDate: (_date, dow) => {
        if (dow === 1) {
          return [
            ...NOV_30_2026_IT_A_SLOTS.slice(0, 3),
            { ...NOV_30_2026_IT_A_SLOTS[3]!, facultyId: null }, // missing faculty
            { ...NOV_30_2026_IT_A_SLOTS[4]!, facultyActive: false }, // inactive faculty
          ];
        }
        return null;
      },
      calendar: [{ date: '2026-12-01', dayType: 'holiday', title: 'College Holiday' }],
      periodExceptions: [
        {
          date: '2026-11-30',
          periodNumber: 2,
          exceptionType: 'substitution',
          substituteFacultyId: 'fac-sub',
          substituteFacultyName: 'Substitute Prof',
          substituteFacultyActive: true,
        },
      ],
    });

    // Period 1 (fac-a) + Period 2 substituted (fac-sub); Period 3 skipped (not enrolled); Period 4 missing; Period 5 inactive
    expect(report.notifications.map((n) => n.facultyId)).toEqual(['fac-a', 'fac-sub']);
    expect(report.missingAssignments).toHaveLength(1);
    expect(report.inactiveExclusions).toHaveLength(1);
    expect(report.skipped.some((s) => s.reason === 'academic_holiday')).toBe(true);
    expect(report.skipped.some((s) => s.reason === 'sunday')).toBe(true);
  });
});

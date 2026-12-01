import { toMinutes, normalizeTimeToHHMM } from '@/lib/utils';

export interface TimetableSlotInput {
  id: string;
  timetableVersionId: string;
  classId: string;
  dayOfWeek: number; // 1=Mon..6=Sat
  periodNumber: number;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  facultyId: string | null;
  facultyName?: string;
  facultyActive?: boolean;
  studentGroup: string; // 'ALL' or group code
}

export interface CalendarExceptionInput {
  date: string; // YYYY-MM-DD
  dayType: 'working_day' | 'holiday' | 'special_working_day';
  dayOrderOverride?: number | null;
  title?: string;
}

export interface PeriodExceptionInput {
  date: string;
  periodNumber: number;
  exceptionType: 'substitution' | 'cancelled' | 'rescheduled';
  substituteFacultyId?: string | null;
  substituteFacultyName?: string;
  substituteFacultyActive?: boolean;
  overrideStartTime?: string | null;
  overrideEndTime?: string | null;
}

export interface OdWindowInput {
  odRecordId: string;
  status: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  enrolledSubjectIds?: string[];
  enrolledGroupsBySubject?: Record<string, string[]>;
}

export interface MatchedNotificationResult {
  odRecordId: string;
  odDate: string;
  periodNumber: number;
  subjectId: string;
  subjectCode: string;
  facultyId: string;
  facultyName: string;
  periodStart: string;
  periodEnd: string;
  overlapStart: string;
  overlapEnd: string;
}

export interface EngineEvaluationReport {
  notifications: MatchedNotificationResult[];
  skipped: Array<{ date: string; period?: number; reason: string }>;
  missingAssignments: Array<{ date: string; period: number; subjectCode: string }>;
  inactiveExclusions: Array<{ date: string; period: number; facultyId: string }>;
  missingTimetableDates: string[];
}

export function minutesToHHMM(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Exact strict overlap predicate:
 *   od_start < period_end AND od_end > period_start
 * Boundary touching (e.g. OD ends 15:00, period starts 15:00) is NOT an overlap.
 */
export function hasStrictTimeOverlap(
  odStart: string,
  odEnd: string,
  periodStart: string,
  periodEnd: string,
): { overlaps: boolean; overlapStart: string; overlapEnd: string } {
  const oS = toMinutes(odStart);
  const oE = toMinutes(odEnd);
  const pS = toMinutes(periodStart);
  const pE = toMinutes(periodEnd);

  if (oS < pE && oE > pS) {
    return {
      overlaps: true,
      overlapStart: minutesToHHMM(Math.max(oS, pS)),
      overlapEnd: minutesToHHMM(Math.min(oE, pE)),
    };
  }
  return { overlaps: false, overlapStart: '', overlapEnd: '' };
}

/**
 * Enumerates YYYY-MM-DD dates inclusively without timezone drift.
 */
export function enumerateDates(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startDate}T12:00:00Z`);
  const end = new Date(`${endDate}T12:00:00Z`);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

export function evaluateSmartOdNotifications(params: {
  od: OdWindowInput;
  getTimetableForDate: (date: string, dayOfWeek: number) => TimetableSlotInput[] | null;
  calendar?: CalendarExceptionInput[];
  periodExceptions?: PeriodExceptionInput[];
}): EngineEvaluationReport {
  const { od, getTimetableForDate, calendar = [], periodExceptions = [] } = params;
  const report: EngineEvaluationReport = {
    notifications: [],
    skipped: [],
    missingAssignments: [],
    inactiveExclusions: [],
    missingTimetableDates: [],
  };

  // Only finally HOD-approved ODs generate faculty notifications
  if (od.status !== 'hod_approved') {
    return report;
  }

  const seenKeys = new Set<string>();
  const dates = enumerateDates(od.startDate, od.endDate);

  for (const date of dates) {
    const cal = calendar.find((c) => c.date === date);
    if (cal?.dayType === 'holiday') {
      report.skipped.push({ date, reason: 'academic_holiday' });
      continue;
    }

    const jsDay = new Date(`${date}T12:00:00+05:30`).getDay();
    const isoDow = jsDay === 0 ? 7 : jsDay;
    const effectiveDow =
      cal?.dayType === 'special_working_day' && cal.dayOrderOverride
        ? cal.dayOrderOverride
        : isoDow;

    if (effectiveDow === 7) {
      report.skipped.push({ date, reason: 'sunday' });
      continue;
    }

    const slots = getTimetableForDate(date, effectiveDow);
    if (!slots) {
      report.missingTimetableDates.push(date);
      continue;
    }

    for (const slot of slots) {
      const pExc = periodExceptions.find(
        (e) => e.date === date && e.periodNumber === slot.periodNumber,
      );

      if (pExc?.exceptionType === 'cancelled') {
        report.skipped.push({ date, period: slot.periodNumber, reason: 'period_cancelled' });
        continue;
      }

      const effFacultyId = pExc?.substituteFacultyId ?? slot.facultyId;
      const effFacultyName = pExc?.substituteFacultyName ?? slot.facultyName ?? 'Faculty';
      const effFacultyActive =
        pExc?.substituteFacultyId !== undefined
          ? (pExc.substituteFacultyActive ?? true)
          : (slot.facultyActive ?? true);
      const effStart = normalizeTimeToHHMM(pExc?.overrideStartTime ?? slot.startTime);
      const effEnd = normalizeTimeToHHMM(pExc?.overrideEndTime ?? slot.endTime);

      // Student enrollment / elective / lab-group matching
      if (od.enrolledSubjectIds) {
        if (!od.enrolledSubjectIds.includes(slot.subjectId)) {
          report.skipped.push({
            date,
            period: slot.periodNumber,
            reason: 'student_not_enrolled_in_subject',
          });
          continue;
        }
        const groups = od.enrolledGroupsBySubject?.[slot.subjectId];
        if (
          slot.studentGroup !== 'ALL' &&
          groups &&
          !groups.includes(slot.studentGroup) &&
          !groups.includes('ALL')
        ) {
          report.skipped.push({
            date,
            period: slot.periodNumber,
            reason: 'student_not_in_lab_group',
          });
          continue;
        }
      } else if (slot.studentGroup !== 'ALL') {
        report.skipped.push({
          date,
          period: slot.periodNumber,
          reason: 'student_group_mapping_missing',
        });
        continue;
      }

      const overlap = hasStrictTimeOverlap(od.startTime, od.endTime, effStart, effEnd);
      if (!overlap.overlaps) {
        continue;
      }

      if (!effFacultyId) {
        report.missingAssignments.push({
          date,
          period: slot.periodNumber,
          subjectCode: slot.subjectCode,
        });
        continue;
      }

      if (!effFacultyActive) {
        report.inactiveExclusions.push({
          date,
          period: slot.periodNumber,
          facultyId: effFacultyId,
        });
        continue;
      }

      const dedupKey = `${od.odRecordId}:${effFacultyId}:${date}:${slot.periodNumber}:${slot.subjectId}`;
      if (seenKeys.has(dedupKey)) {
        continue;
      }
      seenKeys.add(dedupKey);

      report.notifications.push({
        odRecordId: od.odRecordId,
        odDate: date,
        periodNumber: slot.periodNumber,
        subjectId: slot.subjectId,
        subjectCode: slot.subjectCode,
        facultyId: effFacultyId,
        facultyName: effFacultyName,
        periodStart: effStart,
        periodEnd: effEnd,
        overlapStart: overlap.overlapStart,
        overlapEnd: overlap.overlapEnd,
      });
    }
  }

  return report;
}

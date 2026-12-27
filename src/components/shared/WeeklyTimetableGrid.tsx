import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Download, Search, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DAYS_OF_WEEK } from '@/lib/constants';
import { cn, formatDateReadable, formatTime12h, getISTParts, toMinutes } from '@/lib/utils';
import { exportPeriodWiseOdExcel, type PeriodOdExportMeta } from '@/utils/spreadsheet';
import { buildVerificationUrl, generatePeriodWiseOdPdf } from '@/utils/pdfPass';
import type {
  FacultyOdNotification,
  OdApplication,
  OdPass,
  TimetablePeriod,
} from '@/types/domain';
import type { FacultyTimetableApprovedOd } from '@/services/passproofService';

interface StaffPeriodStudent {
  id: string;
  student_name: string;
  register_number: string;
  roll_no: string;
  section: string;
  class_name: string;
  od_category: string;
  event_or_reason: string;
  pass_id: string;
  start_time: string;
  end_time: string;
  od_start_date?: string;
  od_end_date?: string;
  status_label: string;
}

function formatDuration(startTime: string, endTime: string): string {
  const mins = Math.max(0, toMinutes(endTime) - toMinutes(startTime));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

const SUBJECT_ACCENTS = [
  { border: '#681B91', bg: '#F8F2FC', badge: '#681B91' }, // REC Purple
  { border: '#0D9488', bg: '#F0FDFA', badge: '#0F766E' }, // Teal
  { border: '#2563EB', bg: '#EFF6FF', badge: '#1D4ED8' }, // Blue
  { border: '#D97706', bg: '#FFFBEB', badge: '#B45309' }, // Gold/Amber
  { border: '#E11D48', bg: '#FFF1F2', badge: '#BE123C' }, // Rose
  { border: '#4F46E5', bg: '#EEF2FF', badge: '#4338CA' }, // Indigo
  { border: '#16A34A', bg: '#F0FDF4', badge: '#15803D' }, // Emerald
];

const CALENDAR_START_MIN = 8 * 60; // 08:00
const CALENDAR_END_MIN = 17 * 60; // 17:00
const PX_PER_MIN = 2.6;
const CALENDAR_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

function addDaysISO(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T12:00:00+05:30`);
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

function getMondayOfWeek(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00+05:30`);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d.toISOString().slice(0, 10);
}

function overlapsInterval(
  odStart: string,
  odEnd: string,
  classStart: string,
  classEnd: string,
): boolean {
  return toMinutes(odStart) < toMinutes(classEnd) && toMinutes(odEnd) > toMinutes(classStart);
}

export function WeeklyTimetableGrid({
  mode,
  periods,
  studentPasses = [],
  facultyNotifications = [],
  facultyApprovedOds,
  staffApprovedOds = [],
  initialViewLayout = 'weekly',
  semesterLabel = 'Current Semester',
  facultyNameOverride,
}: {
  mode: 'student' | 'faculty' | 'staff';
  periods: TimetablePeriod[];
  studentPasses?: OdPass[];
  facultyNotifications?: FacultyOdNotification[];
  facultyApprovedOds?: FacultyTimetableApprovedOd[];
  staffApprovedOds?: OdApplication[];
  initialViewLayout?: 'weekly' | 'daily';
  semesterLabel?: string;
  facultyNameOverride?: string;
}) {
  const { dateStr: todayIST, dayOfWeek, timeStr } = getISTParts();
  const nowMinutes = toMinutes(timeStr);

  const [weekMonday, setWeekMonday] = useState(() => getMondayOfWeek(todayIST));
  const [selectedDay, setSelectedDay] = useState(() => (dayOfWeek <= 6 ? dayOfWeek : 1));
  const [viewLayout, setViewLayout] = useState<'weekly' | 'daily'>(initialViewLayout);

  // Modal state for clicking an OD-affected period
  const [modalPeriod, setModalPeriod] = useState<{
    period: TimetablePeriod;
    dateISO: string;
    matchingPasses: OdPass[];
    matchingStudents: StaffPeriodStudent[];
  } | null>(null);
  const [modalSearch, setModalSearch] = useState('');
  const [exportBusy, setExportBusy] = useState(false);

  const weekDays = useMemo(
    () =>
      DAYS_OF_WEEK.map((d, idx) => ({
        ...d,
        dateISO: addDaysISO(weekMonday, idx),
      })),
    [weekMonday],
  );

  const subjectLegend = useMemo(() => {
    const map = new Map<string, { code: string; name: string; accent: (typeof SUBJECT_ACCENTS)[number] }>();
    const codes = Array.from(new Set(periods.map((p) => p.subject_code || p.subject_id))).sort();
    codes.forEach((code, idx) => {
      const sample = periods.find((p) => (p.subject_code || p.subject_id) === code);
      map.set(code, {
        code,
        name: sample?.subject_name || code,
        accent: SUBJECT_ACCENTS[idx % SUBJECT_ACCENTS.length]!,
      });
    });
    return map;
  }, [periods]);

  const getStudentMatches = (period: TimetablePeriod, dateISO: string): OdPass[] => {
    return studentPasses.filter(
      (pass) =>
        !pass.is_revoked &&
        pass.start_date <= dateISO &&
        pass.end_date >= dateISO &&
        overlapsInterval(pass.start_time, pass.end_time, period.start_time, period.end_time),
    );
  };

  const getStaffMatches = (period: TimetablePeriod, dateISO: string): StaffPeriodStudent[] => {
    if (mode === 'faculty') {
      if (facultyApprovedOds) {
        const seen = new Set<string>();
        const periodIds = period.merged_period_ids ?? [period.id];
        return facultyApprovedOds
          .filter((item) => {
            if (!periodIds.includes(item.class_timetable_id)) return false;
            if (item.od_start_date > dateISO || item.od_end_date < dateISO) return false;
            if (!overlapsInterval(item.od_start_time, item.od_end_time, period.start_time, period.end_time)) {
              return false;
            }
            if (seen.has(item.student_id)) return false;
            seen.add(item.student_id);
            return true;
          })
          .map((item) => ({
            id: `${item.od_record_id}-${item.student_id}`,
            student_name: item.student_name ?? 'Student',
            register_number: item.register_number ?? item.roll_no ?? '-',
            roll_no: item.roll_no ?? '-',
            section: item.section ?? '',
            class_name: item.class_name ?? period.class_name ?? '-',
            od_category: `${item.application_category || 'advance'} / ${item.od_type || 'individual'}`,
            event_or_reason: item.event_or_reason ?? 'Approved On-Duty',
            pass_id: item.pass_id ?? '-',
            start_time: item.od_start_time,
            end_time: item.od_end_time,
            od_start_date: item.od_start_date,
            od_end_date: item.od_end_date,
            status_label: 'Approved',
          }));
      }
      const seen = new Set<string>();
      return facultyNotifications
        .filter((n) => {
          if (n.pass_is_revoked || !n.is_valid) return false;
          if (n.od_date !== dateISO || n.class_id !== period.class_id) return false;
          const pStart = n.pass_start_time || n.overlap_start;
          const pEnd = n.pass_end_time || n.overlap_end;
          if (!overlapsInterval(pStart, pEnd, period.start_time, period.end_time)) return false;
          if (seen.has(n.student_id)) return false;
          seen.add(n.student_id);
          return true;
        })
        .map((n) => ({
          id: n.id,
          student_name: n.student_name ?? 'Student',
          register_number: n.roll_no ?? '-',
          roll_no: n.roll_no ?? '-',
          section: '',
          class_name: n.class_name ?? period.class_name ?? '-',
          od_category: 'Approved OD',
          event_or_reason: n.od_reason ?? 'Approved On-Duty',
          pass_id: n.pass_code ?? '-',
          start_time: n.pass_start_time || n.overlap_start,
          end_time: n.pass_end_time || n.overlap_end,
          od_start_date: n.pass_start_date || n.od_date,
          od_end_date: n.pass_end_date || n.od_date,
          status_label: 'Approved',
        }));
    }
    if (mode === 'staff') {
      const seen = new Set<string>();
      return staffApprovedOds
        .filter((o) => {
          if (o.status !== 'hod_approved' || !o.pass || o.pass.is_revoked) return false;
          if (o.class_id !== period.class_id) return false;
          if (o.start_date > dateISO || o.end_date < dateISO) return false;
          if (!overlapsInterval(o.start_time, o.end_time, period.start_time, period.end_time)) return false;
          if (seen.has(o.student_id)) return false;
          seen.add(o.student_id);
          return true;
        })
        .map((o) => ({
          id: o.id,
          student_name: o.student_name ?? 'Student',
          register_number: o.roll_no ?? '-',
          roll_no: o.roll_no ?? '-',
          section: '',
          class_name: o.class_name ?? period.class_name ?? '-',
          od_category: `${o.application_category || 'advance'} / ${o.od_type || 'individual'}`,
          event_or_reason: o.event_or_activity_name || o.reason,
          pass_id: o.pass?.pass_id ?? '-',
          start_time: o.start_time,
          end_time: o.end_time,
          status_label: 'Approved',
        }));
    }
    return [];
  };

  const openPeriodDetails = (period: TimetablePeriod, dateISO: string) => {
    setModalSearch('');
    setModalPeriod({
      period,
      dateISO,
      matchingPasses: mode === 'student' ? getStudentMatches(period, dateISO) : [],
      matchingStudents: mode !== 'student' ? getStaffMatches(period, dateISO) : [],
    });
  };

  const selectedDayObj = weekDays.find((d) => d.value === selectedDay) ?? weekDays[0]!;
  const dailyPeriods = periods
    .filter((p) => p.day_of_week === selectedDay)
    .sort((a, b) => a.period_number - b.period_number);

  return (
    <div className="space-y-4">
      {/* Week Navigation & View Controls */}
      <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 shadow-rec-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setWeekMonday((w) => addDaysISO(w, -7))}
          >
            <ChevronLeft className="h-4 w-4" />
            Previous Week
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setWeekMonday(getMondayOfWeek(todayIST))}
          >
            Current Week
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setWeekMonday((w) => addDaysISO(w, 7))}
          >
            Next Week
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <Calendar className="h-4 w-4 text-primary-container" />
            <input
              type="date"
              aria-label="Jump to week date"
              value={weekMonday}
              onChange={(e) => {
                if (e.target.value) setWeekMonday(getMondayOfWeek(e.target.value));
              }}
              className="h-9 rounded-lg border border-border-subtle bg-surface-container-low px-2 text-xs font-semibold"
            />
          </div>
          <div className="hidden md:flex rounded-lg bg-surface-container-low p-1 gap-1">
            <button
              type="button"
              onClick={() => setViewLayout('weekly')}
              className={cn(
                'px-2.5 py-1 rounded text-xs font-bold',
                viewLayout === 'weekly' ? 'bg-primary-container text-white' : 'text-text-muted',
              )}
            >
              Weekly Grid
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('daily')}
              className={cn(
                'px-2.5 py-1 rounded text-xs font-bold',
                viewLayout === 'daily' ? 'bg-primary-container text-white' : 'text-text-muted',
              )}
            >
              Daily View
            </button>
          </div>
        </div>
      </div>

      {/* Subject Colour Legend */}
      {subjectLegend.size > 0 && (
        <div className="rounded-xl border border-border-subtle bg-surface-white px-3.5 py-2.5 shadow-rec-card flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
          <span className="font-extrabold uppercase tracking-wider text-text-muted">Subjects:</span>
          {Array.from(subjectLegend.values()).map((item) => (
            <span key={item.code} className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.accent.border }}
              />
              <span className="font-bold text-primary-container">{item.code}</span>
              <span className="text-text-muted hidden sm:inline">— {item.name}</span>
            </span>
          ))}
        </div>
      )}

      {/* Desktop Calendar-Style Weekly Timetable Grid */}
      {viewLayout === 'weekly' && (
        <div className="hidden md:block overflow-x-auto rounded-xl border border-border-subtle bg-surface-white shadow-rec-card">
          <div className="min-w-[820px]">
            {/* Day Header Row */}
            <div className="grid grid-cols-[68px_repeat(5,minmax(0,1fr))] border-b border-border-subtle bg-[#F8F4FC]">
              <div className="p-2.5 text-[11px] font-extrabold text-primary-container border-r border-border-subtle flex items-center justify-center">
                Time
              </div>
              {weekDays.map((d) => {
                const isToday = d.dateISO === todayIST;
                return (
                  <div
                    key={d.value}
                    className={cn(
                      'p-2.5 text-center border-r border-border-subtle last:border-r-0',
                      isToday && 'bg-[#681B91] text-white',
                    )}
                  >
                    <div className="text-xs font-extrabold">{d.label}</div>
                    <div
                      className={cn(
                        'text-[10px] font-semibold',
                        isToday ? 'text-[#E9B949]' : 'text-text-muted',
                      )}
                    >
                      {formatDateReadable(d.dateISO)}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Proportional Time Grid */}
            <div
              className="grid grid-cols-[68px_repeat(5,minmax(0,1fr))] relative"
              style={{ height: `${(CALENDAR_END_MIN - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
            >
              {/* Time Gutter */}
              <div className="relative border-r border-border-subtle bg-surface-container-low">
                {CALENDAR_HOURS.map((hr) => {
                  const topPx = (hr * 60 - CALENDAR_START_MIN) * PX_PER_MIN;
                  return (
                    <div
                      key={hr}
                      className="absolute left-0 right-0 -translate-y-2 px-2 text-right text-[10px] font-bold text-text-muted"
                      style={{ top: `${topPx}px` }}
                    >
                      {String(hr).padStart(2, '0')}:00
                    </div>
                  );
                })}
              </div>

              {/* Monday - Friday Columns */}
              {weekDays.map((d) => {
                const isToday = d.dateISO === todayIST;
                const daySlots = periods
                  .filter((p) => p.day_of_week === d.value)
                  .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));

                // Assign overlap lanes for simultaneous sessions
                const laneEnds: number[] = [];
                const positioned = daySlots.map((p) => {
                  const sMin = toMinutes(p.start_time);
                  const eMin = Math.max(sMin + 25, toMinutes(p.end_time));
                  let lane = laneEnds.findIndex((end) => end <= sMin);
                  if (lane === -1) {
                    lane = laneEnds.length;
                    laneEnds.push(eMin);
                  } else {
                    laneEnds[lane] = eMin;
                  }
                  return { p, sMin, eMin, lane };
                });
                const totalLanes = Math.max(1, laneEnds.length);

                return (
                  <div
                    key={d.value}
                    className="relative border-r border-border-subtle last:border-r-0"
                    style={{
                      backgroundImage: isToday
                        ? 'repeating-linear-gradient(135deg, rgba(104,27,145,0.035) 0px, rgba(104,27,145,0.035) 6px, rgba(255,255,255,0.6) 6px, rgba(255,255,255,0.6) 12px)'
                        : 'repeating-linear-gradient(135deg, rgba(148,163,184,0.05) 0px, rgba(148,163,184,0.05) 6px, rgba(255,255,255,0.8) 6px, rgba(255,255,255,0.8) 12px)',
                    }}
                  >
                    {/* Hourly grid lines */}
                    {CALENDAR_HOURS.slice(0, -1).map((hr) => (
                      <div
                        key={hr}
                        className="absolute left-0 right-0 border-t border-border-subtle/70 pointer-events-none"
                        style={{ top: `${(hr * 60 - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
                      />
                    ))}

                    {/* Current time indicator */}
                    {isToday && nowMinutes >= CALENDAR_START_MIN && nowMinutes <= CALENDAR_END_MIN && (
                      <div
                        className="absolute left-0 right-0 z-20 border-t-2 border-[#E9B949] pointer-events-none flex items-center"
                        style={{ top: `${(nowMinutes - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
                      >
                        <span className="h-2 w-2 rounded-full bg-[#681B91] -ml-1" />
                      </div>
                    )}

                    {/* Session Cards */}
                    {positioned.map(({ p, sMin, eMin, lane }) => {
                      const topPx = Math.max(0, (sMin - CALENDAR_START_MIN) * PX_PER_MIN) + 2;
                      const heightPx = Math.max(84, (eMin - sMin) * PX_PER_MIN - 4);
                      const widthPct = 100 / totalLanes;
                      const leftPct = lane * widthPct;

                      const stuMatches = mode === 'student' ? getStudentMatches(p, d.dateISO) : [];
                      const staffMatches = mode !== 'student' ? getStaffMatches(p, d.dateISO) : [];
                      const hasOd = stuMatches.length > 0 || staffMatches.length > 0;
                      const isCurrent = isToday && nowMinutes >= sMin && nowMinutes <= eMin;
                      const accent = subjectLegend.get(p.subject_code || p.subject_id)?.accent ?? SUBJECT_ACCENTS[0]!;
                      const isLab = (p.session_type || '').toLowerCase() === 'lab';

                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => openPeriodDetails(p, d.dateISO)}
                          style={{
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            left: `calc(${leftPct}% + 3px)`,
                            width: `calc(${widthPct}% - 6px)`,
                            borderLeftColor: hasOd && mode === 'student' ? '#1E7E34' : accent.border,
                            backgroundColor:
                              hasOd && mode === 'student'
                                ? '#E8F5E9'
                                : isCurrent
                                  ? '#F6EEFC'
                                  : '#FFFFFF',
                          }}
                          className={cn(
                            'absolute z-10 text-left rounded-lg border border-border-subtle border-l-4 px-2 py-1.5 shadow-sm transition-all hover:shadow-md hover:z-30 overflow-hidden flex flex-col justify-between',
                            isCurrent && 'ring-1 ring-[#681B91]',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-extrabold text-text-primary truncate">
                                {p.subject_code}
                              </span>
                              <span
                                className="rounded px-1 py-0.2 text-[9px] font-bold uppercase shrink-0"
                                style={{
                                  backgroundColor: isLab ? '#681B91' : '#F3E8FA',
                                  color: isLab ? '#FFFFFF' : '#681B91',
                                }}
                              >
                                {isLab ? 'LAB' : 'THEORY'}
                              </span>
                            </div>
                            <div className="text-[10px] font-semibold text-text-primary leading-tight line-clamp-1">
                              {p.subject_name}
                            </div>
                            <div className="text-[9.5px] text-text-muted leading-tight">
                              {formatTime12h(p.start_time)} – {formatTime12h(p.end_time)} ({formatDuration(p.start_time, p.end_time)})
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-1 text-[10px] font-medium text-text-secondary pt-1 border-t border-border-subtle/50">
                            <span className="truncate">
                              {mode === 'student'
                                ? [
                                    p.faculty_name || 'Faculty',
                                    p.teaching_group,
                                    p.student_group !== 'ALL' ? p.student_group : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' • ')
                                : [p.teaching_group, p.student_group !== 'ALL' ? p.student_group : null]
                                    .filter(Boolean)
                                    .join(' • ') || p.class_name}
                            </span>
                            {mode === 'student' && stuMatches.length > 0 && (
                              <span className="rounded-full bg-[#1E7E34] text-white px-1.5 py-0.2 text-[9px] font-bold shrink-0">
                                OD
                              </span>
                            )}
                            {mode !== 'student' && staffMatches.length > 0 && (
                              <span className="rounded-full bg-[#FFF8E1] border border-[#FFE082] text-[#B78103] px-1.5 py-0.2 text-[9px] font-bold shrink-0">
                                Approved OD ({staffMatches.length})
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile & Daily Period View */}
      <div className={cn(viewLayout === 'weekly' ? 'md:hidden space-y-3' : 'space-y-3')}>
        <div className="md:hidden flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-white p-2.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const prevDay = selectedDay <= 1 ? 5 : selectedDay - 1;
              if (selectedDay <= 1) setWeekMonday((w) => addDaysISO(w, -7));
              setSelectedDay(prevDay);
            }}
          >
            <ChevronLeft className="h-4 w-4" />
            Previous Day
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setWeekMonday(getMondayOfWeek(todayIST));
              setSelectedDay(dayOfWeek >= 1 && dayOfWeek <= 5 ? dayOfWeek : 1);
            }}
          >
            Today
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const nextDay = selectedDay >= 5 ? 1 : selectedDay + 1;
              if (selectedDay >= 5) setWeekMonday((w) => addDaysISO(w, 7));
              setSelectedDay(nextDay);
            }}
          >
            Next Day
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {weekDays.map((d) => (
            <button
              key={d.value}
              type="button"
              onClick={() => setSelectedDay(d.value)}
              className={cn(
                'rounded-xl border px-3 py-2 text-xs font-bold shrink-0 min-h-[44px]',
                selectedDay === d.value
                  ? 'bg-primary-container text-white border-primary-container'
                  : 'bg-surface-white text-text-primary border-border-subtle',
              )}
            >
              <div>{d.short}</div>
              <div className="text-[10px] opacity-80">{formatDateReadable(d.dateISO).slice(0, 6)}</div>
            </button>
          ))}
        </div>

        {/* Calendar-Style Vertical Daily Timeline (P5) */}
        <div className="rounded-xl border border-border-subtle bg-surface-white shadow-rec-card overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border-subtle bg-[#F8F4FC]">
            <span className="text-xs font-extrabold text-[#681B91]">
              {selectedDayObj.label} — {formatDateReadable(selectedDayObj.dateISO)}
            </span>
            {selectedDayObj.dateISO === todayIST && (
              <Badge variant="gold">Today</Badge>
            )}
          </div>

          {dailyPeriods.length === 0 ? (
            <div className="p-6 text-center text-xs text-text-muted">
              No periods scheduled for {selectedDayObj.label} ({formatDateReadable(selectedDayObj.dateISO)}).
            </div>
          ) : (
            <div
              className="grid grid-cols-[58px_minmax(0,1fr)] relative"
              style={{ height: `${(CALENDAR_END_MIN - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
            >
              {/* Time Gutter */}
              <div className="relative border-r border-border-subtle bg-surface-container-low">
                {CALENDAR_HOURS.map((hr) => (
                  <div
                    key={hr}
                    className="absolute left-0 right-0 -translate-y-2 px-1.5 text-right text-[10px] font-bold text-text-muted"
                    style={{ top: `${(hr * 60 - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
                  >
                    {String(hr).padStart(2, '0')}:00
                  </div>
                ))}
              </div>

              {/* Day Timeline Column */}
              <div
                className="relative"
                style={{
                  backgroundImage:
                    selectedDayObj.dateISO === todayIST
                      ? 'repeating-linear-gradient(135deg, rgba(104,27,145,0.035) 0px, rgba(104,27,145,0.035) 6px, rgba(255,255,255,0.6) 6px, rgba(255,255,255,0.6) 12px)'
                      : 'repeating-linear-gradient(135deg, rgba(148,163,184,0.05) 0px, rgba(148,163,184,0.05) 6px, rgba(255,255,255,0.8) 6px, rgba(255,255,255,0.8) 12px)',
                }}
              >
                {CALENDAR_HOURS.slice(0, -1).map((hr) => (
                  <div
                    key={hr}
                    className="absolute left-0 right-0 border-t border-border-subtle/70 pointer-events-none"
                    style={{ top: `${(hr * 60 - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
                  />
                ))}

                {selectedDayObj.dateISO === todayIST &&
                  nowMinutes >= CALENDAR_START_MIN &&
                  nowMinutes <= CALENDAR_END_MIN && (
                    <div
                      className="absolute left-0 right-0 z-20 border-t-2 border-[#E9B949] pointer-events-none flex items-center"
                      style={{ top: `${(nowMinutes - CALENDAR_START_MIN) * PX_PER_MIN}px` }}
                    >
                      <span className="h-2 w-2 rounded-full bg-[#681B91] -ml-1" />
                    </div>
                  )}

                {dailyPeriods.map((period) => {
                  const sMin = toMinutes(period.start_time);
                  const eMin = Math.max(sMin + 25, toMinutes(period.end_time));
                  const topPx = Math.max(0, (sMin - CALENDAR_START_MIN) * PX_PER_MIN) + 2;
                  const heightPx = Math.max(100, (eMin - sMin) * PX_PER_MIN - 4);
                  const stuMatches =
                    mode === 'student' ? getStudentMatches(period, selectedDayObj.dateISO) : [];
                  const staffMatches =
                    mode !== 'student' ? getStaffMatches(period, selectedDayObj.dateISO) : [];
                  const isCurrentPeriod =
                    selectedDayObj.dateISO === todayIST && nowMinutes >= sMin && nowMinutes <= eMin;
                  const accent =
                    subjectLegend.get(period.subject_code || period.subject_id)?.accent ??
                    SUBJECT_ACCENTS[0]!;
                  const isLab = (period.session_type || '').toLowerCase() === 'lab';
                  const groupBatchText =
                    mode === 'student'
                      ? [
                          period.faculty_name || 'Faculty',
                          period.teaching_group,
                          period.student_group !== 'ALL' ? period.student_group : null,
                        ]
                          .filter(Boolean)
                          .join(' • ')
                      : [
                          period.teaching_group ? `Group ${period.teaching_group}` : null,
                          period.student_group && period.student_group !== 'ALL'
                            ? period.student_group
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' • ') ||
                        period.class_name ||
                        'Class Session';

                  return (
                    <button
                      key={period.id}
                      type="button"
                      onClick={() => openPeriodDetails(period, selectedDayObj.dateISO)}
                      style={{
                        top: `${topPx}px`,
                        height: `${heightPx}px`,
                        borderLeftColor:
                          stuMatches.length > 0 && mode === 'student' ? '#1E7E34' : accent.border,
                        backgroundColor:
                          stuMatches.length > 0 && mode === 'student'
                            ? '#E8F5E9'
                            : isCurrentPeriod
                              ? '#F6EEFC'
                              : '#FFFFFF',
                      }}
                      className={cn(
                        'absolute left-1.5 right-1.5 z-10 text-left rounded-lg border border-border-subtle border-l-4 px-2.5 py-1.5 shadow-sm transition-all hover:shadow-md overflow-hidden flex flex-col justify-between gap-0.5',
                        isCurrentPeriod && 'ring-1 ring-[#681B91]',
                      )}
                    >
                      {/* Row 1: Subject Code + THEORY/LAB */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="text-xs font-extrabold text-text-primary">
                          {period.subject_code}
                        </span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase shrink-0"
                          style={{
                            backgroundColor: isLab ? '#681B91' : '#F3E8FA',
                            color: isLab ? '#FFFFFF' : '#681B91',
                          }}
                        >
                          {isLab ? 'LAB' : 'THEORY'}
                        </span>
                      </div>

                      {/* Row 2: Complete Subject Name (natural wrap) */}
                      <div className="text-[11.5px] font-bold text-text-primary leading-snug line-clamp-2">
                        {period.subject_name}
                      </div>

                      {/* Row 3: Timing & Duration */}
                      <div className="text-[10.5px] text-text-muted leading-tight">
                        {formatTime12h(period.start_time)} – {formatTime12h(period.end_time)} ({formatDuration(period.start_time, period.end_time)})
                      </div>

                      {/* Row 4: Group/Batch + Approved OD */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-border-subtle/50 min-w-0">
                        <span className="text-[10.5px] font-semibold text-text-secondary truncate">
                          {groupBatchText}
                        </span>
                        {stuMatches.length > 0 && (
                          <Badge variant="approved" className="shrink-0 text-[9.5px] px-2 py-0.5">
                            Approved OD
                          </Badge>
                        )}
                        {staffMatches.length > 0 && (
                          <Badge variant="pending" className="shrink-0 text-[9.5px] px-2 py-0.5">
                            Approved OD ({staffMatches.length})
                          </Badge>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Period OD Details Modal */}
      <Dialog open={Boolean(modalPeriod)} onOpenChange={(o) => !o && setModalPeriod(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              P{modalPeriod?.period.period_number} — {modalPeriod?.period.subject_name} ({modalPeriod?.period.subject_code})
            </DialogTitle>
            <DialogDescription>
              {formatDateReadable(modalPeriod?.dateISO)} •{' '}
              {formatTime12h(modalPeriod?.period.start_time)} –{' '}
              {formatTime12h(modalPeriod?.period.end_time)}
              {modalPeriod?.period.class_name ? ` • ${modalPeriod.period.class_name}` : ''}
            </DialogDescription>
          </DialogHeader>

          {modalPeriod && mode === 'student' && (
            <div className="space-y-3 text-xs">
              {modalPeriod.matchingPasses.length === 0 ? (
                <p className="text-text-muted py-4 text-center">
                  Regular Class — No approved OD pass overlaps this period.
                </p>
              ) : (
                modalPeriod.matchingPasses.map((pass) => (
                  <div
                    key={pass.id}
                    className="rounded-xl border border-[#C8E6C9] bg-[#E8F5E9]/60 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#1E7E34] flex items-center gap-1.5">
                        <ShieldCheck className="h-4 w-4" />
                        Confirmed OD: {pass.pass_id}
                      </span>
                      <Badge variant="approved">HOD Signed</Badge>
                    </div>
                    <p className="font-bold text-text-primary">{pass.event_or_activity_name}</p>
                    <p className="text-text-muted">{pass.reason}</p>
                    <p>
                      Approved OD Timing: {formatTime12h(pass.start_time)} – {formatTime12h(pass.end_time)}
                    </p>
                    <a
                      href={buildVerificationUrl(pass.pass_id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold"
                    >
                      Verify / View OD Pass
                    </a>
                  </div>
                ))
              )}
            </div>
          )}

          {modalPeriod && mode !== 'student' && (() => {
            const q = modalSearch.trim().toLowerCase();
            const filteredStudents = modalPeriod.matchingStudents.filter((s) => {
              if (!q) return true;
              return (
                s.student_name.toLowerCase().includes(q) ||
                s.roll_no.toLowerCase().includes(q)
              );
            });
            const exportMeta: PeriodOdExportMeta = {
              department: modalPeriod.period.department_name || 'Department',
              year: `Year ${modalPeriod.period.year_of_study}`,
              semester: semesterLabel,
              section: modalPeriod.period.section || modalPeriod.period.class_name || '-',
              subjectName: modalPeriod.period.subject_name || 'Subject',
              subjectCode: modalPeriod.period.subject_code || '-',
              facultyName:
                modalPeriod.period.faculty_name || facultyNameOverride || 'Assigned Faculty',
              dateLabel: formatDateReadable(modalPeriod.dateISO),
              periodNumber: modalPeriod.period.period_number,
              timeSlot: `${formatTime12h(modalPeriod.period.start_time)} – ${formatTime12h(modalPeriod.period.end_time)}`,
              generatedAt: new Date().toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                dateStyle: 'medium',
                timeStyle: 'short',
              }) + ' IST',
            };
            const exportRows = filteredStudents.map((s, idx) => ({
              sno: idx + 1,
              studentName: s.student_name,
              rollNo: s.roll_no,
              eventOrReason: s.event_or_reason,
              odTiming: `${formatTime12h(s.start_time)} – ${formatTime12h(s.end_time)}`,
              passId: s.pass_id,
              status: s.status_label,
            }));
            const baseFilename = `period_${modalPeriod.period.period_number}_${modalPeriod.dateISO}_approved_od`;

            return (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="h-3.5 w-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      placeholder="Search student name or roll no..."
                      value={modalSearch}
                      onChange={(e) => setModalSearch(e.target.value)}
                      className="pl-8 h-9 text-xs"
                    />
                  </div>
                  {filteredStudents.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={exportBusy}
                        onClick={async () => {
                          setExportBusy(true);
                          try {
                            await exportPeriodWiseOdExcel(exportMeta, exportRows, `${baseFilename}.xlsx`);
                          } finally {
                            setExportBusy(false);
                          }
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Excel (.xlsx)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={exportBusy}
                        onClick={async () => {
                          setExportBusy(true);
                          try {
                            await generatePeriodWiseOdPdf(exportMeta, exportRows, `${baseFilename}.pdf`);
                          } finally {
                            setExportBusy(false);
                          }
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download PDF (.pdf)
                      </Button>
                    </div>
                  )}
                </div>

                {filteredStudents.length === 0 ? (
                  <p className="text-text-muted py-4 text-center">
                    No students have an approved OD overlapping this class period.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container">
                      Approved OD Students ({filteredStudents.length})
                    </p>
                    {filteredStudents.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-bold text-text-primary">
                            {s.student_name}{' '}
                            <span className="font-mono text-primary-container">
                              ({s.register_number} / {s.roll_no})
                            </span>
                          </p>
                          <p className="text-[11px] text-text-muted">
                            Section: <strong>{s.section ? `Sec ${s.section}` : s.class_name}</strong> • Category:{' '}
                            <strong>{s.od_category}</strong> • Event: {s.event_or_reason}
                          </p>
                          <p className="text-[11px] text-text-muted">
                            Pass: <strong>{s.pass_id}</strong> • Duration:{' '}
                            {s.od_start_date && s.od_end_date && s.od_start_date !== s.od_end_date
                              ? `${s.od_start_date} to ${s.od_end_date}, `
                              : s.od_start_date
                                ? `${s.od_start_date}, `
                                : ''}
                            {formatTime12h(s.start_time)} – {formatTime12h(s.end_time)}
                          </p>
                        </div>
                        {s.pass_id && s.pass_id !== '-' && (
                          <a
                            href={buildVerificationUrl(s.pass_id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold shrink-0"
                          >
                            View Pass
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}

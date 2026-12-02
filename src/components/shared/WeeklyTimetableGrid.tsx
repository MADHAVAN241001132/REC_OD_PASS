import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, Download, Search, ShieldCheck } from 'lucide-react';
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
import { exportRecordsToCsv } from '@/utils/spreadsheet';
import { buildVerificationUrl } from '@/utils/pdfPass';
import type { FacultyOdNotification, OdPass, TimetablePeriod } from '@/types/domain';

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
}: {
  mode: 'student' | 'faculty';
  periods: TimetablePeriod[];
  studentPasses?: OdPass[];
  facultyNotifications?: FacultyOdNotification[];
}) {
  const { dateStr: todayIST, dayOfWeek, timeStr } = getISTParts();
  const nowMinutes = toMinutes(timeStr);

  const [weekMonday, setWeekMonday] = useState(() => getMondayOfWeek(todayIST));
  const [selectedDay, setSelectedDay] = useState(() => (dayOfWeek <= 6 ? dayOfWeek : 1));
  const [viewLayout, setViewLayout] = useState<'weekly' | 'daily'>('weekly');

  // Modal state for clicking an OD-affected period
  const [modalPeriod, setModalPeriod] = useState<{
    period: TimetablePeriod;
    dateISO: string;
    matchingPasses: OdPass[];
    matchingStudents: FacultyOdNotification[];
  } | null>(null);
  const [modalSearch, setModalSearch] = useState('');

  const weekDays = useMemo(
    () =>
      DAYS_OF_WEEK.map((d, idx) => ({
        ...d,
        dateISO: addDaysISO(weekMonday, idx),
      })),
    [weekMonday],
  );

  const periodNumbers = useMemo(() => {
    const nums = Array.from(new Set(periods.map((p) => p.period_number))).sort((a, b) => a - b);
    return nums.length > 0 ? nums : [1, 2, 3, 4, 5, 6, 7];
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

  const getFacultyMatches = (period: TimetablePeriod, dateISO: string): FacultyOdNotification[] => {
    const seen = new Set<string>();
    return facultyNotifications.filter((n) => {
      if (n.pass_is_revoked || !n.is_valid) return false;
      if (n.od_date !== dateISO || n.class_id !== period.class_id) return false;
      const pStart = n.pass_start_time || n.overlap_start;
      const pEnd = n.pass_end_time || n.overlap_end;
      if (!overlapsInterval(pStart, pEnd, period.start_time, period.end_time)) return false;
      if (seen.has(n.student_id)) return false;
      seen.add(n.student_id);
      return true;
    });
  };

  const openPeriodDetails = (period: TimetablePeriod, dateISO: string) => {
    setModalSearch('');
    setModalPeriod({
      period,
      dateISO,
      matchingPasses: mode === 'student' ? getStudentMatches(period, dateISO) : [],
      matchingStudents: mode === 'faculty' ? getFacultyMatches(period, dateISO) : [],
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

      {/* Desktop Weekly Timetable Grid */}
      {viewLayout === 'weekly' && (
        <div className="hidden md:block overflow-x-auto rounded-xl border border-border-subtle bg-surface-white shadow-rec-card">
          <table className="w-full text-xs border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-[#F3E8FA] text-[#681B91]">
                <th className="p-3 text-left font-extrabold border-b border-r border-border-subtle w-24">
                  Period
                </th>
                {weekDays.map((d) => {
                  const isToday = d.dateISO === todayIST;
                  return (
                    <th
                      key={d.value}
                      className={cn(
                        'p-3 text-left font-extrabold border-b border-r border-border-subtle last:border-r-0',
                        isToday && 'bg-[#681B91] text-white',
                      )}
                    >
                      <div>{d.label}</div>
                      <div className={cn('text-[10px] font-semibold', isToday ? 'text-[#E9B949]' : 'text-text-muted')}>
                        {formatDateReadable(d.dateISO)}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {periodNumbers.map((pNum) => (
                <tr key={pNum} className="border-b border-border-subtle last:border-b-0">
                  <td className="p-3 font-extrabold text-primary border-r border-border-subtle bg-surface-container-low align-top">
                    P{pNum}
                  </td>
                  {weekDays.map((d) => {
                    const cellPeriods = periods.filter(
                      (p) => p.day_of_week === d.value && p.period_number === pNum,
                    );
                    const isToday = d.dateISO === todayIST;

                    if (cellPeriods.length === 0) {
                      return (
                        <td
                          key={d.value}
                          className={cn(
                            'p-2.5 border-r border-border-subtle last:border-r-0 text-[11px] text-text-muted align-top',
                            isToday && 'bg-[#F3E8FA]/20',
                          )}
                        >
                          Free Period
                        </td>
                      );
                    }

                    return (
                      <td
                        key={d.value}
                        className={cn(
                          'p-2 border-r border-border-subtle last:border-r-0 align-top space-y-1.5',
                          isToday && 'bg-[#F3E8FA]/25',
                        )}
                      >
                        {cellPeriods.map((period) => {
                          const isCurrentPeriod =
                            isToday &&
                            nowMinutes >= toMinutes(period.start_time) &&
                            nowMinutes <= toMinutes(period.end_time);
                          const stuMatches =
                            mode === 'student' ? getStudentMatches(period, d.dateISO) : [];
                          const facMatches =
                            mode === 'faculty' ? getFacultyMatches(period, d.dateISO) : [];
                          const hasOd = stuMatches.length > 0 || facMatches.length > 0;

                          return (
                            <button
                              key={period.id}
                              type="button"
                              onClick={() => openPeriodDetails(period, d.dateISO)}
                              className={cn(
                                'w-full text-left rounded-lg border p-2 transition-all hover:shadow-sm',
                                hasOd && mode === 'student'
                                  ? 'border-[#1E7E34] bg-[#E8F5E9]'
                                  : isCurrentPeriod
                                    ? 'border-[#681B91] bg-[#F3E8FA]'
                                    : 'border-border-subtle bg-surface-white hover:border-[#681B91]/50',
                              )}
                            >
                              <div className="font-bold text-primary-container leading-tight">
                                {period.subject_code}
                              </div>
                              <div className="font-semibold text-text-primary leading-snug mt-0.5">
                                {period.subject_name}
                              </div>
                              <div className="text-[10px] text-text-muted mt-0.5">
                                {formatTime12h(period.start_time)} – {formatTime12h(period.end_time)}
                              </div>
                              <div className="text-[10px] text-text-muted">
                                {mode === 'student' ? period.faculty_name : period.class_name}
                              </div>
                              {mode === 'student' && stuMatches.length > 0 && (
                                <span className="mt-1 inline-block rounded-full bg-[#1E7E34] text-white px-2 py-0.5 text-[10px] font-bold">
                                  Approved OD
                                </span>
                              )}
                              {mode === 'faculty' && facMatches.length > 0 && (
                                <span className="mt-1 inline-block rounded-full bg-[#FFF8E1] border border-[#FFE082] text-[#B78103] px-2 py-0.5 text-[10px] font-bold">
                                  {facMatches.length} {facMatches.length === 1 ? 'Student' : 'Students'} on OD
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Mobile & Daily Period View */}
      <div className={cn(viewLayout === 'weekly' ? 'md:hidden space-y-3' : 'space-y-3')}>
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

        <div className="space-y-2.5">
          {dailyPeriods.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-subtle bg-surface-white p-6 text-center text-xs text-text-muted">
              No periods scheduled for {selectedDayObj.label} ({formatDateReadable(selectedDayObj.dateISO)}).
            </div>
          ) : (
            dailyPeriods.map((period) => {
              const stuMatches =
                mode === 'student' ? getStudentMatches(period, selectedDayObj.dateISO) : [];
              const facMatches =
                mode === 'faculty' ? getFacultyMatches(period, selectedDayObj.dateISO) : [];
              const isCurrentPeriod =
                selectedDayObj.dateISO === todayIST &&
                nowMinutes >= toMinutes(period.start_time) &&
                nowMinutes <= toMinutes(period.end_time);

              return (
                <button
                  key={period.id}
                  type="button"
                  onClick={() => openPeriodDetails(period, selectedDayObj.dateISO)}
                  className={cn(
                    'w-full text-left rounded-xl border p-4 shadow-rec-card space-y-2',
                    stuMatches.length > 0
                      ? 'border-[#1E7E34] bg-[#E8F5E9]/70'
                      : isCurrentPeriod
                        ? 'border-[#681B91] bg-[#F3E8FA]/50'
                        : 'border-border-subtle bg-surface-white',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-extrabold text-primary-container">
                        Period {period.period_number} • {period.subject_code}
                      </span>
                      <h4 className="text-sm font-bold text-text-primary">{period.subject_name}</h4>
                    </div>
                    {stuMatches.length > 0 && <Badge variant="approved">Approved OD</Badge>}
                    {facMatches.length > 0 && (
                      <Badge variant="pending">
                        {facMatches.length} {facMatches.length === 1 ? 'Student' : 'Students'} on OD
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-primary-container" />
                      {formatTime12h(period.start_time)} – {formatTime12h(period.end_time)}
                    </span>
                    <span>{mode === 'student' ? period.faculty_name : period.class_name}</span>
                  </div>
                </button>
              );
            })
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

          {modalPeriod && mode === 'faculty' && (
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
                {modalPeriod.matchingStudents.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      exportRecordsToCsv(
                        `period_${modalPeriod.period.period_number}_${modalPeriod.dateISO}_od_students.csv`,
                        modalPeriod.matchingStudents.map((s) => ({
                          roll_no: s.roll_no ?? '',
                          student_name: s.student_name ?? '',
                          class_name: s.class_name ?? '',
                          pass_id: s.pass_code ?? '',
                          reason: s.od_reason ?? '',
                          od_window: `${formatTime12h(s.pass_start_time)} - ${formatTime12h(s.pass_end_time)}`,
                        })),
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Period List
                  </Button>
                )}
              </div>

              {modalPeriod.matchingStudents.length === 0 ? (
                <p className="text-text-muted py-4 text-center">
                  No students have an approved OD overlapping this class period.
                </p>
              ) : (
                <div className="space-y-2">
                  {modalPeriod.matchingStudents
                    .filter((s) => {
                      const q = modalSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        (s.student_name ?? '').toLowerCase().includes(q) ||
                        (s.roll_no ?? '').toLowerCase().includes(q)
                      );
                    })
                    .map((s) => (
                      <div
                        key={s.id}
                        className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p className="font-bold text-text-primary">
                            {s.student_name} <span className="font-mono text-primary-container">({s.roll_no})</span>
                          </p>
                          <p className="text-text-muted">{s.od_reason}</p>
                          <p className="text-[11px] text-text-muted">
                            Pass: <strong>{s.pass_code}</strong> • Window: {formatTime12h(s.pass_start_time)} –{' '}
                            {formatTime12h(s.pass_end_time)}
                          </p>
                        </div>
                        {s.pass_code && (
                          <a
                            href={buildVerificationUrl(s.pass_code)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-lg bg-[#681B91] text-white px-3 py-1.5 font-bold"
                          >
                            Verify Pass
                          </a>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

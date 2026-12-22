import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Calendar, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  EmptyStateCard,
  ResponsiveCardGrid,
  TimetablePeriodCard,
} from '@/components/shared/cards';
import { DAYS_OF_WEEK } from '@/lib/constants';
import {
  fetchClasses,
  fetchFacultyList,
  fetchSubjectsList,
} from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';

export function TimetableManagementPage() {
  const queryClient = useQueryClient();
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedDay, setSelectedDay] = useState(1);
  const [periodNum, setPeriodNum] = useState(1);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('09:40');
  const [subjectId, setSubjectId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [studentGroup, setStudentGroup] = useState('ALL');
  const [calDate, setCalDate] = useState('');
  const [calType, setCalType] = useState<'holiday' | 'special_working_day'>('holiday');
  const [calTitle, setCalTitle] = useState('');

  const classesQuery = useQuery({ queryKey: ['classes'], enabled: isSupabaseConfigured, queryFn: fetchClasses });
  const subjectsQuery = useQuery({ queryKey: ['subjects-list'], enabled: isSupabaseConfigured, queryFn: fetchSubjectsList });
  const facultyQuery = useQuery({ queryKey: ['faculty-list'], enabled: isSupabaseConfigured, queryFn: fetchFacultyList });

  const versionsQuery = useQuery({
    queryKey: ['tt-versions', selectedClassId],
    enabled: Boolean(selectedClassId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('timetable_versions')
        .select('*')
        .eq('class_id', selectedClassId)
        .order('version_number', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const activeVersion = (versionsQuery.data ?? [])[0];

  const periodsQuery = useQuery({
    queryKey: ['tt-periods-admin', activeVersion?.id],
    enabled: Boolean(activeVersion?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('class_timetable')
        .select('*, subjects(subject_code, subject_name), faculty(full_name)')
        .eq('timetable_version_id', activeVersion!.id)
        .order('day_of_week', { ascending: true })
        .order('period_number', { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const conflictsQuery = useQuery({
    queryKey: ['tt-conflicts', activeVersion?.id],
    enabled: Boolean(activeVersion?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('check_timetable_conflicts', {
        p_timetable_version_id: activeVersion!.id,
      });
      if (error) throw error;
      return (data ?? []) as Array<{
        conflict_type: string;
        severity: string;
        day_of_week: number;
        period_number: number;
        description: string;
      }>;
    },
  });

  const handleCreateVersion = async () => {
    const cls = (classesQuery.data ?? []).find((c) => c.id === selectedClassId);
    if (!cls) return;
    try {
      const nextNum = ((versionsQuery.data ?? [])[0]?.version_number ?? 0) + 1;
      const { error } = await supabase.from('timetable_versions').insert({
        class_id: cls.id,
        academic_year_id: cls.academic_year_id,
        semester_id: cls.semester_id,
        version_number: nextNum,
        version_label: `${cls.display_name} v${nextNum}`,
        effective_from: new Date().toISOString().slice(0, 10),
        status: 'draft',
      });
      if (error) throw error;
      toast.success(`Draft timetable version v${nextNum} created.`);
      await queryClient.invalidateQueries({ queryKey: ['tt-versions', selectedClassId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleAddPeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVersion) return;
    const cls = (classesQuery.data ?? []).find((c) => c.id === selectedClassId);
    if (!cls) return;
    try {
      const { error } = await supabase.from('class_timetable').insert({
        timetable_version_id: activeVersion.id,
        department_id: cls.department_id,
        academic_year_id: cls.academic_year_id,
        semester_id: cls.semester_id,
        year_of_study: cls.year_of_study,
        class_id: cls.id,
        day_of_week: selectedDay,
        period_number: periodNum,
        start_time: startTime,
        end_time: endTime,
        subject_id: subjectId,
        faculty_id: facultyId || null,
        student_group: studentGroup.trim() || 'ALL',
      });
      if (error) throw error;
      toast.success('Timetable period added.');
      await queryClient.invalidateQueries({ queryKey: ['tt-periods-admin', activeVersion.id] });
      await queryClient.invalidateQueries({ queryKey: ['tt-conflicts', activeVersion.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handlePublish = async () => {
    if (!activeVersion) return;
    const errors = (conflictsQuery.data ?? []).filter((c) => c.severity === 'error');
    if (errors.length > 0) {
      toast.error('Resolve all timetable errors before publishing.');
      return;
    }
    try {
      const { error } = await supabase
        .from('timetable_versions')
        .update({ status: 'published', published_at: new Date().toISOString() })
        .eq('id', activeVersion.id);
      if (error) throw error;
      toast.success('Timetable published as authoritative schedule.');
      await queryClient.invalidateQueries({ queryKey: ['tt-versions', selectedClassId] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleDeletePeriod = async (id: string) => {
    try {
      const { error } = await supabase.from('class_timetable').delete().eq('id', id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['tt-periods-admin', activeVersion?.id] });
      await queryClient.invalidateQueries({ queryKey: ['tt-conflicts', activeVersion?.id] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleAddCalendarException = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = (classesQuery.data ?? []).find((c) => c.id === selectedClassId);
    const ayId = cls?.academic_year_id;
    if (!ayId) {
      toast.error('Select a class first to identify the academic year.');
      return;
    }
    try {
      const { error } = await supabase.from('academic_calendar').upsert(
        {
          academic_year_id: ayId,
          calendar_date: calDate,
          day_type: calType,
          title: calTitle.trim() || calType,
        },
        { onConflict: 'academic_year_id,calendar_date' },
      );
      if (error) throw error;
      toast.success('Academic calendar date updated.');
      setCalDate('');
      setCalTitle('');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const dayPeriods = (periodsQuery.data ?? []).filter((p) => p.day_of_week === selectedDay);

  return (
    <AppShell
      title="Centralized Timetable Engine"
      hideAutoHeader
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Timetable Engine' },
      ]}
    >
      <div className="space-y-4">
        <PageHeaderBanner
          title="Flexible IT Timetable Engine"
          description="Manage subject-enrollment, teaching-group, and lab-batch timetable sessions with real-time conflict detection."
          roleLabel="Admin Timetable Control"
          icon={Calendar}
        />
      <div className="space-y-6">
        {/* Class & Version Selector */}
        <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1 flex-1 max-w-md">
            <Label htmlFor="tt-class">Select Class</Label>
            <select
              id="tt-class"
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm font-semibold"
            >
              <option value="">Choose a class...</option>
              {(classesQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.department_name} — {c.display_name}
                </option>
              ))}
            </select>
          </div>

          {selectedClassId && (
            <div className="flex flex-wrap items-center gap-2">
              {activeVersion && (
                <Badge variant={activeVersion.status === 'published' ? 'approved' : 'pending'}>
                  {activeVersion.version_label} ({activeVersion.status})
                </Badge>
              )}
              <Button variant="outline" size="sm" onClick={handleCreateVersion}>
                <Plus className="h-4 w-4" />
                New Version
              </Button>
              {activeVersion && activeVersion.status !== 'published' && (
                <Button size="sm" onClick={handlePublish}>
                  <CheckCircle2 className="h-4 w-4" />
                  Publish Timetable
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Conflict Detector */}
        {(conflictsQuery.data ?? []).length > 0 && (
          <div className="rounded-xl border border-[#FFE082] bg-[#FFF8E1] p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#B78103]">
              <AlertTriangle className="h-4 w-4" />
              <span>Detected Timetable Conflicts ({conflictsQuery.data!.length})</span>
            </div>
            <ul className="list-disc list-inside text-xs text-[#795900] space-y-1">
              {conflictsQuery.data!.map((c, idx) => (
                <li key={idx}>
                  <strong>[{c.severity.toUpperCase()}]</strong> Day {c.day_of_week} P{c.period_number}:{' '}
                  {c.description}
                </li>
              ))}
            </ul>
          </div>
        )}

        {selectedClassId && activeVersion ? (
          <>
            {/* Day Tabs (Mon-Sat) */}
            <div className="flex flex-wrap gap-2">
              {DAYS_OF_WEEK.map((d) => (
                <Button
                  key={d.value}
                  size="sm"
                  variant={selectedDay === d.value ? 'default' : 'outline'}
                  onClick={() => setSelectedDay(d.value)}
                >
                  {d.label}
                </Button>
              ))}
            </div>

            {/* Add Period Form (Configurable period number & timings) */}
            <form
              onSubmit={handleAddPeriod}
              className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 items-end"
            >
              <div className="space-y-1">
                <Label>Period #</Label>
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={periodNum}
                  onChange={(e) => setPeriodNum(Number(e.target.value))}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label>Start Time</Label>
                <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label>End Time</Label>
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
              </div>
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <Label>Subject</Label>
                <select
                  required
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2 text-sm"
                >
                  <option value="">Subject</option>
                  {(subjectsQuery.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.subject_code} - {s.subject_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <Label>Faculty</Label>
                <select
                  value={facultyId}
                  onChange={(e) => setFacultyId(e.target.value)}
                  className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {(facultyQuery.data ?? []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.full_name} ({f.staff_id})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Group</Label>
                <Input
                  value={studentGroup}
                  onChange={(e) => setStudentGroup(e.target.value)}
                  placeholder="ALL / BATCH_1"
                />
              </div>
              <Button type="submit">Add Period</Button>
            </form>

            {/* Period Cards */}
            {dayPeriods.length === 0 ? (
              <EmptyStateCard
                title="No periods configured for this day"
                description="Use the form above to add periods with configurable timings and faculty assignments."
              />
            ) : (
              <ResponsiveCardGrid variant="detail">
                {dayPeriods.map((p) => {
                  const subj = p.subjects as { subject_code?: string; subject_name?: string } | null;
                  const fac = p.faculty as { full_name?: string } | null;
                  return (
                    <div key={p.id} className="relative">
                      <TimetablePeriodCard
                        period={{
                          id: p.id,
                          timetable_version_id: p.timetable_version_id,
                          department_id: p.department_id,
                          academic_year_id: p.academic_year_id,
                          semester_id: p.semester_id,
                          year_of_study: p.year_of_study,
                          class_id: p.class_id,
                          day_of_week: p.day_of_week,
                          period_number: p.period_number,
                          start_time: p.start_time,
                          end_time: p.end_time,
                          subject_id: p.subject_id,
                          subject_code: subj?.subject_code,
                          subject_name: subj?.subject_name,
                          faculty_id: p.faculty_id,
                          faculty_name: fac?.full_name ?? null,
                          student_group: p.student_group,
                        }}
                      />
                      <button
                        type="button"
                        aria-label="Delete period"
                        onClick={() => handleDeletePeriod(p.id)}
                        className="absolute top-3 right-3 p-1.5 rounded-lg text-status-rejected hover:bg-[#FFEBEE]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </ResponsiveCardGrid>
            )}

            {/* Academic Calendar Holiday / Special Working Day Configuration */}
            <form
              onSubmit={handleAddCalendarException}
              className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-primary">
                <Calendar className="h-4 w-4" />
                <span>Academic Calendar (Holidays &amp; Special Working Days)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div className="space-y-1">
                  <Label>Date</Label>
                  <Input type="date" value={calDate} onChange={(e) => setCalDate(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label>Day Type</Label>
                  <select
                    value={calType}
                    onChange={(e) => setCalType(e.target.value as 'holiday' | 'special_working_day')}
                    className="h-12 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
                  >
                    <option value="holiday">Holiday (Exclude OD Notifications)</option>
                    <option value="special_working_day">Special Working Day</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Title</Label>
                  <Input placeholder="e.g. Pongal Holiday" value={calTitle} onChange={(e) => setCalTitle(e.target.value)} />
                </div>
                <Button type="submit" variant="outline">
                  Save Calendar Entry
                </Button>
              </div>
            </form>
          </>
        ) : (
          <EmptyStateCard
            title="Select a class to manage its timetable"
            description="Choose a department class above to view, edit, validate conflicts, and publish timetable versions."
          />
        )}
      </div>
      </div>
    </AppShell>
  );
}

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Building2, Download, GraduationCap, Layers, Pencil, Plus, Upload, UserCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ActionCard,
  CardSkeleton,
  ClassCard,
  EmptyStateCard,
  ErrorStateCard,
  FacultyCard,
  ResponsiveCardGrid,
  StatCard,
  StudentCard,
  SubjectCard,
} from '@/components/shared/cards';
import { Badge } from '@/components/ui/badge';
import { ViewModeToggle, useViewModePreference } from '@/components/shared/ViewModeToggle';
import {
  AdvancedFilters,
  EMPTY_FILTERS,
  type FilterState,
} from '@/components/shared/AdvancedFilters';
import { EditStudentModal, type EditableStudentRecord } from '@/components/shared/EditStudentModal';
import {
  fetchAcademicYears,
  fetchClasses,
  fetchDepartments,
  fetchFacultyList,
  fetchSemesters,
  fetchStudentsList,
  fetchSubjectsList,
} from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { exportRecordsToExcel } from '@/utils/spreadsheet';
import { extractErrorMessage } from '@/lib/utils';

// ── 1. IT Department Configuration Page ──────────────────────────────────────

export function DepartmentsPage() {
  const statsQuery = useQuery({
    queryKey: ['it-academic-overview-stats'],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_it_academic_overview_stats');
      if (error) throw error;
      return data as {
        department_id: string;
        department_code: string;
        department_name: string;
        hod_name: string | null;
        hod_assigned: boolean;
        ahod_name: string | null;
        ahod_assigned: boolean;
        missing_it_authorities: number;
        total_students: number;
        total_faculty: number;
        classes_count: number;
        sections_count: number;
        total_subjects: number;
        teaching_groups_count: number;
        active_academic_year: string;
        active_semesters: string;
      };
    },
  });

  const s = statsQuery.data;

  return (
    <AppShell
      title="Department Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Information Technology' },
      ]}
    >
      <div className="space-y-5">
        {statsQuery.isLoading ? (
          <CardSkeleton count={4} />
        ) : statsQuery.isError ? (
          <ErrorStateCard message={extractErrorMessage(statsQuery.error)} onRetry={() => statsQuery.refetch()} />
        ) : s ? (
          <>
            <div className="rounded-2xl border border-[#E9B949]/40 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-mono font-bold text-primary">DEPT CODE: {s.department_code}</span>
                  <h3 className="text-xl font-extrabold text-text-primary">{s.department_name}</h3>
                  <p className="text-xs text-text-muted">
                    Active Term: {s.active_academic_year} • {s.active_semesters}
                  </p>
                </div>
                <Badge variant={s.missing_it_authorities === 0 ? 'approved' : 'pending'}>
                  {s.missing_it_authorities === 0 ? 'Fully Configured' : `${s.missing_it_authorities} Authority Missing`}
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-border/70 bg-surface-subtle p-3.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                    Assigned Head of Department (HOD)
                  </span>
                  <span className="text-sm font-extrabold text-text-primary mt-0.5 block">
                    {s.hod_name || 'Unassigned'}
                  </span>
                </div>
                <div className="rounded-xl border border-border/70 bg-surface-subtle p-3.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                    Assigned Assistant HOD (AHOD)
                  </span>
                  <span className="text-sm font-extrabold text-text-primary mt-0.5 block">
                    {s.ahod_name || 'Unassigned'}
                  </span>
                </div>
              </div>
            </div>

            <ResponsiveCardGrid variant="metrics">
              <StatCard label="Unique IT Students" value={s.total_students} icon={GraduationCap} />
              <StatCard label="Unique IT Faculty" value={s.total_faculty} icon={UserCheck} />
              <StatCard label="Configured Classes" value={s.classes_count} icon={Users} />
              <StatCard label="Configured Sections" value={s.sections_count} icon={Building2} />
              <StatCard label="IT Subjects" value={s.total_subjects} icon={BookOpen} />
              <StatCard label="Teaching Groups" value={s.teaching_groups_count} icon={Layers} />
            </ResponsiveCardGrid>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}

// ── 2. Academic Years & Semesters Page ───────────────────────────────────────

export function AcademicPeriodsPage() {
  const queryClient = useQueryClient();
  const [ayLabel, setAyLabel] = useState('2026-27');
  const [ayStart, setAyStart] = useState('2026-06-01');
  const [ayEnd, setAyEnd] = useState('2027-05-31');

  const yearsQuery = useQuery({
    queryKey: ['academic-years'],
    enabled: isSupabaseConfigured,
    queryFn: fetchAcademicYears,
  });
  const semsQuery = useQuery({
    queryKey: ['semesters'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchSemesters(),
  });

  const handleAddYear = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { error } = await supabase.from('academic_years').insert({
        label: ayLabel.trim(),
        start_date: ayStart,
        end_date: ayEnd,
        is_current: false,
      });
      if (error) throw error;
      toast.success('Academic year created.');
      await queryClient.invalidateQueries({ queryKey: ['academic-years'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  return (
    <AppShell
      title="Academic Years & Semesters"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Periods' },
      ]}
    >
      <div className="space-y-5">
        <form
          onSubmit={handleAddYear}
          className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div className="space-y-1">
            <Label htmlFor="ay-label">Academic Year</Label>
            <Input id="ay-label" value={ayLabel} onChange={(e) => setAyLabel(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ay-start">Start Date</Label>
            <Input id="ay-start" type="date" value={ayStart} onChange={(e) => setAyStart(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ay-end">End Date</Label>
            <Input id="ay-end" type="date" value={ayEnd} onChange={(e) => setAyEnd(e.target.value)} required />
          </div>
          <Button type="submit">Add Academic Year</Button>
        </form>

        <ResponsiveCardGrid variant="detail">
          {(yearsQuery.data ?? []).map((ay) => (
            <div key={ay.id} className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-base font-bold text-primary">{ay.label}</h4>
                <span className="text-xs font-semibold text-text-muted">
                  {ay.is_current ? 'Current Year' : ay.is_archived ? 'Archived' : 'Inactive'}
                </span>
              </div>
              <p className="text-xs text-text-muted">
                {ay.start_date} to {ay.end_date}
              </p>
              <div className="pt-2 border-t border-surface-container text-xs space-y-1">
                {(semsQuery.data ?? [])
                  .filter((s) => s.academic_year_id === ay.id)
                  .map((s) => (
                    <div key={s.id} className="flex justify-between">
                      <span>{s.label}</span>
                      <span className="font-semibold text-primary-container">
                        {s.is_current ? 'Current' : ''}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

// ── 3. Classes Page (Configurable sections A, B, C, D, E, custom) ───────────

export function ClassesPage() {
  const queryClient = useQueryClient();
  const [academicYearId, setAcademicYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState(1);
  const [section, setSection] = useState('A');

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const itDept = (deptsQuery.data ?? []).find((d) => d.code === 'IT');
  const effectiveDeptId = itDept?.id || '';
  const yearsQuery = useQuery({ queryKey: ['academic-years'], enabled: isSupabaseConfigured, queryFn: fetchAcademicYears });
  const semsQuery = useQuery({ queryKey: ['semesters'], enabled: isSupabaseConfigured, queryFn: () => fetchSemesters() });
  const classesQuery = useQuery({ queryKey: ['classes'], enabled: isSupabaseConfigured, queryFn: fetchClasses });
  const itClasses = useMemo(
    () => (classesQuery.data ?? []).filter((c) => !itDept || c.department_id === itDept.id),
    [classesQuery.data, itDept],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { error } = await supabase.from('classes').insert({
        department_id: effectiveDeptId,
        academic_year_id: academicYearId,
        semester_id: semesterId,
        year_of_study: yearOfStudy,
        section: section.trim().toUpperCase(),
      });
      if (error) throw error;
      toast.success(`Class Year ${yearOfStudy} - Sec ${section.toUpperCase()} created.`);
      await queryClient.invalidateQueries({ queryKey: ['classes'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  return (
    <AppShell
      title="Class & Section Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Classes' },
      ]}
    >
      <div className="space-y-5">
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <div className="space-y-1">
            <Label>Department</Label>
            <Input value={itDept ? `${itDept.name} (${itDept.code})` : 'Information Technology (IT)'} readOnly className="bg-surface-container-low" />
          </div>
          <div className="space-y-1">
            <Label>Academic Year</Label>
            <select
              required
              value={academicYearId}
              onChange={(e) => setAcademicYearId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2.5 text-sm"
            >
              <option value="">Select</option>
              {(yearsQuery.data ?? []).map((y) => (
                <option key={y.id} value={y.id}>{y.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Semester</Label>
            <select
              required
              value={semesterId}
              onChange={(e) => setSemesterId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2.5 text-sm"
            >
              <option value="">Select</option>
              {(semsQuery.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Year of Study</Label>
            <select
              value={yearOfStudy}
              onChange={(e) => setYearOfStudy(Number(e.target.value))}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2.5 text-sm"
            >
              {[1, 2, 3, 4].map((y) => (
                <option key={y} value={y}>Year {y}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cls-sec">Section (A, B, C, D, E...)</Label>
            <Input
              id="cls-sec"
              placeholder="A, B, C, D, E..."
              value={section}
              onChange={(e) => setSection(e.target.value)}
              required
            />
          </div>
          <Button type="submit">Create Class</Button>
        </form>

        {classesQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : (
          <ResponsiveCardGrid variant="detail">
            {itClasses.map((c) => (
              <ClassCard key={c.id} academicClass={c} />
            ))}
          </ResponsiveCardGrid>
        )}
      </div>
    </AppShell>
  );
}

// ── 4. Faculty Management Page ───────────────────────────────────────────────

export function FacultyManagementPage() {
  const [viewMode, setViewMode] = useViewModePreference('academic-faculty', 'card');
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const facultyQuery = useQuery({
    queryKey: ['faculty-list'],
    enabled: isSupabaseConfigured,
    queryFn: fetchFacultyList,
  });

  const rows = (facultyQuery.data ?? []).filter((f) =>
    filter === 'all' ? true : filter === 'active' ? f.is_active : !f.is_active,
  );

  return (
    <AppShell
      title="Faculty Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Faculty' },
      ]}
    >
      <div className="space-y-4">
        <ResponsiveCardGrid variant="detail">
          <Link to="/admin/users?action=create">
            <ActionCard
              title="Add Faculty"
              subtitle="Provision new faculty account & Staff ID"
              icon={Plus}
              actionLabel="Provision"
              onAction={() => {}}
            />
          </Link>
          <Link to="/admin/academic/import?dataset=faculty">
            <ActionCard
              title="Bulk Import Faculty"
              subtitle="Upload Excel or CSV roster"
              icon={Upload}
              actionLabel="Import"
              variant="outline"
              onAction={() => {}}
            />
          </Link>
          <ActionCard
            title="Export Faculty Roster"
            subtitle="Download sanitized Excel sheet"
            icon={Download}
            actionLabel="Export"
            variant="gold"
            onAction={() =>
              void exportRecordsToExcel(
                'rec_faculty_roster.xlsx',
                'Faculty',
                rows.map((r) => ({
                  staff_id: r.staff_id,
                  full_name: r.full_name,
                  email: r.email,
                  department: r.department_name || '',
                  designation: r.designation,
                  status: r.is_active ? 'Active' : 'Inactive',
                })),
              )
            }
          />
        </ResponsiveCardGrid>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex gap-2">
            {(['all', 'active', 'inactive'] as const).map((tab) => (
              <Button
                key={tab}
                size="sm"
                variant={filter === tab ? 'default' : 'outline'}
                onClick={() => setFilter(tab)}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </Button>
            ))}
          </div>
          <ViewModeToggle mode={viewMode} onChange={setViewMode} />
        </div>

        {facultyQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : rows.length === 0 ? (
          <EmptyStateCard title="No faculty records" description="Add faculty or import via Excel." />
        ) : viewMode === 'card' ? (
          <ResponsiveCardGrid variant="detail">
            {rows.map((f) => (
              <FacultyCard key={f.id} faculty={f} />
            ))}
          </ResponsiveCardGrid>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-container-low text-xs uppercase text-text-muted">
                <tr>
                  <th className="p-3">Staff ID</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Designation</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {rows.map((f) => (
                  <tr key={f.id}>
                    <td className="p-3 font-inter font-bold">{f.staff_id}</td>
                    <td className="p-3 font-semibold">{f.full_name}</td>
                    <td className="p-3">{f.department_name}</td>
                    <td className="p-3">{f.designation}</td>
                    <td className="p-3">{f.is_active ? 'Active' : 'Inactive'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}

// ── 5. Student Management Page ───────────────────────────────────────────────

export function StudentManagementPage() {
  const [viewMode, setViewMode] = useViewModePreference('academic-students', 'card');
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [editTarget, setEditTarget] = useState<EditableStudentRecord | null>(null);
  const studentsQuery = useQuery({
    queryKey: ['students-list'],
    enabled: isSupabaseConfigured,
    queryFn: () => fetchStudentsList(),
  });

  const rows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = (studentsQuery.data ?? []).filter((s) => {
      if (filters.department && s.department_name !== filters.department) return false;
      if (filters.yearOfStudy && String(s.year_of_study ?? '') !== filters.yearOfStudy) return false;
      if (filters.section && !(s.section ?? '').toUpperCase().includes(filters.section.toUpperCase())) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.roll_no.toLowerCase().includes(q) ||
        (s.email ?? '').toLowerCase().includes(q) ||
        (s.department_name ?? '').toLowerCase().includes(q)
      );
    });
    if (filters.sortBy === 'student_az') {
      return [...list].sort((a, b) => a.full_name.localeCompare(b.full_name));
    }
    return list;
  }, [studentsQuery.data, filters]);

  return (
    <AppShell
      title="Student Management"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Students' },
      ]}
    >
      <div className="space-y-4">
        <AdvancedFilters
          value={filters}
          onChange={setFilters}
          matchingCount={rows.length}
          showDepartment={false}
          lockedDepartmentName="Information Technology"
          showStatus={false}
          showAcademicFilters
          showOdFields={false}
          placeholder="Search IT students by Register Number, Name, or Email..."
        />
        <div className="flex items-center justify-end gap-2">
          <ViewModeToggle mode={viewMode} onChange={setViewMode} />
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportRecordsToExcel(
                'rec_students.xlsx',
                'Students',
                rows.map((r) => ({
                  roll_no: r.roll_no,
                  full_name: r.full_name,
                  department: r.department_name || '',
                  year: r.year_of_study,
                  section: r.section,
                  email: r.email || '',
                })),
              )
            }
          >
            <Download className="h-4 w-4" />
            Export ({rows.length})
          </Button>
        </div>

        {studentsQuery.isLoading ? (
          <CardSkeleton count={6} />
        ) : rows.length === 0 ? (
          <EmptyStateCard title="No students found" description="Provision students or adjust your active filters." />
        ) : viewMode === 'card' ? (
          <ResponsiveCardGrid variant="detail">
            {rows.map((s) => (
              <StudentCard
                key={s.id}
                student={s}
                actions={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setEditTarget(s)}
                    className="w-full text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit Student Details
                  </Button>
                }
              />
            ))}
          </ResponsiveCardGrid>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-container-low text-xs uppercase text-text-muted">
                <tr>
                  <th className="p-3">Roll No</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Year &amp; Sec</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="p-3 font-inter font-bold">{s.roll_no}</td>
                    <td className="p-3 font-semibold">{s.full_name}</td>
                    <td className="p-3">{s.department_name}</td>
                    <td className="p-3">Year {s.year_of_study} - {s.section}</td>
                    <td className="p-3 text-right">
                      <Button type="button" size="sm" variant="outline" onClick={() => setEditTarget(s)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <EditStudentModal
          student={editTarget}
          roleScope="admin"
          open={Boolean(editTarget)}
          onOpenChange={(o) => !o && setEditTarget(null)}
        />
      </div>
    </AppShell>
  );
}

// ── 6. Subjects & Mappings Page ──────────────────────────────────────────────

export function SubjectsAndMappingsPage() {
  const queryClient = useQueryClient();
  const [subjectCode, setSubjectCode] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState(3);
  const [subjectType, setSubjectType] = useState<'core' | 'elective' | 'lab'>('core');

  const deptsQuery = useQuery({ queryKey: ['departments'], enabled: isSupabaseConfigured, queryFn: fetchDepartments });
  const itDept = (deptsQuery.data ?? []).find((d) => d.code === 'IT');
  const effectiveDeptId = itDept?.id || '';
  const yearsQuery = useQuery({ queryKey: ['academic-years'], enabled: isSupabaseConfigured, queryFn: fetchAcademicYears });
  const semsQuery = useQuery({ queryKey: ['semesters'], enabled: isSupabaseConfigured, queryFn: () => fetchSemesters() });
  const subjectsQuery = useQuery({ queryKey: ['subjects-list'], enabled: isSupabaseConfigured, queryFn: fetchSubjectsList });
  const itSubjects = useMemo(
    () => (subjectsQuery.data ?? []).filter((s) => !itDept || s.department_id === itDept.id),
    [subjectsQuery.data, itDept],
  );

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { error } = await supabase.from('subjects').insert({
        subject_code: subjectCode.trim().toUpperCase(),
        subject_name: subjectName.trim(),
        department_id: effectiveDeptId,
        academic_year_id: academicYearId,
        semester_id: semesterId,
        year_of_study: yearOfStudy,
        subject_type: subjectType,
      });
      if (error) throw error;
      toast.success('Subject created.');
      setSubjectCode('');
      setSubjectName('');
      await queryClient.invalidateQueries({ queryKey: ['subjects-list'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  return (
    <AppShell
      title="Subjects & Academic Mappings"
      breadcrumbs={[
        { label: 'Admin', to: '/admin/dashboard' },
        { label: 'Academic', to: '/admin/academic' },
        { label: 'Subjects' },
      ]}
    >
      <div className="space-y-5">
        <form
          onSubmit={handleAddSubject}
          className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end"
        >
          <div className="space-y-1">
            <Label>Code</Label>
            <Input placeholder="IT3501" value={subjectCode} onChange={(e) => setSubjectCode(e.target.value)} required />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Subject Name</Label>
            <Input placeholder="Full Stack Engineering" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label>Department</Label>
            <Input value={itDept ? `${itDept.name} (${itDept.code})` : 'Information Technology (IT)'} readOnly className="bg-surface-container-low" />
          </div>
          <div className="space-y-1">
            <Label>AY / Sem</Label>
            <select
              required
              value={`${academicYearId}|${semesterId}`}
              onChange={(e) => {
                const [ay = '', sem = ''] = e.target.value.split('|');
                setAcademicYearId(ay);
                setSemesterId(sem);
              }}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2 text-sm"
            >
              <option value="|">Select Term</option>
              {(semsQuery.data ?? []).map((sem) => {
                const ay = (yearsQuery.data ?? []).find((y) => y.id === sem.academic_year_id);
                return (
                  <option key={sem.id} value={`${sem.academic_year_id}|${sem.id}`}>
                    {ay?.label ?? ''} {sem.label}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Type &amp; Year</Label>
            <div className="flex gap-1">
              <select
                value={subjectType}
                onChange={(e) => setSubjectType(e.target.value as 'core' | 'elective' | 'lab')}
                className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2 text-xs"
              >
                <option value="core">Core</option>
                <option value="elective">Elective</option>
                <option value="lab">Lab</option>
              </select>
              <select
                value={yearOfStudy}
                onChange={(e) => setYearOfStudy(Number(e.target.value))}
                className="h-11 w-16 rounded-lg border border-[#E0E0E0] bg-surface-container-low px-1 text-xs"
              >
                {[1, 2, 3, 4].map((y) => (
                  <option key={y} value={y}>Y{y}</option>
                ))}
              </select>
            </div>
          </div>
          <Button type="submit">Add Subject</Button>
        </form>

        <ResponsiveCardGrid variant="detail">
          {itSubjects.map((subj) => (
            <SubjectCard key={subj.id} subject={subj} />
          ))}
        </ResponsiveCardGrid>
      </div>
    </AppShell>
  );
}

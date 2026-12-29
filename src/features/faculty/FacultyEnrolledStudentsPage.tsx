import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  GraduationCap,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { AppShell } from '@/layouts/AppShell';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CardSkeleton, EmptyStateCard } from '@/components/shared/cards';
import { AdvancedFilters, EMPTY_FILTERS, type FilterState } from '@/components/shared/AdvancedFilters';
import {
  fetchFacultyEnrolledSubjectsAndStudents,
  type FacultyEnrolledStudentRow,
} from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { exportUnifiedReportExcel, exportUnifiedReportPdf } from '@/utils/exportEngine';

interface GroupBucket {
  key: string;
  subjectCode: string;
  subjectName: string;
  sessionType: 'theory' | 'lab';
  teachingGroup: string;
  studentGroup: string;
  scheduleKey: string;
  label: string;
  students: FacultyEnrolledStudentRow[];
}

export function FacultyEnrolledStudentsPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [batchFilter, setBatchFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'theory' | 'lab'>('all');
  const [activeBucket, setActiveBucket] = useState<GroupBucket | null>(null);

  const facQuery = useQuery({
    queryKey: ['faculty-me-enrolled', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: async () => {
      const { data } = await supabase
        .from('faculty')
        .select('id, staff_id, full_name')
        .eq('user_id', user!.id)
        .maybeSingle();
      return data;
    },
  });

  const enrolledQuery = useQuery({
    queryKey: ['faculty-enrolled-students', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: fetchFacultyEnrolledSubjectsAndStudents,
  });

  const rawRows = useMemo(() => enrolledQuery.data ?? [], [enrolledQuery.data]);

  const filteredRows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return rawRows.filter((r) => {
      if (subjectFilter !== 'all' && r.subject_code !== subjectFilter) return false;
      if (sectionFilter !== 'all' && r.section !== sectionFilter) return false;
      if (groupFilter !== 'all' && r.teaching_group !== groupFilter) return false;
      if (batchFilter !== 'all' && r.student_group !== batchFilter) return false;
      if (typeFilter !== 'all' && r.session_type.toLowerCase() !== typeFilter) return false;
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        r.register_number.toLowerCase().includes(q) ||
        r.roll_no.toLowerCase().includes(q) ||
        r.subject_code.toLowerCase().includes(q) ||
        r.subject_name.toLowerCase().includes(q) ||
        r.section.toLowerCase().includes(q) ||
        r.teaching_group.toLowerCase().includes(q)
      );
    });
  }, [rawRows, filters.search, subjectFilter, sectionFilter, groupFilter, batchFilter, typeFilter]);

  const filterOptions = useMemo(() => {
    const subjects = Array.from(new Set(rawRows.map((r) => r.subject_code))).sort();
    const sections = Array.from(new Set(rawRows.map((r) => r.section).filter(Boolean))).sort();
    const groups = Array.from(new Set(rawRows.map((r) => r.teaching_group).filter(Boolean))).sort();
    const batches = Array.from(new Set(rawRows.map((r) => r.student_group).filter(Boolean))).sort();
    return { subjects, sections, groups, batches };
  }, [rawRows]);

  const subjectsTree = useMemo(() => {
    const natCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    const bySubject = new Map<
      string,
      {
        subjectCode: string;
        subjectName: string;
        uniqueStudents: Set<string>;
        groupBuckets: Map<string, GroupBucket>;
        theoryBuckets: Map<string, GroupBucket>;
        labBuckets: Map<string, GroupBucket>;
      }
    >();

    for (const r of filteredRows) {
      let subj = bySubject.get(r.subject_code);
      if (!subj) {
        subj = {
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          uniqueStudents: new Set(),
          groupBuckets: new Map(),
          theoryBuckets: new Map(),
          labBuckets: new Map(),
        };
        bySubject.set(r.subject_code, subj);
      }
      subj.uniqueStudents.add(r.student_id);

      // 1. Group-wise aggregated bucket (all unique students in teaching_group, including its lab batches)
      const gKey = r.teaching_group || 'Group 1';
      let gBucket = subj.groupBuckets.get(gKey);
      if (!gBucket) {
        gBucket = {
          key: `grp::${gKey}`,
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          sessionType: 'theory',
          teachingGroup: gKey,
          studentGroup: 'ALL',
          scheduleKey: r.schedule_key,
          label: gKey,
          students: [],
        };
        subj.groupBuckets.set(gKey, gBucket);
      }
      if (!gBucket.students.some((s) => s.student_id === r.student_id)) {
        gBucket.students.push(r);
      }

      // 2. Theory-only vs Lab-batch buckets
      const isLab = r.session_type.toLowerCase() === 'lab' || r.student_group !== 'ALL';
      const bucketMap = isLab ? subj.labBuckets : subj.theoryBuckets;
      const bKey = isLab
        ? `${r.teaching_group}::${r.student_group}`
        : `${r.teaching_group}::${r.schedule_key}`;
      let bucket = bucketMap.get(bKey);
      if (!bucket) {
        const label = isLab
          ? `${r.teaching_group}${r.student_group && r.student_group !== 'ALL' ? ` - ${r.student_group}` : ''}`
          : r.teaching_group;
        bucket = {
          key: bKey,
          subjectCode: r.subject_code,
          subjectName: r.subject_name,
          sessionType: isLab ? 'lab' : 'theory',
          teachingGroup: r.teaching_group,
          studentGroup: r.student_group,
          scheduleKey: r.schedule_key,
          label,
          students: [],
        };
        bucketMap.set(bKey, bucket);
      }
      if (!bucket.students.some((s) => s.student_id === r.student_id)) {
        bucket.students.push(r);
      }
    }

    for (const subj of bySubject.values()) {
      for (const b of [
        ...subj.groupBuckets.values(),
        ...subj.theoryBuckets.values(),
        ...subj.labBuckets.values(),
      ]) {
        b.students.sort((a, bRow) => natCmp(a.roll_no, bRow.roll_no));
      }
    }
    return Array.from(bySubject.values()).sort((a, b) => natCmp(a.subjectCode, b.subjectCode));
  }, [filteredRows]);

  async function runExport(
    kind: 'pdf' | 'excel',
    rowsToExport: FacultyEnrolledStudentRow[],
    title: string,
    filenameBase: string,
    subjectCode?: string,
    subjectName?: string,
    groupLabel?: string,
    dedupeByStudent = false,
  ) {
    const sourceRows = dedupeByStudent
      ? Array.from(
          new Map(rowsToExport.map((r) => [`${r.subject_code}::${r.student_id}`, r])).values(),
        )
      : rowsToExport;
    const sorted = [...sourceRows].sort((a, b) =>
      a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true }),
    );
    const columns = [
      { key: 'sno', header: 'S.No.' },
      { key: 'roll', header: 'Roll No', isTextId: true },
      { key: 'reg', header: 'Register No', isTextId: true },
      { key: 'name', header: 'Student Name' },
      { key: 'dept', header: 'Department' },
      { key: 'yr', header: 'Year' },
      { key: 'sem', header: 'Semester' },
      { key: 'sec', header: 'Section' },
      { key: 'sub', header: 'Subject' },
      { key: 'grp', header: 'Group' },
      { key: 'batch', header: 'Batch' },
    ];
    const rows = sorted.map((s, idx) => ({
      sno: idx + 1,
      roll: s.roll_no,
      reg: s.register_number,
      name: s.full_name,
      dept: s.department_name || 'Information Technology',
      yr: s.year_of_study ? `Year ${s.year_of_study}` : 'Year 3',
      sem: s.semester_label || 'Semester 6',
      sec: s.section || '-',
      sub: `${s.subject_code} – ${s.subject_name}`,
      grp: s.teaching_group,
      batch: s.student_group && s.student_group !== 'ALL' ? s.student_group : '-',
    }));

    const opts = {
      reportTitle: title,
      filename: `${filenameBase}.${kind === 'excel' ? 'xlsx' : 'pdf'}`,
      context: {
        role: 'faculty' as const,
        generatedBy: facQuery.data?.full_name || user?.full_name || 'Faculty',
        staffOrRollId: facQuery.data?.staff_id,
        department: 'Information Technology',
        subjectCode,
        subjectName,
        teachingGroup: groupLabel,
        reportingPeriod: 'Semester 6 (2026–2027)',
        appliedFilters:
          [
            subjectFilter !== 'all' ? `Subject=${subjectFilter}` : null,
            sectionFilter !== 'all' ? `Section=${sectionFilter}` : null,
            groupFilter !== 'all' ? `Group=${groupFilter}` : null,
            batchFilter !== 'all' ? `Batch=${batchFilter}` : null,
            typeFilter !== 'all' ? `Type=${typeFilter}` : null,
          ]
            .filter(Boolean)
            .join(', ') || 'None',
        totalRecords: rows.length,
      },
      columns,
      rows,
    };

    if (kind === 'excel') {
      await exportUnifiedReportExcel(opts);
    } else {
      await exportUnifiedReportPdf(opts);
    }
  }

  return (
    <AppShell
      title="Enrolled Students"
      breadcrumbs={[{ label: 'Faculty', to: '/faculty/dashboard' }, { label: 'Enrolled Students' }]}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[260px]">
            <AdvancedFilters
              value={filters}
              onChange={setFilters}
              matchingCount={filteredRows.length}
              extraContent={
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Subject Filter"
                    value={subjectFilter}
                    onChange={(e) => setSubjectFilter(e.target.value)}
                    className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="all">All Subjects</option>
                    {filterOptions.subjects.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Section Filter"
                    value={sectionFilter}
                    onChange={(e) => setSectionFilter(e.target.value)}
                    className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="all">All Sections</option>
                    {filterOptions.sections.map((s) => (
                      <option key={s} value={s}>Sec {s}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Group Filter"
                    value={groupFilter}
                    onChange={(e) => setGroupFilter(e.target.value)}
                    className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="all">All Groups</option>
                    {filterOptions.groups.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Batch Filter"
                    value={batchFilter}
                    onChange={(e) => setBatchFilter(e.target.value)}
                    className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="all">All Batches</option>
                    {filterOptions.batches.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Session Type Filter"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as 'all' | 'theory' | 'lab')}
                    className="h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold"
                  >
                    <option value="all">Theory & Lab</option>
                    <option value="theory">Theory Only</option>
                    <option value="lab">Lab Only</option>
                  </select>
                </div>
              }
            />
          </div>
          {filteredRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  runExport(
                    'excel',
                    filteredRows,
                    'Complete Subject Enrollment List',
                    'faculty_enrolled_students',
                  )
                }
              >
                <FileSpreadsheet className="h-4 w-4" />
                Export All Excel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  runExport(
                    'pdf',
                    filteredRows,
                    'Complete Subject Enrollment List',
                    'faculty_enrolled_students',
                  )
                }
              >
                <FileText className="h-4 w-4" />
                Export All PDF
              </Button>
            </div>
          )}
        </div>

        {enrolledQuery.isLoading ? (
          <CardSkeleton count={3} />
        ) : subjectsTree.length === 0 ? (
          <EmptyStateCard
            title="No Enrolled Students Found"
            description="No student enrollments match the active filters or your current faculty allocations."
          />
        ) : (
          <div className="space-y-5">
            {subjectsTree.map((subj) => {
              const natCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
              const groupList = Array.from(subj.groupBuckets.values()).sort((a, b) =>
                natCmp(a.teachingGroup, b.teachingGroup),
              );
              const theoryList = Array.from(subj.theoryBuckets.values());
              const labList = Array.from(subj.labBuckets.values()).sort((a, b) =>
                natCmp(a.label, b.label),
              );
              const subjRows = filteredRows.filter((r) => r.subject_code === subj.subjectCode);

              return (
                <div
                  key={subj.subjectCode}
                  className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="lavender">{subj.subjectCode}</Badge>
                        <Badge variant="gold">
                          <Users className="h-3 w-3 mr-1" />
                          {subj.uniqueStudents.size} Unique Students
                        </Badge>
                        <Badge variant="muted">{groupList.length} Teaching Group(s)</Badge>
                        {theoryList.length > 0 && (
                          <Badge variant="muted">{theoryList.length} Theory Assignment(s)</Badge>
                        )}
                        <Badge variant="muted">{labList.length} Laboratory Batch(es)</Badge>
                      </div>
                      <h3 className="text-lg font-extrabold text-text-primary mt-1.5">
                        {subj.subjectName}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          runExport(
                            'excel',
                            subjRows,
                            `${subj.subjectCode} Enrolled Students`,
                            `enrolled_${subj.subjectCode}`,
                            subj.subjectCode,
                            subj.subjectName,
                            undefined,
                            true,
                          )
                        }
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        Subject Excel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          runExport(
                            'pdf',
                            subjRows,
                            `${subj.subjectCode} Enrolled Students`,
                            `enrolled_${subj.subjectCode}`,
                            subj.subjectCode,
                            subj.subjectName,
                            undefined,
                            true,
                          )
                        }
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Subject PDF
                      </Button>
                    </div>
                  </div>

                  {/* 1. Group-Wise Enrolled Students */}
                  {groupList.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5" />
                        Group-Wise Enrolled Students ({groupList.length})
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {groupList.map((g) => (
                          <div
                            key={g.key}
                            className="rounded-xl border border-primary/20 bg-primary/[0.03] p-3.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-extrabold text-text-primary text-sm">{g.label}</div>
                              <div className="text-xs text-text-muted">
                                {g.students.length} Unique Student(s)
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button type="button" size="sm" onClick={() => setActiveBucket(g)}>
                                <GraduationCap className="h-3.5 w-3.5" />
                                View Students
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  runExport(
                                    'excel',
                                    g.students,
                                    `${subj.subjectCode} — ${g.label}`,
                                    `enrolled_${subj.subjectCode}_${g.label.replace(/\W+/g, '_')}`,
                                    subj.subjectCode,
                                    subj.subjectName,
                                    g.label,
                                  )
                                }
                              >
                                <FileSpreadsheet className="h-3.5 w-3.5" />
                                Excel
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  runExport(
                                    'pdf',
                                    g.students,
                                    `${subj.subjectCode} — ${g.label}`,
                                    `enrolled_${subj.subjectCode}_${g.label.replace(/\W+/g, '_')}`,
                                    subj.subjectCode,
                                    subj.subjectName,
                                    g.label,
                                  )
                                }
                              >
                                <FileText className="h-3.5 w-3.5" />
                                PDF
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 2. Batch-Wise Enrolled Students (Grouped under parent Teaching Group in natural ascending order) */}
                  {labList.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container flex items-center gap-1.5">
                        <FlaskConical className="h-3.5 w-3.5" />
                        Batch-Wise Enrolled Students ({labList.length})
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {groupList.map((g) => {
                          const childBatches = labList.filter((b) => b.teachingGroup === g.teachingGroup);
                          if (childBatches.length === 0) return null;
                          return (
                            <div
                              key={`lab-grp-${g.teachingGroup}`}
                              className="rounded-xl border border-border-subtle bg-surface-container-low p-3.5 space-y-2"
                            >
                              <div className="text-xs font-extrabold text-primary">{g.teachingGroup} Batches</div>
                              <div className="space-y-2">
                                {childBatches.map((b) => (
                                  <div
                                    key={b.key}
                                    className="rounded-lg border border-border-subtle bg-white p-2.5 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div>
                                      <div className="font-bold text-text-primary text-xs">{b.label}</div>
                                      <div className="text-[11px] text-text-muted">{b.students.length} Student(s)</div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      <Button type="button" size="sm" className="h-7 text-[11px]" onClick={() => setActiveBucket(b)}>
                                        View
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2 text-[11px]"
                                        onClick={() =>
                                          runExport(
                                            'excel',
                                            b.students,
                                            `${subj.subjectCode} — ${b.label}`,
                                            `enrolled_${subj.subjectCode}_${b.label.replace(/\W+/g, '_')}`,
                                            subj.subjectCode,
                                            subj.subjectName,
                                            b.label,
                                          )
                                        }
                                      >
                                        Excel
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2 text-[11px]"
                                        onClick={() =>
                                          runExport(
                                            'pdf',
                                            b.students,
                                            `${subj.subjectCode} — ${b.label}`,
                                            `enrolled_${subj.subjectCode}_${b.label.replace(/\W+/g, '_')}`,
                                            subj.subjectCode,
                                            subj.subjectName,
                                            b.label,
                                          )
                                        }
                                      >
                                        PDF
                                      </Button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Group / Batch Enrolled Student List Modal */}
      <Dialog open={Boolean(activeBucket)} onOpenChange={(o) => !o && setActiveBucket(null)}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {activeBucket?.subjectCode} — {activeBucket?.subjectName} ({activeBucket?.label})
            </DialogTitle>
            <DialogDescription>
              {activeBucket?.students.length ?? 0} enrolled student(s) sorted in ascending attendance roll-number order.
            </DialogDescription>
          </DialogHeader>

          {activeBucket && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    runExport(
                      'excel',
                      activeBucket.students,
                      `${activeBucket.subjectCode} (${activeBucket.label}) Student List`,
                      `enrolled_${activeBucket.subjectCode}_${activeBucket.label.replace(/\W+/g, '_')}`,
                      activeBucket.subjectCode,
                      activeBucket.subjectName,
                      activeBucket.label,
                    )
                  }
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Download Excel (.xlsx)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    runExport(
                      'pdf',
                      activeBucket.students,
                      `${activeBucket.subjectCode} (${activeBucket.label}) Student List`,
                      `enrolled_${activeBucket.subjectCode}_${activeBucket.label.replace(/\W+/g, '_')}`,
                      activeBucket.subjectCode,
                      activeBucket.subjectName,
                      activeBucket.label,
                    )
                  }
                >
                  <FileText className="h-3.5 w-3.5" />
                  Download PDF (.pdf)
                </Button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border-subtle">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-container-low text-[11px] uppercase text-text-muted">
                    <tr>
                      <th className="p-2.5">S.No.</th>
                      <th className="p-2.5">Roll No</th>
                      <th className="p-2.5">Register No</th>
                      <th className="p-2.5">Student Name</th>
                      <th className="p-2.5">Section</th>
                      <th className="p-2.5">Group / Batch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {activeBucket.students.map((st, idx) => (
                      <tr key={st.student_id}>
                        <td className="p-2.5 font-semibold text-text-muted">{idx + 1}</td>
                        <td className="p-2.5 font-mono font-bold text-primary-container">{st.roll_no}</td>
                        <td className="p-2.5 font-mono">{st.register_number}</td>
                        <td className="p-2.5 font-semibold text-text-primary">{st.full_name}</td>
                        <td className="p-2.5">{st.section ? `Sec ${st.section}` : '-'}</td>
                        <td className="p-2.5 text-text-muted">
                          {st.teaching_group}
                          {st.student_group && st.student_group !== 'ALL' ? ` • ${st.student_group}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

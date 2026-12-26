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
    const bySubject = new Map<
      string,
      {
        subjectCode: string;
        subjectName: string;
        uniqueStudents: Set<string>;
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
          theoryBuckets: new Map(),
          labBuckets: new Map(),
        };
        bySubject.set(r.subject_code, subj);
      }
      subj.uniqueStudents.add(r.student_id);

      const isLab = r.session_type.toLowerCase() === 'lab' || r.student_group !== 'ALL';
      const bucketMap = isLab ? subj.labBuckets : subj.theoryBuckets;
      const bKey = isLab
        ? `${r.teaching_group}::${r.student_group}::${r.schedule_key}`
        : `${r.teaching_group}::${r.schedule_key}`;
      let bucket = bucketMap.get(bKey);
      if (!bucket) {
        const label = isLab
          ? `${r.teaching_group}${r.student_group && r.student_group !== 'ALL' ? ` • ${r.student_group}` : ''}`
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
      for (const b of [...subj.theoryBuckets.values(), ...subj.labBuckets.values()]) {
        b.students.sort((a, bRow) =>
          a.roll_no.localeCompare(bRow.roll_no, undefined, { numeric: true }),
        );
      }
    }
    return Array.from(bySubject.values()).sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  }, [filteredRows]);

  async function runExport(
    kind: 'pdf' | 'excel',
    rowsToExport: FacultyEnrolledStudentRow[],
    title: string,
    filenameBase: string,
    subjectCode?: string,
    subjectName?: string,
    groupLabel?: string,
  ) {
    const sorted = [...rowsToExport].sort((a, b) =>
      a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true }),
    );
    const columns = [
      { key: 'sno', header: 'S.No.' },
      { key: 'roll', header: 'Roll Number', isTextId: true },
      { key: 'reg', header: 'Register Number', isTextId: true },
      { key: 'name', header: 'Student Name' },
      { key: 'sec', header: 'Section' },
      { key: 'email', header: 'Institutional Email' },
      { key: 'sub', header: 'Subject' },
      { key: 'grp', header: 'Group / Batch' },
    ];
    const rows = sorted.map((s, idx) => ({
      sno: idx + 1,
      roll: s.roll_no,
      reg: s.register_number,
      name: s.full_name,
      sec: s.section || '-',
      email: s.email || '-',
      sub: `${s.subject_code} – ${s.subject_name}`,
      grp:
        s.student_group && s.student_group !== 'ALL'
          ? `${s.teaching_group} (${s.student_group})`
          : s.teaching_group,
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
              const theoryList = Array.from(subj.theoryBuckets.values());
              const labList = Array.from(subj.labBuckets.values());
              const subjRows = filteredRows.filter((r) => r.subject_code === subj.subjectCode);

              return (
                <div
                  key={subj.subjectCode}
                  className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="lavender">{subj.subjectCode}</Badge>
                        <Badge variant="gold">
                          <Users className="h-3 w-3 mr-1" />
                          {subj.uniqueStudents.size} Unique Students
                        </Badge>
                        <Badge variant="muted">{theoryList.length} Theory Group(s)</Badge>
                        <Badge variant="muted">{labList.length} Lab Batch(es)</Badge>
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
                          )
                        }
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Subject PDF
                      </Button>
                    </div>
                  </div>

                  {theoryList.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5" />
                        Theory Groups ({theoryList.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {theoryList.map((b) => (
                          <div
                            key={b.key}
                            className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-bold text-text-primary text-sm">{b.label}</div>
                              <div className="text-xs text-text-muted">
                                {b.students.length} enrolled student(s)
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setActiveBucket(b)}
                            >
                              <GraduationCap className="h-3.5 w-3.5" />
                              View Students
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {labList.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary-container flex items-center gap-1.5">
                        <FlaskConical className="h-3.5 w-3.5" />
                        Laboratory Batches ({labList.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {labList.map((b) => (
                          <div
                            key={b.key}
                            className="rounded-xl border border-border-subtle bg-surface-container-low p-3 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-bold text-text-primary text-sm">{b.label}</div>
                              <div className="text-xs text-text-muted">
                                {b.students.length} enrolled student(s)
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setActiveBucket(b)}
                            >
                              <GraduationCap className="h-3.5 w-3.5" />
                              View Students
                            </Button>
                          </div>
                        ))}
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
                      <th className="p-2.5">Roll No</th>
                      <th className="p-2.5">Student Name</th>
                      <th className="p-2.5">Register No</th>
                      <th className="p-2.5">Section</th>
                      <th className="p-2.5">Institutional Email</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {activeBucket.students.map((st) => (
                      <tr key={st.student_id}>
                        <td className="p-2.5 font-mono font-bold text-primary-container">{st.roll_no}</td>
                        <td className="p-2.5 font-semibold text-text-primary">{st.full_name}</td>
                        <td className="p-2.5 font-mono">{st.register_number}</td>
                        <td className="p-2.5">{st.section ? `Sec ${st.section}` : '-'}</td>
                        <td className="p-2.5 text-text-muted">{st.email || '-'}</td>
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

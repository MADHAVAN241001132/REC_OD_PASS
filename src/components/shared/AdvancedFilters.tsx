import { useEffect, useMemo, useState } from 'react';
import { Building2, ChevronDown, ChevronUp, Filter, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { REC_DEPARTMENTS } from '@/lib/constants';
import type { OdApplication, OdStatus } from '@/types/domain';

export interface FilterState {
  search: string;
  department: string;
  odType: string;
  odCategory?: string;
  statuses: OdStatus[];
  fromDate: string;
  toDate: string;
  academicYear?: string;
  yearOfStudy?: string;
  semesterType?: '' | 'odd' | 'even';
  semesterNumber?: string;
  section?: string;
  eventCategory?: string;
  clubName?: string;
  proofStatus?: '' | 'reviewed' | 'unreviewed';
  sortBy?: 'newest' | 'oldest' | 'student_az' | 'date_asc' | 'date_desc';
}

export const EMPTY_FILTERS: FilterState = {
  search: '',
  department: '',
  odType: '',
  odCategory: '',
  statuses: [],
  fromDate: '',
  toDate: '',
  academicYear: '',
  yearOfStudy: '',
  semesterType: '',
  semesterNumber: '',
  section: '',
  eventCategory: '',
  clubName: '',
  proofStatus: '',
  sortBy: 'newest',
};

const YEAR_SEMESTERS: Record<string, number[]> = {
  '1': [1, 2],
  '2': [3, 4],
  '3': [5, 6],
  '4': [7, 8],
};

export function getAllowedSemesters(yearOfStudy?: string, semesterType?: string): number[] {
  const base = yearOfStudy && YEAR_SEMESTERS[yearOfStudy]
    ? YEAR_SEMESTERS[yearOfStudy]!
    : [1, 2, 3, 4, 5, 6, 7, 8];
  if (semesterType === 'odd') return base.filter((s) => s % 2 === 1);
  if (semesterType === 'even') return base.filter((s) => s % 2 === 0);
  return base;
}

const ALL_STATUSES: Array<{ value: OdStatus; label: string }> = [
  { value: 'pending_class_incharge', label: 'Pending CI' },
  { value: 'pending_mentor', label: 'Pending Mentor' },
  { value: 'pending_event_head', label: 'Pending Event Head' },
  { value: 'pending_ahod', label: 'Pending AHOD' },
  { value: 'pending_hod', label: 'Pending HOD' },
  { value: 'hod_approved', label: 'HOD Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'revoked', label: 'Revoked' },
];

export function applyOdFilters(
  records: OdApplication[],
  filters: FilterState,
  reviewedMap?: Record<string, boolean>,
): OdApplication[] {
  const filtered = records.filter((r) => {
    if (filters.department && r.department_name !== filters.department) return false;
    if (filters.odType && r.od_type !== filters.odType) return false;
    if (filters.odCategory && r.application_category !== filters.odCategory) return false;
    if (filters.statuses.length > 0 && !filters.statuses.includes(r.status)) return false;
    if (filters.fromDate && r.end_date < filters.fromDate) return false;
    if (filters.toDate && r.start_date > filters.toDate) return false;
    if (filters.yearOfStudy && String(r.year_of_study ?? '') !== filters.yearOfStudy) return false;
    if (filters.section && !(r.class_name ?? '').toUpperCase().includes(filters.section.toUpperCase())) return false;
    if (filters.eventCategory && !(r.event_category ?? '').toLowerCase().includes(filters.eventCategory.toLowerCase())) return false;
    if (filters.proofStatus && reviewedMap) {
      const isRev = Boolean(reviewedMap[r.id]);
      if (filters.proofStatus === 'reviewed' && !isRev) return false;
      if (filters.proofStatus === 'unreviewed' && isRev) return false;
    }

    const q = filters.search.trim().toLowerCase();
    if (q) {
      const hay = [
        r.student_name,
        r.roll_no,
        r.event_or_activity_name,
        r.event_category,
        r.organizer,
        r.reason,
        r.pass?.pass_id,
        r.department_name,
        r.class_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sort = filters.sortBy || 'newest';
  return [...filtered].sort((a, b) => {
    if (sort === 'oldest') return a.created_at.localeCompare(b.created_at);
    if (sort === 'student_az') return (a.student_name || '').localeCompare(b.student_name || '');
    if (sort === 'date_asc') return a.start_date.localeCompare(b.start_date);
    if (sort === 'date_desc') return b.start_date.localeCompare(a.start_date);
    return b.created_at.localeCompare(a.created_at);
  });
}

export function AdvancedFilters({
  value,
  onChange,
  matchingCount,
  showDepartment = true,
  lockedDepartmentName,
  showStatus = true,
  showAcademicFilters = true,
  showProofStatus = false,
  suggestions = [],
  placeholder = 'Search student, register no, event, purpose, pass ID...',
}: {
  value: FilterState;
  onChange: (next: FilterState) => void;
  matchingCount: number;
  showDepartment?: boolean;
  lockedDepartmentName?: string | null;
  showStatus?: boolean;
  showAcademicFilters?: boolean;
  showProofStatus?: boolean;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [searchDraft, setSearchDraft] = useState(value.search);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== value.search) {
        onChange({ ...value, search: searchDraft });
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft, value, onChange]);

  useEffect(() => {
    setSearchDraft(value.search);
  }, [value.search]);

  const allowedSemesters = useMemo(
    () => getAllowedSemesters(value.yearOfStudy, value.semesterType),
    [value.yearOfStudy, value.semesterType],
  );

  // Reset invalid dependent semester selection automatically
  useEffect(() => {
    if (value.semesterNumber && !allowedSemesters.includes(Number(value.semesterNumber))) {
      onChange({ ...value, semesterNumber: '' });
    }
  }, [allowedSemesters, value, onChange]);

  const chips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (value.search) chips.push({ key: 'q', label: `Search: ${value.search}`, clear: () => onChange({ ...value, search: '' }) });
  if (value.department) chips.push({ key: 'dept', label: `Dept: ${value.department}`, clear: () => onChange({ ...value, department: '' }) });
  if (value.odType) chips.push({ key: 'type', label: `Type: ${value.odType}`, clear: () => onChange({ ...value, odType: '' }) });
  if (value.odCategory) chips.push({ key: 'cat', label: `Mode: ${value.odCategory}`, clear: () => onChange({ ...value, odCategory: '' }) });
  if (value.yearOfStudy) chips.push({ key: 'yr', label: `Year ${value.yearOfStudy}`, clear: () => onChange({ ...value, yearOfStudy: '', semesterNumber: '' }) });
  if (value.semesterType) chips.push({ key: 'st', label: `${value.semesterType.toUpperCase()} Sem`, clear: () => onChange({ ...value, semesterType: '' }) });
  if (value.semesterNumber) chips.push({ key: 'sn', label: `Sem ${value.semesterNumber}`, clear: () => onChange({ ...value, semesterNumber: '' }) });
  if (value.section) chips.push({ key: 'sec', label: `Sec ${value.section}`, clear: () => onChange({ ...value, section: '' }) });
  if (value.fromDate) chips.push({ key: 'fd', label: `From ${value.fromDate}`, clear: () => onChange({ ...value, fromDate: '' }) });
  if (value.toDate) chips.push({ key: 'td', label: `To ${value.toDate}`, clear: () => onChange({ ...value, toDate: '' }) });
  if (value.proofStatus) chips.push({ key: 'pf', label: `Proof: ${value.proofStatus}`, clear: () => onChange({ ...value, proofStatus: '' }) });
  for (const st of value.statuses) {
    chips.push({
      key: `st-${st}`,
      label: st.replace(/_/g, ' '),
      clear: () => onChange({ ...value, statuses: value.statuses.filter((x) => x !== st) }),
    });
  }

  const toggleStatus = (st: OdStatus) => {
    const exists = value.statuses.includes(st);
    const next = exists ? value.statuses.filter((s) => s !== st) : [...value.statuses, st];
    onChange({ ...value, statuses: next });
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 sm:p-4 shadow-rec-card space-y-3">
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            aria-label="Search records"
            list={suggestions.length > 0 ? 'passproof-search-suggestions' : undefined}
            placeholder={placeholder}
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            className="pl-9 h-11"
          />
          {suggestions.length > 0 && (
            <datalist id="passproof-search-suggestions">
              {suggestions.slice(0, 25).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          {lockedDepartmentName && (
            <Badge variant="muted" className="gap-1">
              <Building2 className="h-3 w-3" />
              {lockedDepartmentName}
            </Badge>
          )}
          <Badge variant="lavender">{matchingCount} matching</Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpanded((p) => !p)}
          >
            <Filter className="h-4 w-4" />
            <span>Filters {chips.length > 0 ? `(${chips.length})` : ''}</span>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
          {chips.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(EMPTY_FILTERS)}
            >
              <X className="h-4 w-4" />
              Clear All
            </Button>
          )}
        </div>
      </div>

      {/* Active Filter Chips */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.clear}
              className="inline-flex items-center gap-1 rounded-full bg-rec-lavender text-primary px-2.5 py-1 text-[11px] font-semibold hover:bg-primary-container hover:text-white transition-colors"
            >
              <span>{c.label}</span>
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {expanded && (
        <div className="pt-3 border-t border-surface-container space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {showDepartment && !lockedDepartmentName && (
              <div>
                <label className="block text-[11px] font-semibold text-text-muted mb-1">
                  Department
                </label>
                <select
                  value={value.department}
                  onChange={(e) => onChange({ ...value, department: e.target.value })}
                  className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                >
                  <option value="">All Departments</option>
                  {REC_DEPARTMENTS.map((d) => (
                    <option key={d.code} value={d.name}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-text-muted mb-1">
                OD Type
              </label>
              <select
                value={value.odType}
                onChange={(e) => onChange({ ...value, odType: e.target.value })}
                className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                <option value="">All Types</option>
                <option value="individual">Individual OD</option>
                <option value="event">Event OD</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-text-muted mb-1">
                OD Mode
              </label>
              <select
                value={value.odCategory ?? ''}
                onChange={(e) => onChange({ ...value, odCategory: e.target.value })}
                className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                <option value="">Advance &amp; Retrospective</option>
                <option value="advance">Advance OD</option>
                <option value="retrospective">Retrospective OD</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-text-muted mb-1">
                Sort Order
              </label>
              <select
                value={value.sortBy ?? 'newest'}
                onChange={(e) =>
                  onChange({ ...value, sortBy: e.target.value as FilterState['sortBy'] })
                }
                className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
              >
                <option value="newest">Newest Submitted First</option>
                <option value="oldest">Oldest First</option>
                <option value="date_desc">OD Date (Latest First)</option>
                <option value="date_asc">OD Date (Earliest First)</option>
                <option value="student_az">Student Name (A–Z)</option>
              </select>
            </div>

            {showAcademicFilters && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-text-muted mb-1">
                    Year of Study
                  </label>
                  <select
                    value={value.yearOfStudy ?? ''}
                    onChange={(e) => onChange({ ...value, yearOfStudy: e.target.value })}
                    className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">All Years (1st–4th)</option>
                    <option value="1">1st Year</option>
                    <option value="2">2nd Year</option>
                    <option value="3">3rd Year</option>
                    <option value="4">4th Year</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-text-muted mb-1">
                    Semester Type
                  </label>
                  <select
                    value={value.semesterType ?? ''}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        semesterType: e.target.value as FilterState['semesterType'],
                      })
                    }
                    className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">All Semesters</option>
                    <option value="odd">Odd Semester (1, 3, 5, 7)</option>
                    <option value="even">Even Semester (2, 4, 6, 8)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-text-muted mb-1">
                    Semester Number
                  </label>
                  <select
                    value={value.semesterNumber ?? ''}
                    onChange={(e) => onChange({ ...value, semesterNumber: e.target.value })}
                    className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                  >
                    <option value="">
                      All ({allowedSemesters.join(', ')})
                    </option>
                    {allowedSemesters.map((s) => (
                      <option key={s} value={String(s)}>
                        Semester {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-text-muted mb-1">
                    Section
                  </label>
                  <Input
                    placeholder="e.g. A, B, C"
                    value={value.section ?? ''}
                    onChange={(e) => onChange({ ...value, section: e.target.value })}
                    className="h-10"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-text-muted mb-1">
                From Date
              </label>
              <Input
                type="date"
                value={value.fromDate}
                onChange={(e) => onChange({ ...value, fromDate: e.target.value })}
                className="h-10"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-text-muted mb-1">
                To Date
              </label>
              <Input
                type="date"
                value={value.toDate}
                onChange={(e) => onChange({ ...value, toDate: e.target.value })}
                className="h-10"
              />
            </div>

            {showProofStatus && (
              <div>
                <label className="block text-[11px] font-semibold text-text-muted mb-1">
                  Proof Review Status
                </label>
                <select
                  value={value.proofStatus ?? ''}
                  onChange={(e) =>
                    onChange({ ...value, proofStatus: e.target.value as FilterState['proofStatus'] })
                  }
                  className="h-10 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
                >
                  <option value="">All Proof States</option>
                  <option value="reviewed">Proof Reviewed</option>
                  <option value="unreviewed">Proof Not Yet Reviewed</option>
                </select>
              </div>
            )}
          </div>

          {showStatus && (
            <div>
              <span className="block text-[11px] font-semibold text-text-muted mb-1.5">
                Application / Approval Status
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_STATUSES.map((st) => {
                  const active = value.statuses.includes(st.value);
                  return (
                    <button
                      key={st.value}
                      type="button"
                      onClick={() => toggleStatus(st.value)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-primary-container text-white border-primary-container'
                          : 'bg-surface-container-low text-text-primary border-border-subtle hover:border-primary-container'
                      }`}
                    >
                      {st.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

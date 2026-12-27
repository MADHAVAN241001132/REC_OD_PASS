import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Filter,
  GraduationCap,
  Layers,
  Lock,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { REC_DEPARTMENTS } from '@/lib/constants';
import { getISTParts } from '@/lib/utils';
import { compareOdByDatePriority, getOdPriorityMeta } from '@/utils/odPriority';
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
  priorityTier?: '' | 'today' | 'tomorrow' | 'upcoming' | 'overdue';
  sortBy?: 'priority' | 'newest' | 'oldest' | 'student_az' | 'date_asc' | 'date_desc';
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
  priorityTier: '',
  sortBy: 'newest',
};

const YEAR_SEMESTERS: Record<string, number[]> = {
  '1': [1, 2],
  '2': [3, 4],
  '3': [5, 6],
  '4': [7, 8],
};

export function getAllowedSemesters(yearOfStudy?: string, semesterType?: string): number[] {
  const base =
    yearOfStudy && YEAR_SEMESTERS[yearOfStudy]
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

const PENDING_STATUSES: OdStatus[] = [
  'pending_class_incharge',
  'pending_mentor',
  'pending_event_head',
  'pending_ahod',
  'pending_hod',
  'pending_department',
  'department_approved',
];

export interface SearchableOption {
  value: string;
  label: string;
  keywords?: string;
}

export function SearchableSelect({
  label,
  value,
  onChange,
  options,
  placeholder = 'Select...',
  icon: Icon,
  searchable = true,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  icon?: React.ComponentType<{ className?: string }>;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q) ||
        (o.keywords ?? '').toLowerCase().includes(q),
    );
  }, [options, query]);

  return (
    <div ref={wrapRef} className="relative">
      <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
        {Icon && <Icon className="h-3.5 w-3.5 text-[#681B91]" />}
        {label}
      </label>
      <button
        type="button"
        onClick={() => {
          setOpen((p) => !p);
          setQuery('');
        }}
        className={`flex h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-sm transition-all ${
          open
            ? 'border-[#681B91] bg-surface-white ring-2 ring-[#681B91]/20'
            : 'border-border-subtle bg-surface-container-low hover:border-[#681B91]/50 hover:bg-surface-white'
        }`}
      >
        <span className={`truncate ${selected && selected.value ? 'font-semibold text-text-primary' : 'text-text-muted'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-text-muted transition-transform duration-200 ${open ? 'rotate-180 text-[#681B91]' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 rounded-xl border border-[#E7B4FF] bg-surface-white shadow-[0_14px_34px_rgba(76,0,112,0.16)] overflow-hidden">
          {searchable && options.length > 5 && (
            <div className="border-b border-surface-container p-2 bg-[#FBF7FE]">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Search ${label.toLowerCase()}...`}
                  className="h-8 w-full rounded-lg border border-border-subtle bg-surface-white pl-8 pr-2.5 text-xs focus:border-[#681B91] focus:outline-none"
                />
              </div>
            </div>
          )}
          <div className="max-h-52 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-xs text-text-muted">No matching options</p>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value || '__all__'}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[#F3E8FA] font-bold text-[#681B91]'
                        : 'text-text-primary hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#B78103]" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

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
    if (filters.academicYear) {
      const ayRec = r as { academic_year_label?: string; academic_year_id?: string };
      const ayLabel = ayRec.academic_year_label ?? '';
      if (ayLabel && ayLabel !== filters.academicYear && ayRec.academic_year_id !== filters.academicYear) return false;
    }
    if (filters.semesterNumber) {
      const semNum = (r as { semester_number?: number }).semester_number;
      if (semNum !== undefined && String(semNum) !== filters.semesterNumber) return false;
    } else if (filters.semesterType) {
      const semNum = (r as { semester_number?: number }).semester_number;
      if (semNum !== undefined) {
        if (filters.semesterType === 'odd' && semNum % 2 === 0) return false;
        if (filters.semesterType === 'even' && semNum % 2 !== 0) return false;
      }
    }
    if (filters.clubName) {
      const club = ((r as { club_name?: string }).club_name ?? r.organizer ?? '').toLowerCase();
      if (!club.includes(filters.clubName.toLowerCase())) return false;
    }
    if (filters.eventCategory && !(r.event_category ?? '').toLowerCase().includes(filters.eventCategory.toLowerCase())) return false;
    if (filters.proofStatus && reviewedMap) {
      const isRev = Boolean(reviewedMap[r.id]);
      if (filters.proofStatus === 'reviewed' && !isRev) return false;
      if (filters.proofStatus === 'unreviewed' && isRev) return false;
    }
    if (filters.priorityTier) {
      const meta = getOdPriorityMeta(r.start_date, r.end_date);
      if (filters.priorityTier === 'today' && meta.tier !== 'today') return false;
      if (filters.priorityTier === 'tomorrow' && meta.tier !== 'tomorrow') return false;
      if (filters.priorityTier === 'upcoming' && meta.tier !== 'high' && meta.tier !== 'upcoming') return false;
      if (filters.priorityTier === 'overdue' && meta.tier !== 'overdue') return false;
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
    if (sort === 'priority') return compareOdByDatePriority(a, b);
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
  showOdFields = true,
  suggestions = [],
  placeholder = 'Search student, register no, event, purpose, pass ID...',
  extraContent,
}: {
  value: FilterState;
  onChange: (next: FilterState) => void;
  matchingCount: number;
  showDepartment?: boolean;
  lockedDepartmentName?: string | null;
  showStatus?: boolean;
  showAcademicFilters?: boolean;
  showProofStatus?: boolean;
  showOdFields?: boolean;
  suggestions?: string[];
  placeholder?: string;
  extraContent?: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState(value.search);
  const [draft, setDraft] = useState<FilterState>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== value.search) {
        onChange({ ...value, search: searchDraft });
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchDraft, value, onChange]);

  useEffect(() => {
    setSearchDraft(value.search);
    setDraft(value);
  }, [value]);

  const allowedSemesters = useMemo(
    () => getAllowedSemesters(draft.yearOfStudy, draft.semesterType),
    [draft.yearOfStudy, draft.semesterType],
  );

  useEffect(() => {
    if (draft.semesterNumber && !allowedSemesters.includes(Number(draft.semesterNumber))) {
      setDraft((prev) => ({ ...prev, semesterNumber: '' }));
    }
  }, [allowedSemesters, draft.semesterNumber]);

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

  const toggleDraftStatus = (st: OdStatus) => {
    setDraft((prev) => {
      const exists = prev.statuses.includes(st);
      return {
        ...prev,
        statuses: exists ? prev.statuses.filter((s) => s !== st) : [...prev.statuses, st],
      };
    });
  };

  const activeQuickTab = useMemo(() => {
    if (value.statuses.length === 0) return 'all';
    if (value.statuses.length === 1 && value.statuses[0] === 'hod_approved') return 'approved';
    if (value.statuses.length === 1 && value.statuses[0] === 'rejected') return 'rejected';
    if (value.statuses.length === 1 && value.statuses[0] === 'revoked') return 'revoked';
    if (value.statuses.every((s) => PENDING_STATUSES.includes(s))) return 'pending';
    return 'custom';
  }, [value.statuses]);

  const applyQuickTab = (tab: 'all' | 'pending' | 'approved' | 'rejected' | 'revoked') => {
    if (tab === 'all') onChange({ ...value, statuses: [] });
    else if (tab === 'pending') onChange({ ...value, statuses: PENDING_STATUSES });
    else if (tab === 'approved') onChange({ ...value, statuses: ['hod_approved'] });
    else if (tab === 'rejected') onChange({ ...value, statuses: ['rejected'] });
    else onChange({ ...value, statuses: ['revoked'] });
  };

  const applyDatePreset = (preset: 'today' | 'week' | 'month') => {
    const { dateStr: todayIST } = getISTParts();
    const base = new Date(`${todayIST}T00:00:00Z`);
    if (preset === 'today') {
      setDraft((prev) => ({ ...prev, fromDate: todayIST, toDate: todayIST }));
    } else if (preset === 'week') {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() - 7);
      setDraft((prev) => ({ ...prev, fromDate: d.toISOString().slice(0, 10), toDate: todayIST }));
    } else {
      const first = `${todayIST.slice(0, 7)}-01`;
      setDraft((prev) => ({ ...prev, fromDate: first, toDate: todayIST }));
    }
  };

  const handleApplyDraft = () => {
    onChange({ ...draft, search: searchDraft });
    setMobileSheetOpen(false);
  };

  const handleClearAll = () => {
    setSearchDraft('');
    setDraft(EMPTY_FILTERS);
    onChange(EMPTY_FILTERS);
    setMobileSheetOpen(false);
  };

  const deptOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: 'All Departments' },
      ...REC_DEPARTMENTS.map((d) => ({
        value: d.name,
        label: `${d.code} — ${d.name}`,
        keywords: `${d.code} ${d.name}`,
      })),
    ],
    [],
  );

  const filterBody = (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {showDepartment && !lockedDepartmentName && (
          <SearchableSelect
            label="Department"
            icon={Building2}
            value={draft.department}
            onChange={(department) => setDraft((prev) => ({ ...prev, department }))}
            options={deptOptions}
            placeholder="All Departments"
          />
        )}

        {showOdFields && (
          <>
            <SearchableSelect
              label="OD Type"
              icon={Layers}
              searchable={false}
              value={draft.odType}
              onChange={(odType) => setDraft((prev) => ({ ...prev, odType }))}
              options={[
                { value: '', label: 'All Types' },
                { value: 'individual', label: 'Individual OD' },
                { value: 'event', label: 'Event OD' },
              ]}
            />

            <SearchableSelect
              label="OD Mode"
              icon={Sparkles}
              searchable={false}
              value={draft.odCategory ?? ''}
              onChange={(odCategory) => setDraft((prev) => ({ ...prev, odCategory }))}
              options={[
                { value: '', label: 'Advance & Retrospective' },
                { value: 'advance', label: 'Advance OD' },
                { value: 'retrospective', label: 'Retrospective OD' },
              ]}
            />

            <SearchableSelect
              label="Sort Order"
              icon={ArrowUpDown}
              searchable={false}
              value={draft.sortBy ?? 'newest'}
              onChange={(sortBy) =>
                setDraft((prev) => ({ ...prev, sortBy: sortBy as FilterState['sortBy'] }))
              }
              options={[
                { value: 'priority', label: 'Priority — Default (Today → Tomorrow → Upcoming → Overdue)' },
                { value: 'date_asc', label: 'OD Date — Earliest' },
                { value: 'date_desc', label: 'OD Date — Latest' },
                { value: 'oldest', label: 'Application Date — Oldest' },
                { value: 'newest', label: 'Application Date — Newest' },
                { value: 'student_az', label: 'Student Name (A–Z)' },
              ]}
            />

            <SearchableSelect
              label="Schedule Urgency"
              icon={Calendar}
              searchable={false}
              value={draft.priorityTier ?? ''}
              onChange={(priorityTier) =>
                setDraft((prev) => ({ ...prev, priorityTier: priorityTier as FilterState['priorityTier'] }))
              }
              options={[
                { value: '', label: 'All Schedules' },
                { value: 'today', label: 'Today' },
                { value: 'tomorrow', label: 'Tomorrow' },
                { value: 'upcoming', label: 'Upcoming' },
                { value: 'overdue', label: 'Overdue' },
              ]}
            />
          </>
        )}

        {showAcademicFilters && (
          <>
            <SearchableSelect
              label="Year of Study"
              icon={GraduationCap}
              searchable={false}
              value={draft.yearOfStudy ?? ''}
              onChange={(yearOfStudy) => setDraft((prev) => ({ ...prev, yearOfStudy }))}
              options={[
                { value: '', label: 'All Years (1st–4th)' },
                { value: '1', label: '1st Year' },
                { value: '2', label: '2nd Year' },
                { value: '3', label: '3rd Year' },
                { value: '4', label: '4th Year' },
              ]}
            />

            <SearchableSelect
              label="Semester Type"
              icon={GraduationCap}
              searchable={false}
              value={draft.semesterType ?? ''}
              onChange={(semesterType) =>
                setDraft((prev) => ({
                  ...prev,
                  semesterType: semesterType as FilterState['semesterType'],
                }))
              }
              options={[
                { value: '', label: 'All Semesters' },
                { value: 'odd', label: 'Odd Semester (1, 3, 5, 7)' },
                { value: 'even', label: 'Even Semester (2, 4, 6, 8)' },
              ]}
            />

            <SearchableSelect
              label="Semester Number"
              icon={GraduationCap}
              searchable={false}
              value={draft.semesterNumber ?? ''}
              onChange={(semesterNumber) => setDraft((prev) => ({ ...prev, semesterNumber }))}
              options={[
                { value: '', label: `All (${allowedSemesters.join(', ')})` },
                ...allowedSemesters.map((s) => ({
                  value: String(s),
                  label: `Semester ${s}`,
                })),
              ]}
            />

            <div>
              <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
                <Layers className="h-3.5 w-3.5 text-[#681B91]" />
                Section
              </label>
              <Input
                placeholder="e.g. A, B, C"
                value={draft.section ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, section: e.target.value }))}
                className="h-11 rounded-xl"
              />
            </div>
          </>
        )}

        {showOdFields && (
          <>
            <div>
              <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#681B91]" />
                From Date
              </label>
              <Input
                type="date"
                value={draft.fromDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, fromDate: e.target.value }))}
                className="h-11 rounded-xl"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#681B91]" />
                To Date
              </label>
              <Input
                type="date"
                value={draft.toDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, toDate: e.target.value }))}
                className="h-11 rounded-xl"
              />
            </div>
          </>
        )}

        {showProofStatus && (
          <SearchableSelect
            label="Proof Review Status"
            icon={FileCheck2}
            searchable={false}
            value={draft.proofStatus ?? ''}
            onChange={(proofStatus) =>
              setDraft((prev) => ({ ...prev, proofStatus: proofStatus as FilterState['proofStatus'] }))
            }
            options={[
              { value: '', label: 'All Proof States' },
              { value: 'reviewed', label: 'Proof Reviewed' },
              { value: 'unreviewed', label: 'Proof Not Yet Reviewed' },
            ]}
          />
        )}
      </div>

      {showOdFields && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
            Quick Date Range:
          </span>
          {(
            [
              ['today', 'Today'],
              ['week', 'Last 7 Days'],
              ['month', 'This Month'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => applyDatePreset(k)}
              className="rounded-full border border-border-subtle bg-surface-container-low px-2.5 py-1 text-[11px] font-semibold text-primary hover:border-[#681B91] hover:bg-[#F3E8FA] transition-colors"
            >
              {lbl}
            </button>
          ))}
        </div>
      )}

      {showStatus && (
        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-text-muted mb-1.5">
            Application / Approval Status (Multi-Select)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {ALL_STATUSES.map((st) => {
              const active = draft.statuses.includes(st.value);
              return (
                <button
                  key={st.value}
                  type="button"
                  onClick={() => toggleDraftStatus(st.value)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition-all ${
                    active
                      ? 'bg-[#681B91] text-white border-[#681B91] shadow-sm'
                      : 'bg-surface-container-low text-text-primary border-border-subtle hover:border-[#681B91]/60'
                  }`}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {extraContent}
    </div>
  );

  return (
    <div className="rounded-2xl border border-[#E7B4FF]/70 bg-gradient-to-br from-surface-white via-surface-white to-[#FBF7FE] p-3.5 sm:p-4 shadow-[0_8px_28px_rgba(76,0,112,0.06)] space-y-3 transition-all">
      {/* Top Bar: Search + Read-only Dept + Matching Count + Filter Triggers */}
      <div className="flex flex-col md:flex-row gap-2.5 md:items-center">
        <div className="relative flex-1 group">
          <Search className="h-4 w-4 text-[#681B91]/70 absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors group-focus-within:text-[#681B91]" />
          <Input
            aria-label="Search records"
            list={suggestions.length > 0 ? 'passproof-search-suggestions' : undefined}
            placeholder={placeholder}
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            className="pl-10 pr-9 h-11 rounded-xl border-border-subtle bg-surface-white focus-visible:ring-[#681B91]/30 focus-visible:border-[#681B91]"
          />
          {searchDraft && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchDraft('');
                onChange({ ...value, search: '' });
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-text-muted hover:bg-surface-container hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {suggestions.length > 0 && (
            <datalist id="passproof-search-suggestions">
              {suggestions.slice(0, 25).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between md:justify-end gap-2">
          {lockedDepartmentName && (
            <Badge
              variant="muted"
              className="gap-1.5 border border-[#E7B4FF] bg-[#F3E8FA]/60 text-[#4C0070]"
              title="Department is locked to your assigned authority"
            >
              <Lock className="h-3 w-3 text-[#B78103]" />
              {lockedDepartmentName}
            </Badge>
          )}
          <Badge variant="lavender" className="gap-1.5 px-2.5 py-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#E9B949]" />
            {matchingCount} matching
          </Badge>

          {/* Desktop/Tablet Expand Toggle */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpanded((p) => !p)}
            className="hidden md:inline-flex rounded-xl border-[#E7B4FF] hover:bg-[#F3E8FA]"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#681B91]" />
            <span>Filters {chips.length > 0 ? `(${chips.length})` : ''}</span>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>

          {/* Mobile Bottom Sheet Trigger */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setMobileSheetOpen(true)}
            className="md:hidden rounded-xl border-[#E7B4FF] hover:bg-[#F3E8FA]"
          >
            <Filter className="h-4 w-4 text-[#681B91]" />
            <span>Filters {chips.length > 0 ? `(${chips.length})` : ''}</span>
          </Button>

          {chips.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClearAll}
              className="text-xs font-bold text-[#B71C1C] hover:bg-[#FFEBEE]"
            >
              <X className="h-3.5 w-3.5" />
              Clear All
            </Button>
          )}
        </div>
      </div>

      {/* Quick Status Tabs */}
      {showStatus && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {(
            [
              ['all', 'All'],
              ['pending', 'Pending'],
              ['approved', 'Approved'],
              ['rejected', 'Rejected'],
              ['revoked', 'Revoked'],
            ] as const
          ).map(([tabKey, label]) => {
            const active = activeQuickTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                onClick={() => applyQuickTab(tabKey)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-[#681B91] to-[#4C0070] text-white shadow-sm'
                    : 'bg-surface-container-low text-text-muted hover:bg-[#F3E8FA] hover:text-[#681B91]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Removable Active Filter Chips */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.clear}
              className="inline-flex items-center gap-1 rounded-full bg-[#F3E8FA] border border-[#E7B4FF] text-[#4C0070] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#681B91] hover:text-white transition-colors"
            >
              <span>{c.label}</span>
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {/* Desktop / Tablet Collapsible Panel */}
      {expanded && (
        <div className="hidden md:block pt-3 border-t border-surface-container space-y-4">
          {filterBody}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
            <Button type="button" variant="ghost" size="sm" onClick={handleClearAll}>
              Clear All
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleApplyDraft}
              className="bg-gradient-to-r from-[#681B91] to-[#4C0070] text-white hover:opacity-95"
            >
              Apply Filters
            </Button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Sheet */}
      {mobileSheetOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex flex-col justify-end bg-black/45 backdrop-blur-[2px]">
          <div
            className="max-h-[85vh] flex flex-col rounded-t-2xl border-t border-[#E7B4FF] bg-surface-white shadow-2xl"
            role="dialog"
            aria-label="Filter Options"
          >
            <div className="flex items-center justify-between border-b border-surface-container px-4 py-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#681B91]" />
                <span className="text-sm font-extrabold text-primary">Search &amp; Filters</span>
              </div>
              <button
                type="button"
                aria-label="Close filters"
                onClick={() => setMobileSheetOpen(false)}
                className="rounded-lg p-1.5 text-text-muted hover:bg-surface-container"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-4">{filterBody}</div>
            <div className="flex items-center gap-2 border-t border-surface-container bg-surface-white p-3">
              <Button type="button" variant="outline" className="flex-1" onClick={handleClearAll}>
                Clear All
              </Button>
              <Button
                type="button"
                className="flex-1 bg-gradient-to-r from-[#681B91] to-[#4C0070] text-white"
                onClick={handleApplyDraft}
              >
                Apply Filters
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

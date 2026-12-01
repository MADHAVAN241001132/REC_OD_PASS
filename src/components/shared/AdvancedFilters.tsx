import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Filter, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { REC_DEPARTMENTS } from '@/lib/constants';
import type { OdStatus } from '@/types/domain';

export interface FilterState {
  search: string;
  department: string;
  odType: string;
  statuses: OdStatus[];
  fromDate: string;
  toDate: string;
}

export const EMPTY_FILTERS: FilterState = {
  search: '',
  department: '',
  odType: '',
  statuses: [],
  fromDate: '',
  toDate: '',
};

const ALL_STATUSES: Array<{ value: OdStatus; label: string }> = [
  { value: 'pending_department', label: 'Pending Dept' },
  { value: 'department_approved', label: 'Dept Approved' },
  { value: 'hod_approved', label: 'HOD Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'revoked', label: 'Revoked' },
];

export function AdvancedFilters({
  value,
  onChange,
  matchingCount,
  showDepartment = true,
  showStatus = true,
}: {
  value: FilterState;
  onChange: (next: FilterState) => void;
  matchingCount: number;
  showDepartment?: boolean;
  showStatus?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [searchDraft, setSearchDraft] = useState(value.search);

  // 300ms debounce for text searches
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== value.search) {
        onChange({ ...value, search: searchDraft });
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft, value, onChange]);

  useEffect(() => {
    setSearchDraft(value.search);
  }, [value.search]);

  const activeCount =
    (value.search ? 1 : 0) +
    (value.department ? 1 : 0) +
    (value.odType ? 1 : 0) +
    value.statuses.length +
    (value.fromDate ? 1 : 0) +
    (value.toDate ? 1 : 0);

  const toggleStatus = (st: OdStatus) => {
    const exists = value.statuses.includes(st);
    const next = exists
      ? value.statuses.filter((s) => s !== st)
      : [...value.statuses, st];
    onChange({ ...value, statuses: next });
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-3.5 sm:p-4 shadow-rec-card space-y-3">
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            aria-label="Search records"
            placeholder="Search by student name, roll number, event or reason..."
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            className="pl-9 h-11"
          />
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-2">
          <Badge variant="lavender">{matchingCount} matching</Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpanded((p) => !p)}
          >
            <Filter className="h-4 w-4" />
            <span>Filters {activeCount > 0 ? `(${activeCount})` : ''}</span>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
          {activeCount > 0 && (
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

      {expanded && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-surface-container">
          {showDepartment && (
            <div className="space-y-1">
              <label className="text-xs font-semibold text-text-muted">Department</label>
              <select
                value={value.department}
                onChange={(e) => onChange({ ...value, department: e.target.value })}
                className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
              >
                <option value="">All Departments</option>
                {REC_DEPARTMENTS.map((d) => (
                  <option key={d.code} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-semibold text-text-muted">OD Type</label>
            <select
              value={value.odType}
              onChange={(e) => onChange({ ...value, odType: e.target.value })}
              className="h-11 w-full rounded-lg border border-[#E0E0E0] bg-surface-container-low px-3 text-sm"
            >
              <option value="">All Types</option>
              <option value="individual">Individual OD</option>
              <option value="event">Event OD</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-text-muted">From Date</label>
            <Input
              type="date"
              value={value.fromDate}
              onChange={(e) => onChange({ ...value, fromDate: e.target.value })}
              className="h-11"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-text-muted">To Date</label>
            <Input
              type="date"
              value={value.toDate}
              onChange={(e) => onChange({ ...value, toDate: e.target.value })}
              className="h-11"
            />
          </div>

          {showStatus && (
            <div className="sm:col-span-2 lg:col-span-4 space-y-1.5">
              <span className="text-xs font-semibold text-text-muted block">Approval Status</span>
              <div className="flex flex-wrap gap-2">
                {ALL_STATUSES.map((s) => {
                  const selected = value.statuses.includes(s.value);
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => toggleStatus(s.value)}
                      className={
                        selected
                          ? 'rounded-full bg-primary-container px-3 py-1.5 text-xs font-semibold text-white min-h-[36px]'
                          : 'rounded-full border border-border-subtle bg-surface-container-low px-3 py-1.5 text-xs font-semibold text-text-primary hover:bg-rec-lavender min-h-[36px]'
                      }
                    >
                      {s.label}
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

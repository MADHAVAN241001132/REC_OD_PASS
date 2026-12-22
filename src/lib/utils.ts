import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { INSTITUTION_TIMEZONE } from './constants';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const HONORIFIC_RE = /^(mr|mrs|ms|miss|dr|prof|sri|smt)\.?$/i;

export function getAvatarInitials(fullName: string | null | undefined): string {
  const cleaned = (fullName ?? '').trim();
  if (!cleaned) return 'U';
  const parts = cleaned
    .split(/\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !HONORIFIC_RE.test(p));
  if (parts.length === 0) {
    return cleaned.slice(0, 2).toUpperCase();
  }
  if (parts.length === 1) {
    return parts[0]!.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || 'U';
  }
  const first = parts[0]!.replace(/[^a-zA-Z0-9]/g, '').charAt(0);
  const second = parts[1]!.replace(/[^a-zA-Z0-9]/g, '').charAt(0);
  return `${first}${second}`.toUpperCase() || 'U';
}

export function formatTime12h(time24: string | null | undefined): string {
  if (!time24) return '';
  const parts = time24.split(':');
  const hRaw = Number(parts[0] ?? 0);
  const mRaw = (parts[1] ?? '00').slice(0, 2);
  if (Number.isNaN(hRaw)) return time24;
  const period = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${String(h12).padStart(2, '0')}:${mRaw} ${period}`;
}

export function formatDateReadable(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: INSTITUTION_TIMEZONE,
  }).format(d);
}

export function formatDateTimeIST(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: INSTITUTION_TIMEZONE,
  }).format(d);
}

export function getISTParts(now: Date = new Date()): {
  dateStr: string;
  timeStr: string;
  dayOfWeek: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: INSTITUTION_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const timeStr = `${hour}:${parts.minute}:${parts.second}`;
  const d = new Date(`${dateStr}T12:00:00+05:30`);
  const jsDay = d.getDay(); // 0=Sun..6=Sat
  const dayOfWeek = jsDay === 0 ? 7 : jsDay;
  return { dateStr, timeStr, dayOfWeek };
}

export function normalizeTimeToHHMM(t: string): string {
  const [h = '00', m = '00'] = t.split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
}

export function toMinutes(timeStr: string): number {
  const [h = '0', m = '0'] = timeStr.split(':');
  return Number(h) * 60 + Number(m);
}

export function extractErrorMessage(err: unknown, fallback = 'An unexpected error occurred. Please try again.'): string {
  if (!err) return fallback;
  console.error('[PassProof Error]', err);

  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err);

  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';

  const lower = raw.toLowerCase();

  if (lower.includes('academic_year_id') && (lower.includes('not-null') || code === '23502')) {
    return 'Select an academic year before creating the mentor group.';
  }
  if (code === '23502' || lower.includes('violates not-null constraint')) {
    return 'A required field is missing. Please complete all mandatory fields before saving.';
  }
  if (code === '23503' || lower.includes('violates foreign key constraint')) {
    return 'The selected related record (academic year, department, class, or user) is invalid or no longer exists.';
  }
  if (code === '23505' || lower.includes('duplicate key value')) {
    return 'A duplicate record already exists. Please review your selection.';
  }
  if (code === '42501' || lower.includes('row-level security') || lower.includes('permission denied')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network')) {
    return 'Network connection error. Please check your internet connection and try again.';
  }

  // Avoid exposing raw SQL / Postgres relation internals to users
  if (lower.includes('relation "') || lower.includes('column "') || lower.includes('syntax error')) {
    return fallback;
  }

  return raw || fallback;
}

export function mapLegacyRole(role: string): string {
  if (role === 'dept_head' || role === 'department_head') return 'ahod';
  if (role === 'class_admin') return 'class_incharge';
  return role;
}

export function formatTimeSlot(startTime?: string | null, endTime?: string | null): string {
  if (!startTime || !endTime) return 'Time Not Configured';
  return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
}

export function compareRollNumbers(a?: string | null, b?: string | null): number {
  const sa = (a ?? '').trim();
  const sb = (b ?? '').trim();
  if (!sa && !sb) return 0;
  if (!sa) return 1;
  if (!sb) return -1;
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

export function compareStudentAttendanceOrder<
  T extends {
    department_name?: string | null;
    year_of_study?: number | null;
    semester_number?: number | null;
    section?: string | null;
    roll_no?: string | null;
    register_no?: string | null;
  },
>(a: T, b: T): number {
  const deptCmp = (a.department_name ?? '').localeCompare(b.department_name ?? '');
  if (deptCmp !== 0) return deptCmp;
  const yrCmp = (a.year_of_study ?? 0) - (b.year_of_study ?? 0);
  if (yrCmp !== 0) return yrCmp;
  const semCmp = (a.semester_number ?? 0) - (b.semester_number ?? 0);
  if (semCmp !== 0) return semCmp;
  const secCmp = (a.section ?? '').localeCompare(b.section ?? '');
  if (secCmp !== 0) return secCmp;
  return compareRollNumbers(a.roll_no || a.register_no, b.roll_no || b.register_no);
}

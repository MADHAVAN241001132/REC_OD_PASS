import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { INSTITUTION_TIMEZONE } from './constants';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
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

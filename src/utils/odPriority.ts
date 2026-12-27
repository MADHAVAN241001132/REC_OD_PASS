import { getISTParts } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';

export type OdUrgencyTier = 'today' | 'tomorrow' | 'high' | 'upcoming' | 'overdue';

export interface OdPriorityMeta {
  tier: OdUrgencyTier;
  rank: number;
  label: string;
  remainingText: string;
  badgeClass: string;
  cardBorderClass: string;
}

function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysYmd(targetYmd: string, baseYmd: string): number {
  const [ty, tm, td] = targetYmd.split('-').map(Number);
  const [by, bm, bd] = baseYmd.split('-').map(Number);
  const tMs = Date.UTC(ty!, tm! - 1, td!);
  const bMs = Date.UTC(by!, bm! - 1, bd!);
  return Math.round((tMs - bMs) / 86_400_000);
}

export function getOdPriorityMeta(
  startDate: string,
  endDate?: string | null,
  todayOverride?: string,
): OdPriorityMeta {
  const today = todayOverride || getISTParts().dateStr;
  const tomorrow = addDaysToYmd(today, 1);
  const effEnd = endDate && endDate >= startDate ? endDate : startDate;

  if (startDate <= today && effEnd >= today) {
    return {
      tier: 'today',
      rank: 1,
      label: 'Critical – OD Today',
      remainingText: 'Starts Today',
      badgeClass: 'bg-red-100 text-red-800 border-red-300',
      cardBorderClass: 'border-l-4 border-l-red-600 border-red-200',
    };
  }

  if (startDate === tomorrow) {
    return {
      tier: 'tomorrow',
      rank: 2,
      label: 'Urgent – OD Tomorrow',
      remainingText: '1 day left (Tomorrow)',
      badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
      cardBorderClass: 'border-l-4 border-l-amber-500 border-amber-200',
    };
  }

  if (effEnd < today) {
    const overdueDays = Math.abs(diffDaysYmd(effEnd, today));
    return {
      tier: 'overdue',
      rank: 4,
      label: 'Overdue',
      remainingText: `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}`,
      badgeClass: 'bg-rose-950/10 text-rose-900 border-rose-300',
      cardBorderClass: 'border-l-4 border-l-rose-900 border-rose-200 bg-rose-50/30',
    };
  }

  const daysAway = diffDaysYmd(startDate, today);
  if (daysAway <= 3) {
    return {
      tier: 'high',
      rank: 3,
      label: 'High Priority',
      remainingText: `${daysAway} days left`,
      badgeClass: 'bg-[#FFF8E1] text-[#8A6100] border-[#E9B949]',
      cardBorderClass: 'border-l-4 border-l-[#E9B949]',
    };
  }

  return {
    tier: 'upcoming',
    rank: 3,
    label: 'Upcoming',
    remainingText: `${daysAway} days left`,
    badgeClass: 'bg-[#F3E8FA] text-[#681B91] border-[#D8B4FE]',
    cardBorderClass: '',
  };
}

export function compareOdByDatePriority(a: OdApplication, b: OdApplication): number {
  const today = getISTParts().dateStr;
  const pa = getOdPriorityMeta(a.start_date, a.end_date, today);
  const pb = getOdPriorityMeta(b.start_date, b.end_date, today);

  if (pa.rank !== pb.rank) return pa.rank - pb.rank;
  if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date);
  if ((a.start_time || '') !== (b.start_time || '')) {
    return (a.start_time || '').localeCompare(b.start_time || '');
  }
  return (a.created_at || '').localeCompare(b.created_at || '');
}

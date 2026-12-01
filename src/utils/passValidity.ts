import type { PassValidityState } from '@/types/domain';
import { getISTParts, toMinutes } from '@/lib/utils';

export interface PassValidityInput {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  startTime: string; // HH:MM or HH:MM:SS
  endTime: string;   // HH:MM or HH:MM:SS
  isRevoked: boolean;
}

/**
 * Authoritative client-side mirror of PostgreSQL `compute_pass_validity`.
 * Always evaluated in Asia/Kolkata institutional timezone.
 */
export function computePassValidity(
  input: PassValidityInput,
  now: Date = new Date(),
): PassValidityState {
  if (input.isRevoked) {
    return 'revoked';
  }

  const { dateStr: today, timeStr: currentTime } = getISTParts(now);

  if (today < input.startDate) {
    return 'upcoming';
  }
  if (today > input.endDate) {
    return 'expired';
  }

  const nowMin = toMinutes(currentTime);
  const startMin = toMinutes(input.startTime);
  const endMin = toMinutes(input.endTime);

  if (nowMin >= startMin && nowMin <= endMin) {
    return 'active_today_in_window';
  }
  return 'active_today_outside_window';
}

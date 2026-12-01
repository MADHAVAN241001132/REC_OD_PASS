import { describe, expect, it } from 'vitest';
import { computePassValidity } from '@/utils/passValidity';

describe('Dynamic Pass Validity (Asia/Kolkata)', () => {
  const basePass = {
    startDate: '2026-12-01',
    endDate: '2026-12-02',
    startTime: '09:00',
    endTime: '17:00',
    isRevoked: false,
  };

  it('returns revoked regardless of dates when isRevoked is true', () => {
    expect(
      computePassValidity({ ...basePass, isRevoked: true }, new Date('2026-12-01T10:00:00+05:30')),
    ).toBe('revoked');
  });

  it('returns upcoming before startDate', () => {
    expect(
      computePassValidity(basePass, new Date('2026-11-30T10:00:00+05:30')),
    ).toBe('upcoming');
  });

  it('returns active_today_in_window when inside today date and daily window', () => {
    expect(
      computePassValidity(basePass, new Date('2026-12-01T11:30:00+05:30')),
    ).toBe('active_today_in_window');
  });

  it('returns active_today_outside_window when on an active date but outside daily time window', () => {
    expect(
      computePassValidity(basePass, new Date('2026-12-01T07:30:00+05:30')),
    ).toBe('active_today_outside_window');
    expect(
      computePassValidity(basePass, new Date('2026-12-01T18:30:00+05:30')),
    ).toBe('active_today_outside_window');
  });

  it('returns expired after endDate', () => {
    expect(
      computePassValidity(basePass, new Date('2026-12-03T09:30:00+05:30')),
    ).toBe('expired');
  });
});

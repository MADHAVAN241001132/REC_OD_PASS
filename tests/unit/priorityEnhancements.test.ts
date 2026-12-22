import { describe, expect, it } from 'vitest';
import { compareStudentAttendanceOrder, getAvatarInitials } from '@/lib/utils';

describe('Priority Enhancements Regression Tests', () => {
  it('generates accurate avatar initials by stripping honorifics', () => {
    expect(getAvatarInitials('Mrs. D. Priyanka')).toBe('DP');
    expect(getAvatarInitials('Dr. M. Babu')).toBe('MB');
    expect(getAvatarInitials('Dr. P. Neelaveni')).toBe('PN');
    expect(getAvatarInitials('Mr. R. Vinoth Kumar')).toBe('RV');
    expect(getAvatarInitials('Abilash G')).toBe('AG');
    expect(getAvatarInitials('Madhavan')).toBe('MA');
  });

  it('sorts students in natural attendance order by roll number', () => {
    const input = [
      { roll_no: '241001010', full_name: 'Student 10' },
      { roll_no: '241001002', full_name: 'Student 2' },
      { roll_no: '241001001', full_name: 'Student 1' },
      { roll_no: '241001020', full_name: 'Student 20' },
    ];
    const sorted = [...input].sort(compareStudentAttendanceOrder);
    expect(sorted.map((s) => s.roll_no)).toEqual([
      '241001001',
      '241001002',
      '241001010',
      '241001020',
    ]);
  });
});

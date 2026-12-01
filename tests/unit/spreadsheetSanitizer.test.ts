import { describe, expect, it } from 'vitest';
import { sanitizeSpreadsheetCell } from '@/utils/spreadsheet';
import { transformLegacyExport } from '../../scripts/migration/migrate-legacy-mongo.mjs';

describe('Spreadsheet Security & Legacy Migration', () => {
  it('neutralizes CSV/Excel formula injection payloads', () => {
    expect(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe('\'=CMD|"/C calc"!A0');
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('-10')).toBe("'-10");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('Normal Text')).toBe('Normal Text');
  });

  it('maps legacy MongoDB roles, statuses, and preserves existing Pass IDs', () => {
    const res = transformLegacyExport({
      users: [{ _id: 'u1', name: 'Prof X', email: 'x@rec.edu', role: 'dept_head' }],
      students: [{ _id: 's1', roll_no: '210701', name: 'Student 1' }],
      od_records: [
        {
          _id: 'r1',
          student_id: 's1',
          od_date: '2026-11-30T00:00:00Z',
          start_time: '09:00',
          end_time: '15:00',
          status: 'dept_approved',
        },
      ],
      od_passes: [
        { _id: 'p1', pass_id: 'OD-2026-CS-0045', od_record_id: 'r1', is_valid: true, hod_name: 'Dr. M' },
      ],
    });

    expect(res.transformedUsers[0]?.role).toBe('department_head');
    expect(res.transformedUsers[0]?.must_change_password).toBe(true);
    expect(res.transformedRecords[0]?.status).toBe('department_approved');
    expect(res.transformedPasses[0]?.pass_id).toBe('OD-2026-CS-0045');
  });
});

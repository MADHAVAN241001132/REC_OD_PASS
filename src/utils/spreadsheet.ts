import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import type { ImportDatasetType } from '@/types/domain';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralize spreadsheet formula injection payloads on export (OWASP recommendation).
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

export const IMPORT_TEMPLATE_COLUMNS: Record<ImportDatasetType, string[]> = {
  faculty: ['staff_id', 'full_name', 'email', 'department_code', 'designation'],
  students: ['roll_no', 'full_name', 'department_code', 'academic_year', 'year_of_study', 'section', 'email', 'dob_ddmmyyyy'],
  subjects: ['subject_code', 'subject_name', 'department_code', 'academic_year', 'semester_number', 'year_of_study', 'subject_type'],
  faculty_subject_mapping: ['staff_id', 'subject_code', 'department_code', 'academic_year', 'semester_number', 'year_of_study', 'section', 'student_group'],
  student_subject_mapping: ['roll_no', 'subject_code', 'academic_year', 'semester_number', 'student_group'],
  class_timetable: ['department_code', 'academic_year', 'semester_number', 'year_of_study', 'section', 'day_of_week', 'period_number', 'start_time', 'end_time', 'subject_code', 'staff_id', 'student_group', 'room_code'],
  bulk_users: ['full_name', 'role', 'email', 'staff_id', 'roll_no', 'department_code', 'academic_year', 'year_of_study', 'section'],
};

export async function downloadImportTemplateXlsx(dataset: ImportDatasetType): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Template');
  ws.addRow(IMPORT_TEMPLATE_COLUMNS[dataset]);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };

  const buf = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `passproof_template_${dataset}.xlsx`,
  );
}



export interface PeriodOdExportMeta {
  department: string;
  year: string;
  semester: string;
  section: string;
  subjectName: string;
  subjectCode: string;
  facultyName: string;
  dateLabel: string;
  periodNumber: number;
  timeSlot: string;
  generatedAt: string;
}

export interface PeriodOdExportRow {
  sno: number;
  studentName: string;
  rollNo: string;
  eventOrReason: string;
  odTiming: string;
  passId: string;
  status: string;
}

export async function exportPeriodWiseOdExcel(
  meta: PeriodOdExportMeta,
  students: PeriodOdExportRow[],
  filename: string,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Period Approved OD');

  const titleRow = ws.addRow(['Rajalakshmi Engineering College — Period-Wise Approved OD Report']);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  titleRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
  ws.mergeCells('A1:G1');

  const metaRows: string[][] = [
    ['Department', meta.department, 'Year / Section', `${meta.year} / ${meta.section}`],
    ['Semester', meta.semester, 'Subject', `${meta.subjectName} (${meta.subjectCode})`],
    ['Faculty', meta.facultyName, 'Date & Period', `${meta.dateLabel} — Period ${meta.periodNumber} (${meta.timeSlot})`],
    ['Total Approved OD', String(students.length), 'Generated At', meta.generatedAt],
  ];
  for (const mr of metaRows) {
    const r = ws.addRow(mr);
    r.getCell(1).font = { bold: true };
    r.getCell(3).font = { bold: true };
  }
  ws.addRow([]);

  const headers = [
    'S.No.',
    'Student Name',
    'Roll Number',
    'Event/Reason',
    'OD Timing',
    'OD Pass ID',
    'Status',
  ];
  const headerRow = ws.addRow(headers);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };

  for (const st of students) {
    ws.addRow([
      st.sno,
      sanitizeSpreadsheetCell(st.studentName),
      sanitizeSpreadsheetCell(st.rollNo),
      sanitizeSpreadsheetCell(st.eventOrReason),
      sanitizeSpreadsheetCell(st.odTiming),
      sanitizeSpreadsheetCell(st.passId),
      sanitizeSpreadsheetCell(st.status),
    ]);
  }

  ws.columns = [
    { width: 8 },
    { width: 24 },
    { width: 16 },
    { width: 32 },
    { width: 22 },
    { width: 20 },
    { width: 16 },
  ];

  const buf = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`,
  );
}

export async function exportRecordsToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  if (rows.length > 0) {
    const headers = Object.keys(rows[0] ?? {});
    ws.addRow(headers);
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };

    for (const row of rows) {
      ws.addRow(headers.map((h) => sanitizeSpreadsheetCell(row[h])));
    }
  }
  const buf = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`,
  );
}

export function exportRecordsToCsv(
  filename: string,
  rows: Array<Record<string, unknown>>,
): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0] ?? {});
  const escapeCsv = (val: unknown) => {
    const safe = sanitizeSpreadsheetCell(val).replace(/"/g, '""');
    return `"${safe}"`;
  };
  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
  ];
  triggerBlobDownload(
    new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }),
    filename.endsWith('.csv') ? filename : `${filename}.csv`,
  );
}

export async function parseUploadedSpreadsheet(
  file: File,
): Promise<{ headers: string[]; rows: Array<Record<string, string>> }> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'csv') {
    const text = await file.text();
    return parseCsvText(text);
  }
  if (ext === 'xlsx' || ext === 'xls') {
    const buf = await file.arrayBuffer();
    const workbook = XLSX.read(buf, { type: 'array', raw: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return { headers: [], rows: [] };
    const sheet = workbook.Sheets[firstSheetName];
    if (!sheet) return { headers: [], rows: [] };

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (matrix.length === 0) return { headers: [], rows: [] };

    const headers = (matrix[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
    const rows: Array<Record<string, string>> = [];
    for (let i = 1; i < matrix.length; i++) {
      const values = (matrix[i] ?? []).map((v) => String(v ?? '').trim());
      if (values.some((v) => v.length > 0)) {
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          if (h) obj[h] = values[idx] ?? '';
        });
        rows.push(obj);
      }
    }
    return { headers: headers.filter(Boolean), rows };
  }
  throw new Error('Unsupported spreadsheet format. Upload XLSX, XLS, or CSV.');
}

function parseCsvText(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const splitLine = (line: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = splitLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i] ?? '');
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

import ExcelJS from 'exceljs';
import { exportUnifiedReportPdf } from '@/utils/exportEngine';
import { sanitizeSpreadsheetCell } from '@/utils/spreadsheet';
import { formatDateReadable, formatDateTimeIST, formatTime12h } from '@/lib/utils';

export interface EventRosterExportRow {
  sno: number;
  rollNo: string;
  registerNo: string;
  studentName: string;
  year: string;
  semester: string;
  classSection: string;
  registrationMethod: string;
  registrationStatus: string;
  registeredAt: string;
  odStatus: string;
  approvalInfo: string;
}

export async function exportEventRosterPdf(params: {
  event: {
    event_name: string;
    event_type: string;
    venue: string;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
  };
  eventHeadName: string;
  appliedFilters: string;
  rows: EventRosterExportRow[];
}): Promise<void> {
  if (params.rows.length === 0) return;
  await exportUnifiedReportPdf({
    reportTitle: `Event Participant Report — ${params.event.event_name}`,
    filename: `event_roster_${params.event.event_name.replace(/\s+/g, '_')}`,
    context: {
      role: 'event_head',
      generatedBy: params.eventHeadName,
      department: 'Information Technology',
      eventName: params.event.event_name,
      eventDate: `${formatDateReadable(params.event.start_date)}${
        params.event.end_date !== params.event.start_date
          ? ` – ${formatDateReadable(params.event.end_date)}`
          : ''
      } (${formatTime12h(params.event.start_time)} – ${formatTime12h(params.event.end_time)})`,
      reportingPeriod: params.event.venue,
      appliedFilters: params.appliedFilters,
      totalRecords: params.rows.length,
    },
    columns: [
      { key: 'sno', header: 'S.No.' },
      { key: 'rollNo', header: 'Roll No', isTextId: true },
      { key: 'registerNo', header: 'Register No', isTextId: true },
      { key: 'studentName', header: 'Student Name' },
      { key: 'year', header: 'Year' },
      { key: 'classSection', header: 'Class / Sec' },
      { key: 'registrationMethod', header: 'Registration' },
      { key: 'odStatus', header: 'OD Status' },
    ],
    rows: params.rows as unknown as Array<Record<string, unknown>>,
  });
}

export async function exportEventRosterExcel(params: {
  event: {
    event_name: string;
    event_type: string;
    venue: string;
    start_date: string;
    end_date: string;
    start_time: string;
    end_time: string;
  };
  eventHeadName: string;
  appliedFilters: string;
  rows: EventRosterExportRow[];
  approvalHistoryRows: Array<{
    rollNo: string;
    studentName: string;
    attempt: string;
    action: string;
    actor: string;
    role: string;
    timestamp: string;
    remarks: string;
  }>;
}): Promise<void> {
  const wb = new ExcelJS.Workbook();

  // Sheet 1: Event Summary
  const s1 = wb.addWorksheet('Event Summary');
  const summaryPairs: Array<[string, string | number]> = [
    ['Institution', 'Rajalakshmi Engineering College'],
    ['Department', 'Department of Information Technology'],
    ['Event Name', params.event.event_name],
    ['Category', params.event.event_type],
    ['Venue', params.event.venue],
    [
      'Schedule',
      `${formatDateReadable(params.event.start_date)}${
        params.event.end_date !== params.event.start_date
          ? ` – ${formatDateReadable(params.event.end_date)}`
          : ''
      } • ${formatTime12h(params.event.start_time)} – ${formatTime12h(params.event.end_time)}`,
    ],
    ['Event Head', params.eventHeadName],
    ['Unique Exported Participants', params.rows.length],
    ['Applied Filters', params.appliedFilters],
    ['Generated At (IST)', formatDateTimeIST(new Date().toISOString())],
  ];
  summaryPairs.forEach(([k, v]) => s1.addRow([k, sanitizeSpreadsheetCell(v)]));
  s1.getColumn(1).width = 30;
  s1.getColumn(2).width = 50;

  // Sheet 2: Participant Records
  const s2 = wb.addWorksheet('Participant Records');
  const pHeaders = [
    'S.No.',
    'Roll Number',
    'Register Number',
    'Student Name',
    'Year',
    'Semester',
    'Class & Section',
    'Registration Method',
    'Registration Status',
    'Registered At',
    'Current OD Status',
    'Approval Info',
  ];
  s2.addRow(pHeaders);
  const h2 = s2.getRow(1);
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
  s2.views = [{ state: 'frozen', ySplit: 1 }];
  s2.autoFilter = { from: 'A1', to: 'L1' };

  for (const r of params.rows) {
    const row = s2.addRow([
      r.sno,
      r.rollNo,
      r.registerNo,
      sanitizeSpreadsheetCell(r.studentName),
      r.year,
      r.semester,
      r.classSection,
      r.registrationMethod,
      r.registrationStatus,
      r.registeredAt,
      r.odStatus,
      sanitizeSpreadsheetCell(r.approvalInfo),
    ]);
    row.getCell(2).numFmt = '@';
    row.getCell(3).numFmt = '@';
  }
  s2.columns = [8, 16, 18, 28, 10, 12, 18, 20, 16, 22, 18, 28].map((w) => ({ width: w }));

  // Sheet 3: Approval History
  const s3 = wb.addWorksheet('Approval History');
  const hHeaders = [
    'Register / Roll No',
    'Student Name',
    'Submission Attempt',
    'Action',
    'Authority Name',
    'Acting Role',
    'Timestamp (IST)',
    'Remarks / Reason',
  ];
  s3.addRow(hHeaders);
  const h3 = s3.getRow(1);
  h3.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
  s3.views = [{ state: 'frozen', ySplit: 1 }];

  for (const h of params.approvalHistoryRows) {
    const row = s3.addRow([
      h.rollNo,
      sanitizeSpreadsheetCell(h.studentName),
      h.attempt,
      h.action,
      sanitizeSpreadsheetCell(h.actor),
      h.role,
      h.timestamp,
      sanitizeSpreadsheetCell(h.remarks),
    ]);
    row.getCell(1).numFmt = '@';
  }
  s3.columns = [18, 28, 18, 24, 26, 16, 22, 36].map((w) => ({ width: w }));

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `event_roster_${params.event.event_name.replace(/\s+/g, '_')}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

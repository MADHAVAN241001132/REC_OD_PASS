import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { sanitizeSpreadsheetCell } from '@/utils/spreadsheet';
import type { AppRole } from '@/types/domain';

export interface RoleReportHeaderContext {
  role: AppRole;
  generatedBy: string;
  staffOrRollId?: string;
  department?: string;
  academicYear?: string;
  year?: string;
  semester?: string;
  section?: string;
  className?: string;
  studentStrength?: number;
  mentorGroup?: string;
  menteeCount?: number;
  subjectName?: string;
  subjectCode?: string;
  teachingGroup?: string;
  eventName?: string;
  eventId?: string;
  eventDate?: string;
  reportingPeriod: string;
  appliedFilters: string;
  totalRecords: number;
  generatedAt?: string;
  summaryMetrics?: Array<{ label: string; value: string | number }>;
}

export interface UnifiedExportColumn {
  key: string;
  header: string;
  isTextId?: boolean;
  width?: number;
}

export interface UnifiedExportOptions {
  reportTitle: string;
  sheetName?: string;
  filename: string;
  context: RoleReportHeaderContext;
  columns: UnifiedExportColumn[];
  rows: Array<Record<string, unknown>>;
  orientation?: 'portrait' | 'landscape';
  paperSize?: 'a4' | 'a3';
  skipStudio?: boolean;
}

type PdfStudioListener = (opts: UnifiedExportOptions) => void;
let pdfStudioListener: PdfStudioListener | null = null;

export function registerPdfStudioListener(listener: PdfStudioListener | null): () => void {
  pdfStudioListener = listener;
  return () => {
    if (pdfStudioListener === listener) {
      pdfStudioListener = null;
    }
  };
}

const REC_LOGO_ASPECT = 198 / 82;

async function loadOfficialLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/branding/rec-logo.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function buildRoleMetaPairs(ctx: RoleReportHeaderContext): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  if (ctx.role === 'student') {
    pairs.push(['Student Name', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Register / Roll No', ctx.staffOrRollId]);
    if (ctx.department) pairs.push(['Department', ctx.department]);
    if (ctx.year || ctx.semester || ctx.section) {
      pairs.push([
        'Year / Sem / Sec',
        [ctx.year, ctx.semester, ctx.section].filter(Boolean).join(' • '),
      ]);
    }
  } else if (ctx.role === 'faculty') {
    pairs.push(['Faculty Name', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Staff ID', ctx.staffOrRollId]);
    if (ctx.department) pairs.push(['Department', ctx.department]);
    if (ctx.subjectName || ctx.subjectCode) {
      pairs.push([
        'Subject',
        [ctx.subjectCode, ctx.subjectName].filter(Boolean).join(' — '),
      ]);
    }
    if (ctx.teachingGroup || ctx.className || ctx.section) {
      pairs.push([
        'Group / Class / Sec',
        [ctx.teachingGroup, ctx.className, ctx.section].filter(Boolean).join(' • '),
      ]);
    }
  } else if (ctx.role === 'class_incharge') {
    pairs.push(['Class Incharge', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Staff ID', ctx.staffOrRollId]);
    if (ctx.department) pairs.push(['Department', ctx.department]);
    if (ctx.className) pairs.push(['Assigned Class', ctx.className]);
    if (ctx.year || ctx.semester || ctx.section) {
      pairs.push([
        'Year / Sem / Sec',
        [ctx.year, ctx.semester, ctx.section].filter(Boolean).join(' • '),
      ]);
    }
    if (typeof ctx.studentStrength === 'number') {
      pairs.push(['Class Strength', String(ctx.studentStrength)]);
    }
  } else if (ctx.role === 'mentor') {
    pairs.push(['Mentor Name', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Staff ID', ctx.staffOrRollId]);
    if (ctx.department) pairs.push(['Department', ctx.department]);
    if (ctx.mentorGroup) pairs.push(['Mentor Group', ctx.mentorGroup]);
    if (typeof ctx.menteeCount === 'number') {
      pairs.push(['Assigned Mentees', String(ctx.menteeCount)]);
    }
  } else if (ctx.role === 'event_head') {
    pairs.push(['Event Head', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Staff ID', ctx.staffOrRollId]);
    if (ctx.eventName) pairs.push(['Event Name', ctx.eventName]);
    if (ctx.eventId) pairs.push(['Event ID', ctx.eventId]);
    if (ctx.eventDate) pairs.push(['Event Date', ctx.eventDate]);
  } else if (ctx.role === 'ahod' || ctx.role === 'hod') {
    pairs.push([ctx.role === 'hod' ? 'HOD Name' : 'AHOD Name', ctx.generatedBy]);
    if (ctx.staffOrRollId) pairs.push(['Staff ID', ctx.staffOrRollId]);
    if (ctx.department) pairs.push(['Department', ctx.department]);
    if (ctx.className || ctx.year || ctx.semester) {
      pairs.push([
        'Academic Scope',
        [ctx.className, ctx.year, ctx.semester].filter(Boolean).join(' • '),
      ]);
    }
  } else {
    pairs.push(['Administrator', ctx.generatedBy]);
    pairs.push(['Scope', ctx.department || 'Institution-Wide']);
  }

  pairs.push(['Academic Year', ctx.academicYear || '2026–2027']);
  pairs.push(['Reporting Period', ctx.reportingPeriod]);
  pairs.push(['Applied Filters', ctx.appliedFilters || 'None']);
  pairs.push(['Total Records', String(ctx.totalRecords)]);
  pairs.push([
    'Generated At',
    ctx.generatedAt ||
      `${new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })} IST`,
  ]);
  return pairs;
}

function estimateColumnWidthMm(
  col: UnifiedExportColumn,
  rows: Array<Record<string, unknown>>,
): number {
  if (col.width && col.width >= 18) return col.width;
  const headerLen = col.header.length;
  let maxCellLen = 0;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const val = rows[i]![col.key];
    const str = val === null || val === undefined ? '' : String(val);
    if (str.length > maxCellLen) maxCellLen = str.length;
  }
  const keyLower = `${col.key} ${col.header}`.toLowerCase();
  const isTiny = /^(s\.?no|sec|section|year|sem)$/.test(col.key.toLowerCase()) || keyLower.includes('s.no');
  if (isTiny) return 18;
  const targetChars = Math.min(36, Math.max(headerLen, Math.min(maxCellLen, 26)));
  return Math.max(22, Math.min(50, Math.round(targetChars * 1.8 + 6)));
}

function isAnchorColumn(col: UnifiedExportColumn): boolean {
  const k = `${col.key} ${col.header}`.toLowerCase();
  return (
    k.includes('student') ||
    k.includes('name') ||
    k.includes('register') ||
    k.includes('roll') ||
    k.includes('pass')
  );
}

function splitColumnsIntoReadableGroups(
  columns: UnifiedExportColumn[],
  widths: Map<string, number>,
  usableWidth: number,
): UnifiedExportColumn[][] {
  const totalWidth = columns.reduce((s, c) => s + (widths.get(c.key) ?? 26), 0);
  if (totalWidth <= usableWidth) return [columns];

  // Keep up to 2 identifier columns repeated on continuation tables
  const anchors = columns.filter(isAnchorColumn).slice(0, 2);
  const anchorIds = new Set(anchors.map((a) => a.key));
  const anchorWidth = anchors.reduce((s, c) => s + (widths.get(c.key) ?? 26), 0);
  const rest = columns.filter((c) => !anchorIds.has(c.key));

  // If anchors alone exceed 60% of usable width, cap to 1 anchor
  const effAnchors = anchorWidth > usableWidth * 0.6 ? anchors.slice(0, 1) : anchors;
  const effAnchorIds = new Set(effAnchors.map((a) => a.key));
  const effAnchorWidth = effAnchors.reduce((s, c) => s + (widths.get(c.key) ?? 26), 0);
  const effRest = anchorWidth > usableWidth * 0.6 ? columns.filter((c) => !effAnchorIds.has(c.key)) : rest;

  const groups: UnifiedExportColumn[][] = [];
  let current: UnifiedExportColumn[] = [...effAnchors];
  let currentWidth = effAnchorWidth;

  for (const col of effRest) {
    const cw = widths.get(col.key) ?? 26;
    if (current.length > effAnchors.length && currentWidth + cw > usableWidth) {
      groups.push(current);
      current = [...effAnchors, col];
      currentWidth = effAnchorWidth + cw;
    } else {
      current.push(col);
      currentWidth += cw;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

export async function buildUnifiedReportPdfBlob(
  opts: UnifiedExportOptions,
): Promise<{ blob: Blob; bytes: Uint8Array; filename: string }> {
  const orientation = opts.orientation ?? 'portrait';
  const paperSize = opts.paperSize ?? 'a4';
  const doc = new jsPDF({ orientation, unit: 'mm', format: paperSize });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const usableWidth = pageWidth - marginX * 2;

  // Clean white institutional header with official REC logo
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, 24, 'F');
  const logoData = await loadOfficialLogoDataUrl();
  if (logoData) {
    const logoH = 14;
    const logoW = logoH * REC_LOGO_ASPECT;
    doc.addImage(logoData, 'PNG', marginX, 4.5, logoW, logoH);
  }
  const textX = logoData ? marginX + 14 * REC_LOGO_ASPECT + 5 : marginX;
  doc.setTextColor(76, 0, 112);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('RAJALAKSHMI ENGINEERING COLLEGE', textX, 10.5);
  doc.setTextColor(120, 82, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`PASSPROOF — ${opts.reportTitle.toUpperCase()}`, textX, 16.5);

  // Purple-and-gold accent bars
  doc.setFillColor(104, 27, 145);
  doc.rect(0, 24, pageWidth, 1.8, 'F');
  doc.setFillColor(218, 165, 32);
  doc.rect(0, 25.8, pageWidth, 0.8, 'F');

  // Role-specific metadata grid
  const pairs = buildRoleMetaPairs(opts.context);
  const metaRows: string[][] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const left = pairs[i]!;
    const right = pairs[i + 1];
    metaRows.push([
      left[0],
      left[1],
      right ? right[0] : '',
      right ? right[1] : '',
    ]);
  }

  autoTable(doc, {
    startY: 29,
    margin: { left: marginX, right: marginX },
    body: metaRows,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [37, 37, 37] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [243, 232, 250], textColor: [76, 0, 112], cellWidth: 32 },
      1: { cellWidth: (pageWidth - marginX * 2) / 2 - 32 },
      2: { fontStyle: 'bold', fillColor: [243, 232, 250], textColor: [76, 0, 112], cellWidth: 32 },
      3: { cellWidth: (pageWidth - marginX * 2) / 2 - 32 },
    },
  });

  let nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 55) + 4;

  // Summary strip if provided
  if (opts.context.summaryMetrics && opts.context.summaryMetrics.length > 0) {
    const metricsRow = opts.context.summaryMetrics.map((m) => `${m.label}: ${m.value}`);
    autoTable(doc, {
      startY: nextY,
      margin: { left: marginX, right: marginX },
      body: [metricsRow],
      theme: 'plain',
      styles: {
        fontSize: 7.5,
        fontStyle: 'bold',
        halign: 'center',
        fillColor: [255, 248, 225],
        textColor: [121, 89, 0],
        cellPadding: 2,
      },
    });
    nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY) + 4;
  }

  const colWidths = new Map<string, number>();
  for (const col of opts.columns) {
    colWidths.set(col.key, estimateColumnWidthMm(col, opts.rows));
  }
  const colGroups = splitColumnsIntoReadableGroups(opts.columns, colWidths, usableWidth);

  const drawPageFooter = () => {
    const pageCount = doc.getNumberOfPages();
    const current = doc.getCurrentPageInfo().pageNumber;
    doc.setFontSize(7.5);
    doc.setTextColor(110, 110, 110);
    doc.text(
      `REC PassProof • Generated by ${opts.context.generatedBy}`,
      marginX,
      pageHeight - 7,
    );
    doc.text(`Page ${current} of ${pageCount}`, pageWidth - marginX, pageHeight - 7, {
      align: 'right',
    });
  };

  for (let gIdx = 0; gIdx < colGroups.length; gIdx++) {
    const groupCols = colGroups[gIdx]!;
    if (gIdx > 0) {
      if (nextY > pageHeight - 40) {
        doc.addPage();
        nextY = 16;
      } else {
        nextY += 5;
      }
    }

    if (colGroups.length > 1) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(76, 0, 112);
      doc.text(
        `Section ${gIdx + 1} of ${colGroups.length} (Continuation)`,
        marginX,
        nextY,
      );
      nextY += 3;
    }

    const groupTotal = groupCols.reduce((s, c) => s + (colWidths.get(c.key) ?? 26), 0);
    const scale = groupTotal < usableWidth ? usableWidth / groupTotal : 1;
    const columnStyles: Record<number, { cellWidth: number }> = {};
    groupCols.forEach((c, idx) => {
      const baseW = colWidths.get(c.key) ?? 26;
      columnStyles[idx] = {
        cellWidth: Math.min(usableWidth, Number((baseW * scale).toFixed(2))),
      };
    });

    const body =
      opts.rows.length > 0
        ? opts.rows.map((r) =>
            groupCols.map((c) => {
              const v = r[c.key];
              return v === null || v === undefined || v === '' ? '-' : String(v);
            }),
          )
        : [[groupCols.map((_, idx) => (idx === 0 ? 'No matching records found for selected filters.' : '')).join('')]];

    autoTable(doc, {
      startY: nextY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      showHead: 'everyPage',
      head: [groupCols.map((c) => c.header)],
      body,
      columnStyles,
      styles: { fontSize: 7.8, cellPadding: 2.2, overflow: 'linebreak', valign: 'middle' },
      headStyles: { fillColor: [104, 27, 145], textColor: 255, fontStyle: 'bold', fontSize: 7.8 },
      alternateRowStyles: { fillColor: [248, 246, 250] },
      didDrawPage: drawPageFooter,
    });

    nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY) + 4;
  }

  const safeName = opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`;
  const ab = doc.output('arraybuffer');
  const bytes = new Uint8Array(ab);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return { blob, bytes, filename: safeName };
}

export async function exportUnifiedReportPdf(opts: UnifiedExportOptions): Promise<void> {
  if (!opts.skipStudio && pdfStudioListener) {
    pdfStudioListener(opts);
    return;
  }
  const { blob, filename } = await buildUnifiedReportPdfBlob(opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function exportUnifiedReportExcel(opts: UnifiedExportOptions): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet((opts.sheetName || opts.reportTitle).slice(0, 31));
  const colCount = Math.max(4, opts.columns.length);

  // Title Banner
  const titleRow = ws.addRow([`Rajalakshmi Engineering College — ${opts.reportTitle}`]);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  titleRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
  ws.mergeCells(1, 1, 1, colCount);

  const pairs = buildRoleMetaPairs(opts.context);
  for (let i = 0; i < pairs.length; i += 2) {
    const left = pairs[i]!;
    const right = pairs[i + 1];
    const row = ws.addRow([
      left[0],
      sanitizeSpreadsheetCell(left[1]),
      right ? right[0] : '',
      right ? sanitizeSpreadsheetCell(right[1]) : '',
    ]);
    row.getCell(1).font = { bold: true, color: { argb: 'FF4C0070' } };
    row.getCell(3).font = { bold: true, color: { argb: 'FF4C0070' } };
  }
  ws.addRow([]);

  // Data Header Row
  const headerRow = ws.addRow(opts.columns.map((c) => c.header));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };

  // Data Rows (preserve register numbers / IDs strictly as text)
  for (const r of opts.rows) {
    const added = ws.addRow(
      opts.columns.map((c) => {
        const val = r[c.key];
        if (c.isTextId) {
          return val === null || val === undefined ? '' : sanitizeSpreadsheetCell(String(val));
        }
        return typeof val === 'number' ? val : sanitizeSpreadsheetCell(val);
      }),
    );
    opts.columns.forEach((c, idx) => {
      if (c.isTextId) {
        const cell = added.getCell(idx + 1);
        cell.numFmt = '@';
      }
    });
  }

  ws.columns = opts.columns.map((c) => ({
    width: c.width ?? Math.max(15, c.header.length + 5),
  }));

  // Summary Worksheet
  const summaryWs = wb.addWorksheet('Summary');
  summaryWs.addRow(['Report Summary', opts.reportTitle]);
  summaryWs.getRow(1).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
  summaryWs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF681B91' } };
  for (const [k, v] of pairs) {
    const row = summaryWs.addRow([k, sanitizeSpreadsheetCell(v)]);
    row.getCell(1).font = { bold: true };
  }
  if (opts.context.summaryMetrics?.length) {
    summaryWs.addRow([]);
    summaryWs.addRow(['Metric', 'Value']).font = { bold: true };
    for (const m of opts.context.summaryMetrics) {
      summaryWs.addRow([m.label, sanitizeSpreadsheetCell(m.value)]);
    }
  }
  summaryWs.columns = [{ width: 26 }, { width: 48 }];

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = opts.filename.endsWith('.xlsx') ? opts.filename : `${opts.filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

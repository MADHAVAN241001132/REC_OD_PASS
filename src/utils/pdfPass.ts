import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { OdPass } from '@/types/domain';
import { formatDateReadable, formatTime12h } from '@/lib/utils';

const DEFAULT_PRODUCTION_URL = 'https://rec-od-pass.vercel.app';

function resolvePublicAppUrl(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim();
  if (
    configured &&
    !/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(configured)
  ) {
    return configured.replace(/\/$/, '');
  }
  return DEFAULT_PRODUCTION_URL;
}

export const PUBLIC_APP_URL = resolvePublicAppUrl();

export function buildVerificationUrl(passIdOrToken: string): string {
  return `${PUBLIC_APP_URL}/verify/${encodeURIComponent(passIdOrToken.trim())}`;
}

export async function generateDigitalPassPdf(pass: OdPass): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // REC Royal Purple top band + Golden Yellow accent strip
  doc.setFillColor(104, 27, 145); // #681B91
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setFillColor(233, 185, 73); // #E9B949
  doc.rect(0, 28, pageWidth, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('RAJALAKSHMI ENGINEERING COLLEGE', pageWidth / 2, 11, { align: 'center' });
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('PassProof — Official On-Duty (OD) Digital Pass', pageWidth / 2, 18, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.text(`PASS ID: ${pass.pass_id}`, pageWidth / 2, 24, { align: 'center' });

  // Student & OD details box
  doc.setTextColor(37, 37, 37);
  doc.setFontSize(10);
  const rows: Array<[string, string]> = [
    ['Student Name', pass.student_name || '-'],
    ['Roll Number', pass.roll_no || '-'],
    ['Department', pass.department_name || '-'],
    ['Class / Year', pass.year_of_study ? `Year ${pass.year_of_study}${pass.section ? ` - Sec ${pass.section}` : ''}` : '-'],
    ['OD Type', pass.od_type.toUpperCase()],
    [
      'Category',
      pass.application_category === 'retrospective'
        ? 'RETROSPECTIVE OD — ATTENDANCE VERIFIED'
        : 'ADVANCE OD',
    ],
    ['Event / Activity', pass.event_or_activity_name],
    ['Reason', pass.reason],
    [
      'Approved Dates',
      pass.start_date === pass.end_date
        ? formatDateReadable(pass.start_date)
        : `${formatDateReadable(pass.start_date)} to ${formatDateReadable(pass.end_date)}`,
    ],
    ['Daily Window', `${formatTime12h(pass.start_time)} – ${formatTime12h(pass.end_time)} IST`],
    [
      'HOD Signed By',
      `${pass.hod_name}${pass.hod_designation ? ` (${pass.hod_designation})` : ''}`,
    ],
    ...(pass.approval_reference ? [['Approval Ref', pass.approval_reference] as [string, string]] : []),
    ['Status', pass.is_revoked ? 'REVOKED' : 'HOD SIGNED & APPROVED'],
  ];

  autoTable(doc, {
    startY: 36,
    margin: { left: 10, right: 10 },
    body: rows,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.3, textColor: [37, 37, 37] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [243, 232, 250], cellWidth: 42 },
      1: { cellWidth: 'auto' },
    },
  });

  const afterTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 135;

  // Genuine high-contrast QR Code encoding live production verification URL with Pass ID
  const verifyUrl = buildVerificationUrl(pass.pass_id || pass.verification_token);
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#252525', light: '#FFFFFF' },
  });

  const qrSize = 36;
  const qrX = (pageWidth - qrSize) / 2;
  const qrY = Math.min(afterTableY + 6, 158);

  doc.setDrawColor(233, 185, 73);
  doc.setLineWidth(0.7);
  doc.rect(qrX - 2, qrY - 2, qrSize + 4, qrSize + 4);
  doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

  doc.setFontSize(7.5);
  doc.setTextColor(110, 110, 110);
  doc.text('Scan QR code to verify live status on PassProof', pageWidth / 2, qrY + qrSize + 6, {
    align: 'center',
  });

  doc.save(`${pass.pass_id}.pdf`);
}

export function generateOdReportPdf(
  title: string,
  headers: string[],
  rows: string[][],
  filename = 'passproof_od_report.pdf',
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(104, 27, 145);
  doc.rect(0, 0, pageWidth, 20, 'F');
  doc.setFillColor(233, 185, 73);
  doc.rect(0, 20, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`Rajalakshmi Engineering College — ${title}`, 14, 12);

  autoTable(doc, {
    startY: 26,
    head: [headers],
    body: rows,
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [104, 27, 145], textColor: 255 },
    alternateRowStyles: { fillColor: [246, 243, 242] },
  });

  doc.save(filename);
}

async function loadRecLogoDataUrl(): Promise<string | null> {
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

export interface PeriodOdPdfMeta {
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

export interface PeriodOdPdfRow {
  sno: number;
  studentName: string;
  rollNo: string;
  eventOrReason: string;
  odTiming: string;
  passId: string;
  status: string;
}

export async function generatePeriodWiseOdPdf(
  meta: PeriodOdPdfMeta,
  students: PeriodOdPdfRow[],
  filename: string,
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const logoDataUrl = await loadRecLogoDataUrl();

  // Header band
  doc.setFillColor(104, 27, 145); // #681B91
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(233, 185, 73); // #E9B949
  doc.rect(0, 26, pageWidth, 1.8, 'F');

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 10, 4, 18, 18);
  }

  const textX = logoDataUrl ? 32 : 12;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('RAJALAKSHMI ENGINEERING COLLEGE', textX, 11);
  doc.setFontSize(10.5);
  doc.setTextColor(233, 185, 73);
  doc.text('Period-Wise Approved OD Report', textX, 18);

  // Metadata summary table
  autoTable(doc, {
    startY: 32,
    margin: { left: 10, right: 10 },
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.2, textColor: [37, 37, 37] },
    body: [
      ['Department', meta.department, 'Year / Section', `${meta.year} / ${meta.section}`],
      ['Semester', meta.semester, 'Subject', `${meta.subjectName} (${meta.subjectCode})`],
      ['Faculty Name', meta.facultyName, 'Date & Time Slot', `${meta.dateLabel} • P${meta.periodNumber} (${meta.timeSlot})`],
      ['Total Approved OD', String(students.length), 'Generated At', meta.generatedAt],
    ],
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [243, 232, 250], cellWidth: 30 },
      1: { cellWidth: 62 },
      2: { fontStyle: 'bold', fillColor: [243, 232, 250], cellWidth: 32 },
      3: { cellWidth: 'auto' },
    },
  });

  const afterMetaY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 64;

  autoTable(doc, {
    startY: afterMetaY + 5,
    margin: { left: 10, right: 10, bottom: 18 },
    showHead: 'everyPage',
    head: [['S.No.', 'Student Name', 'Roll Number', 'Event/Reason', 'OD Timing', 'OD Pass ID', 'Status']],
    body: students.map((s) => [
      String(s.sno),
      s.studentName,
      s.rollNo,
      s.eventOrReason,
      s.odTiming,
      s.passId,
      s.status,
    ]),
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [37, 37, 37] },
    headStyles: { fillColor: [104, 27, 145], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 243, 242] },
    columnStyles: {
      0: { cellWidth: 11, halign: 'center' },
      1: { cellWidth: 32 },
      2: { cellWidth: 24 },
      3: { cellWidth: 'auto' },
      4: { cellWidth: 30 },
      5: { cellWidth: 28 },
      6: { cellWidth: 18 },
    },
  });

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(233, 185, 73);
    doc.setLineWidth(0.5);
    doc.line(10, pageHeight - 12, pageWidth - 10, pageHeight - 12);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text(`Generated: ${meta.generatedAt}`, 10, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 10, pageHeight - 7, { align: 'right' });
  }

  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

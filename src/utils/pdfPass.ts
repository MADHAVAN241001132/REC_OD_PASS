import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { OdPass } from '@/types/domain';
import { processTransparentSignature } from '@/utils/signatureImage';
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

const REC_LOGO_ASPECT = 198 / 82; // Official rec-logo.png natural aspect ratio

async function renderRecHeader(
  doc: jsPDF,
  options: {
    subtitle: string;
    rightTag?: string;
    compact?: boolean;
  },
): Promise<number> {
  const pageWidth = doc.internal.pageSize.getWidth();
  const headerH = options.compact ? 24 : 26;
  const logoDataUrl = await loadRecLogoDataUrl();

  doc.setFillColor(104, 27, 145); // #681B91
  doc.rect(0, 0, pageWidth, headerH, 'F');
  doc.setFillColor(233, 185, 73); // #E9B949
  doc.rect(0, headerH, pageWidth, 1.8, 'F');

  let textX = 12;
  if (logoDataUrl) {
    const boxH = options.compact ? 15 : 17;
    const logoH = options.compact ? 11.5 : 13;
    const logoW = logoH * REC_LOGO_ASPECT;
    const boxW = logoW + 5;
    const boxX = 8;
    const boxY = (headerH - boxH) / 2;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(233, 185, 73);
    doc.setLineWidth(0.4);
    doc.roundedRect(boxX, boxY, boxW, boxH, 2, 2, 'FD');
    doc.addImage(
      logoDataUrl,
      'PNG',
      boxX + (boxW - logoW) / 2,
      boxY + (boxH - logoH) / 2,
      logoW,
      logoH,
    );
    textX = boxX + boxW + 5;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(options.compact ? 11.5 : 13.5);
  doc.text('RAJALAKSHMI ENGINEERING COLLEGE', textX, options.compact ? 10.5 : 11.5);

  doc.setFontSize(options.compact ? 8.5 : 10);
  doc.setTextColor(233, 185, 73);
  doc.text(options.subtitle, textX, options.compact ? 17.5 : 19);

  if (options.rightTag) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(options.rightTag, pageWidth - 10, options.compact ? 17.5 : 19, { align: 'right' });
  }

  return headerH + 1.8;
}

export async function generateDigitalPassPdf(pass: OdPass): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const headerBottom = await renderRecHeader(doc, {
    subtitle: `Official On-Duty (OD) Digital Pass • ${pass.pass_id}`,
    compact: true,
  });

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
    startY: headerBottom + 5,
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

  const processedSig = pass.hod_signature_url
    ? await processTransparentSignature(pass.hod_signature_url)
    : null;

  const blockY = Math.min(afterTableY + 6, 152);
  const qrSize = 34;

  if (processedSig) {
    // Left column: QR Verification Code; Right column: Transparent HOD Signature above Name/Designation/Date/Ref
    const qrX = 14;
    doc.setDrawColor(233, 185, 73);
    doc.setLineWidth(0.7);
    doc.rect(qrX - 1.5, blockY - 1.5, qrSize + 3, qrSize + 3);
    doc.addImage(qrDataUrl, 'PNG', qrX, blockY, qrSize, qrSize);

    doc.setFontSize(7);
    doc.setTextColor(110, 110, 110);
    doc.text('Scan QR to verify live status', qrX + qrSize / 2, blockY + qrSize + 5, {
      align: 'center',
    });

    const sigBoxX = 60;
    const sigBoxW = pageWidth - sigBoxX - 12;
    const maxSigH = 15;
    const maxSigW = Math.min(46, sigBoxW);
    const ratio = processedSig.width / processedSig.height;
    let drawW = maxSigH * ratio;
    let drawH = maxSigH;
    if (drawW > maxSigW) {
      drawW = maxSigW;
      drawH = drawW / ratio;
    }

    doc.addImage(
      processedSig.dataUrl,
      'PNG',
      sigBoxX + (sigBoxW - drawW) / 2,
      blockY + (maxSigH - drawH) / 2,
      drawW,
      drawH,
    );

    const lineY = blockY + maxSigH + 2;
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.3);
    doc.line(sigBoxX + 6, lineY, pageWidth - 18, lineY);

    const centerSigX = sigBoxX + sigBoxW / 2;
    doc.setTextColor(37, 37, 37);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(pass.hod_name || 'Head of Department', centerSigX, lineY + 4.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    if (pass.hod_designation) {
      doc.text(pass.hod_designation, centerSigX, lineY + 8.5, { align: 'center' });
    }
    doc.text(
      `Approved: ${formatDateReadable(pass.approved_at.slice(0, 10))}`,
      centerSigX,
      lineY + (pass.hod_designation ? 12.5 : 8.5),
      { align: 'center' },
    );
    if (pass.approval_reference) {
      doc.setFontSize(6.8);
      doc.text(
        `Ref: ${pass.approval_reference}`,
        centerSigX,
        lineY + (pass.hod_designation ? 16.5 : 12.5),
        { align: 'center' },
      );
    }
  } else {
    const qrX = (pageWidth - qrSize) / 2;
    doc.setDrawColor(233, 185, 73);
    doc.setLineWidth(0.7);
    doc.rect(qrX - 2, blockY - 2, qrSize + 4, qrSize + 4);
    doc.addImage(qrDataUrl, 'PNG', qrX, blockY, qrSize, qrSize);

    doc.setFontSize(7.5);
    doc.setTextColor(110, 110, 110);
    doc.text('Scan QR code to verify live status on PassProof', pageWidth / 2, blockY + qrSize + 6, {
      align: 'center',
    });
  }

  doc.save(`${pass.pass_id}.pdf`);
}

export async function generateOdReportPdf(
  title: string,
  headers: string[],
  rows: string[][],
  filename = 'passproof_od_report.pdf',
): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const headerBottom = await renderRecHeader(doc, { subtitle: title });

  autoTable(doc, {
    startY: headerBottom + 5,
    showHead: 'everyPage',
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
  const headerBottom = await renderRecHeader(doc, {
    subtitle: 'Period-Wise Approved OD Report',
  });

  // Metadata summary table
  autoTable(doc, {
    startY: headerBottom + 4,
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

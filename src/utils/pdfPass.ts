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

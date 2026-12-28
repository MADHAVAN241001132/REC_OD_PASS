import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFArray, PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib';
import { supabase } from '@/integrations/supabase/client';
import {
  REC_LOGO_ASPECT,
  buildRoleMetaPairs,
  estimateColumnWidthMm,
  loadOfficialLogoDataUrl,
  type UnifiedExportOptions,
} from '@/utils/exportEngine';

export interface CombinedCertAttachment {
  submissionId: string;
  studentName: string;
  registerNo: string;
  odPassId: string;
  eventName: string;
  eventDate: string;
  files: Array<{
    file_slot: number;
    file_name: string;
    mime_type: string;
    storage_path: string;
  }>;
}

interface RecordedCellRect {
  submissionId: string;
  slot: number;
  reportPageIndex: number; // 0-based
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  pageHeightMm: number;
}

const MM_TO_PT = 72 / 25.4;

function addInternalGoToAnnotation(
  pdfDoc: PDFDocument,
  sourcePageIndex: number,
  rectPt: [number, number, number, number],
  targetPageIndex: number,
) {
  const pages = pdfDoc.getPages();
  const srcPage = pages[sourcePageIndex];
  const tgtPage = pages[targetPageIndex];
  if (!srcPage || !tgtPage) return;

  const destArray = pdfDoc.context.obj([tgtPage.ref, PDFName.of('Fit')]);
  const linkAnnot = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rectPt,
    Border: [0, 0, 0],
    Dest: destArray,
  });
  const linkRef = pdfDoc.context.register(linkAnnot);
  const existingAnnots = srcPage.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (existingAnnots) {
    existingAnnots.push(linkRef);
  } else {
    srcPage.node.set(PDFName.of('Annots'), pdfDoc.context.obj([linkRef]));
  }
}

function addExternalUriAnnotation(
  pdfDoc: PDFDocument,
  sourcePageIndex: number,
  rectPt: [number, number, number, number],
  url: string,
) {
  const pages = pdfDoc.getPages();
  const srcPage = pages[sourcePageIndex];
  if (!srcPage) return;

  const action = pdfDoc.context.obj({
    Type: 'Action',
    S: 'URI',
    URI: PDFString.of(url),
  });
  const linkAnnot = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rectPt,
    Border: [0, 0, 0],
    A: action,
  });
  const linkRef = pdfDoc.context.register(linkAnnot);
  const existingAnnots = srcPage.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (existingAnnots) {
    existingAnnots.push(linkRef);
  } else {
    srcPage.node.set(PDFName.of('Annots'), pdfDoc.context.obj([linkRef]));
  }
}

function drawCertHeaderAndBackLink(
  pdfDoc: PDFDocument,
  pageIndex: number,
  att: CombinedCertAttachment,
  slot: number,
  subPageLabel: string,
  backReportPageIndex: number,
  helveticaBold: Awaited<ReturnType<PDFDocument['embedFont']>>,
  helvetica: Awaited<ReturnType<PDFDocument['embedFont']>>,
) {
  const page = pdfDoc.getPage(pageIndex);
  const { width: pw, height: ph } = page.getSize();
  const margin = 28;
  const headerH = 42;
  const headerY = ph - margin - headerH;

  // Compact header bar outside certificate content
  page.drawRectangle({
    x: margin,
    y: headerY,
    width: pw - margin * 2,
    height: headerH,
    color: rgb(0.96, 0.93, 0.99),
    borderColor: rgb(0.41, 0.11, 0.57),
    borderWidth: 0.75,
  });

  // Gold accent strip
  page.drawRectangle({
    x: margin,
    y: headerY,
    width: pw - margin * 2,
    height: 2,
    color: rgb(0.85, 0.65, 0.13),
  });

  const maxTextW = pw - margin * 2 - 128;
  const titleLine = `${att.studentName} (${att.registerNo})  |  Pass: ${att.odPassId || '-'}`;
  const subLine = `${att.eventName} (${att.eventDate})  |  Certificate ${String(slot).padStart(2, '0')} ${subPageLabel}`;

  page.drawText(titleLine.slice(0, Math.max(30, Math.floor(maxTextW / 5.2))), {
    x: margin + 10,
    y: headerY + 25,
    size: 9.5,
    font: helveticaBold,
    color: rgb(0.3, 0, 0.44),
  });
  page.drawText(subLine.slice(0, Math.max(35, Math.floor(maxTextW / 4.4))), {
    x: margin + 10,
    y: headerY + 10,
    size: 8,
    font: helvetica,
    color: rgb(0.25, 0.25, 0.25),
  });

  // Back to Report button on top-right
  const btnW = 104;
  const btnH = 22;
  const btnX = pw - margin - btnW - 8;
  const btnY = headerY + 10;
  page.drawRectangle({
    x: btnX,
    y: btnY,
    width: btnW,
    height: btnH,
    color: rgb(0.41, 0.11, 0.57),
  });
  page.drawText('<- Back to Report', {
    x: btnX + 11,
    y: btnY + 7,
    size: 8.5,
    font: helveticaBold,
    color: rgb(1, 1, 1),
  });
  addInternalGoToAnnotation(pdfDoc, pageIndex, [btnX, btnY, btnX + btnW, btnY + btnH], backReportPageIndex);
}

export async function buildCombinedOfflineCertificatesPdf(
  opts: UnifiedExportOptions,
  attachments: CombinedCertAttachment[],
  onProgress?: (msg: string) => void,
): Promise<{ blob: Blob; bytes: Uint8Array; filename: string }> {
  const orientation = opts.orientation ?? 'landscape';
  const paperSize = opts.paperSize ?? 'a4';
  const doc = new jsPDF({ orientation, unit: 'mm', format: paperSize });
  const pageWidth = doc.internal.pageSize.getWidth();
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
  doc.text(`PASSPROOF — ${opts.reportTitle.toUpperCase()} (COMBINED OFFLINE PDF)`, textX, 16.5);

  doc.setFillColor(104, 27, 145);
  doc.rect(0, 24, pageWidth, 1.8, 'F');
  doc.setFillColor(218, 165, 32);
  doc.rect(0, 25.8, pageWidth, 0.8, 'F');

  // Role metadata grid
  const pairs = buildRoleMetaPairs(opts.context);
  const metaRows: string[][] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const left = pairs[i]!;
    const right = pairs[i + 1];
    metaRows.push([left[0], left[1], right ? right[0] : '', right ? right[1] : '']);
  }

  autoTable(doc, {
    startY: 29,
    margin: { left: marginX, right: marginX },
    body: metaRows,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [37, 37, 37] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [243, 232, 250], textColor: [76, 0, 112], cellWidth: 32 },
      1: { cellWidth: usableWidth / 2 - 32 },
      2: { fontStyle: 'bold', fillColor: [243, 232, 250], textColor: [76, 0, 112], cellWidth: 32 },
      3: { cellWidth: usableWidth / 2 - 32 },
    },
  });

  const nextY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 55) + 4;

  // Smart column widths (no character-by-character wrapping)
  const colWidths = new Map<string, number>();
  for (const col of opts.columns) {
    colWidths.set(col.key, estimateColumnWidthMm(col, opts.rows));
  }
  const rawTotalWidth = opts.columns.reduce((s, c) => s + (colWidths.get(c.key) ?? 24), 0);
  const scale = rawTotalWidth > 0 ? usableWidth / rawTotalWidth : 1;
  const columnStyles: Record<number, { cellWidth: number }> = {};
  opts.columns.forEach((c, idx) => {
    const baseW = colWidths.get(c.key) ?? 24;
    columnStyles[idx] = {
      cellWidth: Math.max(11, Number((baseW * scale).toFixed(2))),
    };
  });

  const colCount = opts.columns.length;
  const bodyFontSize = colCount <= 6 ? 7.8 : colCount <= 10 ? 7.0 : 6.2;
  const headFontSize = colCount <= 6 ? 7.8 : colCount <= 10 ? 7.0 : 6.2;
  const cellPad = colCount <= 8 ? 2.0 : 1.5;
  const cellRects: RecordedCellRect[] = [];

  const body =
    opts.rows.length > 0
      ? opts.rows.map((r) =>
          opts.columns.map((c) => {
            const v = r[c.key];
            return v === null || v === undefined || v === '' ? '-' : String(v);
          }),
        )
      : [[opts.columns.map((_, idx) => (idx === 0 ? 'No matching certificate records found for selected filters.' : '')).join('')]];

  autoTable(doc, {
    startY: nextY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    tableWidth: usableWidth,
    showHead: 'everyPage',
    head: [opts.columns.map((c) => c.header)],
    body,
    columnStyles,
    styles: {
      fontSize: bodyFontSize,
      cellPadding: cellPad,
      overflow: 'linebreak',
      valign: 'middle',
    },
    headStyles: {
      fillColor: [104, 27, 145],
      textColor: 255,
      fontStyle: 'bold',
      fontSize: headFontSize,
    },
    alternateRowStyles: { fillColor: [248, 246, 250] },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const col = opts.columns[data.column.index];
      if (!col || !['c1', 'c2', 'c3'].includes(col.key)) return;
      const text = String(data.cell.raw ?? '');
      if (text !== '-' && text !== '' && text !== 'Not Uploaded') {
        data.cell.styles.textColor = [5, 99, 193];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawCell: (data) => {
      if (data.section !== 'body') return;
      const col = opts.columns[data.column.index];
      if (!col || !['c1', 'c2', 'c3'].includes(col.key)) return;
      const text = String(data.cell.raw ?? '');
      if (text === '-' || text === '' || text === 'Not Uploaded') return;
      const att = attachments[data.row.index];
      if (!att) return;
      const slot = Number(col.key.slice(1));
      cellRects.push({
        submissionId: att.submissionId,
        slot,
        reportPageIndex: data.pageNumber - 1,
        xMm: data.cell.x,
        yMm: data.cell.y,
        wMm: data.cell.width,
        hMm: data.cell.height,
        pageHeightMm: doc.internal.pageSize.getHeight(),
      });
    },
  });

  // Load report PDF into pdf-lib
  const reportBytes = new Uint8Array(doc.output('arraybuffer'));
  const mergedPdf = await PDFDocument.load(reportBytes);
  const helveticaBold = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
  const helvetica = await mergedPdf.embedFont(StandardFonts.Helvetica);

  const cellReportPageMap = new Map<string, number>();
  for (const r of cellRects) {
    cellReportPageMap.set(`${r.submissionId}:${r.slot}`, r.reportPageIndex);
  }

  const targetPageMap = new Map<string, number>();
  let totalAttachments = 0;
  for (const a of attachments) totalAttachments += a.files.length;
  let processed = 0;

  for (const att of attachments) {
    const sortedFiles = [...att.files].sort((a, b) => a.file_slot - b.file_slot);
    for (const f of sortedFiles) {
      processed++;
      onProgress?.(`Embedding certificate ${processed}/${totalAttachments}...`);
      const { data: blob, error } = await supabase.storage
        .from('event-certificates')
        .download(f.storage_path);
      if (error || !blob) continue;

      const fileBytes = new Uint8Array(await blob.arrayBuffer());
      const key = `${att.submissionId}:${f.file_slot}`;
      const backPageIndex = cellReportPageMap.get(key) ?? 0;
      const startPageIndex = mergedPdf.getPageCount();
      let addedCount = 0;

      if (f.mime_type === 'application/pdf' || f.file_name.toLowerCase().endsWith('.pdf')) {
        try {
          const srcPdf = await PDFDocument.load(fileBytes, { ignoreEncryption: true });
          const srcPages = srcPdf.getPages();
          for (let pIdx = 0; pIdx < srcPages.length; pIdx++) {
            const srcPage = srcPages[pIdx]!;
            const { width: sw, height: sh } = srcPage.getSize();
            const isLandscape = sw > sh;
            const pageW = isLandscape ? 841.89 : 595.28;
            const pageH = isLandscape ? 595.28 : 841.89;
            const outPage = mergedPdf.addPage([pageW, pageH]);
            const outIdx = mergedPdf.getPageCount() - 1;

            const margin = 28;
            const headerSpace = 50;
            const footerSpace = 26;
            const availW = pageW - margin * 2;
            const availH = pageH - margin * 2 - headerSpace - footerSpace;

            const embeddedPage = await mergedPdf.embedPage(srcPage);
            const scaleFit = Math.min(availW / sw, availH / sh);
            const drawW = sw * scaleFit;
            const drawH = sh * scaleFit;
            const drawX = margin + (availW - drawW) / 2;
            const drawY = margin + footerSpace + (availH - drawH) / 2;

            outPage.drawPage(embeddedPage, { x: drawX, y: drawY, width: drawW, height: drawH });
            drawCertHeaderAndBackLink(
              mergedPdf,
              outIdx,
              att,
              f.file_slot,
              srcPages.length > 1 ? `(Page ${pIdx + 1}/${srcPages.length})` : '',
              backPageIndex,
              helveticaBold,
              helvetica,
            );
            addedCount++;
          }
        } catch {
          addedCount = 0;
        }
      } else {
        try {
          const isPng = f.mime_type === 'image/png' || f.file_name.toLowerCase().endsWith('.png');
          const img = isPng ? await mergedPdf.embedPng(fileBytes) : await mergedPdf.embedJpg(fileBytes);
          const isLandscape = img.width > img.height;
          const pageW = isLandscape ? 841.89 : 595.28;
          const pageH = isLandscape ? 595.28 : 841.89;
          const outPage = mergedPdf.addPage([pageW, pageH]);
          const outIdx = mergedPdf.getPageCount() - 1;

          const margin = 28;
          const headerSpace = 50;
          const footerSpace = 26;
          const availW = pageW - margin * 2;
          const availH = pageH - margin * 2 - headerSpace - footerSpace;
          const scaleFit = Math.min(availW / img.width, availH / img.height);
          const drawW = img.width * scaleFit;
          const drawH = img.height * scaleFit;
          const drawX = margin + (availW - drawW) / 2;
          const drawY = margin + footerSpace + (availH - drawH) / 2;

          outPage.drawImage(img, { x: drawX, y: drawY, width: drawW, height: drawH });
          drawCertHeaderAndBackLink(
            mergedPdf,
            outIdx,
            att,
            f.file_slot,
            '',
            backPageIndex,
            helveticaBold,
            helvetica,
          );
          addedCount = 1;
        } catch {
          addedCount = 0;
        }
      }

      if (addedCount > 0) {
        targetPageMap.set(key, startPageIndex);
      }
    }
  }

  // Wire internal GoTo links from report table cells to exact merged certificate pages
  for (const rect of cellRects) {
    const targetIdx = targetPageMap.get(`${rect.submissionId}:${rect.slot}`);
    const x1 = rect.xMm * MM_TO_PT;
    const x2 = (rect.xMm + rect.wMm) * MM_TO_PT;
    const y2 = (rect.pageHeightMm - rect.yMm) * MM_TO_PT;
    const y1 = (rect.pageHeightMm - (rect.yMm + rect.hMm)) * MM_TO_PT;
    if (targetIdx !== undefined) {
      addInternalGoToAnnotation(mergedPdf, rect.reportPageIndex, [x1, y1, x2, y2], targetIdx);
    } else {
      addExternalUriAnnotation(
        mergedPdf,
        rect.reportPageIndex,
        [x1, y1, x2, y2],
        `https://rec-od-pass.vercel.app/certificates/view/${rect.submissionId}?slot=${rect.slot}`,
      );
    }
  }

  // Stamp consistent footer on every page (outside content area)
  const allPages = mergedPdf.getPages();
  const totalPages = allPages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = allPages[i]!;
    const { width } = p.getSize();
    p.drawText(`REC PassProof • Generated by ${opts.context.generatedBy}`, {
      x: 28,
      y: 12,
      size: 7.5,
      font: helvetica,
      color: rgb(0.42, 0.42, 0.42),
    });
    p.drawText(`Page ${i + 1} of ${totalPages}`, {
      x: width - 78,
      y: 12,
      size: 7.5,
      font: helvetica,
      color: rgb(0.42, 0.42, 0.42),
    });
  }

  const finalBytes = await mergedPdf.save();
  const copy = new Uint8Array(finalBytes.length);
  copy.set(finalBytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const safeName = opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`;
  return { blob, bytes: copy, filename: safeName };
}

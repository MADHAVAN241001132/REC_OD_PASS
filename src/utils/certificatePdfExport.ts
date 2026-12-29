import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFArray, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { supabase } from '@/integrations/supabase/client';
import {
  REC_LOGO_ASPECT,
  buildRoleMetaPairs,
  estimateColumnWidthMm,
  loadOfficialLogoDataUrl,
  type UnifiedExportOptions,
} from '@/utils/exportEngine';

export interface EmbeddedCertAttachment {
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

function cleanAttachmentName(passId: string, regNo: string, slot: number, origName: string): string {
  const ext = origName.split('.').pop()?.toLowerCase() || 'pdf';
  const safeExt = ['pdf', 'jpg', 'jpeg', 'png'].includes(ext) ? ext : 'pdf';
  const basePass = (passId || regNo || 'CERT').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 28);
  return `${basePass}_Cert_${String(slot).padStart(2, '0')}.${safeExt}`;
}

export async function buildOfflineEmbeddedCertificatesPdf(
  opts: UnifiedExportOptions,
  attachments: EmbeddedCertAttachment[],
  onProgress?: (msg: string) => void,
): Promise<{ blob: Blob; bytes: Uint8Array; filename: string; embeddedCount: number }> {
  const orientation = opts.orientation ?? 'landscape';
  const paperSize = opts.paperSize ?? (opts.columns.length > 12 ? 'a3' : 'a4');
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
  doc.text(`PASSPROOF — ${opts.reportTitle.toUpperCase()} (OFFLINE EMBEDDED CERTIFICATES)`, textX, 16.5);

  doc.setFillColor(104, 27, 145);
  doc.rect(0, 24, pageWidth, 1.8, 'F');
  doc.setFillColor(218, 165, 32);
  doc.rect(0, 25.8, pageWidth, 0.8, 'F');

  // Role metadata grid + offline reader compatibility note
  const pairs = buildRoleMetaPairs(opts.context);
  pairs.push([
    'Offline Viewer',
    'Desktop PDF readers (Adobe Acrobat Reader / Foxit): open the Attachments panel or double-click View Certificate offline. Browser PDF viewers do not open embedded files directly.',
  ]);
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

  // Smart column widths strictly bounded to usableWidth
  const colWidths = new Map<string, number>();
  for (const col of opts.columns) {
    colWidths.set(col.key, estimateColumnWidthMm(col, opts.rows));
  }
  const rawTotalWidth = opts.columns.reduce((s, c) => s + (colWidths.get(c.key) ?? 24), 0);
  const scale = rawTotalWidth > 0 ? usableWidth / rawTotalWidth : 1;
  const columnStyles: Record<number, { cellWidth: number }> = {};
  let allocated = 0;
  opts.columns.forEach((c, idx) => {
    const baseW = colWidths.get(c.key) ?? 24;
    const isLast = idx === opts.columns.length - 1;
    const w = isLast
      ? Math.max(8, Number((usableWidth - allocated).toFixed(2)))
      : Math.max(8, Number((baseW * scale).toFixed(2)));
    allocated += w;
    columnStyles[idx] = { cellWidth: w };
  });

  const colCount = opts.columns.length;
  const bodyFontSize = colCount <= 6 ? 8.2 : colCount <= 10 ? 7.4 : colCount <= 14 ? 6.8 : 6.2;
  const headFontSize = colCount <= 6 ? 8.2 : colCount <= 10 ? 7.4 : colCount <= 14 ? 6.8 : 6.2;
  const cellPad = colCount <= 7 ? 2.0 : colCount <= 12 ? 1.5 : 1.2;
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
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const current = doc.getCurrentPageInfo().pageNumber;
      doc.setFontSize(7.5);
      doc.setTextColor(110, 110, 110);
      doc.text(`REC PassProof • Generated by ${opts.context.generatedBy} • Powered by ZENTRO NETWORKS`, marginX, pageHeight - 7);
      doc.text(`Page ${current} of ${pageCount}`, pageWidth - marginX, pageHeight - 7, { align: 'right' });
    },
  });

  // Load ONLY the report pages into pdf-lib and embed certificate files as hidden EmbeddedFiles + FileAttachment annotations
  const reportBytes = new Uint8Array(doc.output('arraybuffer'));
  const pdfDoc = await PDFDocument.load(reportBytes);

  let totalAttachments = 0;
  for (const a of attachments) totalAttachments += a.files.length;
  let processed = 0;
  let embeddedCount = 0;

  const embeddedNamesMap = new Map<string, { fileName: string; fileSpecRef: ReturnType<PDFDocument['context']['register']> }>();
  const embeddedNamesPairs: Array<[string, ReturnType<PDFDocument['context']['register']>]> = [];

  for (const att of attachments) {
    const sortedFiles = [...att.files].sort((a, b) => a.file_slot - b.file_slot);
    for (const f of sortedFiles) {
      processed++;
      onProgress?.(`Embedding attachment ${processed}/${totalAttachments}...`);
      const { data: blob, error } = await supabase.storage
        .from('event-certificates')
        .download(f.storage_path);
      if (error || !blob) continue;

      const fileBytes = new Uint8Array(await blob.arrayBuffer());
      const safeName = cleanAttachmentName(att.odPassId, att.registerNo, f.file_slot, f.file_name);

      // Register EmbeddedFile stream + Filespec dictionary
      const efStream = pdfDoc.context.flateStream(fileBytes, {
        Type: 'EmbeddedFile',
        Subtype: f.mime_type || 'application/pdf',
        Params: {
          Size: fileBytes.length,
        },
      });
      const efStreamRef = pdfDoc.context.register(efStream);

      const fileSpecDict = pdfDoc.context.obj({
        Type: 'Filespec',
        F: PDFString.of(safeName),
        UF: PDFString.of(safeName),
        Desc: PDFString.of(`${att.studentName} (${att.registerNo}) - ${att.odPassId} - ${f.file_name}`),
        EF: {
          F: efStreamRef,
          UF: efStreamRef,
        },
      });
      const fileSpecRef = pdfDoc.context.register(fileSpecDict);

      embeddedNamesMap.set(`${att.submissionId}:${f.file_slot}`, { fileName: safeName, fileSpecRef });
      embeddedNamesPairs.push([safeName, fileSpecRef]);
      embeddedCount++;
    }
  }

  // Register all embedded files in /Catalog/Names/EmbeddedFiles so they appear in the PDF Attachments panel
  if (embeddedNamesPairs.length > 0) {
    embeddedNamesPairs.sort((a, b) => a[0].localeCompare(b[0]));
    const namesArray = pdfDoc.context.obj(
      embeddedNamesPairs.flatMap(([name, ref]) => [PDFString.of(name), ref]),
    );
    const efNameTree = pdfDoc.context.obj({ Names: namesArray });
    const namesDict = pdfDoc.context.obj({ EmbeddedFiles: efNameTree });
    pdfDoc.catalog.set(PDFName.of('Names'), namesDict);
  }

  // Empty normal appearance stream so FileAttachment never renders an icon or yellow popup overlay
  const emptyApRef = pdfDoc.context.register(
    pdfDoc.context.formXObject([], { BBox: [0, 0, 1, 1] }),
  );

  // Attach FileAttachment annotations directly onto each "View Certificate" table cell
  const pages = pdfDoc.getPages();
  for (const rect of cellRects) {
    const entry = embeddedNamesMap.get(`${rect.submissionId}:${rect.slot}`);
    const page = pages[rect.reportPageIndex];
    if (!entry || !page) continue;

    const x1 = rect.xMm * MM_TO_PT;
    const x2 = (rect.xMm + rect.wMm) * MM_TO_PT;
    const y2 = (rect.pageHeightMm - rect.yMm) * MM_TO_PT;
    const y1 = (rect.pageHeightMm - (rect.yMm + rect.hMm)) * MM_TO_PT;

    const fileAnnot = pdfDoc.context.obj({
      Type: 'Annot',
      Subtype: 'FileAttachment',
      Rect: [x1, y1, x2, y2],
      FS: entry.fileSpecRef,
      AP: { N: emptyApRef },
      BS: { W: 0 },
      F: 4,
    });
    const annotRef = pdfDoc.context.register(fileAnnot);
    const existingAnnots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (existingAnnots) {
      existingAnnots.push(annotRef);
    } else {
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([annotRef]));
    }
  }

  const finalBytes = await pdfDoc.save();
  const copy = new Uint8Array(finalBytes.length);
  copy.set(finalBytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const safeName = opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`;
  return { blob, bytes: copy, filename: safeName, embeddedCount };
}

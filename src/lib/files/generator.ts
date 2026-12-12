/**
 * generator.ts — Client-Side Document (.docx, .xlsx, .pptx, .pdf) & Data Chart Generator
 * =======================================================================================
 * Generates real downloadable office documents, PDF reports, and crisp vector SVG charts
 * directly from AI response markdown tables, structured sections, or explicit export prompts.
 */

import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import PptxGenJS from 'pptxgenjs';
import { jsPDF } from 'jspdf';

export type ExportFileKind = 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'chart';

export interface GeneratedExportArtifact {
  kind: ExportFileKind;
  filename: string;
  mimeType: string;
  blob: Blob;
  objectUrl: string;
  byteSize: number;
  previewSvg?: string;
}

export function detectRequestedExportFormats(prompt: string): ExportFileKind[] {
  const text = String(prompt || '').toLowerCase();
  const kinds: ExportFileKind[] = [];
  if (/\b(?:docx|word\s+doc(?:ument)?|\.docx)\b/.test(text)) kinds.push('docx');
  if (/\b(?:xlsx|excel|spreadsheet|\.xlsx)\b/.test(text)) kinds.push('xlsx');
  if (/\b(?:pptx|powerpoint|slides?|presentation|\.pptx|deck)\b/.test(text)) kinds.push('pptx');
  if (/\b(?:pdf|\.pdf)\b/.test(text) && /\b(?:generate|create|export|download|make|save|convert|give|build|prepare|notes|guide|report|summary)\b/.test(text)) kinds.push('pdf');
  if (/\b(?:bar\s+chart|line\s+chart|data\s+chart|download\s+chart|export\s+chart)\b/.test(text)) kinds.push('chart');
  return kinds;
}

/**
 * Cross-platform direct file download helper (PC browsers + Android Chrome + iOS Safari fallback).
 */
export async function downloadArtifactBlob(artifact: Pick<GeneratedExportArtifact, 'blob' | 'objectUrl' | 'filename' | 'mimeType'>): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const href = artifact.objectUrl || URL.createObjectURL(artifact.blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = artifact.filename || 'zulora-export.pdf';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try { a.remove(); } catch { /* ignore */ }
    }, 500);
    return true;
  } catch {
    try {
      if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function' && artifact.blob) {
        const file = new File([artifact.blob], artifact.filename, { type: artifact.mimeType || 'application/pdf' });
        await (navigator as any).share({ files: [file], title: artifact.filename });
        return true;
      }
    } catch { /* ignored */ }
    if (artifact.objectUrl) {
      window.open(artifact.objectUrl, '_blank', 'noopener,noreferrer');
      return true;
    }
    return false;
  }
}

export function saveGeneratedArtifactRecord(
  artifact: GeneratedExportArtifact,
  title: string,
  uid?: string
) {
  if (typeof window === 'undefined') return;
  try {
    const key = `zulora_artifacts_gallery_${uid || 'guest'}`;
    const existing = JSON.parse(localStorage.getItem(key) || '[]');
    const item = {
      id: `art_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: artifact.kind,
      title: String(title || artifact.filename).slice(0, 80),
      filename: artifact.filename,
      mimeType: artifact.mimeType,
      byteSize: artifact.byteSize,
      objectUrl: artifact.objectUrl,
      previewSvg: artifact.previewSvg || '',
      createdAt: Date.now()
    };
    const next = [item, ...(Array.isArray(existing) ? existing : []).filter((x: any) => x?.filename !== artifact.filename)].slice(0, 40);
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('zulora-artifacts-updated'));
  } catch { /* ignore storage quota */ }
}

export function extractMarkdownTables(markdown: string): Array<{ headers: string[]; rows: string[][] }> {
  const lines = String(markdown || '').split(/\r?\n/);
  const tables: Array<{ headers: string[]; rows: string[][] }> = [];
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].includes('|') && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const parseRow = (line: string) =>
        line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const headers = parseRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      if (headers.length) tables.push({ headers, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

export function buildBarChartSvg(title: string, labels: string[], values: number[]): string {
  const safeLabels = labels.slice(0, 10);
  const safeValues = values.slice(0, safeLabels.length).map(v => (Number.isFinite(v) ? v : 0));
  const maxVal = Math.max(1, ...safeValues);
  const width = 760;
  const height = 420;
  const padL = 70;
  const padB = 70;
  const chartW = width - padL - 30;
  const chartH = height - 60 - padB;
  const barW = Math.max(24, Math.floor(chartW / Math.max(1, safeLabels.length) * 0.58));
  const step = chartW / Math.max(1, safeLabels.length);

  const bars = safeLabels.map((lbl, idx) => {
    const val = safeValues[idx] || 0;
    const barH = Math.round((val / maxVal) * chartH);
    const x = Math.round(padL + idx * step + (step - barW) / 2);
    const y = 60 + chartH - barH;
    const escLbl = lbl.replace(/[<>&]/g, '').slice(0, 14);
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="6" fill="#0ea5e9" />
      <text x="${x + barW / 2}" y="${y - 8}" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">${val}</text>
      <text x="${x + barW / 2}" y="${60 + chartH + 24}" text-anchor="middle" font-size="14" fill="#334155">${escLbl}</text>
    `;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#ffffff" rx="16" />
    <text x="${width / 2}" y="34" text-anchor="middle" font-size="18" font-weight="700" fill="#0f172a">${String(title || 'Data Chart').replace(/[<>&]/g, '')}</text>
    <line x1="${padL}" y1="${60 + chartH}" x2="${width - 30}" y2="${60 + chartH}" stroke="#cbd5e1" stroke-width="2" />
    <line x1="${padL}" y1="60" x2="${padL}" y2="${60 + chartH}" stroke="#cbd5e1" stroke-width="2" />
    ${bars}
  </svg>`;
}

export async function generateExportArtifact(
  kind: ExportFileKind,
  title: string,
  markdownContent: string
): Promise<GeneratedExportArtifact> {
  const safeSlug = String(title || 'zulora-export').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'zulora-export';
  const plainLines = String(markdownContent || '')
    .replace(/```[\s\S]*?```/g, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  const tables = extractMarkdownTables(markdownContent);

  if (kind === 'docx') {
    const children: Paragraph[] = [
      new Paragraph({ text: title || 'Zulora AI Document', heading: HeadingLevel.HEADING_1 })
    ];
    for (const line of plainLines) {
      if (line.startsWith('## ')) {
        children.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
      } else if (line.startsWith('### ')) {
        children.push(new Paragraph({ text: line.slice(4), heading: HeadingLevel.HEADING_3 }));
      } else {
        children.push(new Paragraph({ children: [new TextRun({ text: line.replace(/^[-*]\s+/, '• '), size: 24 })] }));
      }
    }
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    return {
      kind,
      filename: `${safeSlug}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      blob,
      objectUrl: URL.createObjectURL(blob),
      byteSize: blob.size
    };
  }

  if (kind === 'xlsx') {
    const wb = XLSX.utils.book_new();
    if (tables.length) {
      tables.forEach((tbl, idx) => {
        const aoa = [tbl.headers, ...tbl.rows];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        XLSX.utils.book_append_sheet(wb, ws, `Sheet${idx + 1}`);
      });
    } else {
      const ws = XLSX.utils.aoa_to_sheet([['Section', 'Content'], ...plainLines.map((l, i) => [`Line ${i + 1}`, l])]);
      XLSX.utils.book_append_sheet(wb, ws, 'Summary');
    }
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    return {
      kind,
      filename: `${safeSlug}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      blob,
      objectUrl: URL.createObjectURL(blob),
      byteSize: blob.size
    };
  }

  if (kind === 'pptx') {
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    const cover = pptx.addSlide();
    cover.background = { color: '0F172A' };
    cover.addText(title || 'Zulora AI Presentation', { x: 0.7, y: 1.8, w: 8.6, h: 1.5, fontSize: 32, bold: true, color: '38BDF8' });
    cover.addText('Generated by Zulora AI Studio', { x: 0.7, y: 3.4, w: 8.6, h: 0.6, fontSize: 16, color: 'CBD5E1' });

    const chunks: string[][] = [];
    for (let i = 0; i < plainLines.length; i += 6) chunks.push(plainLines.slice(i, i + 6));
    chunks.slice(0, 10).forEach((chunk, idx) => {
      const slide = pptx.addSlide();
      slide.background = { color: 'F8FAFC' };
      slide.addText(`${title || 'Overview'} · Slide ${idx + 2}`, { x: 0.6, y: 0.4, w: 8.8, h: 0.6, fontSize: 22, bold: true, color: '0F172A' });
      slide.addText(chunk.join('\n'), { x: 0.6, y: 1.2, w: 8.8, h: 3.9, fontSize: 14, color: '334155', valign: 'top' });
    });
    const out = await pptx.write({ outputType: 'blob' }) as Blob;
    return {
      kind,
      filename: `${safeSlug}.pptx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      blob: out,
      objectUrl: URL.createObjectURL(out),
      byteSize: out.size
    };
  }

  if (kind === 'pdf') {
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 44;
    const maxW = pageWidth - margin * 2;

    const drawHeaderBanner = () => {
      pdf.setFillColor(15, 23, 42);
      pdf.rect(0, 0, pageWidth, 68, 'F');
      pdf.setFillColor(14, 165, 233);
      pdf.rect(0, 68, pageWidth, 4, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(17);
      const safeTitle = String(title || 'Zulora AI Report').slice(0, 72);
      pdf.text(safeTitle, margin, 36);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.setTextColor(186, 230, 253);
      pdf.text(`Generated by Zulora AI (zulora.in) · ${new Date().toLocaleDateString()}`, margin, 54);
      pdf.setTextColor(30, 41, 59);
    };

    drawHeaderBanner();
    let y = 96;

    const ensureSpace = (neededHeight: number) => {
      if (y + neededHeight > pageHeight - 54) {
        pdf.addPage();
        y = 52;
      }
    };

    const rawLines = String(markdownContent || '')
      .replace(/```[\s\S]*?```/g, '')
      .split(/\r?\n/);

    let lineIdx = 0;
    while (lineIdx < rawLines.length) {
      const trimmed = rawLines[lineIdx].trim();
      if (!trimmed) {
        y += 6;
        lineIdx += 1;
        continue;
      }

      // Render Markdown table cleanly inside PDF
      if (trimmed.includes('|') && lineIdx + 1 < rawLines.length && /^\s*\|?[\s:-]+\|/.test(rawLines[lineIdx + 1])) {
        const parseRow = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        const headers = parseRow(trimmed);
        lineIdx += 2;
        const rows: string[][] = [];
        while (lineIdx < rawLines.length && rawLines[lineIdx].includes('|')) {
          rows.push(parseRow(rawLines[lineIdx]));
          lineIdx += 1;
        }
        const colCount = Math.max(1, headers.length);
        const colW = maxW / colCount;
        ensureSpace(44);

        pdf.setFillColor(224, 242, 254);
        pdf.rect(margin, y - 12, maxW, 20, 'F');
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.setTextColor(15, 23, 42);
        headers.forEach((h, cIdx) => {
          pdf.text(String(h || '').slice(0, 28), margin + cIdx * colW + 4, y + 2);
        });
        y += 20;

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        rows.slice(0, 40).forEach((row, rIdx) => {
          ensureSpace(22);
          if (rIdx % 2 === 1) {
            pdf.setFillColor(248, 250, 252);
            pdf.rect(margin, y - 12, maxW, 18, 'F');
          }
          pdf.setTextColor(51, 65, 85);
          headers.forEach((_, cIdx) => {
            pdf.text(String(row[cIdx] || '').slice(0, 28), margin + cIdx * colW + 4, y + 1);
          });
          y += 18;
        });
        y += 8;
        continue;
      }

      const cleanText = trimmed.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
      if (cleanText.startsWith('# ')) {
        ensureSpace(28);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(15);
        pdf.setTextColor(15, 23, 42);
        pdf.text(cleanText.slice(2), margin, y);
        y += 22;
      } else if (cleanText.startsWith('## ')) {
        ensureSpace(24);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12.5);
        pdf.setTextColor(3, 105, 161);
        pdf.text(cleanText.slice(3), margin, y);
        pdf.setDrawColor(186, 230, 253);
        pdf.line(margin, y + 4, pageWidth - margin, y + 4);
        y += 20;
      } else if (cleanText.startsWith('### ')) {
        ensureSpace(20);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(15, 23, 42);
        pdf.text(cleanText.slice(4), margin, y);
        y += 16;
      } else {
        const isBullet = /^[-*•]\s+/.test(cleanText);
        const bodyText = isBullet ? `•  ${cleanText.replace(/^[-*•]\s+/, '')}` : cleanText;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(10.5);
        pdf.setTextColor(51, 65, 85);
        const wrapped = pdf.splitTextToSize(bodyText, isBullet ? maxW - 14 : maxW) as string[];
        for (const wLine of wrapped) {
          ensureSpace(16);
          pdf.text(wLine, isBullet ? margin + 10 : margin, y);
          y += 15;
        }
        y += 3;
      }
      lineIdx += 1;
    }

    const pageCount = pdf.getNumberOfPages();
    for (let p = 1; p <= pageCount; p += 1) {
      pdf.setPage(p);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(148, 163, 184);
      pdf.text(`Zulora AI · zulora.in`, margin, pageHeight - 24);
      pdf.text(`Page ${p} of ${pageCount}`, pageWidth - margin - 52, pageHeight - 24);
    }

    const blob = pdf.output('blob');
    return {
      kind,
      filename: `${safeSlug}.pdf`,
      mimeType: 'application/pdf',
      blob,
      objectUrl: URL.createObjectURL(blob),
      byteSize: blob.size
    };
  }

  // Vector SVG chart artifact derived from table numeric columns or sample points
  const firstTable = tables[0];
  let labels = ['Metric A', 'Metric B', 'Metric C', 'Metric D'];
  let values = [24, 58, 42, 76];
  if (firstTable && firstTable.rows.length) {
    labels = firstTable.rows.map(r => r[0] || 'Item');
    values = firstTable.rows.map(r => {
      const numericCell = r.slice(1).find(cell => /-?\d+(?:\.\d+)?/.test(cell));
      const m = numericCell?.match(/-?\d+(?:\.\d+)?/);
      return m ? Number(m[0]) : 0;
    });
  }
  const svg = buildBarChartSvg(title || 'Data Chart', labels, values);
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  return {
    kind: 'chart',
    filename: `${safeSlug}-chart.svg`,
    mimeType: 'image/svg+xml',
    blob,
    objectUrl: URL.createObjectURL(blob),
    byteSize: blob.size,
    previewSvg: svg
  };
}

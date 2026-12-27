/**
 * Multi-format exporter (.docx, .pdf, .txt) and HTML preview generator.
 * Pure-JS port of backend/app/exporter.py.
 */
import path from 'node:path';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { Block, DetectedEntity } from '../types';

export interface ExportNote {
  title: string;
  content: string;
  category?: string;
  created_at?: string;
}

export interface ExportDocumentRequest {
  doc_id?: string | null;
  filename?: string;
  format?: 'docx' | 'pdf' | 'txt';
  redaction_mode?: 'restorable' | 'permanent';
  include_hidden?: boolean;
  include_annotations?: boolean;
  blocks?: Block[];
  entities?: DetectedEntity[];
  notes?: ExportNote[];
}

export function sanitizeExportFilename(rawName: string, ext: string): string {
  const base = path.basename(rawName || 'document');
  const stem = base.replace(/\.[^/.]+$/, '');
  const safe = stem.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '') || 'document';
  return `redacted-${safe}.${ext}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function eligibleBlocks(blocks: Block[], includeHidden: boolean): Block[] {
  return blocks.filter(
    (b) =>
      b.visibility === 'visible' ||
      (includeHidden && (b.visibility === 'hidden' || b.visibility === 'metadata'))
  );
}

function blockSegments(
  block: Block,
  entities: DetectedEntity[],
  redactionMode: 'restorable' | 'permanent'
): Array<['text' | 'redacted', string]> {
  const active = entities
    .filter(
      (e) =>
        e.block_id === block.id &&
        e.is_active &&
        e.start >= 0 &&
        e.end > e.start &&
        e.end <= block.text.length
    )
    .sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

  const segments: Array<['text' | 'redacted', string]> = [];
  let cursor = 0;
  for (const ent of active) {
    if (ent.start < cursor) continue;
    if (ent.start > cursor) {
      segments.push(['text', block.text.slice(cursor, ent.start)]);
    }
    const replacement =
      redactionMode === 'permanent' ? '████' : ent.placeholder || '[PROTECTED]';
    segments.push(['redacted', replacement]);
    cursor = ent.end;
  }
  if (cursor < block.text.length) {
    segments.push(['text', block.text.slice(cursor)]);
  }
  if (segments.length === 0) {
    segments.push(['text', block.text]);
  }
  return segments;
}

function redactionCounts(entities: DetectedEntity[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of entities) {
    if (!e.is_active) continue;
    counts.set(e.type, (counts.get(e.type) || 0) + 1);
  }
  return counts;
}

function exportTxt(req: ExportDocumentRequest): Uint8Array {
  const filename = req.filename || 'document';
  const mode = req.redaction_mode || 'restorable';
  const blocks = eligibleBlocks(req.blocks || [], Boolean(req.include_hidden));
  const counts = redactionCounts(req.entities || []);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const modeLabel =
    mode === 'permanent'
      ? 'Permanent Redaction'
      : 'Restorable Placeholders ([TYPE N])';

  const lines: string[] = [
    `PROCESSED LEGAL DOCUMENT: ${filename}`,
    `Protection Mode: ${modeLabel}`,
    `Active Redactions: ${total}`,
    '='.repeat(72),
    '',
  ];

  for (const b of blocks) {
    const rendered = blockSegments(b, req.entities || [], mode)
      .map(([, t]) => t)
      .join('');
    if (b.type === 'heading') {
      lines.push(rendered.toUpperCase());
      lines.push('-'.repeat(Math.min(rendered.length, 60)));
    } else {
      lines.push(rendered);
    }
    lines.push('');
  }

  if (req.include_annotations !== false) {
    lines.push('='.repeat(72));
    lines.push('ANNOTATIONS & REDACTION SUMMARY');
    lines.push('-'.repeat(72));
    if (counts.size > 0) {
      const items = [...counts.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      lines.push(`Redacted Entities by Type: ${items}`);
    } else {
      lines.push('Redacted Entities by Type: None');
    }
    lines.push('');

    const notes = req.notes || [];
    if (notes.length > 0) {
      lines.push(`Case Notes & Annotations (${notes.length}):`);
      lines.push('');
      notes.forEach((n, idx) => {
        const cat = n.category || 'General';
        const dt = n.created_at ? ` | ${n.created_at}` : '';
        lines.push(`[${idx + 1}] ${n.title} (${cat}${dt})`);
        lines.push(n.content);
        lines.push('');
      });
    }
  }

  return new TextEncoder().encode(lines.join('\n'));
}

async function exportDocx(req: ExportDocumentRequest): Promise<Uint8Array> {
  const filename = req.filename || 'document';
  const mode = req.redaction_mode || 'restorable';
  const blocks = eligibleBlocks(req.blocks || [], Boolean(req.include_hidden));
  const counts = redactionCounts(req.entities || []);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const modeLabel =
    mode === 'permanent'
      ? 'Permanent Redaction'
      : 'Restorable Placeholders ([TYPE N])';

  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({ text: `Processed Document: ${filename}`, bold: true }),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Protection Mode: ${modeLabel}  |  Active Redactions: ${total}`,
          size: 19,
          color: '475569',
        }),
      ],
    }),
    new Paragraph({ text: '' }),
  ];

  for (const b of blocks) {
    const segs = blockSegments(b, req.entities || [], mode);
    const runs = segs.map(([kind, text]) =>
      kind === 'redacted'
        ? new TextRun({
            text,
            bold: true,
            color: mode === 'permanent' ? '0F172A' : '92400E',
            shading: {
              fill: mode === 'permanent' ? '0F172A' : 'FEF3C7',
            },
          })
        : new TextRun({ text, size: 21, color: '1E293B' })
    );
    children.push(
      new Paragraph({
        heading: b.type === 'heading' ? HeadingLevel.HEADING_2 : undefined,
        spacing: { after: 120 },
        children: runs,
      })
    );
  }

  if (req.include_annotations !== false) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: true,
        children: [new TextRun({ text: 'Annotations & Redaction Summary' })],
      })
    );
    const summaryText =
      counts.size > 0
        ? `Redacted Entities by Type: ${[...counts.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')}`
        : 'Redacted Entities by Type: None';
    children.push(new Paragraph({ text: summaryText }));

    const notes = req.notes || [];
    if (notes.length > 0) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          children: [
            new TextRun({ text: `Case Notes & Lawyer Annotations (${notes.length})` }),
          ],
        })
      );
      notes.forEach((n, idx) => {
        const cat = n.category || 'General';
        const dt = n.created_at ? ` · ${n.created_at}` : '';
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: `${idx + 1}. ${n.title} [${cat}${dt}]`,
                bold: true,
                color: '312E81',
              }),
            ],
          })
        );
        children.push(
          new Paragraph({
            indent: { left: 280 },
            spacing: { after: 120 },
            text: n.content,
          })
        );
      });
    }
  }

  const doc = new Document({ sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  return new Uint8Array(buf);
}

/** pdf-lib StandardFonts only support WinAnsi; replace unsupported chars safely. */
function toWinAnsi(text: string): string {
  return text
    .replace(/█/g, '#')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine) {
      out.push('');
      continue;
    }
    const words = rawLine.split(/\s+/);
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (next.length > maxChars && line) {
        out.push(line);
        line = w;
      } else {
        line = next;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

async function exportPdf(req: ExportDocumentRequest): Promise<Uint8Array> {
  const filename = req.filename || 'document';
  const mode = req.redaction_mode || 'restorable';
  const blocks = eligibleBlocks(req.blocks || [], Boolean(req.include_hidden));
  const counts = redactionCounts(req.entities || []);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const modeLabel =
    mode === 'permanent'
      ? 'Permanent Redaction'
      : 'Restorable Placeholders ([TYPE N])';

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(toWinAnsi(`Processed Document - ${filename}`));
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 50;
  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawLines = (
    text: string,
    opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gapAfter?: number } = {}
  ) => {
    const size = opts.size ?? 10;
    const f = opts.bold ? boldFont : font;
    const color = opts.color ?? rgb(0.11, 0.13, 0.18);
    const maxChars = Math.max(40, Math.floor((pageWidth - margin * 2) / (size * 0.52)));
    for (const line of wrapText(toWinAnsi(text), maxChars)) {
      ensureSpace(size + 5);
      if (line) {
        page.drawText(line, { x: margin, y, size, font: f, color });
      }
      y -= size + 4;
    }
    if (opts.gapAfter) y -= opts.gapAfter;
  };

  drawLines(`Processed Document: ${filename}`, { size: 14, bold: true, gapAfter: 4 });
  drawLines(`Protection Mode: ${modeLabel} | Active Redactions: ${total}`, {
    size: 9,
    color: rgb(0.33, 0.38, 0.44),
    gapAfter: 12,
  });

  for (const b of blocks) {
    const rendered = blockSegments(b, req.entities || [], mode)
      .map(([kind, t]) => (kind === 'redacted' && mode === 'permanent' ? '[REDACTED]' : t))
      .join('');
    drawLines(rendered, {
      size: b.type === 'heading' ? 11.5 : 10,
      bold: b.type === 'heading',
      gapAfter: b.type === 'heading' ? 4 : 6,
    });
  }

  if (req.include_annotations !== false) {
    y -= 10;
    drawLines('Annotations & Redaction Summary', { size: 12, bold: true, gapAfter: 4 });
    const summaryText =
      counts.size > 0
        ? `Redacted Entities by Type: ${[...counts.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')}`
        : 'Redacted Entities by Type: None';
    drawLines(summaryText, { size: 9.5, gapAfter: 8 });

    for (const [idx, n] of (req.notes || []).entries()) {
      const cat = n.category || 'General';
      const dt = n.created_at ? ` | ${n.created_at}` : '';
      drawLines(`${idx + 1}. ${n.title} [${cat}${dt}]`, {
        size: 10,
        bold: true,
        color: rgb(0.19, 0.18, 0.51),
        gapAfter: 2,
      });
      drawLines(n.content, { size: 9.5, gapAfter: 6 });
    }
  }

  return await pdfDoc.save();
}

export async function exportProcessedDocument(
  req: ExportDocumentRequest
): Promise<{ payload: Uint8Array; mediaType: string; filename: string }> {
  const fmt = req.format || 'docx';
  const outFilename = sanitizeExportFilename(req.filename || 'document', fmt);
  if (fmt === 'docx') {
    return {
      payload: await exportDocx(req),
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      filename: outFilename,
    };
  }
  if (fmt === 'pdf') {
    return {
      payload: await exportPdf(req),
      mediaType: 'application/pdf',
      filename: outFilename,
    };
  }
  return {
    payload: exportTxt(req),
    mediaType: 'text/plain; charset=utf-8',
    filename: outFilename,
  };
}

export function previewProcessedDocument(req: ExportDocumentRequest): {
  payload: Uint8Array;
  mediaType: string;
} {
  const mode = req.redaction_mode || 'restorable';
  const blocks = eligibleBlocks(req.blocks || [], Boolean(req.include_hidden));
  const bodyParts: string[] = [];
  for (const b of blocks) {
    const segs = blockSegments(b, req.entities || [], mode);
    const line = segs
      .map(([kind, seg]) =>
        kind === 'redacted'
          ? `<span class="tok">${escapeHtml(seg)}</span>`
          : escapeHtml(seg).replace(/\n/g, '<br/>')
      )
      .join('');
    const tag = b.type === 'heading' ? 'h2' : 'p';
    bodyParts.push(`<${tag}>${line || '&nbsp;'}</${tag}>`);
  }

  const css =
    "body{font-family:'Segoe UI',system-ui,-apple-system,sans-serif;color:#18212f;background:#f4f5f7;margin:0;padding:18px;line-height:1.45;font-size:11pt;}" +
    '.page{background:#fff;max-width:8.27in;padding:0.6in;margin:0 auto;box-shadow:0 1px 3px rgba(0,0,0,.08);box-sizing:border-box;}' +
    'h2{color:inherit;margin:.8em 0 .35em;line-height:1.25;}' +
    'p{margin:0 0 .5em;min-height:1em;}' +
    '.tok{background:#e3f2ee;color:#0a5246;border:1px solid #a7d7cb;border-radius:3px;padding:0 3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em;font-weight:600;}';

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="page">${bodyParts.join('')}</div></body></html>`;
  return {
    payload: new TextEncoder().encode(html),
    mediaType: 'text/html; charset=utf-8',
  };
}

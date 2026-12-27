/**
 * Multi-format document intake & parser (.txt, .docx, .xlsx, .pdf) using pure JS
 * libraries so it runs in Node.js 22 with zero Python or native dependencies.
 * Mirrors backend/app/parser/intake.py.
 */
import crypto from 'node:crypto';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { extractText, getDocumentProxy } from 'unpdf';
import { Block, DocumentIR, MetadataItem, ParseReport } from '../types';

interface ParsedOutput {
  blocks: Block[];
  metadata: MetadataItem[];
  warnings: string[];
  hiddenCount: number;
}

const MAX_BYTES = 25 * 1024 * 1024;

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function parseTxt(content: Uint8Array): ParsedOutput {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const text = decoder.decode(content);
  let paragraphs = text
    .split(/\r?\n\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) {
    paragraphs = text
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);
  }
  const blocks: Block[] = paragraphs.map((p, idx) => ({
    id: `txt_b_${idx}`,
    type: 'paragraph',
    text: p,
    visibility: 'visible',
    locator: { line_block: idx },
    order: idx,
  }));
  return { blocks, metadata: [], warnings: [], hiddenCount: 0 };
}

function extractXmlTagText(xml: string, tagRegex: RegExp): string[] {
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(xml)) !== null) {
    const inner = m[1] || '';
    const runs: string[] = [];
    const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      runs.push(decodeXmlEntities(tm[1]));
    }
    const text = runs.join('').trim();
    if (text) results.push(text);
  }
  return results;
}

async function parseDocx(content: Uint8Array): Promise<ParsedOutput> {
  const zip = await JSZip.loadAsync(content);
  const blocks: Block[] = [];
  const metadata: MetadataItem[] = [];
  const warnings: string[] = [];
  let hiddenCount = 0;
  let order = 0;

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Missing word/document.xml in DOCX archive');
  }
  const docXml = await docXmlFile.async('string');

  // Extract visible paragraphs
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  const paragraphs = extractXmlTagText(docXml, pRe);
  paragraphs.forEach((text, i) => {
    blocks.push({
      id: `docx_p_${i}`,
      type: 'paragraph',
      text,
      visibility: 'visible',
      locator: { paragraph_index: i },
      order: order++,
    });
  });

  // Tracked deletions (<w:delText>)
  const delRe = /<w:delText(?:\s[^>]*)?>([\s\S]*?)<\/w:delText>/g;
  let dm: RegExpExecArray | null;
  let delIdx = 0;
  while ((dm = delRe.exec(docXml)) !== null) {
    const txt = decodeXmlEntities(dm[1]).trim();
    if (txt) {
      hiddenCount++;
      blocks.push({
        id: `docx_del_${delIdx++}`,
        type: 'tracked_deletion',
        text: txt,
        visibility: 'deleted',
        locator: { source: 'tracked_changes' },
        order: order++,
      });
    }
  }
  if (delIdx > 0) {
    warnings.push(`Found ${delIdx} tracked deletion(s) in the document.`);
  }

  // Comments
  const commentsFile = zip.file('word/comments.xml');
  if (commentsFile) {
    const commentsXml = await commentsFile.async('string');
    const comments = extractXmlTagText(
      commentsXml,
      /<w:comment(?:\s[^>]*)?>([\s\S]*?)<\/w:comment>/g
    );
    comments.forEach((txt, i) => {
      hiddenCount++;
      blocks.push({
        id: `docx_comment_${i}`,
        type: 'comment',
        text: txt,
        visibility: 'hidden',
        locator: { source: 'comment', comment_index: i },
        order: order++,
      });
    });
    if (comments.length > 0) {
      warnings.push(`Found ${comments.length} comment(s) in the document.`);
    }
  }

  // Core metadata
  const coreFile = zip.file('docProps/core.xml');
  if (coreFile) {
    const coreXml = await coreFile.async('string');
    const metaFields: Array<[string, RegExp]> = [
      ['author', /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/],
      ['title', /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/],
      ['subject', /<dc:subject[^>]*>([\s\S]*?)<\/dc:subject>/],
      ['last_modified_by', /<cp:lastModifiedBy[^>]*>([\s\S]*?)<\/cp:lastModifiedBy>/],
    ];
    for (const [key, rx] of metaFields) {
      const m = rx.exec(coreXml);
      if (m && m[1].trim()) {
        metadata.push({
          key,
          value: decodeXmlEntities(m[1].trim()),
          source: 'document_properties',
        });
      }
    }
  }

  // Headers / footers
  const hfNames = Object.keys(zip.files).filter((n) =>
    /^word\/(header|footer)\d*\.xml$/i.test(n)
  );
  for (const name of hfNames) {
    const xml = await zip.file(name)!.async('string');
    const texts = extractXmlTagText(xml, /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g);
    texts.forEach((txt, i) => {
      blocks.push({
        id: `docx_${name.replace(/[^a-z0-9]/gi, '_')}_${i}`,
        type: name.includes('header') ? 'header' : 'footer',
        text: txt,
        visibility: 'visible',
        locator: { source: name },
        order: order++,
      });
    });
  }

  return { blocks, metadata, warnings, hiddenCount };
}

function parseXlsx(content: Uint8Array): ParsedOutput {
  const wb = XLSX.read(content, { type: 'array' });
  const blocks: Block[] = [];
  const metadata: MetadataItem[] = [];
  const warnings: string[] = [];
  let hiddenCount = 0;
  let order = 0;

  if (wb.Props) {
    if (wb.Props.Author) {
      metadata.push({
        key: 'author',
        value: wb.Props.Author,
        source: 'workbook_properties',
      });
    }
    if (wb.Props.Title) {
      metadata.push({
        key: 'title',
        value: wb.Props.Title,
        source: 'workbook_properties',
      });
    }
  }

  const sheetMeta = wb.Workbook?.Sheets || [];
  wb.SheetNames.forEach((sheetName, sIdx) => {
    const ws = wb.Sheets[sheetName];
    const isHidden = Boolean(sheetMeta[sIdx]?.Hidden);
    if (isHidden) {
      hiddenCount++;
      warnings.push(`Worksheet "${sheetName}" is hidden.`);
    }

    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
    });
    rows.forEach((row, rIdx) => {
      const vals = row
        .map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
        .filter(Boolean);
      if (vals.length === 0) return;
      blocks.push({
        id: `xlsx_s${sIdx}_r${rIdx}`,
        type: 'row',
        text: vals.join(' | '),
        visibility: isHidden ? 'hidden' : 'visible',
        locator: { sheet: sheetName, row: rIdx + 1, page: sIdx + 1 },
        order: order++,
      });
    });
  });

  return { blocks, metadata, warnings, hiddenCount };
}

async function parsePdf(content: Uint8Array): Promise<ParsedOutput> {
  const blocks: Block[] = [];
  const metadata: MetadataItem[] = [];
  const warnings: string[] = [];
  let order = 0;

  const pdf = await getDocumentProxy(new Uint8Array(content));
  const { totalPages, text: pages } = await extractText(pdf, { mergePages: false });

  try {
    const meta = await pdf.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    for (const k of ['Title', 'Author', 'Subject', 'Creator', 'Producer']) {
      if (typeof info[k] === 'string' && info[k]) {
        metadata.push({
          key: k.toLowerCase(),
          value: info[k] as string,
          source: 'pdf_metadata',
        });
      }
    }
  } catch {
    // Non-fatal metadata error
  }

  let scannedPages = 0;
  for (let i = 0; i < pages.length; i++) {
    const pageText = (pages[i] || '').trim();
    if (!pageText) {
      scannedPages++;
      blocks.push({
        id: `pdf_p${i + 1}_scanned`,
        type: 'scanned_page',
        text: `[Page ${i + 1} has no selectable text]`,
        visibility: 'hidden',
        locator: {
          page: i + 1,
          gate_block_reason: `Page ${i + 1} appears to be a scanned image without selectable text and cannot be screened automatically.`,
        },
        order: order++,
      });
      continue;
    }

    const paras = pageText
      .split(/\r?\n\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    const items = paras.length > 0 ? paras : [pageText];
    items.forEach((p, pIdx) => {
      blocks.push({
        id: `pdf_p${i + 1}_b${pIdx}`,
        type: 'paragraph',
        text: p,
        visibility: 'visible',
        locator: { page: i + 1, block: pIdx },
        order: order++,
      });
    });
  }

  if (scannedPages > 0) {
    warnings.push(`${scannedPages} of ${totalPages} page(s) contain no selectable text.`);
  }

  return { blocks, metadata, warnings, hiddenCount: scannedPages };
}

export async function intakeFile(
  filename: string,
  content: Uint8Array
): Promise<DocumentIR> {
  const docId = `doc_${crypto.randomBytes(5).toString('hex')}`;
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const sizeBytes = content.byteLength;

  const lowerName = (filename || '').toLowerCase();
  let fmt: DocumentIR['source']['format'] = 'unknown';
  if (lowerName.endsWith('.docx')) fmt = 'docx';
  else if (lowerName.endsWith('.xlsx')) fmt = 'xlsx';
  else if (lowerName.endsWith('.pdf')) fmt = 'pdf';
  else if (lowerName.endsWith('.txt')) fmt = 'txt';

  if (fmt === 'unknown') {
    return {
      doc_id: docId,
      source: { format: 'unknown', filename, size_bytes: sizeBytes, sha256, pages_or_sheets: 1 },
      metadata: [],
      blocks: [],
      report: {
        status: 'BLOCKED',
        summary: 'Unsupported file format.',
        pages_or_sheets: 1,
        total_blocks: 0,
        warnings: [],
        hidden_items_count: 0,
        gate_reason: 'Only .docx, .xlsx, .pdf, and .txt files are accepted for safe parsing.',
      },
    };
  }

  if (sizeBytes === 0) {
    return {
      doc_id: docId,
      source: { format: fmt, filename, size_bytes: sizeBytes, sha256, pages_or_sheets: 1 },
      metadata: [],
      blocks: [],
      report: {
        status: 'BLOCKED',
        summary: 'File is empty.',
        pages_or_sheets: 1,
        total_blocks: 0,
        warnings: [],
        hidden_items_count: 0,
        gate_reason: 'Zero bytes received. Cannot process an empty document.',
      },
    };
  }

  if (sizeBytes > MAX_BYTES) {
    return {
      doc_id: docId,
      source: { format: fmt, filename, size_bytes: sizeBytes, sha256, pages_or_sheets: 1 },
      metadata: [],
      blocks: [],
      report: {
        status: 'BLOCKED',
        summary: 'File exceeds size limit.',
        pages_or_sheets: 1,
        total_blocks: 0,
        warnings: [],
        hidden_items_count: 0,
        gate_reason: 'Document is larger than 25MB safety threshold.',
      },
    };
  }

  let parsed: ParsedOutput;
  try {
    if (fmt === 'docx') parsed = await parseDocx(content);
    else if (fmt === 'xlsx') parsed = parseXlsx(content);
    else if (fmt === 'pdf') parsed = await parsePdf(content);
    else parsed = parseTxt(content);
  } catch {
    return {
      doc_id: docId,
      source: { format: fmt, filename, size_bytes: sizeBytes, sha256, pages_or_sheets: 1 },
      metadata: [],
      blocks: [],
      report: {
        status: 'BLOCKED',
        summary: 'Extraction failure.',
        pages_or_sheets: 1,
        total_blocks: 0,
        warnings: [],
        hidden_items_count: 0,
        gate_reason: `The ${fmt.toUpperCase()} file could not be read. It may be corrupted, password-protected or not a genuine ${fmt.toUpperCase()} file.`,
      },
    };
  }

  const blockReasons: string[] = [];
  for (const b of parsed.blocks) {
    const r = b.locator?.gate_block_reason;
    if (typeof r === 'string' && r && !blockReasons.includes(r)) {
      blockReasons.push(r);
    }
  }

  let status: ParseReport['status'];
  let gateReason: string | null = null;
  let summary: string;

  if (parsed.blocks.length === 0) {
    status = 'BLOCKED';
    gateReason = 'No extractable text or structure found in document.';
    summary = 'File contained zero readable text blocks.';
  } else if (blockReasons.length > 0) {
    status = 'BLOCKED';
    gateReason =
      blockReasons.slice(0, 5).join(' ') +
      (blockReasons.length > 5 ? ` (and ${blockReasons.length - 5} more)` : '');
    summary = `Document blocked: ${blockReasons.length} part(s) could not be screened safely.`;
  } else if (parsed.warnings.length > 0) {
    status = 'READY_WITH_WARNINGS';
    summary = `Document ready with warnings: ${parsed.blocks.length} blocks extracted.`;
  } else {
    status = 'READY';
    summary = `Document ready: ${parsed.blocks.length} blocks extracted.`;
  }

  const pages = Math.max(
    1,
    new Set(
      parsed.blocks
        .map((b) => b.locator?.page)
        .filter((p): p is number => typeof p === 'number')
    ).size
  );

  return {
    doc_id: docId,
    source: {
      format: fmt,
      filename,
      size_bytes: sizeBytes,
      sha256,
      pages_or_sheets: pages,
    },
    metadata: parsed.metadata,
    blocks: parsed.blocks,
    report: {
      status,
      summary,
      pages_or_sheets: pages,
      total_blocks: parsed.blocks.length,
      warnings: parsed.warnings,
      hidden_items_count: parsed.hiddenCount,
      gate_reason: gateReason,
    },
  };
}

import { Block, DetectedEntity, GDPRCategory, LegalNote } from './types';

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || '';

export const GDPR_CATEGORY_META: Record<
  GDPRCategory,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  ORDINARY_PERSONAL: {
    label: 'Personal Data',
    shortLabel: 'Personal Data',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  SPECIAL_CATEGORY: {
    label: 'Special Category Data',
    shortLabel: 'Special Category',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  CRIMINAL_OFFENCE: {
    label: 'Criminal Background Data',
    shortLabel: 'Criminal',
    badgeClass: 'bg-red-100 text-red-900 border-red-300',
  },
  CORPORATE_BUSINESS: {
    label: 'Corporate & Business Info',
    shortLabel: 'Corporate Info',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  CUSTOM: {
    label: 'Custom Annotation',
    shortLabel: 'Custom',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
};

export function inferGDPRCategory(entityType: string): GDPRCategory {
  const t = (entityType || '').toUpperCase();
  if (t === 'HEALTH_DATA' || t === 'BIOMETRIC_GENETIC' || t === 'SPECIAL_CATEGORY') {
    return 'SPECIAL_CATEGORY';
  }
  if (t === 'CRIMINAL_DATA') return 'CRIMINAL_OFFENCE';
  if (
    t === 'ORGANISATION' ||
    t === 'ORGANIZATION' ||
    t === 'COMPANY_REG_NUMBER' ||
    t === 'COMPANY_VALUATION' ||
    t === 'BUSINESS_INFO'
  ) {
    return 'CORPORATE_BUSINESS';
  }
  if (t === 'CUSTOM' || t.startsWith('CUSTOM:')) return 'CUSTOM';
  return 'ORDINARY_PERSONAL';
}

export function getEntityGDPRCategory(ent: Pick<DetectedEntity, 'type' | 'gdpr_category'>): GDPRCategory {
  return ent.gdpr_category || inferGDPRCategory(ent.type);
}

export interface RestoreResult {
  restoredText: string;
  totalPlaceholders: number;
  restoredCount: number;
  unrestoredTokens: string[];
}

/**
 * Generates protected document text with typed semantic placeholders (e.g. [PERSON 1], [ORG 2]).
 * Replaces active entities from right to left so substring indices remain valid.
 */
export function generateProtectedBlockText(
  block: Block,
  entities: DetectedEntity[]
): string {
  const blockEntities = entities
    .filter((e) => e.block_id === block.id && e.is_active)
    .sort((a, b) => b.start - a.start);

  let text = block.text;

  for (const ent of blockEntities) {
    const replacement = ent.placeholder || '[PROTECTED]';
    text = text.substring(0, ent.start) + replacement + text.substring(ent.end);
  }

  return text;
}

/**
 * Builds the full redacted document text to be transmitted to the AI Assistant or downloaded.
 * Excludes hidden blocks unless lawyer opted in.
 */
export function compileProtectedDocument(
  blocks: Block[],
  entities: DetectedEntity[],
  includeHidden: boolean = false
): string {
  const eligibleBlocks = blocks.filter((b) => {
    if (b.visibility === 'visible') return true;
    if (includeHidden && (b.visibility === 'hidden' || b.visibility === 'metadata')) {
      return true;
    }
    return false;
  });

  return eligibleBlocks
    .map((b) => generateProtectedBlockText(b, entities))
    .join('\n\n');
}

/**
 * Generates the next sequential typed placeholder for newly added manual highlights.
 * Universal fallback: works for any standard or custom legal entity type.
 */
export function generateTypedPlaceholder(
  entityType: string = 'PERSON',
  existingEntities: DetectedEntity[] = []
): string {
  let prefix = entityType.replace(/^CUSTOM:/i, '').replace(/_/g, ' ').trim().toUpperCase();
  if (prefix === 'ORGANISATION' || prefix === 'ORGANIZATION') prefix = 'ORG';
  else if (prefix === 'ACCOUNT NUMBER') prefix = 'ACCOUNT';
  else if (prefix === 'MONETARY AMOUNT') prefix = 'AMOUNT';
  else if (prefix === 'PHYSICAL ADDRESS') prefix = 'ADDRESS';
  else if (prefix === 'UK POSTCODE') prefix = 'POSTCODE';
  else if (prefix === 'MATTER REF') prefix = 'MATTER';
  else if (prefix === 'DATE OF BIRTH' || prefix === 'DOCUMENT DATE') prefix = 'DATE';
  else if (prefix === 'SWIFT BIC') prefix = 'SWIFT';
  else if (prefix === 'ROUTING CODE') prefix = 'ROUTING CODE';
  else if (prefix === 'IBAN') prefix = 'IBAN';
  else if (prefix === 'MRZ') prefix = 'MRZ';
  else if (prefix === 'IHS REFERENCE' || prefix === 'IHS REF') prefix = 'IHS';
  else if (prefix === 'CREDIT CARD' || prefix === 'CARD') prefix = 'CARD';
  else if (prefix === 'REFERENCE' || prefix === 'REF') prefix = 'REF';
  else if (prefix === 'HEALTH DATA') prefix = 'HEALTH';
  else if (prefix === 'OPINION ALLEGATION') prefix = 'OPINION';
  else if (prefix === 'INDIRECT IDENTIFIER') prefix = 'INDIRECT ID';
  else if (prefix === 'PERSONAL ATTRIBUTE') prefix = 'ATTRIBUTE';
  else if (prefix === 'COMPANY REG NUMBER') prefix = 'COMPANY REG';
  else if (prefix === 'COMPANY VALUATION') prefix = 'VALUATION';
  else if (prefix === 'BUSINESS INFO') prefix = 'BUSINESS INFO';
  else if (prefix === 'SPECIAL CATEGORY') prefix = 'SPECIAL CATEGORY';
  else if (prefix === 'CRIMINAL DATA') prefix = 'CRIMINAL';
  else if (prefix === 'BIOMETRIC GENETIC') prefix = 'BIOMETRIC';

  const sameTypeCount = existingEntities.filter((e) => {
    const ph = e.placeholder || '';
    return ph.startsWith(`[${prefix} `) || e.type.toUpperCase() === entityType.toUpperCase();
  }).length;

  return `[${prefix} ${sameTypeCount + 1}]`;
}

/**
 * Backwards compatibility helper for existing manual highlight triggers.
 */
export function generateNextJargon(existingEntities: DetectedEntity[]): string {
  return generateTypedPlaceholder('PERSON', existingEntities);
}

/**
 * Restores AI-generated text containing typed placeholders back to original legal entities.
 * Returns the restored text, count of restored tokens, and list of any unrestored tokens.
 */
export function restoreProtectedText(
  aiText: string,
  entities: DetectedEntity[]
): RestoreResult {
  if (!aiText) {
    return { restoredText: '', totalPlaceholders: 0, restoredCount: 0, unrestoredTokens: [] };
  }

  // Find all placeholder tokens present in the AI text
  const placeholderRegex = /(?:\[[A-Z_\s0-9]+\]|XXX_\d+|XYZ_\d+)/g;
  const matches = aiText.match(placeholderRegex) || [];
  const totalPlaceholders = matches.length;

  let restoredText = aiText;
  let restoredCount = 0;

  // Build a unique map of placeholder -> original text for active entities
  const placeholderMap = new Map<string, string>();
  for (const ent of entities) {
    if (ent.is_active && ent.placeholder && ent.text) {
      if (!placeholderMap.has(ent.placeholder)) {
        placeholderMap.set(ent.placeholder, ent.text);
      }
    }
  }

  // Sort placeholders by length descending to prevent partial substring collisions
  const sortedPlaceholders = Array.from(placeholderMap.keys()).sort((a, b) => b.length - a.length);

  for (const ph of sortedPlaceholders) {
    const originalText = placeholderMap.get(ph)!;
    if (restoredText.includes(ph)) {
      const occurrences = (restoredText.match(new RegExp(escapeRegExp(ph), 'g')) || []).length;
      restoredCount += occurrences;
      restoredText = restoredText.split(ph).join(originalText);
    }
  }

  // Check for any remaining unrestored tokens
  const remainingMatches = restoredText.match(placeholderRegex) || [];
  const unrestoredTokens = Array.from(new Set(remainingMatches));

  return {
    restoredText,
    totalPlaceholders,
    restoredCount,
    unrestoredTokens,
  };
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Browser download helper for text/markdown files.
 */
export function downloadTextFile(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Shared CSV export for detected entities so every export entry point uses identical columns.
 */
export function buildEntitiesCSV(entities: DetectedEntity[]): string {
  const headers = ['Entity ID', 'Original Text', 'Type', 'Data Category', 'Placeholder', 'Status', 'Origin'];
  const rows = entities.map((e) => [
    e.id,
    `"${e.text.replace(/"/g, '""')}"`,
    e.type,
    GDPR_CATEGORY_META[getEntityGDPRCategory(e)].shortLabel,
    e.placeholder,
    e.is_active ? 'Masked' : 'Unmasked',
    e.is_manual ? 'Manual' : 'Auto',
  ]);
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Shared Markdown compiler for case notes.
 */
export function buildNotesMarkdown(notes: LegalNote[]): string {
  return notes
    .map((n) => `# ${n.title} (${n.category || 'General'})\n*${n.created_at}*\n\n${n.content}\n\n---\n`)
    .join('\n');
}

/**
 * Exports the processed document in .docx, .pdf, or .txt via the backend exporter,
 * preserving active redactions and lawyer annotations/notes.
 */
export async function fetchFormattedPreview(params: {
  docId?: string;
  filename: string;
  redactionMode?: 'restorable' | 'permanent';
  includeHidden?: boolean;
  blocks: Block[];
  entities: DetectedEntity[];
}): Promise<{ kind: 'pdf'; blob: Blob } | { kind: 'html'; html: string }> {
  const res = await fetch(`${BACKEND_URL}/api/documents/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      doc_id: params.docId,
      filename: params.filename || 'document',
      format: 'pdf',
      redaction_mode: params.redactionMode ?? 'restorable',
      include_hidden: params.includeHidden ?? false,
      include_annotations: false,
      blocks: params.blocks,
      entities: params.entities,
      notes: [],
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Preview failed (${res.status})`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    return { kind: 'pdf', blob: await res.blob() };
  }
  return { kind: 'html', html: await res.text() };
}

export async function fetchProcessedDocumentBlob(params: {
  docId?: string;
  filename: string;
  format: 'docx' | 'pdf' | 'txt';
  redactionMode: 'restorable' | 'permanent';
  includeHidden?: boolean;
  includeAnnotations?: boolean;
  blocks: Block[];
  entities: DetectedEntity[];
  notes?: LegalNote[];
}): Promise<Blob> {
  const res = await fetch(`${BACKEND_URL}/api/documents/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      doc_id: params.docId,
      filename: params.filename || 'document',
      format: params.format,
      redaction_mode: params.redactionMode,
      include_hidden: params.includeHidden ?? false,
      include_annotations: params.includeAnnotations ?? true,
      blocks: params.blocks,
      entities: params.entities,
      notes: (params.notes || []).map((n) => ({
        title: n.title,
        content: n.content,
        category: n.category || 'General',
        created_at: n.created_at || '',
      })),
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Export failed (${res.status})`);
  }

  return res.blob();
}

export async function downloadProcessedDocument(params: {
  docId?: string;
  filename: string;
  format: 'docx' | 'pdf' | 'txt';
  redactionMode: 'restorable' | 'permanent';
  includeHidden?: boolean;
  includeAnnotations?: boolean;
  blocks: Block[];
  entities: DetectedEntity[];
  notes?: LegalNote[];
}) {
  const blob = await fetchProcessedDocumentBlob(params);
  const baseName = (params.filename || 'document').replace(/\.[^/.]+$/, '');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `redacted-${baseName}.${params.format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

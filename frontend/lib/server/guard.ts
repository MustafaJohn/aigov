/**
 * Outbound and inbound leakage guard.
 * Mirrors backend/app/guard/checker.py.
 */
import { DetectedEntity } from '../types';
import { capsNormalised, needsCapsPass } from './detector';
import { isStrongForm, nameIn, orgStem, personForms } from './names';
import {
  DECEASED_PERSON_REGEX,
  iterMatches,
  PATTERNS,
  PLACEHOLDER_REGEX,
} from './patterns';

export interface OutboundCheckRequest {
  doc_id: string;
  protected_text: string;
  active_entities: DetectedEntity[];
  user_prompt: string;
}

export interface OutboundCheckResponse {
  passed: boolean;
  leaked_items: string[];
  prompt_leaks: string[];
  review_items: string[];
  explanation: string;
}

const GUARDED_PATTERNS = Object.keys(PATTERNS).filter(
  (name) => name !== 'MONETARY_AMOUNT' && name !== 'DOCUMENT_DATE'
);

const LABELS: Record<string, string> = {
  PERSON: 'name',
  ORGANISATION: 'organisation name',
};

function labelFor(entityType: string): string {
  return (
    LABELS[entityType] ||
    PATTERNS[entityType]?.label ||
    entityType.replace(/_/g, ' ').toLowerCase()
  ).toLowerCase();
}

function getSurfaceForms(entity: DetectedEntity): string[] {
  const forms = new Set<string>();
  if (entity.text?.trim()) forms.add(entity.text.trim());
  for (const s of entity.surface_forms || []) {
    if (s && s.trim()) forms.add(s.trim());
  }
  const t = (entity.type || '').toUpperCase();
  if (t === 'PERSON') {
    for (const f of personForms(entity.text)) forms.add(f);
  } else if (t === 'ORGANISATION' || t === 'ORGANIZATION') {
    forms.add(orgStem(entity.text));
  }
  return [...forms]
    .filter((f) => f.length >= 3 || (f.length === 2 && f === f.toUpperCase() && t !== 'PERSON'))
    .sort();
}

function unmask(text: string): string {
  return (text || '').replace(PLACEHOLDER_REGEX, ' ; ');
}

function withoutDeceased(text: string): string {
  const src = needsCapsPass(text) ? capsNormalised(text) : text;
  const chars = [...text];
  for (const m of iterMatches(DECEASED_PERSON_REGEX, src)) {
    const g = m[1] || m[2];
    if (!g) continue;
    const off = m[0].indexOf(g);
    const s = m.index + (off >= 0 ? off : 0);
    for (let i = s; i < s + g.length && i < chars.length; i++) {
      chars[i] = ' ';
    }
  }
  return chars.join('');
}

function scanText(
  text: string,
  entities: DetectedEntity[]
): { block: string[]; review: string[] } {
  const blockSet = new Set<string>();
  const reviewSet = new Set<string>();
  const personText = withoutDeceased(text);

  for (const ent of entities) {
    const t = (ent.type || '').toUpperCase();
    const target = t === 'PERSON' ? personText : text;
    for (const form of getSurfaceForms(ent)) {
      if (!nameIn(target, form)) continue;
      const item =
        `${labelFor(ent.type)} '${form}'` +
        (form !== ent.text ? ` (part of '${ent.text}')` : '');
      const strong =
        t !== 'PERSON' || isStrongForm(form, ent.text, target);
      if (strong) {
        blockSet.add(item);
      } else {
        reviewSet.add(item);
      }
    }
  }

  for (const name of GUARDED_PATTERNS) {
    const p = PATTERNS[name];
    for (const m of iterMatches(p.regex, text)) {
      let val = m[0];
      for (let gi = 1; gi < m.length; gi++) {
        if (m[gi] !== undefined) {
          val = m[gi];
          break;
        }
      }
      const trimmed = val.trim();
      if (!trimmed) continue;
      if (p.validate && !p.validate(trimmed, m[0])) continue;
      blockSet.add(`${p.label.toLowerCase()} '${trimmed}'`);
    }
  }

  const block = [...blockSet].sort();
  const review = [...reviewSet].filter((r) => !blockSet.has(r)).sort();
  return { block, review };
}

export function checkOutbound(req: OutboundCheckRequest): OutboundCheckResponse {
  const entities = req.active_entities || [];
  const doc = scanText(unmask(req.protected_text), entities);
  const prm = scanText(unmask(req.user_prompt), entities);

  const passed = doc.block.length === 0 && prm.block.length === 0;
  const review = [
    ...doc.review.map((r) => `In the document: ${r}`),
    ...prm.review.map((r) => `In your instruction: ${r}`),
  ];

  let explanation: string;
  if (!passed) {
    explanation =
      'Not sent. Some details that must be redacted are still visible in what would go to the AI. ' +
      'Redact them on the review screen, or remove them from your instruction, then try again.';
  } else if (review.length > 0) {
    explanation =
      "Please check before sending: some single words match a person's first name or surname. " +
      'They may be ordinary words, or they may identify the person.';
  } else {
    explanation =
      'Ready to send. No unredacted personal or confidential details were found.';
  }

  return {
    passed,
    leaked_items: doc.block,
    prompt_leaks: prm.block,
    review_items: review,
    explanation,
  };
}

export function checkInbound(
  summary: string,
  entities: DetectedEntity[]
): string[] {
  if (!summary) return [];
  const { block, review } = scanText(unmask(summary), entities);
  return [...block, ...review].map(
    (item) =>
      `The AI response contains ${item}. Check it before relying on or sharing the response.`
  );
}

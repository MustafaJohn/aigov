/**
 * Detection engine: finds personal and confidential details in a DocumentIR
 * and assigns each a typed placeholder ([PERSON 1], [ORG 2], [REF 1] ...).
 * Pure-JS port of backend/app/detector/engine.py (rule-based + structured
 * patterns + clustering + alias propagation, without requiring Python/spaCy).
 */
import crypto from 'node:crypto';
import { DetectedEntity, DetectionResult, DocumentIR } from '../types';
import {
  hasOrgIndicator,
  isAllCaps,
  lowercaseWords,
  NAME_TOKEN,
  nameOccurrences,
  orgStem,
  parsePerson,
  personForms,
  toTitleWord,
} from './names';
import {
  BANK_REGEX,
  CITED_CASE_NAME_REGEX,
  classifyGdprCategory,
  COMPANY_REGEX,
  DECEASED_PERSON_REGEX,
  iterMatches,
  PARTICLE_NAME_REGEX,
  PATTERNS,
  PERSON_TITLES_REGEX,
  PLACEHOLDER_PREFIX,
  PUBLIC_INSTITUTION_REGEX,
  PUBLIC_LEGAL_REFERENCE_REGEX,
  SURNAME_FIRST_REGEX,
} from './patterns';

const PUBLIC_VENUE_OR_CLAUSE =
  /\b(?:court|tribunal|justice\s+centre|magistrates|jurisdiction|severability|entire\s+agreement|governing\s+law|confidentiality|warranties|indemnities|disclosure\s*(?:&|and)\s*barring\s+service|criminal\s+records\s+bureau)\b/i;
const STREET_SUFFIX =
  /\b(?:road|street|avenue|lane|drive|way|close|grove|gardens|terrace|square|crescent)$/i;

const LABEL_WORDS = new Set([
  'attendance', 'note', 'tel', 'telephone', 'email', 'e-mail', 'phone', 'mob', 'mobile', 'row',
  'ledger', 'party', 'parties', 'notice', 'claimant', 'respondent', 'defendant', 'agreement',
  'executive', 'dob', 'd.o.b', 'client', 'matter', 'ref', 'reference', 'our', 'your', 'signed',
  'dated', 'name', 'role', 'title', 'position', 'contact', 'address', 'date', 'amount', 'account',
  'sort', 'code', 'status', 'type', 'description', 'notes', 'total', 'department', 'number', 'no',
  'post', 'postcode', 'street', 'town', 'city', 'county', 'country', 'surname', 'forename',
  'forenames', 'middle', 'first', 'last', 'birth', 'gender', 'sex', 'male', 'female', 'other',
  'yes', 'no', 'month', 'year', 'yyyy', 'mm', 'dd', 'signature', 'finder', 'disclosure',
  'certificate', 'photocard', 'paper', 'style', 'old', 'applicant', 'declaration', 'identification',
  'passport', 'driving', 'licence', 'license', 'biometric', 'residence', 'permit', 'valid', 'issue',
  'expiry', 'order', 'judgment', 'schedule', 'exhibit', 'defence', 'particulars', 'claim',
  'statement', 'witness', 'consent', 'application', 'appendix', 'annex', 'between', 'recitals',
  'background', 'summary', 'from', 'to', 'subject', 're', 'fw', 'fwd', 'cc', 'bcc', 'sent',
  'received',
]);

const NON_PERSON_ROLE_WORDS = new Set([
  'human', 'resources', 'team', 'department', 'division', 'not', 'provided', 'applicable',
  'unknown', 'none', 'corporate', 'commercial', 'litigation', 'finance', 'legal', 'reception',
  'accounts', 'admin', 'support', 'payroll', 'compliance', 'management', 'security', 'facilities',
  'operations', 'sales', 'marketing', 'procurement', 'it', 'hr',
]);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'into', 'onto', 'upon', 'of', 'in', 'to',
  'on', 'at', 'by', 'as', 'an', 'be', 'is', 'was', 'are', 'were', 'has', 'have', 'had', 'not',
  'or', 'but', 'our', 'your', 'their', 'his', 'her', 'its', 'who', 'which', 'what', 'when',
]);

const STRUCTURED_CONFIDENCE_1 = new Set([
  'NI_NUMBER', 'SORT_CODE', 'ACCOUNT_NUMBER', 'CREDIT_CARD', 'UK_POSTCODE', 'EMAIL', 'DRIVING_LICENCE',
]);
const COMPOSITE_PROSE_PATTERNS = new Set([
  'INDIRECT_IDENTIFIER', 'BUSINESS_INFO', 'OPINION_ALLEGATION', 'PERSONAL_ATTRIBUTE',
]);
const HIGH_PRIORITY_STRUCTURED = new Set(
  Object.keys(PATTERNS).filter((k) => !COMPOSITE_PROSE_PATTERNS.has(k))
);
const CORPORATE_ACRONYMS = new Set(['LLP', 'PLC', 'LTD', 'LLC', 'INC']);

const CAPS_HEADING_REGEX =
  /\b(?:STATEMENT|AFFIDAVIT|DEED|MEMORANDUM)\s+OF\s+([A-Z]{2,}(?:\s+[A-Z]{2,}){1,2})\b/g;

const ROLE_NAME = `${NAME_TOKEN}(?: +${NAME_TOKEN}){1,2}`;
const ROLE_PREFIX_REGEX = new RegExp(
  '\\b(?:Claimant|Respondent|Defendant|Plaintiff|Appellant|Solicitor|Counsel|Fee\\s+Earner|Partner|Director|Witness|' +
    'Author|Client|Party(?:\\s+[A-Z])?|Name|Full\\s+Name|First\\s+Name|Middle\\s+Name|Forename|Surname|' +
    'Candidate|Employee|Applicant|Executive|Prepared\\s+by|Signed\\s+by|Attn|Attention|Dear)\\b' +
    `[ \\t]*[:\\-–][ \\t]*(?:(?:Mr|Mrs|Ms|Miss|Dr)\\.?[ \\t]+)?(${ROLE_NAME})(?!\\w)`,
  'gi'
);

const PARENTHETICAL_ROLE_REGEX = new RegExp(
  `(${ROLE_NAME})[ \\t]*\\((?:Executive|Employee|Director|Partner|Witness|Client|Claimant|Respondent|Defendant)\\)`,
  'g'
);

const CAPS_RUN_RE = /(?<![\w'’-])[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+[ \t]+[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+(?![\w'’-])/;
const CAPS_WORD_RE = /(?<![\w'’-])[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+(?![\w'’-])/g;

export function needsCapsPass(text: string): boolean {
  return CAPS_RUN_RE.test(text);
}

export function capsNormalised(text: string): string {
  return text.replace(CAPS_WORD_RE, (w) => {
    if (CORPORATE_ACRONYMS.has(w)) return w;
    const t = toTitleWord(w);
    return t.length === w.length ? t : w;
  });
}

function stripPossessive(name: string): string {
  return /\w['’]s?$/.test(name) ? name.replace(/['’]s?$/, '') : name;
}

function hasCapsWord(span: string): boolean {
  return span.split(/\s+/).some(isAllCaps);
}

function overlaps(a: [number, number], b: [number, number]): boolean {
  return Math.max(a[0], b[0]) < Math.min(a[1], b[1]);
}

function makeEntity(
  blockId: string,
  start: number,
  end: number,
  text: string,
  type: string,
  confidence: number,
  tier: 'confident' | 'uncertain' | 'manual' = 'confident'
): DetectedEntity {
  return {
    id: `ent_${crypto.randomBytes(5).toString('hex')}`,
    block_id: blockId,
    start,
    end,
    text,
    type,
    placeholder: '',
    confidence,
    is_active: true,
    surface_forms: [text],
    tier,
  };
}

class EntityRegistry {
  private counters = new Map<string, number>();
  private registry = new Map<string, [string, string]>();

  allocate(entityType: string, key: string): [string, string] {
    const prefix = PLACEHOLDER_PREFIX[entityType] || entityType.replace(/_/g, ' ');
    const lookup = `${prefix}::${key.trim().toLowerCase()}`;
    const existing = this.registry.get(lookup);
    if (existing) return existing;
    const n = (this.counters.get(prefix) || 0) + 1;
    this.counters.set(prefix, n);
    const entry: [string, string] = [
      `canon_${prefix.toLowerCase().replace(/ /g, '_')}_${n}`,
      `[${prefix} ${n}]`,
    ];
    this.registry.set(lookup, entry);
    return entry;
  }
}

export function detectEntities(docIR: DocumentIR): DetectionResult {
  const blocks = new Map<string, string>();
  const blockOrder = new Map<string, number>();
  let idx = 0;
  for (const b of docIR.blocks) {
    if (b.visibility !== 'metadata' && b.text && b.text.trim()) {
      blocks.set(b.id, b.text);
      blockOrder.set(b.id, idx++);
    }
  }

  const allText = [...blocks.values()].join('\n');
  const docLowerWords = lowercaseWords(allText);

  // 1. Public legal reference spans
  const publicSpans = new Map<string, Array<[number, number]>>();
  for (const [bid, text] of blocks.entries()) {
    const spans: Array<[number, number]> = [];
    for (const rx of [PUBLIC_LEGAL_REFERENCE_REGEX, PUBLIC_INSTITUTION_REGEX]) {
      for (const m of iterMatches(rx, text)) {
        spans.push([m.index, m.index + m[0].length]);
      }
    }
    for (const m of iterMatches(CITED_CASE_NAME_REGEX, text)) {
      for (const g of [1, 2]) {
        if (m[g]) {
          const offset = m[0].indexOf(m[g]);
          if (offset >= 0) {
            spans.push([m.index + offset, m.index + offset + m[g].length]);
          }
        }
      }
    }
    if (spans.length > 0) publicSpans.set(bid, spans);
  }

  // 2. Deceased persons (UK GDPR Art 4(1) / DPA 2018 s.3(2))
  const deceasedSpans = new Map<string, Array<[number, number]>>();
  const deceasedNames = new Set<string>();
  for (const [bid, text] of blocks.entries()) {
    const passes = needsCapsPass(text) ? [text, capsNormalised(text)] : [text];
    for (const scanText of passes) {
      for (const m of iterMatches(DECEASED_PERSON_REGEX, scanText)) {
        const g = m[1] || m[2];
        if (!g) continue;
        const off = m[0].indexOf(g);
        const s = m.index + (off >= 0 ? off : 0);
        const e = s + g.length;
        const arr = deceasedSpans.get(bid) || [];
        arr.push([s, e]);
        deceasedSpans.set(bid, arr);
        const p = parsePerson(text.slice(s, e));
        if (p.clean) deceasedNames.add(p.clean.toLowerCase());
        if (p.first && p.surname) {
          deceasedNames.add(`${p.first} ${p.surname}`.toLowerCase());
        }
      }
    }
  }

  // 3. Structured & rule-based candidates
  let cands: DetectedEntity[] = [];
  for (const [bid, text] of blocks.entries()) {
    // Structured patterns
    for (const [pName, spec] of Object.entries(PATTERNS)) {
      for (const m of iterMatches(spec.regex, text)) {
        let value = m[0];
        let s = m.index;
        for (let gi = 1; gi < m.length; gi++) {
          if (m[gi] !== undefined) {
            const off = m[0].indexOf(m[gi]);
            value = m[gi];
            s = m.index + (off >= 0 ? off : 0);
            break;
          }
        }
        const trimmed = value.trim();
        if (!trimmed) continue;
        const lead = value.indexOf(trimmed);
        s += lead >= 0 ? lead : 0;
        const e = s + trimmed.length;
        if (spec.validate && !spec.validate(trimmed)) continue;
        const conf = STRUCTURED_CONFIDENCE_1.has(pName)
          ? 1.0
          : COMPOSITE_PROSE_PATTERNS.has(pName)
            ? 0.9
            : 0.96;
        const tier: 'confident' | 'uncertain' =
          pName === 'OPINION_ALLEGATION' || pName === 'INDIRECT_IDENTIFIER'
            ? 'uncertain'
            : 'confident';
        cands.push(makeEntity(bid, s, e, trimmed, pName, conf, tier));
      }
    }

    // Rule-based matchers
    cands.push(...runRuleBased(bid, text, text));
    if (needsCapsPass(text)) {
      for (const c of runRuleBased(bid, capsNormalised(text), text)) {
        if (hasCapsWord(c.text)) cands.push(c);
      }
    }
  }

  // 4. Filter public & deceased spans
  cands = cands.filter((c) => {
    const pSpans = publicSpans.get(c.block_id) || [];
    if (c.type === 'REFERENCE' || c.type === 'MATTER_REF') {
      if (pSpans.some(([s, e]) => s <= c.start && c.end <= e)) return false;
    } else if (!(c.type in PATTERNS)) {
      if (c.type === 'ORGANISATION') {
        if (pSpans.some((ps) => overlaps([c.start, c.end], ps))) return false;
      } else if (pSpans.some(([s, e]) => s <= c.start && c.end <= e)) {
        return false;
      }
    }

    if (
      c.type in PATTERNS ||
      (c.type === 'ORGANISATION' && hasOrgIndicator(c.text))
    ) {
      return true;
    }
    const dSpans = deceasedSpans.get(c.block_id) || [];
    if (dSpans.some((ds) => overlaps([c.start, c.end], ds))) return false;
    const p = parsePerson(c.text);
    if (p.clean && deceasedNames.has(p.clean.toLowerCase())) return false;
    return true;
  });

  // 5. Find additional aliases for confirmed people (e.g. Mr Aldridge -> Aldridge)
  const confirmedPeople = cands.filter((c) => c.type === 'PERSON');
  const aliasCands: DetectedEntity[] = [];
  for (const person of confirmedPeople) {
    const p = parsePerson(person.text);
    if (!p.surname || p.surname.length < 3 || docLowerWords.has(p.surname.toLowerCase())) {
      continue;
    }
    for (const [bid, text] of blocks.entries()) {
      for (const form of personForms(person.text)) {
        if (form === person.text || form.length < 3) continue;
        if (form.split(/\s+/).length === 1 && docLowerWords.has(form.toLowerCase())) {
          continue;
        }
        for (const occ of nameOccurrences(text, form)) {
          const dSpans = deceasedSpans.get(bid) || [];
          if (dSpans.some((ds) => overlaps([occ.start, occ.end], ds))) continue;
          const pSpans = publicSpans.get(bid) || [];
          if (pSpans.some((ps) => overlaps([occ.start, occ.end], ps))) continue;
          aliasCands.push(
            makeEntity(bid, occ.start, occ.end, occ.value, 'PERSON', 0.85, 'confident')
          );
        }
      }
    }
  }
  cands.push(...aliasCands);

  // 6. Deduplicate / resolve overlaps (structured wins, then longer/higher-confidence)
  const byBlock = new Map<string, DetectedEntity[]>();
  for (const c of cands) {
    const list = byBlock.get(c.block_id) || [];
    list.push(c);
    byBlock.set(c.block_id, list);
  }

  const kept: DetectedEntity[] = [];
  for (const list of byBlock.values()) {
    list.sort((a, b) => {
      const aHigh = HIGH_PRIORITY_STRUCTURED.has(a.type) ? 1 : 0;
      const bHigh = HIGH_PRIORITY_STRUCTURED.has(b.type) ? 1 : 0;
      if (aHigh !== bHigh) return bHigh - aHigh;
      const aLen = a.end - a.start;
      const bLen = b.end - b.start;
      if (aLen !== bLen) return bLen - aLen;
      return b.confidence - a.confidence;
    });

    const chosen: DetectedEntity[] = [];
    for (const cand of list) {
      if (cand.start >= cand.end) continue;
      if (chosen.some((ex) => overlaps([ex.start, ex.end], [cand.start, cand.end]))) {
        continue;
      }
      chosen.push(cand);
    }
    kept.push(...chosen);
  }

  // 7. Allocate deterministic placeholders
  kept.sort((a, b) => {
    const oa = blockOrder.get(a.block_id) ?? 0;
    const ob = blockOrder.get(b.block_id) ?? 0;
    return oa !== ob ? oa - ob : a.start - b.start;
  });

  const registry = new EntityRegistry();
  const surnameToKey = new Map<string, string>();
  for (const e of kept) {
    let key = e.text.toLowerCase().trim();
    if (e.type === 'PERSON') {
      const p = parsePerson(e.text);
      if (p.surname) {
        const sKey = p.surname.toLowerCase();
        if (p.isFull || p.honorific) {
          key = p.first ? `${p.first.toLowerCase()} ${sKey}` : sKey;
          surnameToKey.set(sKey, key);
        } else if (surnameToKey.has(sKey)) {
          key = surnameToKey.get(sKey)!;
        } else {
          key = sKey;
        }
      }
    } else if (e.type === 'ORGANISATION') {
      key = orgStem(e.text).toLowerCase();
    }
    const [canonId, placeholder] = registry.allocate(e.type, key);
    e.canonical_id = canonId;
    e.placeholder = placeholder;
  }

  // 8. Compute GDPR categories & counts
  const entitiesByType: Record<string, number> = {};
  const gdprSummary: Record<string, number> = {};
  for (const e of kept) {
    const btext = blocks.get(e.block_id) || '';
    const left = Math.max(0, e.start - 80);
    const right = Math.min(btext.length, e.end + 80);
    const ctx = btext.slice(left, right);
    e.gdpr_category = classifyGdprCategory(e.type, e.text, ctx);
    entitiesByType[e.type] = (entitiesByType[e.type] || 0) + 1;
    gdprSummary[e.gdpr_category] = (gdprSummary[e.gdpr_category] || 0) + 1;
  }

  return {
    doc_id: docIR.doc_id,
    entities: kept,
    total_entities: kept.length,
    entities_by_type: entitiesByType,
    gdpr_summary: gdprSummary,
  };
}

function runRuleBased(
  bid: string,
  text: string,
  original: string
): DetectedEntity[] {
  const out: DetectedEntity[] = [];
  const add = (
    s: number,
    e: number,
    type: string,
    conf: number,
    tier: 'confident' | 'uncertain' = 'confident'
  ) => {
    const value = stripPossessive(original.slice(s, e).trim());
    if (value) {
      out.push(makeEntity(bid, s, s + value.length, value, type, conf, tier));
    }
  };

  for (const m of iterMatches(COMPANY_REGEX, text)) {
    add(m.index, m.index + m[0].length, 'ORGANISATION', 0.96);
  }
  for (const m of iterMatches(BANK_REGEX, text)) {
    add(m.index, m.index + m[0].length, 'ORGANISATION', 0.96);
  }
  for (const m of iterMatches(PERSON_TITLES_REGEX, text)) {
    add(m.index, m.index + m[0].length, 'PERSON', 0.95);
  }
  for (const m of iterMatches(PARTICLE_NAME_REGEX, text)) {
    if (!PUBLIC_VENUE_OR_CLAUSE.test(m[0])) {
      add(m.index, m.index + m[0].length, 'PERSON', 0.92);
    }
  }
  for (const m of iterMatches(CAPS_HEADING_REGEX, original)) {
    const g1 = m[1];
    if (!g1) continue;
    const tokens = g1.split(/\s+/);
    if (!tokens.some((t) => STOPWORDS.has(t.toLowerCase()))) {
      const off = m[0].indexOf(g1);
      add(m.index + off, m.index + off + g1.length, 'PERSON', 0.95);
    }
  }
  for (const m of iterMatches(SURNAME_FIRST_REGEX, original)) {
    const after = original.slice(m.index + m[0].length);
    const before = original.slice(0, m.index);
    if (/^\s*,\s*[A-Z]/.test(after) || /,\s*$/.test(before)) continue;
    const words = m[0].split(/[\s,]+/).filter(Boolean);
    if (words.some((w) => LABEL_WORDS.has(w.toLowerCase()))) continue;
    add(m.index, m.index + m[0].length, 'PERSON', 0.9);
  }
  for (const m of iterMatches(ROLE_PREFIX_REGEX, text)) {
    const val = m[1];
    if (!val) continue;
    const words = val.split(/\s+/);
    if (
      words.every(
        (w) =>
          !NON_PERSON_ROLE_WORDS.has(w.toLowerCase()) &&
          !LABEL_WORDS.has(w.toLowerCase()) &&
          !STOPWORDS.has(w.toLowerCase())
      ) &&
      !STREET_SUFFIX.test(val)
    ) {
      const off = m[0].lastIndexOf(val);
      add(m.index + off, m.index + off + val.length, 'PERSON', 0.8, 'uncertain');
    }
  }
  for (const m of iterMatches(PARENTHETICAL_ROLE_REGEX, text)) {
    const val = m[1];
    if (!val) continue;
    if (
      !val
        .split(/\s+/)
        .some((w) => NON_PERSON_ROLE_WORDS.has(w.toLowerCase()))
    ) {
      add(m.index, m.index + val.length, 'PERSON', 0.9);
    }
  }

  return out;
}

/**
 * Shared name logic for the detector and the outbound guard.
 * Mirrors backend/app/detector/names.py.
 */

export const TITLE_GENDER: Record<string, 'M' | 'F' | 'U'> = {
  mr: 'M',
  lord: 'M',
  sir: 'M',
  master: 'M',
  mrs: 'F',
  ms: 'F',
  miss: 'F',
  lady: 'F',
  dame: 'F',
  baroness: 'F',
  dr: 'U',
  prof: 'U',
  justice: 'U',
  judge: 'U',
  hon: 'U',
};

export const PARTICLES = new Set([
  'van', 'von', 'der', 'den', 'de', 'da', 'di', 'du', 'del', 'della',
  'le', 'la', 'ní', 'nic', 'mac', 'ó', 'ua', 'uí', 'bin', 'bint',
  'al', 'el', 'ap',
]);

export const ORG_SUFFIXES = [
  'llp', 'ltd', 'limited', 'plc', 'llc', 'inc', 'corp', 'corporation',
  'holdings', 'partners', 'chambers', 'solicitors', 'law firm', 'bank',
  'school', 'academy', 'college', 'university', 'hospital', 'clinic',
  'care home', 'council', 'association', 'agency', 'trust', 'foundation',
  'centre', 'center', 'factory', 'logistics', 'services', 'group',
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SUFFIX_ALT = ORG_SUFFIXES.map((s) =>
  escapeRegex(s).replace(/\\ /g, '\\s+') + 's?'
).join('|');

const ORG_SUFFIX_RE = new RegExp(`\\b(?:${SUFFIX_ALT})\\b\\.?`, 'i');
const ORG_TRAILING_SUFFIX_RE = new RegExp(
  `(?:\\s+\\b(?:${SUFFIX_ALT})\\b\\.?)+$`,
  'i'
);

export const NAME_TOKEN =
  "[A-ZÀ-ÖØ-Þ][a-zß-öø-ÿ]*(?:['’][A-ZÀ-ÖØ-Þ]?[a-zß-öø-ÿ]+)?(?:-[A-ZÀ-ÖØ-Þ][a-zß-öø-ÿ'’]+)?";

export const PARTICLE_SRC = [...PARTICLES]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegex)
  .join('|');

const LEADING_NOISE = new Set([
  'the', 'a', 'an', 'this', 'that', 'in', 'for', 'with', 'from', 'and', 'or',
]);

export const ORDINARY_NAME_WORDS = new Set([
  'grant', 'will', 'rose', 'may', 'hope', 'grace', 'march', 'brown',
  'white', 'green', 'major', 'bill', 'mark', 'dean', 'field', 'ward',
  'lane', 'short', 'long', 'young', 'cross',
]);

export function hasOrgIndicator(text: string): boolean {
  return ORG_SUFFIX_RE.test(text);
}

export function orgStem(text: string): string {
  let stem = text
    .trim()
    .replace(ORG_TRAILING_SUFFIX_RE, '')
    .replace(/^[ ,.&]+|[ ,.&]+$/g, '');
  stem = stem.replace(/^the\s+/i, '');
  if (
    stem.length < 3 ||
    LEADING_NOISE.has(stem.toLowerCase()) ||
    (stem.length <= 3 && stem === stem.toUpperCase())
  ) {
    return text.trim();
  }
  return stem;
}

export function isAllCaps(s: string): boolean {
  const letters = [...s].filter((c) => /\p{L}/u.test(c));
  return letters.length >= 2 && letters.every((c) => c === c.toUpperCase());
}

export function toTitleWord(w: string): string {
  return w
    .toLowerCase()
    .replace(/(^|['’\-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function nameCase(s: string): string {
  return isAllCaps(s) ? toTitleWord(s) : s;
}

export interface PersonName {
  raw: string;
  clean: string;
  honorific: string | null;
  first: string | null;
  middle: string[];
  surname: string | null;
  initial: string | null;
  gender: 'M' | 'F' | 'U';
  isFull: boolean;
}

export function parsePerson(text: string): PersonName {
  const raw = text.trim();
  let rawOrder = raw;
  const commaParts = raw.split(',');
  if (commaParts.length === 2) {
    const left = commaParts[0].trim();
    const right = commaParts[1].trim();
    if (left && right && isAllCaps(left)) {
      rawOrder = `${right} ${left}`;
    } else {
      rawOrder = raw.replace(',', ' ');
    }
  }

  let words = rawOrder.split(/\s+/).filter(Boolean);
  let honorific: string | null = null;
  let gender: 'M' | 'F' | 'U' = 'U';
  if (words.length > 0) {
    const firstKey = words[0].replace(/^[.,]+|[.,]+$/g, '').toLowerCase();
    if (firstKey in TITLE_GENDER) {
      honorific = words[0].replace(/^[.,]+|[.,]+$/g, '');
      gender = TITLE_GENDER[firstKey];
      words = words.slice(1);
    }
  }

  const tokens = words
    .map((w) => w.replace(/^[.,]+|[.,]+$/g, ''))
    .filter(Boolean);
  while (tokens.length > 0 && LEADING_NOISE.has(tokens[0].toLowerCase())) {
    tokens.shift();
  }
  if (tokens.length === 0) {
    return {
      raw,
      clean: raw,
      honorific,
      first: null,
      middle: [],
      surname: null,
      initial: null,
      gender,
      isFull: false,
    };
  }

  const cased = tokens.map(nameCase);
  const conjoined = cased.some((t) =>
    ['and', 'or', '&', 'v', 'vs'].includes(t.toLowerCase())
  );

  let sIdx = cased.length - 1;
  while (sIdx > 0 && PARTICLES.has(cased[sIdx - 1].toLowerCase())) {
    sIdx -= 1;
  }
  const surname = cased.slice(sIdx).join(' ');
  const given = cased.slice(0, sIdx);

  let first: string | null = null;
  let initial: string | null = null;
  let middle: string[] = [];
  const isFull = given.length > 0 && !conjoined;
  if (isFull) {
    if (given[0].length === 1) {
      initial = given[0].toUpperCase();
    } else {
      first = given[0];
      initial = first[0].toUpperCase();
    }
    middle = given.slice(1);
  }

  return {
    raw,
    clean: cased.join(' '),
    honorific,
    first,
    middle,
    surname,
    initial,
    gender,
    isFull,
  };
}

export function personForms(text: string): Set<string> {
  const p = parsePerson(text);
  const forms = new Set<string>([text.trim(), p.clean]);
  if (p.surname && p.surname.replace(/\s+/g, '').length >= 3) {
    forms.add(p.surname);
    for (const t of ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr']) {
      forms.add(`${t} ${p.surname}`);
      forms.add(`${t}. ${p.surname}`);
    }
    if (p.first) {
      forms.add(`${p.first} ${p.surname}`);
      if (p.first.length >= 3) {
        forms.add(p.first);
      }
    }
    if (p.initial) {
      forms.add(`${p.initial}. ${p.surname}`);
      forms.add(`${p.initial}.${p.surname}`);
      forms.add(`${p.initial} ${p.surname}`);
      if (p.middle.length > 0 && p.middle[0].length > 0) {
        const m = p.middle[0][0];
        forms.add(`${p.initial}. ${m}. ${p.surname}`);
        forms.add(`${p.initial}.${m}. ${p.surname}`);
      }
    }
  }
  const out = new Set<string>();
  for (const f of forms) {
    if (f && f.length >= 2) out.add(f);
  }
  return out;
}

export function isStrongForm(
  form: string,
  entityText: string,
  context = ''
): boolean {
  const formClean = form.trim();
  if (formClean === entityText.trim() || formClean.split(/\s+/).length >= 2) {
    return true;
  }
  if (
    context &&
    new RegExp(`\\b${escapeRegex(formClean)}\\s+of\\b`, 'i').test(context)
  ) {
    return false;
  }
  if (ORDINARY_NAME_WORDS.has(formClean.toLowerCase())) {
    return false;
  }
  const p = parsePerson(entityText);
  if (p.surname && formClean.toLowerCase() === p.surname.toLowerCase()) {
    return true;
  }
  return false;
}

export function nameOccurrences(
  text: string,
  form: string
): Array<{ start: number; end: number; value: string }> {
  const clean = form.trim();
  if (clean.length < 2) return [];
  const tokens = clean
    .split(/\s+/)
    .map((t) => t.replace(/^[.,'’]+|[.,'’]+$/g, ''))
    .filter(Boolean);
  const multiWordName =
    tokens.length >= 2 &&
    !tokens.every((t) => ORDINARY_NAME_WORDS.has(t.toLowerCase()));

  const re = new RegExp(`(?<!\\w)${escapeRegex(clean)}(?!\\w)`, 'gi');
  const results: Array<{ start: number; end: number; value: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const matched = m[0];
    if (
      matched === clean ||
      matched === matched.toUpperCase() ||
      multiWordName
    ) {
      results.push({ start: m.index, end: m.index + matched.length, value: matched });
    }
  }
  return results;
}

export function nameIn(text: string, form: string): boolean {
  return nameOccurrences(text, form).length > 0;
}

const ADDRESSES_RE =
  /\S+@\S+|https?:\/\/\S+|www\.\S+|\S+\.(?:com|org|net|uk|gov|io)\S*/gi;

export function lowercaseWords(text: string): Set<string> {
  const prose = text.replace(ADDRESSES_RE, ' ');
  const re = /(?<![\w\-.@/])[a-zß-öø-ÿ]{3,}(?![\w\-@])/g;
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(prose)) !== null) {
    out.add(m[0]);
  }
  return out;
}

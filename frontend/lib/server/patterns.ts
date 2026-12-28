/**
 * UK and International PII regex patterns, placeholder registry prefixes,
 * public legal reference spans, and UK GDPR category classification.
 * Mirrors backend/app/detector/patterns.py (JS-compatible RegExp syntax).
 */
import { GDPRCategory } from '../types';
import { NAME_TOKEN, PARTICLE_SRC } from './names';
import {
  CORPORATE_AMOUNT_CUES,
  HEALTH_TERMS,
  PERSONAL_AMOUNT_CUES,
  RELIGION_DENOMINATIONS,
  TRADE_UNION_ABBREVIATIONS,
  UK_BANK_PATTERNS,
  WORSHIP_PLACES,
} from './vocab';

export interface PatternSpec {
  regex: RegExp;
  label: string;
  validate?: (value: string, fullMatch?: string) => boolean;
}

export function luhnOk(value: string): boolean {
  const digits = [...value].filter((c) => c >= '0' && c <= '9').map(Number);
  if (digits.length < 13) return false;
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits[digits.length - 1 - i];
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  return total % 10 === 0;
}

const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29,
  BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29,
  ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20,
  LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19,
  MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

const ISO_COUNTRY_CODES = new Set([
  ...Object.keys(IBAN_LENGTHS),
  'AR', 'AU', 'BD', 'BM', 'CA', 'CL', 'CN', 'CO', 'DZ', 'GH', 'HK', 'ID', 'IM',
  'IN', 'IR', 'JE', 'JP', 'KE', 'KR', 'KY', 'LK', 'MA', 'MX', 'MY', 'NG', 'NZ',
  'OM', 'PE', 'PH', 'RU', 'SG', 'TH', 'TW', 'TZ', 'UG', 'US', 'UY', 'VN', 'ZA', 'ZW', 'GG',
]);

function countDigits(value: string): number {
  let n = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 48 && c <= 57) n++;
  }
  return n;
}

function isLabelledMatch(value: string, fullMatch?: string): boolean {
  return Boolean(fullMatch && fullMatch.trim().toLowerCase() !== value.trim().toLowerCase());
}

export function ibanMod97Ok(value: string): boolean {
  const compact = value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const country = compact.slice(0, 2);
  const expected = IBAN_LENGTHS[country];
  if (!expected || compact.length !== expected) return false;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      remainder = (remainder * 10 + (ch - 48)) % 97;
    } else if (ch >= 65 && ch <= 90) {
      const val = ch - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

function validateIban(value: string, fullMatch?: string): boolean {
  const compact = value.replace(/[\s-]/g, '');
  if (compact.length < 14 || compact.length > 34) return false;
  if (!/^[A-Za-z]{2}\d{2}[A-Za-z0-9]+$/.test(compact)) return false;
  if (countDigits(compact) < 6) return false;
  if (isLabelledMatch(value, fullMatch)) {
    const upper = compact.toUpperCase();
    const expected = IBAN_LENGTHS[upper.slice(0, 2)];
    if (expected) return upper.length === expected;
    return true;
  }
  // Unlabelled: require uppercase + ISO length + MOD-97 checksum
  if (compact !== compact.toUpperCase()) return false;
  return ibanMod97Ok(compact);
}

function validateSwiftBic(value: string, fullMatch?: string): boolean {
  const compact = value.replace(/\s+/g, '');
  if (compact.length !== 8 && compact.length !== 11) return false;
  if (!/^[A-Za-z]{6}[A-Za-z0-9]{2}(?:[A-Za-z0-9]{3})?$/.test(compact)) return false;
  const upper = compact.toUpperCase();
  const country = upper.slice(4, 6);
  const labelled = isLabelledMatch(value, fullMatch);
  if (labelled) {
    // Reject obvious lowercase English words like "transfer" / "payments"
    if (compact !== upper && !/\d/.test(compact)) return false;
    return ISO_COUNTRY_CODES.has(country) || /\d/.test(compact.slice(6));
  }
  // Unlabelled: must be ALL CAPS, valid ISO country code, and have a digit in location code or XXX branch suffix
  if (compact !== upper) return false;
  if (!ISO_COUNTRY_CODES.has(country)) return false;
  const hasLocationDigit = /\d/.test(upper.slice(6, 8));
  const hasHeadOfficeSuffix = upper.length === 11 && upper.endsWith('XXX') && /\d/.test(upper);
  return hasLocationDigit || hasHeadOfficeSuffix;
}

function validateRoutingCode(value: string, fullMatch?: string): boolean {
  if (/[\r\n]/.test(value)) return false;
  const compact = value.replace(/[\s-]/g, '');
  if (isLabelledMatch(value, fullMatch)) {
    return compact.length >= 5 && compact.length <= 15 && countDigits(compact) >= 4;
  }
  // Unlabelled: strict uppercase Indian IFSC format (e.g. HDFC0001234, SBIN0000300)
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(compact) && countDigits(compact) >= 4;
}

function validateAccountNumber(value: string, fullMatch?: string): boolean {
  const lower = value.toLowerCase();
  if (/ending|[*•x]{4}/i.test(lower)) {
    return countDigits(value) >= 4 && isLabelledMatch(value, fullMatch);
  }
  const digits = value.replace(/[\s-]/g, '');
  if (/^\d{4}$/.test(digits) && isLabelledMatch(value, fullMatch)) return true;
  return /^\d{6,18}$/.test(digits);
}

function validateCard(value: string, fullMatch?: string): boolean {
  const trimmed = value.trim();
  if (/^(?:\*{4,}|X{4,}|•{4,})[ \t-]?\d{4}$/i.test(trimmed)) {
    return isLabelledMatch(value, fullMatch);
  }
  if (/^\d{4}$/.test(trimmed)) {
    return isLabelledMatch(value, fullMatch);
  }
  return luhnOk(trimmed);
}

const VERHOEFF_D: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const NON_PII_REF_PREFIXES = new Set([
  'ISO', 'RFC', 'GDPR', 'VER', 'REV', 'DOC', 'SEC', 'ART', 'STD', 'SKU',
  'EXT', 'ERR', 'FIG', 'APP', 'SCH', 'PAR', 'CLA', 'EN', 'BS', 'HTTP',
]);
const MONTH_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

export function nhsMod11Ok(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(digits) || /^(\d)\1{9}$/.test(digits)) return false;
  let total = 0;
  for (let i = 0; i < 9; i++) total += Number(digits[i]) * (10 - i);
  let check = 11 - (total % 11);
  if (check === 11) check = 0;
  if (check === 10) return false;
  return check === Number(digits[9]);
}

export function verhoeffOk(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(digits[digits.length - 1 - i])]];
  }
  return c === 0;
}

function mrzCheckDigit(field: string): number {
  const weights = [7, 3, 1];
  let total = 0;
  for (let i = 0; i < field.length; i++) {
    const ch = field.charCodeAt(i);
    const val = ch >= 48 && ch <= 57 ? ch - 48 : ch >= 65 && ch <= 90 ? ch - 55 : 0;
    total += val * weights[i % 3];
  }
  return total % 10;
}

export function mrzCheckDigitsOk(value: string): boolean {
  const line = value.trim().toUpperCase();
  if (line.length !== 44 || /^(?:P<|I<|A<|C<|V<)/.test(line)) return false;
  if (!/\d/.test(line[9]) || !/\d/.test(line[19]) || !/\d/.test(line[27])) return false;
  return (
    mrzCheckDigit(line.slice(0, 9)) === Number(line[9]) &&
    mrzCheckDigit(line.slice(13, 19)) === Number(line[19]) &&
    mrzCheckDigit(line.slice(21, 27)) === Number(line[27])
  );
}

function validateIdWithDigits(minDigits: number) {
  return (value: string): boolean => countDigits(value) >= minDigits;
}

function validateReference(value: string, fullMatch?: string): boolean {
  const trimmed = value.trim();
  if (countDigits(trimmed) < 1) return false;
  if (!isLabelledMatch(value, fullMatch)) {
    const compact = trimmed.replace(/[\s-]/g, '');
    if (/^\d{3}[ -]\d{3}[ -]\d{4}$/.test(trimmed)) return nhsMod11Ok(trimmed);
    if (/^[2-9]\d{3}[ -]\d{4}[ -]\d{4}$/.test(trimmed)) return verhoeffOk(trimmed);
    // Under JS /gi, enforce uppercase on unlabelled PAN / prefixed IDs to avoid lowercase false positives.
    if (/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(trimmed)) {
      return /^[A-Z]{5}\d{4}[A-Z]$/.test(trimmed);
    }
    const pm = /^([A-Za-z]{2,5})\d{6,12}[A-Za-z]?$/.exec(compact);
    if (pm) {
      return trimmed === trimmed.toUpperCase() && !NON_PII_REF_PREFIXES.has(pm[1]);
    }
  }
  return true;
}

function tryDate(y: number, m: number, d: number): boolean {
  if (y < 1880 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function expandYear(y: number): number {
  return y < 100 ? (y >= 30 ? 1900 + y : 2000 + y) : y;
}

export function validCalendarDate(value: string): boolean {
  const s = value.trim();
  if (/^\d{8}$/.test(s)) {
    return (
      tryDate(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8))) ||
      tryDate(Number(s.slice(4, 8)), Number(s.slice(2, 4)), Number(s.slice(0, 2)))
    );
  }
  let m = /^(\d{4})[ \t]*[-\/.][ \t]*(\d{1,2})[ \t]*[-\/.][ \t]*(\d{1,2})$/.exec(s);
  if (m) return tryDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[ \t]*[-\/. ][ \t]*(\d{1,2})[ \t]*[-\/. ][ \t]*(\d{2,4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = expandYear(Number(m[3]));
    return tryDate(y, b, a) || tryDate(y, a, b);
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ \t,\-/]+(?:of[ \t]+)?([A-Za-z]{3})[a-z]*\.?[ \t,\-/]+(\d{2,4})$/i.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()];
    return Boolean(mon && tryDate(expandYear(Number(m[3])), mon, Number(m[1])));
  }
  m = /^([A-Za-z]{3})[a-z]*\.?[ \t]+(\d{1,2})(?:st|nd|rd|th)?[ \t,]+(\d{2,4})$/i.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[1].toLowerCase()];
    return Boolean(mon && tryDate(expandYear(Number(m[3])), mon, Number(m[2])));
  }
  return false;
}

function validateDob(value: string): boolean {
  return validCalendarDate(value);
}

export function strongStructuredConfidence(patternName: string, value: string, fullMatch = ''): number {
  if (patternName === 'IBAN') return ibanMod97Ok(value) ? 1.0 : 0.92;
  if (patternName === 'MRZ') return mrzCheckDigitsOk(value) ? 1.0 : 0.92;
  if (patternName === 'SWIFT_BIC') {
    return !isLabelledMatch(value, fullMatch) || /\d/.test(value) ? 1.0 : 0.92;
  }
  if (patternName === 'CREDIT_CARD') return luhnOk(value) ? 1.0 : 0.92;
  if (patternName === 'ACCOUNT_NUMBER') {
    return /ending|[*•x]{4}/i.test(value) || value.replace(/\D/g, '').length === 4 ? 0.92 : 1.0;
  }
  if (patternName === 'ROUTING_CODE') {
    return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.replace(/[\s-]/g, '')) ? 1.0 : 0.94;
  }
  return 1.0;
}

function makePattern(
  source: string,
  flags: string,
  label: string,
  validate?: (v: string, fullMatch?: string) => boolean
): PatternSpec {
  return { regex: new RegExp(source, flags.includes('g') ? flags : flags + 'g'), label, validate };
}

const DATE_VALUE_SRC =
  '\\d{4}[ \\t]*[-\\/.][ \\t]*\\d{1,2}[ \\t]*[-\\/.][ \\t]*\\d{1,2}' +
  '|\\d{1,2}[ \\t]*[-\\/.][ \\t]*\\d{1,2}[ \\t]*[-\\/.][ \\t]*\\d{2,4}' +
  '|\\d{1,2}[ \\t]+\\d{1,2}[ \\t]+\\d{4}' +
  '|\\d{1,2}(?:st|nd|rd|th)?[ \\t]+(?:of[ \\t]+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?[ \\t,/-]+\\d{2,4}' +
  '|\\d{1,2}[-\\/](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\\/]\\d{2,4}' +
  '|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?[ \\t]+\\d{1,2}(?:st|nd|rd|th)?[ \\t,]+\\d{2,4}' +
  '|\\d{8}';

const BANK_CONTEXT_SRC =
  'trust\\s+account|bank\\s+account|current\\s+account|savings\\s+account|client\\s+account|account|acct|a\\/c|iban|' +
  'barclays|hsbc|lloyds|natwest|santander|monzo|starling|halifax|nationwide|revolut|tsb|rbs|coutts|' +
  'metro\\s+bank|virgin\\s+money|first\\s+direct|bank\\s+of\\s+scotland|bank\\s+of\\s+ireland|ulster\\s+bank|' +
  'co-?operative\\s+bank|chase\\s+(?:bank|uk)|citibank|standard\\s+chartered';

const SEP_SRC = '(?:[ \\t]*\\([^)\\n]{1,40}\\))?[ \\t]*(?:is[ \\t]+)?[:#\\-–|=]?[ \\t]*';

export const PATTERNS: Record<string, PatternSpec> = {
  MRZ: makePattern(
    '(?:^|\\s)(P<[A-Z<]{3}[A-Z0-9<]{25,41}|[IACV][A-Z0-9<][A-Z<]{3}[A-Z0-9<]{20,41}|[A-Z0-9<]{9}\\d[A-Z<]{3}\\d{6}\\d[MF<]\\d{6}\\d[A-Z0-9<]{10,16})(?=\\s|$)',
    'gm',
    'Machine Readable Zone'
  ),
  IBAN: makePattern(
    '\\b(?:IBAN(?:\\s+(?:no\\.?|number|code))?|international\\s+bank\\s+account(?:\\s+(?:no\\.?|number))?)' +
      SEP_SRC +
      '([A-Z]{2}\\d{2}(?:[ \\t-]?[A-Z0-9]{2,4}){3,8})\\b' +
      '|\\b([A-Z]{2}\\d{2}(?:[ \\t]?[A-Z0-9]{4}){2,7}(?:[ \\t]?[A-Z0-9]{1,4})?)\\b',
    'gi',
    'IBAN',
    validateIban
  ),
  SWIFT_BIC: makePattern(
    '\\b(?:SWIFT(?:\\s*(?:\\/|\\s*-\\s*|\\s+or\\s+)?\\s*BIC)?|BIC(?:\\s*(?:\\/|\\s*-\\s*|\\s+or\\s+)?\\s*SWIFT)?|SWIFT\\s*code|BIC\\s*code|bank\\s+identifier\\s+code)' +
      SEP_SRC +
      '([A-Z]{4}[ \\t]?[A-Z]{2}[ \\t]?[A-Z0-9]{2}(?:[ \\t]?[A-Z0-9]{3})?)\\b' +
      '|\\b([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\\b',
    'gi',
    'SWIFT / BIC Code',
    validateSwiftBic
  ),
  ROUTING_CODE: makePattern(
    '\\b(?:IFSC(?:[ \\t]+code)?|BSB(?:[ \\t]+(?:no\\.?|number|code))?|ABA(?:[ \\t]+(?:routing|no\\.?|number))?|routing[ \\t]+(?:no\\.?|number|code)|fedwire(?:[ \\t]+code)?|transit[ \\t]+(?:no\\.?|number)|institution[ \\t]+(?:no\\.?|number)|branch[ \\t]+code|micr(?:[ \\t]+code)?)' +
      SEP_SRC +
      '([A-Z0-9][A-Z0-9 \\t-]{4,14}[A-Z0-9])\\b' +
      '|\\b([A-Z]{4}0[A-Z0-9]{6})\\b',
    'gi',
    'Bank Routing / IFSC / BSB',
    validateRoutingCode
  ),
  NI_NUMBER: makePattern(
    '\\b(?:[A-CEGHJ-PR-TW-Z]{2}|QQ)[\\s-]?\\d{2}[\\s-]?\\d{2}[\\s-]?\\d{2}[\\s-]?[A-D]\\b',
    'gi',
    'National Insurance No.'
  ),
  SORT_CODE: makePattern(
    '\\b(?:sort(?:\\s+code)?|s\\/c|bank\\s+code)(?:\\s*\\([^)\\n]{1,30}\\))?\\s*[:\\-–#|=]?\\s*(\\d{2}[-\\s]\\d{2}[-\\s]\\d{2}|\\d{6})\\b' +
      `|\\b(?:${BANK_CONTEXT_SRC})\\b[^.\\n]{0,30}?(\\d{2}-\\d{2}-\\d{2})\\b` +
      '|\\b(\\d{2}-\\d{2}-\\d{2})(?=(?:[ \\t]*[,\\/|\\-–][ \\t]*|[ \\t]+(?:acct?|account(?:\\s+no\\.?)?)?[ \\t]*[:#\\-|=]?[ \\t]*)\\d{6,10}(?:[ \\t]?\\d{4})?\\b)',
    'gi',
    'Sort Code'
  ),
  ACCOUNT_NUMBER: makePattern(
    '\\b(?:(?:bank|current|savings?|client|trust|deposit|loan|mortgage|joint|business|card|member|building\\s+society)\\s+)?(?:acc(?:ount)?(?:\\s+(?:no\\.?|number|num|id|#))?|acct?\\.?|a\\/c(?:\\s+(?:no\\.?|number))?|roll(?:\\s+(?:no\\.?|number))?|bs\\s+roll)' +
      '(?:\\s*\\([^)\\n]{1,35}\\))?[ \\t]*[:#\\-–|=]?[ \\t]*(?:ending(?:\\s+in)?[ \\t]+)?' +
      '((?:\\*{4,}|X{4,}|•{4,})[ \\t-]?\\d{3,6}|\\d{2}(?:[ -]\\d{2}){3}|\\d{4}[ -]\\d{4}(?:[ -]\\d{4})?(?:[ -]\\d{1,4})?|\\d{3}[ -]\\d{3}[ -]\\d{2,6}|\\d{6,18}|(?<=ending[ \\t])\\d{4}|(?<=in[ \\t])\\d{4})\\b' +
      '|(?:\\b\\d{2}-\\d{2}-\\d{2}(?:[ \\t]*[,\\/|\\-–][ \\t]*|[ \\t]+))(\\d{4}[ -]?\\d{4}|\\d{8})\\b' +
      '|\\b(?:BACS|CHAPS|FPS|GIRO|FASTER\\s+PAYMENTS?|DIRECT\\s+DEBIT|STANDING\\s+ORDER|TRANSFER\\s+(?:TO|FROM)|TFR\\s+(?:TO|FROM))[ \\t]+(\\d{8})\\b',
    'gi',
    'Bank Account No.',
    validateAccountNumber
  ),
  CREDIT_CARD: makePattern(
    '\\b((?:\\d{4}[-\\s]?){3}\\d{4})\\b' +
      '|\\b(?:(?:debit|credit|payment|bank)\\s+)?(?:card|visa|mastercard|amex)(?:\\s+(?:no\\.?|number))?[ \\t]*(?:[:#\\-–|=][ \\t]*|(?:ending(?:\\s+in)?)[ \\t]+)' +
      '((?:\\*{4,}|X{4,}|•{4,})[ \\t-]?\\d{4}|\\d{4})\\b',
    'gi',
    'Card Number',
    validateCard
  ),
  UK_POSTCODE: makePattern(
    '\\b[A-Z]{1,2}\\d[A-Z\\d]?\\s*\\d[A-Z]{2}\\b',
    'gi',
    'UK Postcode'
  ),
  PHYSICAL_ADDRESS: makePattern(
    '\\b(?:(?:Flat|Apartment|Apt\\.?|Unit|Suite|Room|House)\\s+[A-Za-z0-9-]+\\s*,\\s*)?' +
      '\\d{1,4}[A-Za-z]?\\s+[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)*\\s+' +
      '(?:Street|St\\.?|Road|Rd\\.?|Avenue|Ave\\.?|Lane|Ln\\.?|Drive|Dr\\.?|Grove|Gr\\.?|Way|Close|Cl\\.?|Gardens|Court|Ct\\.?|Boulevard|Blvd\\.?|Hill|Walk|Terrace|Terr\\.?|Square|Sq\\.?|Crescent|Cres\\.?|Place|Pl\\.?|Mews|Row|Green|Park|Rise|View|Vale|Parade|Wharf|Quay|Circus|Broadway|Alley|Heath|Common|Mount|Ridge|Estate)' +
      '(?:,\\s*[A-Z][a-z]+)?(?=\\b|[.,;\\s]|$)' +
      '|\\b(?:Flat|Apartment|Apt\\.?|Unit|Suite|Room)\\s+(?:No\\.?\\s*)?(?:[A-Z]?\\d{1,4}[A-Za-z]?|\\d{1,4}-[A-Za-z0-9]+)(?:\\s*,\\s*[A-Za-z0-9\\s\'&-]{2,35}(?:House|Court|Mansions|Apartments|Tower|Lodge|Place|Building|Block|Hall|Mews))?\\b' +
      '|\\b(?:(?:home|postal|residential|current|previous)\\s+address|street\\s+name(?:\\s+and\\s+number)?(?:\\/house\\s+name)?)\\b[ \\t]*[:\\-–][ \\t]*' +
      '(?![.…\\s]*(?:$|post\\s*code|county|country))([A-Za-z0-9][A-Za-z0-9\\s,\'&-]{1,65}?)(?=(?:[ \\t]+(?:Post\\s*Code|Postcode|County|Country)\\b|\\t|[.;\\n…]+|$))',
    'gi',
    'Street Address'
  ),
  LOCATION_COORDS: makePattern(
    '(?:lat(?:itude)?|lon(?:gitude)?|gps|location|coords?|coordinates?)[ \\t]*[:\\-–]?[ \\t]*' +
      '?(-?\\d{1,2}\\.\\d{4,8}[ \\t]*°?[ \\t]*[NS]?[ \\t]*[,;][ \\t]*-?\\d{1,3}\\.\\d{4,8}[ \\t]*°?[ \\t]*[EW]?)\\b' +
      '|(-?\\d{1,2}\\.\\d{4,8}[ \\t]*°?[ \\t]*[NS]?[ \\t]*[,;][ \\t]*-?\\d{1,3}\\.\\d{4,8}[ \\t]*°?[ \\t]*[EW]?)\\b',
    'gi',
    'Location Coordinates'
  ),
  ONLINE_ID: makePattern(
    'https?:\\/\\/[^\\s<>"\\{\\}|\\\\^`\\[\\]]+(?<![.,;:!?)])' +
      '|\\b(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\b' +
      '|\\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\\b' +
      '|(?<![\\w.])@[A-Za-z][A-Za-z0-9_.]{2,29}\\b(?!\\.[A-Za-z]{2,})' +
      '|\\b(?:username|user\\s+id|handle|online\\s+(?:tag|id|identifier)|cookie\\s+id|device\\s+id|imei|imsi|mac\\s+address|ip\\s+address|social\\s+media|linkedin|twitter|instagram)[ \\t]*[:\\-–][ \\t]*([A-Za-z0-9@_/-][A-Za-z0-9@._/-]{2,59}(?<![.:]))',
    'gi',
    'Online Identifier'
  ),
  EMAIL: makePattern(
    '\\b[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\\.[a-zA-Z0-9-.]+\\b',
    'g',
    'Email Address'
  ),
  PHONE: makePattern(
    '(?<![\\w£$€])(?:' +
      '(?:(?:\\+44|0044)[\\s.-]?(?:\\(0\\)[\\s.-]?)?|0)' +
      '(?:7\\d{3}[\\s.-]?\\d{3}[\\s.-]?\\d{3}|7\\d{3}[\\s.-]?\\d{6}|7\\d{2}[\\s.-]?\\d{3}[\\s.-]?\\d{4}|7\\d{8,9}' +
      '|2\\d[\\s.-]?\\d{4}[\\s.-]?\\d{4}|1\\d{2,4}[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}|1\\d{8,9}' +
      '|3\\d{2}[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}|800[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}|8\\d{2}[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4})' +
      '|\\((?:07\\d{3}|02\\d|01\\d{2,4})\\)[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}' +
      '|\\+[1-9]\\d{0,2}[\\s.-]?(?:\\(\\d{1,4}\\)[\\s.-]?)?(?:\\d{1,4}[\\s.-]?){2,4}\\d{2,4}' +
      '|(?:\\+?1[\\s.-]?)?\\(\\d{3}\\)[\\s.-]?\\d{3}[\\s.-]?\\d{4}' +
      '|(?:\\+?1[\\s.-])?\\d{3}[.-]\\d{3}[.-]\\d{4}' +
      '|\\+1[\\s.-]\\d{3}[\\s.-]\\d{3}[\\s.-]\\d{4}' +
      ')(?![\\w£$€])' +
      '|\\b(?:tel(?:ephone)?|phone|mob(?:ile)?|cell(?:phone)?|contact(?:\\s+(?:no|number|details))?|whats\\s?app|direct\\s+dial|direct\\s+line|d\\.d\\.|fax|ph)\\b\\.?\\s*(?:no\\b\\.?|number|num)?\\s*[:\\-–]?\\s*' +
      '((?:\\+?\\d{1,4}[\\s.-]?)?(?:\\(?\\d{2,5}\\)?[\\s.-]?)?\\d{3,4}[\\s.-]?\\d{3,4}(?:[\\s.-]?\\d{1,4})?)',
    'gi',
    'Phone Number'
  ),
  PASSPORT: makePattern(
    '\\b(?:passport|ppt|e-?passport)(?:\\s+(?:no\\.?|number|num|id))?(?:\\s*\\([^)\\n]{0,160}\\))?\\s*[:#\\-–|=]?\\s*([A-Z0-9][A-Z0-9-]{5,12})\\b',
    'gi',
    'Passport Number',
    validateIdWithDigits(4)
  ),
  DRIVING_LICENCE: makePattern(
    '\\b(?:driving\\s+licen[cs]e|driver(?:\'?s)?\\s+licen[cs]e|dl\\s+no\\.?|driver\\s+no\\.?|licen[cs]e\\s+no\\.?)(?:\\s+(?:no\\.?|number))?(?:\\s*\\([^)\\n]{0,160}\\))?\\s*[:#\\-–|=]?\\s*([A-Z0-9][A-Z0-9\\s-]{6,20})\\b|\\b([A-Z]{5}\\d{6}[A-Z0-9]{5})\\b',
    'gi',
    'Driving Licence No.',
    validateIdWithDigits(4)
  ),
  VEHICLE_REG: makePattern(
    '\\b(?:vehicle\\s+(?:reg(?:istration)?(?:\\s+(?:no\\.?|number))?|plate)|number\\s+plate|vrn)\\s*[:#\\-–|=]?\\s*([A-Z0-9][A-Z0-9\\s-]{3,9}[A-Z0-9])\\b' +
      '|\\b([A-HJ-PR-Y]{2}\\d{2}\\s?[A-HJ-PR-Z]{3})\\b',
    'gi',
    'Vehicle Registration'
  ),
  MATTER_REF: makePattern(
    '\\b(?:(?:MAT|REF|CLM|FILE|CAS|CASE|ACT|EMP|COP|OPG|FTT|EAT)[\\/-][A-Za-z0-9\\/-]{4,15}|[A-Z]{2,4}[\\/-]\\d{4}[\\/-][A-Za-z0-9\\/-]{3,10}|[A-Z]{1,3}\\d{0,2}-\\d{4}-\\d{6}|[A-Z]{2}\\d{2}[A-Z]\\d{5})\\b',
    'g',
    'Matter/Case Ref'
  ),
  COMPANY_REG_NUMBER: makePattern(
    '\\b(?:company\\s+(?:reg(?:istration)?\\s*(?:no\\.?|number)|no\\.?|number)|co\\.?\\s*reg(?:istration)?\\s*(?:no\\.?|number)|' +
      'registered\\s+(?:company\\s+)?(?:no\\.?|number)|crn|companies\\s+house\\s*(?:no\\.?|number)|' +
      '(?:registered\\s+)?charity\\s+(?:reg(?:istration)?\\s*)?(?:no\\.?|number)|vat\\s+(?:reg(?:istration)?\\s*)?(?:no\\.?|number)|lei)(?!\\w)' +
      '[ \\t]*(?:is[ \\t]+)?[:#\\-–|=(]?[ \\t]*([A-Z]{0,3}\\d{6,10}[A-Z]?|GB\\d{9,12}|[0-9A-Z]{20})\\b' +
      '|\\b((?:SC|NI|OC|SO|NC|SL|LP|FC|SE|CE|IP)\\d{6}[A-Z]?)\\b',
    'gi',
    'Company Registration No.'
  ),
  COMPANY_VALUATION: makePattern(
    '\\b(?:(?:pre-money|post-money|company|business|enterprise|equity|asset|portfolio|goodwill|fair\\s+market)?\\s*valuation|' +
      'enterprise\\s+value|equity\\s+value|market\\s+capitalisation|market\\s+cap|annual\\s+(?:turnover|revenue)|net\\s+assets|gross\\s+revenue|' +
      'ebitda(?:\\s+multiple)?|share\\s+capital|purchase\\s+price|deal\\s+value|consideration\\s+value|shareholding|equity\\s+stake|majority\\s+stake|minority\\s+stake)\\b' +
      '[ \\t]*(?:of|at|is|was|estimated\\s+at|valued\\s+at)?[ \\t]*[:\\-–]?[ \\t]*' +
      '((?:£|\\$|€)\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:million|billion|thousand|mn|bn|k|m))?\\b|\\d+(?:\\.\\d+)?\\s*(?:(?:million|billion|mn|bn|\\s*x)\\b|%)(?:\\s*(?:GBP|USD|EUR|ordinary\\s+shares|shares|equity))?)' +
      '|\\bvalued\\s+at\\s+((?:£|\\$|€)\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:million|billion|thousand|mn|bn|k|m))?\\b|\\d+(?:\\.\\d+)?\\s*(?:million|billion|mn|bn)\\s+(?:GBP|USD|EUR)\\b)',
    'gi',
    'Company Valuation'
  ),
  BUSINESS_INFO: makePattern(
    '\\b(?:registered\\s+(?:office|address)|principal\\s+place\\s+of\\s+business|trading\\s+(?:name|as)|sic\\s+code|business\\s+sector|' +
      'parent\\s+company|ultimate\\s+parent|subsidiary\\s+of|beneficial\\s+owner(?:ship)?|person\\s+with\\s+significant\\s+control|\\bpsc\\b|' +
      'credit\\s+facility|loan\\s+facility|incorporation\\s+date|board\\s+resolution|shareholder\\s+structure)[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{1,86}[^\\s.;])?)',
    'gi',
    'Business Information'
  ),
  REFERENCE: makePattern(
    '\\b((?:IHS|GWF|BRP|BRC|UAN|UTR|VAF|COS|CAS|LPA|DBS|ACRO)[-\\s]?\\d{6,12}[A-Z]?)\\b' +
      '|\\b(?:' +
      '(?:student|learner|pupil|candidate|enrol+ment|matriculation|ucas(?:\\s+personal)?|slc|student\\s+loan|' +
      'employee|staff|payroll|works|personnel|participant|donor|pseudonym|' +
      'council\\s+tax(?:\\s+account)?|account\\s+ref|self[\\s-]?assessment|p60|p45|' +
      'visa(?:\\s+application)?|home\\s+office|share|e-?visa|certificate\\s+of\\s+sponsorship|' +
      'dbs(?:\\s+certificate)?|update\\s+service|acro|crb|deed\\s+poll|' +
      'firearms?(?:\\s+certificate)?|shotgun(?:\\s+certificate)?|birth\\s+cert(?:ificate)?|marriage\\s+cert(?:ificate)?|death\\s+cert(?:ificate)?|adoption\\s+cert(?:ificate)?|' +
      'national\\s+id(?:entity)?(?:\\s+card)?|identity\\s+card|id\\s+card|universal\\s+credit|housing\\s+benefit|' +
      'land\\s+registry|power\\s+of\\s+attorney|meter(?:\\s+serial)?|medical\\s+record|' +
      'policy|claim|case|booking|customer|client|patient|membership|member|invoice|order|transaction|payment|mortgage|loan|portfolio|shareholder|investor|application|reference|ref|entry|register|title|certificate|permit|national|supply|utility|hospital|electoral|voter|benefit|crime|cad|property|tenancy|landlord|pension|tax|disclosure|licen[cs]e|registration|subject|system|ho|id)' +
      '[ \\t]+(?:no\\b\\.?|number|num|id|code|ref(?:erence)?\\b)' +
      '|(?:UAN|GWF|VAF|IHS|COS|CAS|ULN|SLC|BRP(?:\\s+card)?|BRC|UTR|PAYE|' +
      'NHS|MRN|CHI|GMC|NMC|PNC|GRO|LPA|OPG|COP|' +
      'MPAN|MPRN|SRN|HIN|ISIN|SSN|TIN|PAN|NID|AADHAAR|UIDAI|SEVIS|I-?94|A-?Number)' +
      '(?:[ \\t]*(?:no\\b\\.?|number|num|id|code|ref(?:erence)?\\b))?)' +
      '\\.?(?:[ \\t]*\\([^)\\n]{1,40}\\))?[ \\t]*(?:is[ \\t]+)?[:#\\-–|=]?[ \\t]*' +
      '((?=[A-Z0-9\\-/.\\s]*\\d)[A-Z0-9]{1,6}(?:[ \\t-][A-Z0-9]{2,6}){2,4}' +
      '|(?=[A-Z0-9\\-/.\\s]*\\d)[A-Z0-9][A-Z0-9\\-/.]{2,10}[ \\t]+\\d{4,12}[A-Z]?' +
      '|(?=[A-Z0-9\\-/.]*\\d)[A-Z0-9][A-Z0-9\\-/.]{4,24}[A-Z0-9]' +
      '|\\d{3}[ \\t.-]?\\d{3}[ \\t.-]?\\d{4}' +
      '|\\d{4}[ \\t-]?\\d{4}[ \\t-]?\\d{4}' +
      '|\\d{5}[ \\t-]?\\d{5}' +
      '|(?=[A-Z0-9\\-/]*\\d)[A-Z0-9][A-Z0-9\\-/]{1,14})(?![\\w-])' +
      '|\\b(?:reference|ref|application|policy|claim|case|booking|customer|client|patient|membership|member|' +
      'student|learner|pupil|candidate|enrol+ment|matriculation|employee|staff|payroll|works|personnel|' +
      'participant|subject|donor|pseudonym|council\\s+tax|property|tenancy|landlord|pension|tax|national|' +
      'transaction|order|invoice|payment|mortgage|loan|portfolio|shareholder|investor|visa|home\\s+office|ho|' +
      'share|dbs|disclosure|acro|crb|crime|cad|electoral|voter|benefit|title|meter|supply|utility|hospital|' +
      'certificate|registration|licen[cs]e|permit|entry|register|system|id)' +
      '\\.?(?:[ \\t]*\\([^)\\n]{1,40}\\))?[ \\t]*[:#|=][ \\t]*' +
      '((?=[A-Z0-9\\-/.\\s]*\\d)[A-Z0-9]{1,6}(?:[ \\t-][A-Z0-9]{2,6}){2,4}' +
      '|(?=[A-Z0-9\\-/.\\s]*\\d)[A-Z0-9][A-Z0-9\\-/.]{2,10}[ \\t]+\\d{4,12}[A-Z]?' +
      '|(?=[A-Z0-9\\-/.]*\\d)[A-Z0-9][A-Z0-9\\-/.]{4,24}[A-Z0-9]' +
      '|\\d{3}[ \\t.-]?\\d{3}[ \\t.-]?\\d{4}' +
      '|\\d{4}[ \\t-]?\\d{4}[ \\t-]?\\d{4}' +
      '|\\d{5}[ \\t-]?\\d{5}' +
      '|(?=[A-Z0-9\\-/]*\\d)[A-Z0-9][A-Z0-9\\-/]{1,14})(?![\\w-])' +
      '|\\b(S[ \\t]?\\d{2}[ \\t]?\\d{3}[ \\t]?\\d{3}[ \\t]?\\d{2}[ \\t]?\\d{4}[ \\t]?\\d{4}[ \\t]?\\d{3})\\b' +
      '|\\b(\\d{3}\\/\\d?[A-Z]{1,2}\\d{4,6})\\b' +
      '|\\b(\\d{3}[ -]\\d{3}[ -]\\d{4})\\b' +
      '|(?<![A-Z]{2}\\d{2}[ \\t-])\\b(\\d{4}(?:[-\\s]\\d{4}){3})\\b' +
      '|\\b((?!000|666|9\\d\\d)\\d{3}-(?!00)\\d{2}-(?!0000)\\d{4})\\b' +
      '|\\b([2-9]\\d{3}[ -]\\d{4}[ -]\\d{4})(?![ -]?\\d)\\b' +
      '|\\b([A-Z]{5}\\d{4}[A-Z])\\b' +
      '|\\b([A-Z]{2,5}\\d{6,12}[A-Z]?)\\b' +
      '|\\b([A-Z]{2,3}\\/\\d{1,3})\\b(?!\\/)',
    'gi',
    'Reference Number',
    validateReference
  ),
  MONETARY_AMOUNT: makePattern(
    '(?:£|\\$|€)\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:million|billion|thousand|k|m))?\\b',
    'gi',
    'Financial Amount'
  ),
  DATE_OF_BIRTH: makePattern(
    '\\b(?:DOB|D\\.O\\.B\\.?|D\\/O\\/B|D[ \\t]+O[ \\t]+B|Date\\s+of\\s+Birth|Birth\\s*date|D\\.Birth|Born(?:\\s+on)?(?:\\s+the)?)' +
      '(?:\\s*\\([^)\\n]{1,35}\\))?\\s*(?:is\\s+)?[:\\-–|=]?\\s*' +
      `(${DATE_VALUE_SRC})\\b`,
    'gi',
    'Date of Birth',
    validateDob
  ),
  DOCUMENT_DATE: makePattern(
    '\\b(?:date\\s+of\\s+(?:issue|expiry|expiration|marriage|civil\\s+partnership|death|divorce|adoption|registration|decree\\s+absolute|final\\s+order|execution|grant|commencement)|' +
      '(?:decree\\s+absolute|final\\s+order|marriage|divorce|death|adoption|registration|execution|commencement|issue(?:d)?|expiry|expiration|statement|effective)\\s+date|' +
      'issued\\s+on|valid\\s+(?:from|until|to|thru)|expires?(?:\\s+on)?|' +
      'statement\\s+(?:from|to)|date\\s+(?:granted|signed|registered|issued))' +
      '(?:\\s*\\([^)\\n]{1,35}\\))?\\s*(?:is\\s+)?[:\\-–|=]?\\s*' +
      `(${DATE_VALUE_SRC})\\b`,
    'gi',
    'Document Date',
    validateDob
  ),
  HEALTH_DATA: makePattern(
    '\\b(?:diagnosis|medical\\s+(?:condition|examination|report|record|history|notes|restriction)|clinical\\s+notes|gp\\s+notes|prognosis|' +
      'health\\s+(?:condition|status)|medication|prescription|treatment|allerg(?:y|ies)|disability(?:\\s+status)?|injur(?:y|ies)|heart\\s+rate|blood\\s+pressure|bmi|' +
      'physical\\s+(?:limitation|condition)|mental\\s+(?:health(?:\\s+assessment)?|state|wellbeing)|emotional\\s+(?:wellbeing|distress)|' +
      'psychological\\s+(?:report|assessment|state)|psychiatric\\s+(?:report|assessment|history)|personality\\s+assessment|cognitive\\s+assessment|' +
      'hospital\\s+admission|surgical\\s+history|sick\\s+days|sickness\\s+absence|illness|symptoms|blood\\s+(?:type|group))[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{0,78}[^\\s.;])?)' +
      '|\\b(?:diagnosed\\s+with|suffers?\\s+from|suffering\\s+from|treated\\s+for|undergoing\\s+(?:treatment|therapy|surgery|counselling|rehabilitation)\\s+for|' +
      'taking\\s+medication\\s+for|hospitalised\\s+(?:for|with)|admitted\\s+to\\s+hospital\\s+(?:for|with)|' +
      'referred\\s+to\\s+(?:occupational\\s+health|psychiatry|physiotherapy|counselling)|recovering\\s+from|medical\\s+history\\s+of)[ \\t]+' +
      '(?!(?:in|on|at|since|during|after|before)\\b)([A-Za-z0-9][A-Za-z0-9\\s,\'-]{1,58}\\S)(?=[.,;\\n]|$|\\s+(?:and|which|since|in\\s+\\d{4}))' +
      '|\\b(?:' + HEALTH_TERMS.join('|') + ')\\b',
    'gi',
    'Health Data'
  ),
  BIOMETRIC_GENETIC: makePattern(
    '\\b(?:dna\\s+(?:profile|sample|sequence|match|test)|genetic\\s+(?:data|marker|test|profile|condition)|fingerprint(?:\\s+(?:id|template|scan|data))?|face\\s+scan|facial\\s+recognition(?:\\s+(?:id|template))?|retinal\\s+scan|iris\\s+scan|voiceprint|biometric\\s+(?:data|id|template|identifier))[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{0,78}[^\\s.;])?)' +
      '|\\b(?:DNA\\s+profile|fingerprint\\s+template|biometric\\s+ID)\\s+[A-Z0-9-]{4,24}\\b',
    'gi',
    'Biometric/Genetic Data'
  ),
  SPECIAL_CATEGORY: makePattern(
    '\\b(?:race|ethnic(?:ity|\\s+background|\\s+origin)?|religion|religious\\s+beliefs?|philosophical\\s+beliefs?|faith|political\\s+(?:opinion|affiliation|party|views?)|trade\\s+union(?:\\s+membership)?|union\\s+membership|sexual\\s+orientation|sex\\s+life)[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{0,78}[^\\s.;])?)' +
      '|\\bmember\\s+of\\s+(?:the\\s+)?([A-Za-z\\s&-]{2,40}?\\s+(?:Union|Party))\\b' +
      '|\\b(?:practising\\s+(?:' + RELIGION_DENOMINATIONS.join('|') + ')|attends\\s+(?:' + WORSHIP_PLACES.join('|') + ')|same-sex\\s+(?:partner|spouse|marriage))\\b' +
      '|\\b(?:' + TRADE_UNION_ABBREVIATIONS.join('|') + ')\\s+(?:member|rep(?:resentative)?|steward)\\b',
    'gi',
    'Special Category Data'
  ),
  CRIMINAL_DATA: makePattern(
    '\\b(?:criminal\\s+(?:record|conviction|offence|charge|history|investigation|proceedings|activity)|conviction|alleged\\s+offence|suspected\\s+(?:offence|criminal\\s+activity)|offence|sentenc(?:e|ing)|bail\\s+conditions?)[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{0,98}[^\\s.;])?)' +
      '|\\b(?:convicted\\s+of|arrested\\s+for|pleaded\\s+guilty\\s+to|sentenced\\s+to|suspected\\s+of|under\\s+investigation\\s+for|prosecuted\\s+for|acquitted\\s+of)[ \\t]+(?!(?:in|on|at|since|during|after|before)\\b)([^\\n.;]{2,78}?[^\\s.;])(?=[.,;\\n]|$|\\s+(?:and|which|since|but|who|while|whilst|before|after|in\\s+\\d{4}))',
    'gi',
    'Criminal Offence Data'
  ),
  OPINION_ALLEGATION: makePattern(
    '\\b(?:emotional\\s+state|temperament|demeanour|performance\\s+(?:review|rating|assessment|concerns?)|credibility\\s+assessment)[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{1,76}[^\\s.;])?)' +
      '|\\b(?:his|her|their)\\s+(?:emotional\\s+state|temperament|demeanour|attitude|behaviour|conduct)\\s+(?:is|was|appeared|seemed|remained)\\s+([^\\n.;]{3,65}[^\\s.;])',
    'gi',
    'Opinion/Emotional State'
  ),
  INDIRECT_IDENTIFIER: makePattern(
    '\\b((?:the\\s+only|the\\s+sole)\\s+(?:female|male|woman|man|junior|senior|disabled|pregnant|black|asian|ethnic\\s+minority)?[ \\t]*[a-z][a-z\\s-]{2,40}?\\s+(?:in|at|for|of)\\s+(?:the\\s+)?[A-Za-z0-9\\s&-]{2,40})(?=[.,;\\n]|$|\\s+(?:who|and|which))' +
      '|\\b((?:a|an)\\s+\\d{1,3}[\\s-]year[\\s-]old\\s+(?:male|female|man|woman|patient|employee|claimant|solicitor|driver|resident|worker|student|client|individual)(?:\\s+(?:living|residing|working|based|from|in|at|with)\\s+[^\\n.;]{3,50})?)(?=[.,;\\n]|$)' +
      '|\\b(?:date\\s+of\\s+(?:the\\s+)?(?:incident|accident|event|offence|assault|grievance|injury)|incident\\s+(?:date|time|date\\s+and\\s+time)|time\\s+of\\s+(?:the\\s+)?(?:incident|accident|event))[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{1,60}[^\\s.;])?)',
    'gi',
    'Indirect Identifier'
  ),
  PERSONAL_ATTRIBUTE: makePattern(
    '\\b(?:salary|remuneration|annual\\s+pay|wage|income|pension|tax\\s+code|benefits?|welfare|debts?|loans?|mortgage|credit\\s+(?:score|history)|' +
      'job\\s+title|occupation|employer|workplace|department|employment\\s+(?:date|history|status)|start\\s+date|dismissal(?:\\s+date)?|promotion|grievance|disciplinary\\s+(?:record|action|outcome)|' +
      'marital\\s+status|family\\s+(?:status|relationship)|next\\s+of\\s+kin|cultural\\s+background|nationality|citizenship|age)[ \\t]*[:\\-–][ \\t]*([^\\s.;](?:[^\\n.;]{0,78}?[^\\s.,;])?)(?=[.;\\n]|$|\\s*,\\s*(?:Company|Co\\.?\\s*Reg|CRN|VAT|Charity|LEI|NI|DOB|tel|email)\\b)',
    'gi',
    'Personal Attribute'
  ),
};

export const PLACEHOLDER_PREFIX: Record<string, string> = {
  PERSON: 'PERSON',
  ORGANISATION: 'ORG',
  NI_NUMBER: 'NI NUMBER',
  SORT_CODE: 'SORT CODE',
  ACCOUNT_NUMBER: 'ACCOUNT',
  IBAN: 'IBAN',
  SWIFT_BIC: 'SWIFT',
  ROUTING_CODE: 'ROUTING CODE',
  MRZ: 'MRZ',
  CREDIT_CARD: 'CARD',
  UK_POSTCODE: 'POSTCODE',
  PHYSICAL_ADDRESS: 'ADDRESS',
  LOCATION_COORDS: 'LOCATION',
  ONLINE_ID: 'ONLINE ID',
  EMAIL: 'EMAIL',
  PHONE: 'PHONE',
  PASSPORT: 'PASSPORT',
  DRIVING_LICENCE: 'DRIVING LICENCE',
  VEHICLE_REG: 'VEHICLE',
  MATTER_REF: 'MATTER',
  MONETARY_AMOUNT: 'AMOUNT',
  DATE_OF_BIRTH: 'DATE',
  DOCUMENT_DATE: 'DATE',
  COMPANY_REG_NUMBER: 'COMPANY REG',
  COMPANY_VALUATION: 'VALUATION',
  BUSINESS_INFO: 'BUSINESS INFO',
  REFERENCE: 'REF',
  HEALTH_DATA: 'HEALTH',
  BIOMETRIC_GENETIC: 'BIOMETRIC',
  SPECIAL_CATEGORY: 'SPECIAL CATEGORY',
  CRIMINAL_DATA: 'CRIMINAL',
  OPINION_ALLEGATION: 'OPINION',
  INDIRECT_IDENTIFIER: 'INDIRECT ID',
  PERSONAL_ATTRIBUTE: 'ATTRIBUTE',
  CUSTOM: 'CUSTOM',
};

const SORTED_PREFIXES = [...new Set(Object.values(PLACEHOLDER_PREFIX))].sort(
  (a, b) => b.length - a.length
);

export const PLACEHOLDER_REGEX = new RegExp(
  `\\[(?:${SORTED_PREFIXES.join('|')}) \\d+\\]`,
  'g'
);

const EMOTIONAL_STATE_RE =
  /\b(?:emotional(?:ly)?|distressed|mental\s+(?:health|illness|impairment|breakdown|crisis|state|condition|disorder)|psych(?:ological|iatric)|stress(?:ed)?|anxi(?:ety|ous)|depress(?:ed|ion)|burn[\s-]?out|unstable|fragile|tearful|agitated|overwhelmed|panic)\b/i;

const SPECIAL_CATEGORY_TYPES = new Set([
  'HEALTH_DATA',
  'BIOMETRIC_GENETIC',
  'SPECIAL_CATEGORY',
]);
const CRIMINAL_OFFENCE_TYPES = new Set(['CRIMINAL_DATA']);
const CORPORATE_BUSINESS_TYPES = new Set([
  'ORGANISATION',
  'COMPANY_REG_NUMBER',
  'COMPANY_VALUATION',
  'BUSINESS_INFO',
]);

const PERSONAL_AMOUNT_RE = new RegExp(
  `\\b(?:${PERSONAL_AMOUNT_CUES.join('|')})\\b`,
  'i'
);
const CORPORATE_AMOUNT_RE = new RegExp(
  `\\b(?:${CORPORATE_AMOUNT_CUES.join('|')})\\b`,
  'i'
);
const SOLE_TRADER_CONTEXT_RE =
  /\b(?:sole\s+trader|self[\s-]employed|proprietor|trading\s+as|t\/a)\b/i;
const CORPORATE_ORG_SUFFIX_RE =
  /\b(?:LLP|Ltd\.?|Limited|PLC|plc|LLC|Inc\.?|Corp\.?|Corporation|Holdings|Group|Bank|Council|University|College|Hospital|Trust|Foundation|Association|Agency|Chambers|Solicitors|Partners)\b/;
const NAMED_TRADE_ORG_RE =
  /^[A-Z][a-z]+\s+[A-Z][a-z]+\s+(?:Plumbing|Electrical|Builders?|Building|Roofing|Carpentry|Decorating|Landscaping|Cleaning|Catering|Transport|Haulage|Services|Consultancy|Consulting|Repairs|Maintenance|Design|Photography)\b/;

export function classifyGdprCategory(
  entityType: string,
  text = '',
  context = ''
): GDPRCategory {
  const t = (entityType || '').toUpperCase();
  if (SPECIAL_CATEGORY_TYPES.has(t)) return 'SPECIAL_CATEGORY';
  if (CRIMINAL_OFFENCE_TYPES.has(t)) return 'CRIMINAL_OFFENCE';
  if (t === 'OPINION_ALLEGATION' && text && EMOTIONAL_STATE_RE.test(text)) {
    return 'SPECIAL_CATEGORY';
  }
  if (t === 'MONETARY_AMOUNT') {
    const haystack = `${context} ${text}`.trim();
    if (
      haystack &&
      !PERSONAL_AMOUNT_RE.test(haystack) &&
      CORPORATE_AMOUNT_RE.test(haystack)
    ) {
      return 'CORPORATE_BUSINESS';
    }
    return 'ORDINARY_PERSONAL';
  }
  if (t === 'ORGANISATION') {
    if (text && CORPORATE_ORG_SUFFIX_RE.test(text)) return 'CORPORATE_BUSINESS';
    if (context && SOLE_TRADER_CONTEXT_RE.test(context)) return 'ORDINARY_PERSONAL';
    if (text && NAMED_TRADE_ORG_RE.test(text)) return 'ORDINARY_PERSONAL';
    return 'CORPORATE_BUSINESS';
  }
  if (CORPORATE_BUSINESS_TYPES.has(t)) return 'CORPORATE_BUSINESS';
  if (t === 'CUSTOM' || t.startsWith('CUSTOM:')) return 'CUSTOM';
  return 'ORDINARY_PERSONAL';
}

const NAME_SEQ = `${NAME_TOKEN}(?:[ \\t]+(?:${PARTICLE_SRC}[ \\t]+)*${NAME_TOKEN}){0,2}`;

export const PERSON_TITLES_REGEX = new RegExp(
  `\\b(?:Mr\\.?|Mrs\\.?|Ms\\.?|Miss|Dr\\.?|Prof\\.?|Lord|Lady|Sir|Dame|Justice|Judge|Baroness|Master|Hon\\.?)[ \\t]+(?:${PARTICLE_SRC}[ \\t]+)*${NAME_SEQ}(?!\\w)`,
  'g'
);

export const DECEASED_PERSON_REGEX = new RegExp(
  `\\b(?:the\\s+late|estate\\s+of\\s+(?:the\\s+)?late|deceased\\s*[:\\-–])[ \\t]+(${NAME_SEQ})(?!\\w)` +
    `|(${NAME_SEQ})[ \\t]*(?:\\(\\s*deceased\\s*\\)|,[ \\t]*deceased\\b)`,
  'gi'
);

export const PARTICLE_NAME_REGEX = new RegExp(
  `\\b${NAME_TOKEN}[ \\t]+(?:${PARTICLE_SRC}[ \\t]+)+${NAME_TOKEN}(?!\\w)`,
  'g'
);

export const SURNAME_FIRST_REGEX = new RegExp(
  `\\b([A-ZÀ-Þ]{2,}(?:[-'’][A-ZÀ-Þ]{2,})?),[ \\t]+(${NAME_TOKEN}(?:[ \\t]+${NAME_TOKEN})?)(?!\\w)`,
  'g'
);

export const COMPANY_REGEX =
  /\b(?!(?:UK\s+)?National\s+Insurance)(?:(?:[A-Z][A-Za-z0-9'.-]+|&|\([A-Z][A-Za-z0-9 '&.-]*\))[ \t]+){1,5}(?:LLP|Ltd\.?|LTD|Limited|LIMITED|PLC|plc|LLC|Inc\.?|Corp\.?|Corporation|Holdings|Partners|Chambers|Solicitors|Law\s+Firm|Assurance|Insurance|Group|School|Primary\s+School|Secondary\s+School|Academy|College|University|Hospital|Clinic|Care\s+Home|Council|Association|Agency|Trust|Foundation|Centre|Center|Factory|Systems)\b/g;

export const BANK_REGEX = new RegExp(
  `\\b(?:${UK_BANK_PATTERNS.join('|')})\\b`,
  'gi'
);

const DASH = '[\\-‐‑–]';
export const PUBLIC_LEGAL_REFERENCE_REGEX = new RegExp(
  '\\b(?:Council\\s+|Commission\\s+)?(?:Directive|Regulation|Decision|Framework\\s+Decision)\\s+(?:\\((?:EU|EC|EEC|Euratom)\\)\\s+)?(?:No\\.?\\s+)?\\d{1,4}\\/\\d{1,4}(?:\\/(?:EU|EC|EEC|Euratom|JHA))?\\b' +
    '|\\b(?:ECLI:)?[A-Z]{2}:[A-Z]{1,5}:\\d{4}:\\d+\\b' +
    `|\\b(?:Case\\s+)?[CTF]${DASH}\\d{1,4}\\/\\d{2}(?:\\s*P)?\\b` +
    '|\\[\\d{4}\\]\\s+(?:UKSC|UKPC|UKHL|EWCA\\s+(?:Civ|Crim)|EWHC|EWFC|EWCOP|UKUT|UKFTT|UKEAT|EAT|CSIH|CSOH|NICA|NIQB)\\s+\\d+(?:\\s*\\([A-Za-z]+\\))?' +
    "|\\[\\d{4}\\]\\s+\\d{0,2}\\s*(?:AC|QB|KB|Ch|Fam|WLR|All\\s+ER|ICR|IRLR|BCLC|Cr\\s+App\\s+R|Bus\\s+LR|Lloyd['’]s\\s+Rep)\\s+\\d+" +
    '|\\b(?:[A-Z][a-z]+\\s+){1,6}(?:Act|Order|Rules|Regulations)\\s+\\d{4}\\b' +
    '|\\bArticles?\\s+\\d+[a-z]?(?:\\(\\d+\\))?(?:\\([a-z]\\))?',
  'g'
);

export const PUBLIC_INSTITUTION_REGEX =
  /\b(?:(?:the\s+)?(?:European\s+(?:Union|Parliament|Commission|Council|Court\s+of\s+Human\s+Rights)|Council\s+of\s+(?:the\s+European\s+Union|Europe)|United\s+Nations|Court\s+of\s+Justice(?:\s+of\s+the\s+European\s+Union)?|Charter\s+of\s+Fundamental\s+Rights(?:\s+of\s+the\s+European\s+Union)?)|EU|UN|EEA|EFTA)\b/g;

export const CITED_CASE_NAME_REGEX = new RegExp(
  `judgment\\s+of\\s+\\d{1,2}\\s+[A-Z][a-z]+\\s+\\d{4},\\s+([^,;()]{3,200}),\\s+(?:Case\\s+)?[CTF]${DASH}\\d{1,4}\\/\\d{2}` +
    '|((?:[A-Z][\\w’\'.&-]*[ \\t]+){1,5}v\\.?[ \\t]+(?:[A-Z][\\w’\'.&-]*[ \\t]+){1,5})\\[\\d{4}\\]',
  'g'
);

/** Clone a regex cleanly so lastIndex is always reset before exec loops. */
export function iterMatches(regex: RegExp, text: string): RegExpExecArray[] {
  const flags = regex.flags.includes('g') ? regex.flags : regex.flags + 'g';
  const r = new RegExp(regex.source, flags);
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    if (m[0].length === 0) {
      r.lastIndex += 1;
      continue;
    }
    out.push(m);
  }
  return out;
}

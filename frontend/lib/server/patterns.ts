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
  validate?: (value: string) => boolean;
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

function makePattern(source: string, flags: string, label: string, validate?: (v: string) => boolean): PatternSpec {
  return { regex: new RegExp(source, flags.includes('g') ? flags : flags + 'g'), label, validate };
}

export const PATTERNS: Record<string, PatternSpec> = {
  NI_NUMBER: makePattern(
    '\\b(?:[A-CEGHJ-PR-TW-Z]{2}|QQ)\\s?\\d{2}\\s?\\d{2}\\s?\\d{2}\\s?[A-D]\\b',
    'gi',
    'National Insurance No.'
  ),
  SORT_CODE: makePattern(
    '\\b(?:sort(?:\\s+code)?|s\\/c|bank\\s+code)\\s*[:\\-–#|]?\\s*(\\d{2}[-\\s]\\d{2}[-\\s]\\d{2})\\b' +
      '|\\b(?:trust\\s+account|bank\\s+account|account|acct|a\\/c|iban|barclays|hsbc|lloyds|natwest|santander|monzo|starling|halifax|nationwide)\\b[^.\\n]{0,20}?(\\d{2}-\\d{2}-\\d{2})\\b' +
      '|\\b(\\d{2}-\\d{2}-\\d{2})(?=(?:\\s*[,\\/]\\s*|\\s+(?:acct?|account(?:\\s+no\\.?)?)?\\s*[:#\\-]?\\s*)\\d{8,10}\\b)',
    'gi',
    'Sort Code'
  ),
  ACCOUNT_NUMBER: makePattern(
    '\\b(?:acc(?:ount)?(?:\\s+(?:no\\.?|number))?|a\\/c|bank\\s+acc(?:ount)?)\\s*[:#\\-|]?\\s*(\\d{8,10})\\b',
    'gi',
    'Bank Account No.'
  ),
  CREDIT_CARD: makePattern(
    '\\b(?:\\d{4}[-\\s]?){3}\\d{4}\\b',
    'g',
    'Card Number',
    luhnOk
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
    '\\b(?:passport|ppt|passport\\s+no\\.?|passport\\s+number)(?:\\s*\\([^)]*\\))?\\s*[:#\\-–]?\\s*([A-Z0-9]{8,10})\\b',
    'gi',
    'Passport Number'
  ),
  DRIVING_LICENCE: makePattern(
    '\\b(?:driving\\s+licence|driver\\s+licence|licence\\s+no\\.?)\\s*[:#-]?\\s*([A-Z0-9\\s]{8,18})\\b|\\b([A-Z]{5}\\d{6}[A-Z0-9]{5})\\b',
    'gi',
    'Driving Licence No.'
  ),
  VEHICLE_REG: makePattern(
    '\\b(?:vehicle\\s+(?:reg(?:istration)?(?:\\s+(?:no\\.?|number))?|plate)|number\\s+plate|vrn)\\s*[:#\\-–]?\\s*([A-Z0-9][A-Z0-9\\s-]{3,9}[A-Z0-9])\\b' +
      '|\\b([A-HJ-PR-Y]{2}\\d{2}\\s?[A-HJ-PR-Z]{3})\\b',
    'gi',
    'Vehicle Registration'
  ),
  MATTER_REF: makePattern(
    '\\b(?:(?:MAT|REF|CLM|FILE|CAS|CASE|ACT|EMP)[\\/-][A-Za-z0-9\\/-]{4,15}|[A-Z]{2,4}[\\/-]\\d{4}[\\/-][A-Za-z0-9\\/-]{3,10}|[A-Z]{1,3}\\d{0,2}-\\d{4}-\\d{6})\\b',
    'g',
    'Matter/Case Ref'
  ),
  COMPANY_REG_NUMBER: makePattern(
    '\\b(?:company\\s+(?:reg(?:istration)?\\s*(?:no\\.?|number)|no\\.?|number)|co\\.?\\s*reg(?:istration)?\\s*(?:no\\.?|number)|' +
      'registered\\s+(?:company\\s+)?(?:no\\.?|number)|crn|companies\\s+house\\s*(?:no\\.?|number)|' +
      '(?:registered\\s+)?charity\\s+(?:reg(?:istration)?\\s*)?(?:no\\.?|number)|vat\\s+(?:reg(?:istration)?\\s*)?(?:no\\.?|number)|lei)(?!\\w)' +
      '[ \\t]*(?:is[ \\t]+)?[:#\\-–(]?[ \\t]*([A-Z]{0,3}\\d{6,10}[A-Z]?|GB\\d{9,12}|[0-9A-Z]{20})\\b' +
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
    '\\b(?:(?:reference|ref|application|policy|claim|case|booking|customer|client|patient|membership|' +
      'student|employee|staff|payroll|personnel|participant|subject|donor|pseudonym|council\\s+tax|pension|tax|national|' +
      'transaction|order|invoice|payment|account\\s+ref|visa\\s+application|certificate|registration|licence|permit|id)\\s*(?:no\\b\\.?|number|num|id|code|ref(?:erence)?\\b)?|' +
      'UAN|GWF|BRP(?:\\s+(?:no\\b\\.?|number))?|UTR|PAYE(?:\\s+ref)?|NHS(?:\\s+(?:no\\b\\.?|number|id))?)\\.?\\s*(?:is\\s+)?[:#]?\\s*' +
      '((?=[A-Z0-9\\-/.\\s]*\\d)[A-Z0-9][A-Z0-9\\-/.]{2,10}\\s+\\d{6,12}[A-Z]?|(?=[A-Z0-9\\-/.]*\\d)[A-Z0-9][A-Z0-9\\-/.]{4,24}[A-Z0-9]|\\d{3}[\\s.-]?\\d{3}[\\s.-]?\\d{4}|(?=[A-Z0-9\\-/]*\\d)[A-Z0-9][A-Z0-9\\-/]{1,12})(?![\\w-])' +
      '|\\b(?:IHS|GWF|BRP|UAN|UTR)[-\\s]?\\d{6,12}[A-Z]?\\b' +
      '|\\b[A-Z]{2,5}\\d{6,12}[A-Z]?\\b' +
      '|\\b\\d{4}(?:[-\\s]\\d{4}){3}\\b',
    'gi',
    'Reference Number'
  ),
  MONETARY_AMOUNT: makePattern(
    '(?:£|\\$|€)\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:million|billion|thousand|k|m))?\\b',
    'gi',
    'Financial Amount'
  ),
  DATE_OF_BIRTH: makePattern(
    '\\b(?:DOB|D\\.O\\.B\\.|Date\\s+of\\s+Birth|birth\\s+date|born(?:\\s+on)?(?:\\s+the)?)\\s*(?:is\\s+)?[:\\-–]?\\s*' +
      '(\\d{4}[-\\/.]\\d{1,2}[-\\/.]\\d{1,2}|\\d{1,2}[-\\/.]\\d{1,2}[-\\/.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\\s,]+\\d{2,4})\\b',
    'gi',
    'Date of Birth'
  ),
  DOCUMENT_DATE: makePattern(
    '\\b(?:date\\s+of\\s+(?:issue|expiry|expiration)|issue\\s+date|expiry\\s+date|valid\\s+from|valid\\s+until|expires?\\s+on)\\s*(?:is\\s+)?[:\\-–]?\\s*' +
      '(\\d{4}[-\\/.]\\d{1,2}[-\\/.]\\d{1,2}|\\d{1,2}[-\\/.]\\d{1,2}[-\\/.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\\s,]+\\d{2,4})\\b',
    'gi',
    'Document Date'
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

import { PracticeArea, PromptCategory, SelfPromptAction } from './types';

export const PROMPT_CATEGORIES: PromptCategory[] = [
  'Document Understanding',
  'Legal Analysis',
  'Drafting Assistance',
  'Compliance',
];

export const PRACTICE_AREAS: { id: PracticeArea; label: string }[] = [
  { id: 'general', label: 'General Legal' },
  { id: 'real_estate', label: 'Real Estate & Property' },
  { id: 'arbitration', label: 'Arbitration' },
  { id: 'litigation', label: 'Litigation & Disputes' },
  { id: 'employment', label: 'Employment' },
  { id: 'commercial', label: 'Commercial Contracts' },
];

/**
 * Static MVP prompt library divided into 4 everyday UK legal task categories.
 * Every prompt is written to work on placeholder-protected text (e.g. [PERSON 1], [ORG 1]).
 */
export const STATIC_LEGAL_PROMPTS: SelfPromptAction[] = [
  {
    id: 'summary',
    title: 'Executive Summary',
    category: 'Document Understanding',
    badge: 'Summary',
    description: 'Summarise parties, context, core issues, and immediate next steps.',
    prompt:
      'Provide a structured executive legal summary of this document: 1. Parties and context (preserving all placeholders), 2. Core legal or commercial issues, 3. Key obligations or claims, and 4. Immediate next steps.',
    source: 'static',
  },
  {
    id: 'dates_obligations',
    title: 'Key Dates, Obligations & Clauses',
    category: 'Document Understanding',
    badge: 'Extract',
    description: 'Extract key dates, deadlines, obligations, and important clauses.',
    prompt:
      'Extract all key dates, procedural or contractual deadlines, conditions precedent, and primary obligations from this document into a clear Markdown table (Item, Responsible Party, Due Date / Trigger, Clause / Reference), followed by a brief list of the most important clauses.',
    source: 'static',
  },
  {
    id: 'risks_issues',
    title: 'Legal Risks & Liabilities',
    category: 'Legal Analysis',
    badge: 'Risks',
    description: 'Identify legal risks, financial exposures, and issues for review.',
    prompt:
      'Perform a structured legal risk and liability review of this document: 1. Financial and indemnity exposures, 2. Breach, termination, and enforcement risks, 3. Commercial or legal issues requiring further solicitor review.',
    source: 'static',
  },
  {
    id: 'inconsistencies',
    title: 'Inconsistencies & Gaps',
    category: 'Legal Analysis',
    badge: 'Review',
    description: 'Spot ambiguities, contradictions, or missing provisions.',
    prompt:
      'Review this document for internal inconsistencies, ambiguous or vague wording, undefined terms, conflicting obligations, and missing standard protections. List each finding with the relevant section and why it needs clarification.',
    source: 'static',
  },
  {
    id: 'drafting_assist',
    title: 'Drafting & Clause Amendments',
    category: 'Drafting Assistance',
    badge: 'Drafting',
    description: 'Improve contractual wording, suggest amendments, or draft a response.',
    prompt:
      'Provide practical drafting assistance based on this document: 1. Identify any unclear or one-sided wording, 2. Suggest concrete, balanced UK-law redline amendments, and 3. Provide a brief initial draft note or response suitable for client or counterparty review (keeping all placeholders intact).',
    source: 'static',
  },
  {
    id: 'compliance_check',
    title: 'Data Protection & Compliance',
    category: 'Compliance',
    badge: 'Compliance',
    description: 'Flag UK GDPR, confidentiality, and regulatory concerns.',
    prompt:
      'Review this document for UK GDPR, Data Protection Act 2018, confidentiality, and SRA regulatory compliance concerns. Highlight data-handling obligations, retention or sharing risks, and any missing statutory safeguards.',
    source: 'static',
  },
];

/**
 * Practice-area contextual prompt suggestions (hybrid layer).
 * Each preset enforces a structured output contract for consistency across LLMs.
 */
export const CONTEXTUAL_LEGAL_PROMPTS: Record<Exclude<PracticeArea, 'general'>, SelfPromptAction[]> = {
  real_estate: [
    {
      id: 're_lease_covenants',
      title: 'Title, Covenants & Break Clauses',
      category: 'Document Understanding',
      badge: 'Real Estate',
      description: 'Extract demise, title, rent review, break dates, and covenants.',
      prompt:
        'Extract the key property and lease terms into a structured Markdown table (Term / Provision, Summary, Trigger / Date, Clause Reference): parties/landlord/tenant, property demise & title details, term & break clauses, rent & rent review mechanics, repair/alteration covenants, and alienation/assignment restrictions.',
      source: 'contextual',
      practiceArea: 'real_estate',
    },
    {
      id: 're_dilapidations_risks',
      title: 'Property Liabilities & Consents',
      category: 'Legal Analysis',
      badge: 'Real Estate',
      description: 'Assess repair obligations, service charges, and consent conditions.',
      prompt:
        'Analyse this property document for landlord/tenant liabilities and transaction risks: 1. Repair, yielding-up, and dilapidations exposure, 2. Service charge caps and exclusions, 3. Landlord consent conditions or pre-emption/forfeiture triggers, and 4. Missing protections or registration/SDLT action items.',
      source: 'contextual',
      practiceArea: 'real_estate',
    },
  ],
  arbitration: [
    {
      id: 'arb_jurisdiction_seat',
      title: 'Seat, Rules & Arbitrability',
      category: 'Document Understanding',
      badge: 'Arbitration',
      description: 'Extract seat, governing law, institutional rules, and tribunal scope.',
      prompt:
        'Extract the arbitral framework from this document into a structured summary: 1. Seat of arbitration and lex arbitri, 2. Governing law of the substantive contract, 3. Institutional rules (e.g. LCIA, ICC, UNCITRAL) and tribunal constitution, 4. Scope of the arbitration agreement and any pre-arbitral escalation steps (mediation/negotiation).',
      source: 'contextual',
      practiceArea: 'arbitration',
    },
    {
      id: 'arb_enforceability_risks',
      title: 'Jurisdictional & Enforcement Risks',
      category: 'Legal Analysis',
      badge: 'Arbitration',
      description: 'Check pathological clauses, procedural fairness, and award enforcement.',
      prompt:
        'Assess this arbitral document for jurisdictional and enforcement risks (including Arbitration Act 1996 and New York Convention considerations): 1. Pathological or ambiguous arbitration wording, 2. Jurisdictional objections or non-signatory issues, 3. Procedural timetable or due-process vulnerabilities, and 4. Interim relief or enforcement risks.',
      source: 'contextual',
      practiceArea: 'arbitration',
    },
  ],
  litigation: [
    {
      id: 'lit_pleadings_timetable',
      title: 'Claims, Defences & CPR Timetable',
      category: 'Document Understanding',
      badge: 'Litigation',
      description: 'Map causes of action, limitation dates, and procedural deadlines.',
      prompt:
        'Summarise the litigation posture in a structured format: 1. Parties, court/track, and claims or causes of action, 2. Key factual allegations and defences raised, 3. Limitation periods and CPR procedural deadlines in a Markdown table, and 4. Relief/quantum sought.',
      source: 'contextual',
      practiceArea: 'litigation',
    },
    {
      id: 'lit_evidence_gaps',
      title: 'Evidentiary Gaps & Costs Exposure',
      category: 'Legal Analysis',
      badge: 'Litigation',
      description: 'Identify weak factual links, disclosure needs, and Part 36/costs risks.',
      prompt:
        'Conduct a litigation vulnerability and evidence review: 1. Unsupported factual assertions or missing contemporaneous exhibits, 2. Potential credibility or hearsay weaknesses, 3. Disclosure and witness statement action items, and 4. Adverse costs, Part 36, or strike-out exposures.',
      source: 'contextual',
      practiceArea: 'litigation',
    },
  ],
  employment: [
    {
      id: 'emp_termination_covenants',
      title: 'Termination, Notice & Covenants',
      category: 'Document Understanding',
      badge: 'Employment',
      description: 'Extract notice periods, garden leave, severance, and restrictions.',
      prompt:
        'Extract all key employment terms into a structured Markdown table: remuneration & bonus/equity, notice periods & PILON, garden leave, post-termination restrictive covenants (non-compete, non-solicitation, duration, scope), and confidentiality/IP provisions.',
      source: 'contextual',
      practiceArea: 'employment',
    },
    {
      id: 'emp_enforceability_risks',
      title: 'Covenant Enforceability & Tribunal Risk',
      category: 'Legal Analysis',
      badge: 'Employment',
      description: 'Assess restraint-of-trade validity and statutory dismissal risks.',
      prompt:
        'Assess this employment document for UK employment law risks: 1. Enforceability of restrictive covenants (legitimate business interest, duration, geographic scope), 2. Unfair/wrongful dismissal or discrimination exposure, 3. Missing statutory particulars or ACAS/disciplinary compliance issues.',
      source: 'contextual',
      practiceArea: 'employment',
    },
  ],
  commercial: [
    {
      id: 'com_liability_indemnity',
      title: 'Liability Caps, Indemnities & Termination',
      category: 'Legal Analysis',
      badge: 'Commercial',
      description: 'Review caps, exclusions, indemnities, and termination triggers.',
      prompt:
        'Analyse the commercial risk allocation in this agreement: 1. Limitation of liability caps, carve-outs, and consequential loss exclusions, 2. Scope and triggers of indemnities, 3. Termination for convenience/cause and step-in or cure rights, and 4. Governing law and dispute resolution.',
      source: 'contextual',
      practiceArea: 'commercial',
    },
    {
      id: 'com_redline_amendments',
      title: 'Commercial Redline Amendments',
      category: 'Drafting Assistance',
      badge: 'Commercial',
      description: 'Propose balanced fallback wording for high-risk commercial clauses.',
      prompt:
        'Identify the top 3–5 commercially imbalanced or ambiguous clauses in this agreement and draft concise, balanced UK-law redline fallback wording for each, noting the commercial rationale.',
      source: 'contextual',
      practiceArea: 'commercial',
    },
  ],
};

const PRACTICE_SIGNALS: Record<Exclude<PracticeArea, 'general'>, string[]> = {
  real_estate: [
    'landlord', 'tenant', 'lease', 'demise', 'rent review', 'break clause',
    'title number', 'land registry', 'freehold', 'leasehold', 'dilapidations',
    'service charge', 'conveyancing', 'sdlt', 'alienation',
  ],
  arbitration: [
    'arbitration', 'arbitral', 'arbitrator', 'tribunal', 'lcia', 'icc',
    'uncitral', 'seat of arbitration', 'lex arbitri', 'new york convention',
    'arbitration act 1996', 'partial award', 'final award', 'request for arbitration',
  ],
  litigation: [
    'claimant', 'defendant', 'particulars of claim', 'witness statement',
    'statement of truth', 'cpr part', 'civil procedure rules', 'high court',
    'county court', 'disclosure', 'part 36', 'limitation period', 'pleading',
  ],
  employment: [
    'employment', 'employee', 'employer', 'restrictive covenant', 'non-compete',
    'non-solicitation', 'garden leave', 'notice period', 'pilon', 'remuneration',
    'unfair dismissal', 'redundancy', 'employment tribunal', 'acas',
  ],
  commercial: [
    'indemnify', 'indemnity', 'limitation of liability', 'consequential loss',
    'force majeure', 'service level', 'sla', 'intellectual property', 'confidential information',
    'master services agreement', 'statement of work', 'governing law',
  ],
};

/**
 * Deterministic, zero-PII practice-area classifier using generic legal terminology signals.
 */
export function detectPracticeArea(text: string): {
  practiceArea: PracticeArea;
  confidence: 'auto' | 'default';
} {
  if (!text || !text.trim()) {
    return { practiceArea: 'general', confidence: 'default' };
  }

  const lower = text.toLowerCase();
  let bestArea: PracticeArea = 'general';
  let bestScore = 0;

  (Object.keys(PRACTICE_SIGNALS) as Exclude<PracticeArea, 'general'>[]).forEach((area) => {
    let score = 0;
    for (const signal of PRACTICE_SIGNALS[area]) {
      if (lower.includes(signal)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestArea = area;
    }
  });

  // Require at least 2 distinct domain signals before auto-selecting a practice area
  if (bestScore >= 2) {
    return { practiceArea: bestArea, confidence: 'auto' };
  }
  return { practiceArea: 'general', confidence: 'default' };
}

export interface PromptContext {
  practiceArea?: PracticeArea;
}

/**
 * Hybrid prompt resolver: returns contextual suggestions for the active practice area (if any)
 * alongside the 6 static MVP presets.
 */
export function getLegalPromptPresets(context?: PromptContext): SelfPromptAction[] {
  const area = context?.practiceArea;
  if (!area || area === 'general') {
    return STATIC_LEGAL_PROMPTS;
  }
  const contextual = CONTEXTUAL_LEGAL_PROMPTS[area] || [];
  return [...contextual, ...STATIC_LEGAL_PROMPTS];
}

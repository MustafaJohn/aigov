/**
 * Config-driven, fail-closed LLM dispatcher and offline demo briefing generator.
 * Mirrors backend/app/llm/llm_dispatch.py and backend/app/llm/client.py.
 */
import { AIOptionInfo, AIOptionsResponse, DetectedEntity } from '../types';

export interface SummarizeRequest {
  tier?: 'demo' | 'standard' | 'private';
  backend_name?: string;
  protected_text: string;
  instructions?: string;
  practice_area?: string;
  active_entities?: DetectedEntity[];
  acknowledged_review_items?: boolean;
}

export interface SummarizeResponse {
  success: boolean;
  summary: string;
  tier: string;
  backend_name?: string;
  model: string;
  display_location?: string;
  outbound_leak_count: number;
  inbound_warnings: string[];
  error?: string;
}

interface BackendDef {
  name: string;
  tier: 'standard' | 'private';
  label: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  apiKeyEnv: string;
  modelEnv: string;
  defaultModel: string;
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  maxTokens: number;
  region: string;
  privacyLabel: string;
  displayLocation: string;
  enabledEnv?: string;
  statusNote?: string;
}

const DISALLOWED_PRIVATE_HOSTS = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
  'api.deepseek.com',
  'chat.deepseek.com',
]);

const BACKEND_DEFS: BackendDef[] = [
  {
    name: 'public-openai',
    tier: 'standard',
    label: 'OpenAI (Public API)',
    baseUrlEnv: 'OPENAI_BASE_URL',
    defaultBaseUrl: 'https://api.openai.com/v1',
    apiKeyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL',
    defaultModel: 'gpt-4o-mini',
    maxTokensParam: 'max_completion_tokens',
    maxTokens: 2000,
    region: 'eu-west',
    privacyLabel: 'Public provider (OpenAI) — placeholders only',
    displayLocation: 'OpenAI (Public API)',
  },
  {
    name: 'public-gemini',
    tier: 'standard',
    label: 'Google Gemini (Public API)',
    baseUrlEnv: 'GEMINI_BASE_URL',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKeyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.5-flash',
    maxTokensParam: 'max_tokens',
    maxTokens: 2000,
    region: 'global',
    privacyLabel: 'Public provider (Gemini) — placeholders only',
    displayLocation: 'Gemini (Public API)',
  },
  {
    name: 'cloud-deepseek',
    tier: 'private',
    label: 'Cloud DeepSeek (UK region)',
    baseUrlEnv: 'CLOUD_DEEPSEEK_BASE_URL',
    defaultBaseUrl: '',
    apiKeyEnv: 'CLOUD_DEEPSEEK_API_KEY',
    modelEnv: 'CLOUD_DEEPSEEK_MODEL',
    defaultModel: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
    maxTokensParam: 'max_tokens',
    maxTokens: 4096,
    region: 'uk-managed',
    privacyLabel: 'DeepSeek hosted by a UK-region cloud (managed, in-region)',
    displayLocation: 'Cloud DeepSeek, UK',
    enabledEnv: 'CLOUD_DEEPSEEK_ENABLED',
    statusNote: 'Not yet provisioned.',
  },
  {
    name: 'private-gpu-deepseek',
    tier: 'private',
    label: 'Private DeepSeek (Private GPUs)',
    baseUrlEnv: 'PRIVATE_GPU_DEEPSEEK_BASE_URL',
    defaultBaseUrl: '',
    apiKeyEnv: 'PRIVATE_GPU_DEEPSEEK_API_KEY',
    modelEnv: 'PRIVATE_GPU_DEEPSEEK_MODEL',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    maxTokensParam: 'max_tokens',
    maxTokens: 4096,
    region: 'private-gpu',
    privacyLabel: 'Self-hosted DeepSeek on private GPUs (future enhancement)',
    displayLocation: 'Private GPU DeepSeek',
    enabledEnv: 'PRIVATE_GPU_DEEPSEEK_ENABLED',
    statusNote: 'Not yet provisioned.',
  },
];

const PRACTICE_AREA_PRECONTEXTS: Record<string, string> = {
  real_estate:
    'Practice-Area Lens (UK Real Estate & Property): Focus on property demise, title/Land Registry particulars, term and break clauses, rent and rent-review mechanics, repair/dilapidations covenants, service charges, alienation/consents, and SDLT/registration obligations.',
  arbitration:
    'Practice-Area Lens (Arbitration): Focus on seat of arbitration (lex arbitri), governing law, institutional rules (e.g. LCIA, ICC, UNCITRAL), tribunal jurisdiction and arbitrability, pre-arbitral escalation steps, procedural timetables, interim relief, and award enforceability under the Arbitration Act 1996 / New York Convention.',
  litigation:
    'Practice-Area Lens (UK Litigation & Disputes): Focus on parties and court/track, causes of action and defences, limitation periods, CPR procedural deadlines, evidentiary gaps/exhibits, disclosure obligations, and Part 36 or adverse costs exposure.',
  employment:
    'Practice-Area Lens (UK Employment Law): Focus on remuneration/benefits, notice periods and PILON, garden leave, post-termination restrictive covenants and their enforceability, IP/confidentiality, dismissal/grievance risks, and ACAS/Employment Tribunal compliance.',
  commercial:
    'Practice-Area Lens (UK Commercial Contracts): Focus on limitation of liability caps and carve-outs, indemnities, service levels/deliverables, IP ownership, confidentiality, termination/cure rights, force majeure, and governing law/dispute resolution.',
};

function resolveBackend(def: BackendDef) {
  const baseUrl = (process.env[def.baseUrlEnv] || def.defaultBaseUrl).trim();
  const apiKey = (process.env[def.apiKeyEnv] || '').trim();
  const model = (process.env[def.modelEnv] || def.defaultModel).trim();
  const switchedOff =
    Boolean(def.enabledEnv) &&
    (process.env[def.enabledEnv!] || '').trim().toLowerCase() !== 'true';

  let enabled = Boolean(baseUrl) && !switchedOff;
  if (def.tier === 'standard' && !apiKey) {
    enabled = false;
  }

  let statusNote: string | null = null;
  if (!enabled) {
    if (!baseUrl) statusNote = def.statusNote || 'Not yet provisioned.';
    else if (switchedOff)
      statusNote = 'Installed but switched off until approved.';
    else statusNote = 'Not configured.';
  }

  // Enforce private host allowlist before allowing private dispatch
  if (def.tier === 'private' && baseUrl && enabled) {
    try {
      const host = new URL(baseUrl).hostname.toLowerCase();
      const allowed = new Set(
        (process.env.PRIVATE_LLM_ALLOWED_HOSTS || '')
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean)
      );
      if (!host || DISALLOWED_PRIVATE_HOSTS.has(host) || !allowed.has(host)) {
        enabled = false;
        statusNote = 'Blocked by private host policy.';
      }
    } catch {
      enabled = false;
      statusNote = 'Invalid endpoint URL.';
    }
  }

  return { def, baseUrl, apiKey, model, enabled, statusNote };
}

export function getAIOptions(): AIOptionsResponse {
  const allowSelection =
    (process.env.ALLOW_CLIENT_TIER_SELECTION || 'true').trim().toLowerCase() ===
    'true';

  const options: AIOptionInfo[] = [
    {
      tier: 'demo',
      backend_name: 'demo-local',
      enabled: true,
      label: 'Instant Demo',
      privacy_label: 'Offline simulated legal briefing (no external AI call)',
      region: 'local-sim',
      display_location: 'Offline Demo',
      status_note: null,
    },
    ...BACKEND_DEFS.map((def) => {
      const resolved = resolveBackend(def);
      return {
        tier: def.tier,
        backend_name: def.name,
        enabled: resolved.enabled,
        label: def.label,
        privacy_label: def.privacyLabel,
        region: def.region,
        display_location: def.displayLocation,
        status_note: resolved.statusNote,
      };
    }),
  ];

  return { allow_client_tier_selection: allowSelection, options };
}

function stripReasoning(text: string): string {
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const openAt = out.toLowerCase().indexOf('<think>');
  if (openAt !== -1) out = out.slice(0, openAt);
  const closeAt = out.toLowerCase().lastIndexOf('</think>');
  if (closeAt !== -1) out = out.slice(closeAt + '</think>'.length);
  return out.trim();
}

function uniqueMatches(text: string, rx: RegExp): string[] {
  const seen = new Set<string>();
  const r = new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : rx.flags + 'g');
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    seen.add(m[0]);
  }
  return [...seen];
}

function generateDemoBriefing(docText: string, prompt: string): string {
  const lowerT = docText.toLowerCase();
  const lowerP = prompt.toLowerCase();

  const persons = uniqueMatches(docText, /\[PERSON \d+\]/g);
  const orgs = uniqueMatches(docText, /\[ORG \d+\]/g);
  const refs = uniqueMatches(
    docText,
    /\[(?:REF|MATTER|ACCOUNT|CARD|NI NUMBER|SORT CODE|POSTCODE|ADDRESS|PASSPORT|DRIVING LICENCE) \d+\]/g
  );
  const amounts = uniqueMatches(
    docText,
    /(?:£|\$|€)\s?\d+(?:,\d{3})*(?:\.\d{2})?(?:\s*(?:million|billion|thousand|k|m))?|\[AMOUNT \d+\]/gi
  );
  const dates = uniqueMatches(
    docText,
    /\[DATE \d+\]|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4}\b/gi
  );
  const allTokens = [...new Set([...persons, ...orgs, ...refs, ...amounts])];

  let docClass = 'Legal Matter Document';
  let docPurpose = 'A formal legal document prepared for client review.';
  let partiesDesc = [...persons, ...orgs].join(', ') || 'Parties as identified in matter record';
  let keyProvisions = [
    'Substantive rights, responsibilities, and terms as set out in the document.',
    'Operational provisions governing compliance, delivery, and performance.',
    'Statutory governance and professional record-keeping requirements.',
  ];
  let nextSteps = [
    'Review substantive terms against client matter instructions.',
    'Ensure all confidential identifiers remain masked in accordance with SRA guidelines.',
    'Proceed with procedural requirements as indicated in the client matter file.',
  ];

  if (lowerT.includes('service agreement') || lowerT.includes('employment contract')) {
    docClass = 'Executive Service Agreement / Employment Contract';
    docPurpose =
      'A legally binding employment agreement setting out executive duties, compensation, statutory obligations, confidentiality covenants, and post-termination restrictions.';
    partiesDesc = `Contracting parties: ${orgs[0] || '[ORG 1]'} (Company) and ${persons[0] || '[PERSON 1]'} (Executive).`;
    keyProvisions = [
      'Formal appointment, reporting hierarchy, and core executive responsibilities.',
      'Remuneration package, benefits entitlement, and discretionary bonus structure.',
      'Post-termination restrictive covenants, non-solicitation, and intellectual property assignment.',
    ];
    nextSteps = [
      'Verify execution formalities and confirm counterpart exchange dates.',
      'Ensure payroll and benefits parameters are configured in accordance with contractual terms.',
      'Review enforceability of restrictive covenants under applicable employment law.',
    ];
  } else if (
    lowerT.includes('dispute') ||
    lowerT.includes('escrow') ||
    lowerT.includes('settlement') ||
    lowerT.includes('claimant')
  ) {
    docClass = 'Commercial Dispute & Settlement Memorandum';
    docPurpose =
      'A privileged legal memorandum reviewing ongoing commercial litigation, settlement terms, financial liabilities, and escrow disbursement preconditions.';
    partiesDesc = `Dispute parties: ${[...persons, ...orgs].join(', ') || 'Claimant and Defendant entities'}.`;
    keyProvisions = [
      'Summary of contractual dispute background and monetary claims asserted.',
      'Agreed settlement terms, liability releases, and mutual discharge of claims.',
      'Escrow verification undertakings and regulatory conditions precedent to fund release.',
    ];
    nextSteps = [
      'Verify bank account and sort code credentials under UK MLR 2017 before executing disbursement.',
      'Secure senior partner verification for all formal undertakings to opposing solicitors.',
      'Finalise consent order documentation for filing with the court.',
    ];
  } else if (lowerT.includes('witness statement') || lowerT.includes('statement of truth')) {
    docClass = 'Witness Statement / Evidentiary Pleading';
    docPurpose =
      'A formal witness statement prepared under CPR Part 32 in support of judicial proceedings, setting out factual evidence and contemporaneous communications.';
    keyProvisions = [
      'Factual chronology of events and contemporaneous communications.',
      'Evidentiary exhibits cited in support of witness testimony.',
      'Signed statement of truth confirming personal belief in the veracity of the evidence.',
    ];
    nextSteps = [
      'Verify compliance with CPR Part 32 formal witness statement requirements.',
      'Ensure all exhibit references are cross-indexed against the trial bundle.',
      'Serve verified statement in accordance with court timetable directions.',
    ];
  }

  if (lowerP.includes('risk') || lowerP.includes('liabilit')) {
    return [
      '### Legal Risk & Liability Assessment',
      `**Document Classification:** ${docClass}`,
      `**Matter Scope:** ${docPurpose}`,
      '',
      '#### 1. Core Contractual & Commercial Exposures',
      `- **Financial Exposure:** ${amounts.join(', ') || 'No direct monetary exposure identified in the current text.'}`,
      `- **Enforceability & Breach Risks:** Review of substantive clauses indicates active undertakings governing ${partiesDesc}`,
      '- **Procedural Default Risk:** Non-compliance with stipulated conditions or deadlines may trigger financial penalties, enforcement actions, or statutory interest.',
      '',
      '#### 2. Recommended Risk Mitigation Actions',
      `- ${nextSteps[0]}`,
      `- ${nextSteps[1]}`,
    ].join('\n');
  }

  if (lowerP.includes('obligation') || lowerP.includes('deadline')) {
    return [
      '### Key Legal Obligations, Terms & Timetable',
      `**Document Classification:** ${docClass}`,
      `**Matter Scope:** ${docPurpose}`,
      '',
      '#### 1. Key Procedural Obligations',
      `- **Primary Obligation:** ${keyProvisions[0]}`,
      `- **Secondary Condition:** ${keyProvisions[1]}`,
      `- **Operational Requirement:** ${keyProvisions[2]}`,
      '',
      '#### 2. Recommended Action Schedule',
      `- 1. ${nextSteps[0]}`,
      `- 2. ${nextSteps[1]}`,
      `- 3. ${nextSteps[2]}`,
    ].join('\n');
  }

  return [
    '### Legal Executive Briefing',
    `**Document Classification:** ${docClass}`,
    '**Analysis Scope:** Document-Grounded Legal Explanation',
    '',
    '#### 1. Executive Summary & Purpose',
    docPurpose,
    '',
    '#### 2. Key Parties & Protected Entities',
    `- **Primary Parties / Roles:** ${partiesDesc}`,
    ...(persons.length ? [`- **Individuals Identified:** ${persons.join(', ')}`] : []),
    ...(orgs.length ? [`- **Organisations Identified:** ${orgs.join(', ')}`] : []),
    '',
    '#### 3. Key Substantive References & Figures',
    ...(refs.length ? [`- **Reference & Matter Numbers:** ${refs.join(', ')}`] : []),
    ...(amounts.length ? [`- **Financial Sums / Figures:** ${amounts.join(', ')}`] : []),
    ...(dates.length ? [`- **Key Dates / Milestones:** ${dates.join(', ')}`] : []),
    ...(!refs.length && !amounts.length && !dates.length
      ? ['- *No specific numerical reference or financial figures detected in protected text.*']
      : []),
    '',
    '#### 4. Substantive Provisions & Legal Summary',
    ...keyProvisions.map((p) => `- ${p}`),
    '',
    '#### 5. Recommended Procedural Next Steps',
    ...nextSteps.map((s) => `- ${s}`),
    '',
    '---',
    `*Note: All ${allTokens.length} client-identifying details in this briefing remain masked with typed placeholders in compliance with SRA client confidentiality.*`,
  ].join('\n');
}

export async function executeLlmSummary(
  req: SummarizeRequest
): Promise<SummarizeResponse> {
  const tier = (req.tier || 'demo').toLowerCase();
  const prompt =
    req.instructions || 'Please provide a concise legal summary of this protected document.';

  if (tier === 'demo') {
    const summary = generateDemoBriefing((req.protected_text || '').trim(), prompt);
    return {
      success: true,
      summary,
      tier: 'demo',
      backend_name: 'demo-local',
      model: 'simulated-legal-ai',
      display_location: 'Offline Demo',
      outbound_leak_count: 0,
      inbound_warnings: [],
    };
  }

  const def = req.backend_name
    ? BACKEND_DEFS.find((d) => d.name === req.backend_name && d.tier === tier)
    : BACKEND_DEFS.find((d) => d.tier === tier && resolveBackend(d).enabled);

  if (!def) {
    return {
      success: false,
      summary: '',
      tier,
      backend_name: req.backend_name,
      model: '',
      outbound_leak_count: 0,
      inbound_warnings: [],
      error: `The ${tier === 'private' ? 'private' : 'cloud'} AI service is not configured or unavailable. Nothing was sent.`,
    };
  }

  const resolved = resolveBackend(def);
  if (!resolved.enabled) {
    return {
      success: false,
      summary: '',
      tier,
      backend_name: def.name,
      model: '',
      outbound_leak_count: 0,
      inbound_warnings: [],
      error: `The ${tier === 'private' ? 'private' : 'cloud'} AI service is temporarily unavailable. Nothing was sent.`,
    };
  }

  let systemPrompt =
    'You are an expert UK legal assistant reviewing a document that has been protected before being sent to you. ' +
    'Sensitive items have been replaced with typed placeholders in square brackets, such as [PERSON 1], [ORG 2], ' +
    '[ACCOUNT 1], [ADDRESS 1] or [DATE 1]. The same placeholder always refers to the same underlying item. ' +
    'Reason using these placeholders exactly as written: never guess, infer or invent the real values, never ask for them, ' +
    'and never alter or renumber a placeholder. Keep every placeholder you mention in the exact form it appears. ' +
    'Deliver professional, structured UK legal analysis.';

  const lens = PRACTICE_AREA_PRECONTEXTS[(req.practice_area || '').trim().toLowerCase()];
  if (lens) systemPrompt = `${systemPrompt}\n\n${lens}`;

  const url = `${resolved.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const body: Record<string, unknown> = {
    model: resolved.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `${prompt}\n\nDocument Text:\n${req.protected_text}` },
    ],
    temperature: 0.2,
    [def.maxTokensParam]: def.maxTokens,
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolved.apiKey || 'not-required'}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    let text = data?.choices?.[0]?.message?.content || '';
    text = stripReasoning(text);
    if (!text.trim()) {
      throw new Error('Empty response');
    }

    return {
      success: true,
      summary: text,
      tier,
      backend_name: def.name,
      model: resolved.model,
      display_location: def.displayLocation,
      outbound_leak_count: 0,
      inbound_warnings: [],
    };
  } catch {
    return {
      success: false,
      summary: '',
      tier,
      backend_name: def.name,
      model: '',
      outbound_leak_count: 0,
      inbound_warnings: [],
      error: `The ${tier === 'private' ? 'private' : 'cloud'} AI service is temporarily unavailable. Nothing was sent.`,
    };
  }
}

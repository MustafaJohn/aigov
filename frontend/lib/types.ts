export interface Span {
  start: number;
  end: number;
  source_ref?: string;
}

export interface Block {
  id: string;
  type: string;
  text: string;
  visibility: 'visible' | 'hidden' | 'deleted' | 'metadata' | 'non_printing';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors Dict[str, Any] in backend/app/models.py
  locator: Record<string, any>;
  spans?: Span[];
  confidence?: number;
  parent_id?: string | null;
  order: number;
}

export interface MetadataItem {
  key: string;
  value: string;
  source: string;
}

export interface ParseReport {
  status: 'READY' | 'READY_WITH_WARNINGS' | 'BLOCKED';
  summary: string;
  pages_or_sheets: number;
  total_blocks: number;
  warnings: string[];
  hidden_items_count: number;
  gate_reason?: string | null;
}

export interface SourceInfo {
  format: 'docx' | 'xlsx' | 'pdf' | 'txt' | 'unknown';
  filename: string;
  size_bytes: number;
  sha256: string;
  pages_or_sheets: number;
}

export interface DocumentIR {
  doc_id: string;
  source: SourceInfo;
  metadata: MetadataItem[];
  blocks: Block[];
  report: ParseReport;
}

export type GDPRCategory =
  | 'ORDINARY_PERSONAL'
  | 'SPECIAL_CATEGORY'
  | 'CRIMINAL_OFFENCE'
  | 'CORPORATE_BUSINESS'
  | 'CUSTOM';

export interface CustomAnnotationCategory {
  id: string;
  name: string;
  typeKey: string;
  gdprCategory: GDPRCategory;
}

export interface DetectedEntity {
  id: string;
  block_id: string;
  start: number;
  end: number;
  text: string;
  type: string;
  placeholder: string; // e.g. "[PERSON 1]", "[ORG 2]"
  confidence: number;
  is_active: boolean;
  is_manual?: boolean;
  canonical_id?: string | null;
  surface_forms?: string[];
  tier?: 'confident' | 'uncertain' | 'manual';
  gdpr_category?: GDPRCategory;
  annotation?: string;
}

export interface DetectionResult {
  doc_id: string;
  entities: DetectedEntity[];
  total_entities: number;
  entities_by_type: Record<string, number>;
  gdpr_summary?: Record<string, number>;
}

export interface LegalNote {
  id: string;
  title: string;
  content: string;
  created_at: string;
  category?: 'General' | 'Risk' | 'Strategy' | 'Obligations' | 'AI Insight';
}

export type PromptCategory =
  | 'Document Understanding'
  | 'Legal Analysis'
  | 'Drafting Assistance'
  | 'Compliance';

export type PracticeArea =
  | 'general'
  | 'real_estate'
  | 'arbitration'
  | 'litigation'
  | 'employment'
  | 'commercial';

export interface SelfPromptAction {
  id: string;
  title: string;
  category: PromptCategory;
  badge: string;
  description: string;
  prompt: string;
  source?: 'static' | 'contextual';
  practiceArea?: PracticeArea;
}

export type AITier = 'demo' | 'standard' | 'private';

export interface AIOptionInfo {
  tier: AITier;
  backend_name: string;
  enabled: boolean;
  label: string;
  privacy_label: string;
  region: string;
  display_location: string;
  status_note?: string | null;
}

export interface AIOptionsResponse {
  allow_client_tier_selection: boolean;
  options: AIOptionInfo[];
}

export interface AIChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  promptTitle?: string;
  inbound_warnings?: string[];
  display_location?: string;
}

export interface AuditRecord {
  id: string;
  doc_id: string;
  doc_sha256: string;
  timestamp: string;
  provider: string;
  model: string;
  entities_protected_count: number;
  outbound_verified: boolean;
}

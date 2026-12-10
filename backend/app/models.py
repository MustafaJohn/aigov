from typing import List, Optional, Dict, Any, Literal
from pydantic import BaseModel, Field

class Span(BaseModel):
    start: int
    end: int
    source_ref: Optional[str] = None

class Block(BaseModel):
    id: str
    type: str = "paragraph"  # paragraph, heading, table, cell, comment, tracked_insertion, tracked_deletion, etc.
    text: str
    visibility: str = "visible"  # visible, hidden, deleted, metadata, non_printing
    locator: Dict[str, Any] = Field(default_factory=dict)
    spans: List[Span] = Field(default_factory=list)
    confidence: float = 1.0
    parent_id: Optional[str] = None
    order: int = 0

class MetadataItem(BaseModel):
    key: str
    value: str
    source: str = "document_properties"

class ParseReport(BaseModel):
    status: str  # READY, READY_WITH_WARNINGS, BLOCKED
    summary: str
    pages_or_sheets: int = 1
    total_blocks: int = 0
    warnings: List[str] = Field(default_factory=list)
    hidden_items_count: int = 0
    gate_reason: Optional[str] = None

class SourceInfo(BaseModel):
    format: str  # docx, xlsx, pdf, txt
    filename: str
    size_bytes: int
    sha256: str
    pages_or_sheets: int = 1

class DocumentIR(BaseModel):
    doc_id: str
    source: SourceInfo
    metadata: List[MetadataItem] = Field(default_factory=list)
    blocks: List[Block] = Field(default_factory=list)
    report: ParseReport

class DetectedEntity(BaseModel):
    id: str
    block_id: str
    start: int
    end: int
    text: str
    type: str  # PERSON, ORGANISATION, or a key of detector.patterns.PATTERNS (NI_NUMBER, REFERENCE, ...)
    placeholder: str
    confidence: float = 1.0
    is_active: bool = True  # Lawyer can toggle inclusion
    canonical_id: Optional[str] = None
    surface_forms: List[str] = Field(default_factory=list)
    tier: str = "confident"  # confident, uncertain, manual
    gdpr_category: str = "ORDINARY_PERSONAL"  # ORDINARY_PERSONAL, SPECIAL_CATEGORY, CRIMINAL_OFFENCE, CORPORATE_BUSINESS, CUSTOM

class DetectionResult(BaseModel):
    doc_id: str
    entities: List[DetectedEntity] = Field(default_factory=list)
    total_entities: int = 0
    entities_by_type: Dict[str, int] = Field(default_factory=dict)
    gdpr_summary: Dict[str, int] = Field(default_factory=dict)

class OutboundCheckRequest(BaseModel):
    doc_id: str
    protected_text: str
    active_entities: List[DetectedEntity]
    user_prompt: str

class OutboundCheckResponse(BaseModel):
    passed: bool                                                   # False = hard block
    leaked_items: List[str] = Field(default_factory=list)
    prompt_leaks: List[str] = Field(default_factory=list)
    review_items: List[str] = Field(default_factory=list)          # need the lawyer's acknowledgement, not a block
    explanation: str

class SummarizeRequest(BaseModel):
    tier: Literal["demo", "standard", "private"] = "demo"
    backend_name: Optional[str] = None
    protected_text: str
    instructions: Optional[str] = "Provide a concise legal summary of the following document."
    practice_area: Optional[str] = None
    active_entities: List[DetectedEntity] = Field(default_factory=list)
    acknowledged_review_items: bool = False    # lawyer has confirmed the guard's review items are not personal details

class SummarizeResponse(BaseModel):
    success: bool
    summary: str
    tier: str = "demo"
    backend_name: Optional[str] = None
    model: str = ""
    display_location: Optional[str] = None
    outbound_leak_count: int = 0
    inbound_warnings: List[str] = Field(default_factory=list)
    error: Optional[str] = None

class AIOptionInfo(BaseModel):
    tier: Literal["demo", "standard", "private"]
    backend_name: str = ""
    enabled: bool
    label: str
    privacy_label: str
    region: str
    display_location: str
    status_note: Optional[str] = None     # why a disabled option is disabled; None when enabled

class AIOptionsResponse(BaseModel):
    allow_client_tier_selection: bool = True
    options: List[AIOptionInfo] = Field(default_factory=list)


class ExportNote(BaseModel):
    title: str
    content: str
    category: Optional[str] = "General"
    created_at: Optional[str] = ""


class ExportDocumentRequest(BaseModel):
    doc_id: Optional[str] = None
    filename: str = "document"
    format: Literal["docx", "pdf", "txt"] = "docx"
    redaction_mode: Literal["restorable", "permanent"] = "restorable"
    include_hidden: bool = False
    include_annotations: bool = True
    blocks: List[Block] = Field(default_factory=list)
    entities: List[DetectedEntity] = Field(default_factory=list)
    notes: List[ExportNote] = Field(default_factory=list)

class AuditRecord(BaseModel):
    timestamp: str
    tier: str
    backend_name: Optional[str] = None
    model: Optional[str] = None
    region: Optional[str] = None
    prompt_tokens: Optional[int] = None
    completion_tokens: Optional[int] = None
    total_tokens: Optional[int] = None
    entities_by_type: Dict[str, int] = Field(default_factory=dict)
    outbound_leak_count: int = 0
    inbound_warning_count: int = 0
    outcome: Literal["success", "dispatch_blocked", "dispatch_error"]

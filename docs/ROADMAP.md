# Project Legal — Product Roadmap & GitHub Issues Backlog

> **Guiding Principle — Privacy by Design:** Our core value proposition is giving lawyers confidence that confidential client information is protected when using AI tools. Privacy, data minimisation, fail-closed gating, and zero-text-retention auditing must be built into every feature below by default—never treated as an optional add-on.

This document tracks the remaining MVP deliverables and post-MVP enhancements gathered from engineering milestones and legal stakeholder testing. Each item is structured for direct tracking as a GitHub Issue in [`MustafaJohn/aigov`](https://github.com/MustafaJohn/aigov).

---

## Milestone 1: MVP Leftover Deliverables (Current Focus)

### 1. Spec Sheet of Features
- **Labels:** `mvp`, `documentation`
- **Summary:** Consolidate all implemented capabilities, AI dispatch tiers, UK GDPR detection categories, safety guardrails, and supported file formats into a single authoritative feature specification sheet.

### 2. API Keys Linking & Public Providers (OpenAI + Gemini) — Priority 1
- **Labels:** `mvp`, `backend`, `ai`
- **Summary:** Support both OpenAI and Gemini API keys in `llm_dispatch.py` (via OpenAI-compatible endpoints) so public providers are ready for immediate use, with `ALLOW_CLIENT_TIER_SELECTION` enforced server-side in `POST /api/llm/summarize`.

### 3. Self-Prompts & Everyday Legal Task Presets
- **Labels:** `mvp`, `ai`, `frontend`
- **Summary:** Finalise built-in legal self-prompt presets (document summaries, key information extraction, date/deadline identification, drafting assistance) and custom prompt workflows across `AILegalStudio.tsx` and `AICopilotDrawer.tsx`.

### 4. Cloud DeepSeek on AWS/Azure/GCP — Priority 2
- **Labels:** `mvp`, `ai`, `infra`
- **Summary:** Expose DeepSeek on AWS/Azure/GCP as a visible (disabled / `"Unavailable"` until provisioned) option in `/api/llm/options` and the frontend UI, while setting up and validating the cloud GPU endpoint in parallel.

### 4b. Private DeepSeek on Private GPUs — Priority 3 (Future / Frontend-Ready)
- **Labels:** `enhancement`, `ai`, `infra`, `frontend`
- **Summary:** Ensure all frontend types, `/api/llm/options` handling, and `/api/llm/summarize` request/response contracts are ready for a dedicated private-GPU DeepSeek tier so future integration only requires backend provisioning.

### 5. UI/UX Polish
- **Labels:** `mvp`, `frontend`, `ux`
- **Summary:** Complete final UI/UX polish across the review and AI workflows:
  - Wire `/api/llm/options` and tier selection into `AICopilotDrawer.tsx` (currently locked to `demo`).
  - Clarify outbound guard / error popups in AI Legal Studio so lawyers understand why a prompt or document was blocked.
  - Refine review screen spacing and readability.

### 6. Audit Log & Redaction History
- **Labels:** `mvp`, `backend`, `compliance`
- **Summary:** Connect metadata-only `AuditRecord` logging (`backend/app/llm/audit.py`) with durable storage/export, track per-entity redaction approvals/rejections and changes, and wire it into `AuditLogModal.tsx`.

### 7. Redaction Key Mapping
- **Labels:** `mvp`, `security`, `frontend`
- **Summary:** Finalise how placeholder-to-entity restoration key mappings are securely stored, surfaced, or exported/imported for client-side restoration across sessions.

---

## Milestone 2: Post-MVP — Document Experience, Verification & Performance

### 8. Rich / Layout-Preserving Document Viewer
- **Labels:** `enhancement`, `frontend`, `ux`
- **Summary:** Upgrade the document viewing canvas from linear plain-text blocks to a layout-preserving viewer closer to the original Word/PDF formatting, font hierarchy, spacing, and readability (note: `FormattedPreview.tsx` and `/api/documents/preview` now provide in-place redacted preview for PDF/DOCX/XLSX).

### 9. PDF Loading & OCR Performance Optimisation
- **Labels:** `enhancement`, `backend`, `performance`
- **Summary:** Profile and reduce PDF parsing/OCR latency so PDF uploads load closer to `.docx` speeds while staying comfortably within the Cloud Run `legal-backend` sizing (`2 vCPU / 4 GiB`, ~2.19 GiB peak startup with GLiNER ONNX).

### 10. Document Version Comparison
- **Labels:** `enhancement`, `feature`
- **Summary:** Allow users to upload two versions of a document and highlight textual diffs, clause changes, and inconsistencies.

### 11. Document Review & Verification (Pillar V)
- **Labels:** `enhancement`, `ai`, `verification`
- **Summary:** Build a verification layer to help lawyers rely on AI-generated work before finalising:
  - **Citation checker:** Flag incomplete, incorrect, or potentially fabricated legal references.
  - **Contract review assistant:** Highlight unusual clauses, missing provisions, and areas of concern.

---

## Milestone 3: Post-MVP — Legal Workspace, Practice Tools & Integrations

### 12. Central & Personalised Matter Workspace
- **Labels:** `enhancement`, `workspace`, `security`
- **Summary:** Provide every user/firm with secure per-client or per-matter workspaces supporting:
  - Separate folders/workspaces per client, case, or project.
  - Multi-document upload, categorisation, tagging, and search.
  - Document version histories, encryption, and role/access controls.

### 13. Central User-Friendly Dashboard
- **Labels:** `enhancement`, `frontend`
- **Summary:** Add a central dashboard surfacing recent matters, recently uploaded documents, pending redaction approvals, and upcoming deadlines.

### 14. Smart Deadline & Task Management
- **Labels:** `enhancement`, `ai`, `productivity`
- **Summary:** Automatically extract court dates, filing deadlines, limitation periods, and contractual deadlines from uploaded documents; support automated reminders, task creation/priorities, progress tracking, and calendar sync.

### 15. Legal Drafting Templates & AI-Assisted Drafting
- **Labels:** `enhancement`, `ai`, `templates`
- **Summary:** Provide ready-made legal drafting templates (memorandums, legal research, case summaries, client interview notes, due diligence checklists, contract review) plus user-saved custom templates with AI assistance to structure and refine drafts.

### 16. Knowledge Bank
- **Labels:** `enhancement`, `workspace`
- **Summary:** Create a searchable firm library for previously used templates, legal definitions, landmark judgements (especially for litigators), research notes, and internal resources.

### 17. Voice-to-Text Notes & Dictation
- **Labels:** `enhancement`, `ai`, `productivity`
- **Summary:** Allow lawyers to dictate client instructions, meeting notes, and research observations and convert them into structured documents.

### 18. Meeting Summaries & Action Points
- **Labels:** `enhancement`, `ai`, `privacy`
- **Summary:** Generate structured meeting summaries and action points from client meetings, subject to explicit consent and privacy safeguards.

### 19. Platform Integrations (Microsoft 365 & Calendars)
- **Labels:** `enhancement`, `integrations`
- **Summary:** Integrate with applications lawyers already use—Microsoft Outlook, Word, Teams, and Outlook/Google Calendar—so correspondence, files, hearings, and deadlines stay in sync without constant context-switching.

### 20. Secure Document Sharing
- **Labels:** `enhancement`, `security`
- **Summary:** Allow lawyers to share documents with clients and colleagues via controlled-access links rather than ordinary email attachments.

### 21. Conflict Checking & Client Onboarding
- **Labels:** `enhancement`, `compliance`
- **Summary:**
  - **Conflict checking:** Compare new client and matter details against existing records to flag potential conflicts of interest.
  - **Client onboarding:** Standardised checklists for onboarding new clients, collecting documents, and completing initial compliance checks.
### 22. Build Knowledge Graph
- **Labels:** `enhancement`, `compliance`
- **Summary:**
- ""Build knowledge graph to keep track user-related personal information""

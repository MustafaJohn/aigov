# Project Legal: Developer Architecture Guide

This guide explains what each part of **Project Legal** does, how a document moves through the gateway, how to run it locally, and how it is deployed on **Google Cloud Run (`europe-west2`)**.

For non-negotiable privacy rules and contributor workflow, see [CLAUDE.md](../CLAUDE.md).

---

## System Architecture

Project Legal is a privacy-by-design AI gateway for UK solicitors and law firms. Client documents are parsed into a uniform Internal Representation (IR), scanned for UK GDPR personal and confidential data, masked behind consistent **typed placeholders** (`[PERSON 1]`, `[ORG 1]`, `[NI NUMBER 1]`), checked unconditionally by an outbound guard, dispatched to a configured AI tier, and restored **only inside the user's browser**.

```text
Upload (.docx / .xlsx / .pdf / .txt)
  └─▶ parser/intake.py (+ local Tesseract OCR) ──▶ DocumentIR + ParseReport
        └─▶ detector/engine.py (regex + GLiNER ONNX default / spaCy rules fallback)
              └─▶ Side-by-Side Review & Gate (original vs protected, uncertain items)
                    └─▶ guard/checker.py (fail-closed outbound check on doc + prompt)
                          └─▶ llm/llm_dispatch.py (demo / standard / private)
                                └─▶ guard/checker.py (inbound warnings) + llm/audit.py (metadata only)
                                      └─▶ Browser-side restoration (frontend/lib/restore.ts)
```

---

## Directory Structure

```text
LegalTech/
├── backend/
│   ├── app/
│   │   ├── detector/
│   │   │   ├── engine.py         # Orchestrates detection, clustering, dedupe & placeholders
│   │   │   ├── gliner_ner.py     # Startup-loaded GLiNER ONNX NER extractor (default)
│   │   │   ├── spacy_loader.py   # Singleton spaCy en_core_web_sm loader (helpers + rules mode)
│   │   │   ├── patterns.py       # UK GDPR regex patterns, validators & GDPR categories
│   │   │   ├── names.py          # Algorithmic name parsing, forms & org-stem helpers
│   │   │   └── vocab.py          # Domain keyword vocabularies (health, religion, banks, etc.)
│   │   ├── guard/
│   │   │   └── checker.py        # Fail-closed outbound leak guard & inbound warning scan
│   │   ├── llm/
│   │   │   ├── llm_dispatch.py   # Config-driven, fail-closed OpenAI-compatible dispatcher
│   │   │   ├── client.py         # Summary execution + offline demo briefing generator
│   │   │   └── audit.py          # Metadata-only AuditRecord logger
│   │   ├── parser/
│   │   │   ├── intake.py         # Format routing, ParseReport & fail-safe gate status
│   │   │   ├── docx_parser.py    # WordprocessingML XML parser (hidden/tracked content)
│   │   │   ├── xlsx_parser.py    # Excel values + formulas parser (hidden sheets/rows/cols)
│   │   │   ├── pdf_parser.py     # Layout-aware PDF parser, annotations & redaction marks
│   │   │   ├── ocr.py            # Local pypdfium2 + Tesseract OCR with confidence gate
│   │   │   └── txt_parser.py     # Plain text parser
│   │   ├── exporter.py           # In-place & fallback .docx / .pdf / .xlsx / .txt export & preview
│   │   ├── source_store.py       # In-memory original file bytes per doc_id for in-place redaction
│   │   ├── main.py               # FastAPI app, startup lifespan, CORS & API routes
│   │   └── models.py             # Shared Pydantic schemas (mirrored in frontend/lib/types.ts)
│   ├── backends.json             # Production backend definitions (referenced via LLM_BACKENDS_CONFIG)
│   ├── backends.example.json     # Local/example backend config template
│   ├── Dockerfile                # Cloud Run container image (tesseract-ocr + pre-cached GLiNER ONNX)
│   ├── requirements.txt          # Full backend dependencies (incl. spaCy, GLiNER, ONNX, OCR)
│   ├── requirements-gliner.txt   # Standalone GLiNER/ONNX dependency list
│   └── requirements-dev.txt      # Dev/test extras (pytest)
│
├── frontend/
│   ├── app/
│   │   ├── layout.tsx            # Root layout, fonts (Public Sans, Source Serif 4, IBM Plex Mono)
│   │   ├── page.tsx              # Workspace coordinator, gate logic & API orchestration
│   │   └── globals.css           # Tailwind v4 design tokens & privacy-state palette
│   ├── components/
│   │   ├── IntakeScreen.tsx      # Upload dropzone, synthetic sample loader & privacy steps
│   │   ├── TopBar.tsx            # Breadcrumbs, export & reset actions
│   │   ├── Sidebar.tsx           # Collapsible navigation, active document & notes list
│   │   ├── CustodyRail.tsx       # Workflow step indicator (available component)
│   │   ├── DocumentHeader.tsx    # Document title, status & view tabs
│   │   ├── GateBanner.tsx        # READY_WITH_WARNINGS / BLOCKED notices & acknowledgement
│   │   ├── SideBySideReview.tsx  # Review studio, uncertain gate, custom categories & overrides
│   │   ├── RedactedOnlyView.tsx  # Clean protected copy, formatted preview & comparison view
│   │   ├── FormattedPreview.tsx  # Renders backend in-place redacted preview
│   │   ├── AILegalStudio.tsx     # Full-page AI studio, practice-area presets & output review
│   │   ├── AICopilotDrawer.tsx   # Slide-over Quick ask drawer
│   │   ├── EntityDatabaseTable.tsx # Searchable/filterable detected items table + CSV export
│   │   ├── NotesPanel.tsx        # Local session case notes editor
│   │   ├── ExportModal.tsx       # Unified .docx / .pdf / .txt / CSV / notes export dialog
│   │   └── ui.tsx                # Shared accessible primitives (Button, Badge, Token, Dialog, etc.)
│   └── lib/
│       ├── types.ts              # TypeScript mirrors of backend/app/models.py
│       ├── restore.ts            # Client-side placeholder ↔ original key map & restoration
│       ├── prompts.ts            # Practice-area detection & legal task presets
│       └── syntheticSamples.ts   # Built-in synthetic documents for testing
│
├── docs/                         # Specs, roadmap, private LLM runbook & this guide
├── scripts/
│   └── check_private_llm.py      # Smoke test for private OpenAI-compatible endpoints
└── tests/                        # Unit tests, regression suite, eval.py & eval_ingestion.py
```

---

## API Endpoints (`backend/app/main.py`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Lightweight liveness probe (`{"status": "ok"}`) |
| `GET` | `/api/health` | Service health metadata |
| `POST` | `/api/documents/upload` | Parse into IR, store source bytes in memory, run detection (`BLOCKED` docs return empty entities) |
| `POST` | `/api/documents/export` | Export redacted `.docx`, `.pdf`, or `.txt` (`restorable` or `permanent`, optional notes) |
| `POST` | `/api/documents/preview` | Return formatting-preserving preview bytes for PDF/DOCX/XLSX |
| `POST` | `/api/guard/outbound-check` | Pre-flight outbound leakage & review-item check |
| `GET` | `/api/llm/options` | Enabled/disabled AI tiers, regions, privacy labels & status notes |
| `POST` | `/api/llm/summarize` | Unconditional outbound guard → tiered dispatch → inbound warnings → metadata-only audit event |

CORS is restricted via `ALLOWED_ORIGINS` (comma-separated, defaulting to `http://localhost:3000`) with `allow_credentials=False`.

---

## Backend Subsystems

### 1. Parsing & Local OCR (`backend/app/parser/`)
- `intake.py` routes `.docx`, `.xlsx`, `.pdf`, and `.txt` files and sets the gate status:
  - `BLOCKED` for unsupported/empty/oversized/unreadable files, password-protected PDFs, or any block marked with `locator["gate_block_reason"]` (unread scans, OCR below `OCR_BLOCK_CONFIDENCE`, pages over `OCR_MAX_PAGES`).
  - `READY_WITH_WARNINGS` whenever off-page content is detected (comments, tracked changes, hidden rows/columns/sheets, annotations, attachments, OCR'd pages, etc.).
  - `READY` for plain visible text with no hidden-content warnings.
- `docx_parser.py`: walks WordprocessingML XML directly (tracked insertions/deletions, hidden text, comments, footnotes/endnotes, headers/footers, text boxes, core/custom properties, checkbox glyph normalization).
- `xlsx_parser.py`: reads workbook twice (cached values and formulas) across hidden sheets/rows/columns, comments, formulas, hyperlinks, headers/footers, data validations, defined names, and properties.
- `pdf_parser.py`: layout-aware text extraction, annotations, unapplied `/Redact` marks (reporting text still underneath), form fields/options, attachments, bookmarks, Info/XMP metadata.
- `ocr.py`: renders scanned PDF pages locally with `pypdfium2` and runs Tesseract single-threaded (`OMP_THREAD_LIMIT=1`). Controlled by `OCR_ENABLED` (`true`), `OCR_MAX_PAGES` (`20`), `OCR_DPI` (`300`), `OCR_WARN_CONFIDENCE` (`0.80`), `OCR_BLOCK_CONFIDENCE` (`0.60`), and `OCR_PAGE_TIMEOUT` (`60`).
- Verification: `tests/eval_ingestion.py` checks seeded hidden content and OCR gate behavior.

### 2. Personal Data Detection (`backend/app/detector/`)
- Strictly algorithmic (no hardcoded client names or test-specific terms), aligned with [PERSONAL_DATA_SPECIFICATION.md](PERSONAL_DATA_SPECIFICATION.md).
- **Default mode (`DETECTOR_MODE=gliner`):** FastAPI `lifespan` loads `GLINER_MODEL` (default `onnx-community/gliner_medium-v2.1`, FP32 ONNX) once at startup into `app.state.ner` and registers it via `set_gliner_model()`. `gliner_ner.py` uses offset-mapped whitespace collapsing, duplicate-block replay, block packing, length-sorted batching, ALL-CAPS re-scanning, and algorithmic noise filtering.
- **Fallback mode (`DETECTOR_MODE=rules`):** Uses singleton `spaCy en_core_web_sm` NER (`spacy_loader.py`) alongside the same regex/validator/clustering pipeline.
- **Shared post-processing (`engine.py`):** Structured UK GDPR regexes & validators (`patterns.py`, `vocab.py`), deceased-person exclusion, metadata-block skipping (`visibility == "metadata"`), person clustering & alias resolution (`names.py`), org-stem extraction, GDPR category classification (`ORDINARY_PERSONAL`, `SPECIAL_CATEGORY`, `CRIMINAL_OFFENCE`, `CORPORATE_BUSINESS`, `CUSTOM`), and typed placeholder allocation (`[PERSON 1]`, `[ORG 1]`, `[NI NUMBER 1]`, etc.).
- Every `DetectedEntity` carries `canonical_id`, `surface_forms`, `tier` (`confident` / `uncertain` / `manual`), and `gdpr_category`.

### 3. Outbound / Inbound Guard (`backend/app/guard/checker.py`)
- Enforced unconditionally in `POST /api/llm/summarize` (only disabled by an explicit operator env var `ENABLE_OUTBOUND_GUARD=false`).
- Screens both `protected_text` and `user_prompt` for unmasked entity surface forms, ALL-CAPS variants, and raw structured PII directly (even if `active_entities` is empty).
- Separates hard blocks (`leaked_items`, `prompt_leaks`) from soft review items (`review_items`) requiring lawyer acknowledgement.
- `check_inbound()` scans model replies for unmasked/unexpected identifiers and populates `inbound_warnings` (warnings only).

### 4. Config-Driven AI Dispatch & Audit (`backend/app/llm/`)
- `llm_dispatch.py`: Replaces legacy BYOK inputs with server-configured OpenAI-compatible tiers (`demo`, `standard`, `private`) loaded from `LLM_BACKENDS_CONFIG` (or `backends.example.json` when `ALLOW_EXAMPLE_BACKENDS_CONFIG=true`).
- Private tiers stay **disabled by default** (`*_ENABLED=false`), validate host allowlists (`PRIVATE_LLM_ALLOWED_HOSTS`), refuse `disallowed_private_hosts` (including public AI providers and DeepSeek's own API), and strip `<think>...</think>` reasoning blocks before the guard/lawyer sees the output.
- `audit.py`: Writes metadata-only `AuditRecord` JSON events (timestamp, tier, backend/model/region, token counts, entity counts by type, leak/warning counts, outcome) to structured logs and optionally `AUDIT_LOG_PATH`. Never logs document text, prompts, filenames, entity values, or keys.

### 5. In-Place Export & Preview (`backend/app/source_store.py`, `exporter.py`)
- `source_store.py` retains uploaded file bytes per `doc_id` in memory so exports and previews can redact original PDFs (PyMuPDF), Word `.docx`, and Excel `.xlsx` files in place while preserving layout, fonts, and tables. Falls back to generating clean output (ReportLab PDF / `python-docx` / `.txt`) when source bytes are unavailable.

---

## Frontend Highlights (`frontend/`)
- Built around privacy-state design tokens (`globals.css`): ochre for original personal data staying inside the firm, teal for placeholders, violet for manual additions, amber for items needing a decision.
- **Original values stay in the browser:** `frontend/lib/restore.ts` builds and applies the placeholder → original mapping solely inside the client session.
- Accessible interactive controls (`Dialog` focus trap with ref-stable `onClose`, keyboard-navigable highlights, `aria-pressed` states).
- Unified `ExportModal` supporting Word, PDF, Text, CSV manifest, and Markdown notes.
- `AICopilotDrawer` and `AILegalStudio` share `frontend/lib/prompts.ts` practice-area detection and task presets.

---

## Running Locally

### Backend
```bash
cd backend
# Create venv, install CPU-only PyTorch, then:
pip install -r requirements-dev.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```
On macOS/Linux you can run `make setup`, `make dev-api`, `make dev-web`, `make test`, and `make check` from the repo root.

Install Tesseract locally if you want scanned PDF OCR outside Docker:
- macOS: `brew install tesseract`
- Windows: install from UB-Mannheim Tesseract builds and add to `PATH` (or set `TESSERACT_CMD`)
- Ubuntu/Debian: `sudo apt-get install tesseract-ocr`

Without Tesseract, scanned PDFs are blocked cleanly with a plain reason.

### Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`. Configure the backend URL with `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:8000`).

---

## Deploying on GCP Cloud Run (`europe-west2`)

Deployment moved from Render's 512 MB free tier to **Google Cloud Run (`europe-west2`)** in December 2026 so the production backend can run GLiNER medium FP32 ONNX offline alongside Tesseract OCR.

### Backend (`legal-backend`)
- **Container:** [backend/Dockerfile](../backend/Dockerfile) (`python:3.12-slim`).
  - Installs `tesseract-ocr` for scanned PDF OCR in production.
  - Installs CPU-only PyTorch and `backend/requirements.txt` (including `spacy`, `en_core_web_sm`, `gliner`, `onnxruntime`, `pymupdf`, `reportlab`).
  - Pre-caches `onnx-community/gliner_medium-v2.1` (`onnx/model.onnx`, FP32) at build time into `/app/hf-cache`.
  - Sets `HF_HUB_OFFLINE=1`, `DETECTOR_MODE=gliner`, and `LLM_BACKENDS_CONFIG=/app/backends.json`.
  - Starts `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}`.
- **Sizing:** `2 vCPU / 4 GiB` (peak startup memory ~2.19 GiB with GLiNER ONNX loaded).
- **Environment variables:**
  - `ALLOWED_ORIGINS`: exact Cloud Run frontend origin (e.g. `https://legal-frontend-949210101529.europe-west2.run.app`).
  - Public provider keys (when enabled): `OPENAI_API_KEY`, `GEMINI_API_KEY`.
  - Private tier controls (all off by default): see [private-llm-deployment.md](private-llm-deployment.md).
- **Health checks:** `GET /health` and `GET /api/health`.
- **Upload exclusions:** `backend/.dockerignore` and `backend/.gcloudignore` exclude `venv/`, `.env*`, `certs/`, and build artifacts.

### Frontend (`legal-frontend`)
- **Build:** Cloud Run Buildpacks (`frontend/.gcloudignore`, `"engines": { "node": "22.x" }` in `frontend/package.json`).
- **Sizing:** `1 vCPU / 512 MiB`.
- **Environment variables:** `NEXT_PUBLIC_API_URL` pointing to the deployed `legal-backend` Cloud Run URL.

# Changelog: Project Legal

A high-level record of architectural decisions, customer feedback fixes, and deliverable milestones.

---

## [2026-12-29] - Fix 861294a regressions and harden financial/ID detection & checksums (Amaan)
- **Decision:** Fixed the regressions introduced by `861294a` (Passport regex truncation, `package.json` workspaces, `next.config.ts` standalone output, `next-env.d.ts` dev path, and outbound guard false-blocks), fixed concrete regex/validator bugs across Python and TypeScript, added checksum-backed validation (NHS Mod-11, Aadhaar Verhoeff, ICAO Doc 9303 MRZ, Gregorian calendar dates), added multi-column table header→value mapping, and synced `backend/app/detector/*` with `frontend/lib/server/*`.
- **Reason:** Code review of `861294a` showed `test_cross_block_passport_and_issue_date` failing, `ROUTING_CODE` swallowing newlines and dropping subsequent BSB codes, `ACCOUNT_NUMBER` missing `20-45-67 / 12345678` separators, `REFERENCE` colliding inside valid EU IBANs and false-blocking ordinary legal prompts (`National 2024`, `Entry 123`, `Title 2024`, `Effective date: 1 Jan 2025`), `_cross_block_id` bypassing validators, and config regressions reverting `4a49fdd`/`1c56e49`.
- **Key Changes:**
  - `package.json`, `frontend/next.config.ts`, `frontend/next-env.d.ts`: Removed `"workspaces": ["frontend"]` and `output: "standalone"`, and restored `./.next/types/*` imports.
  - `backend/app/detector/patterns.py` & `frontend/lib/server/patterns.ts`:
    - Added `nhs_mod11_ok`, `verhoeff_ok`, `mrz_check_digits_ok`, `valid_calendar_date`, and `strong_structured_confidence` (assigning `1.0` only when checksum/strict validation holds, `0.92`/`0.94` for shape-only labelled matches).
    - Fixed `ROUTING_CODE` to stay single-line (`[ \t]`), fixed `ACCOUNT_NUMBER` sort-code separators (`/`, `|`, `-`, `,`) + BACS/CHAPS/FPS/transfer rows + digits-only `ending in` capture, added masked `CREDIT_CARD` tails, restored `PASSPORT`/`DRIVING_LICENCE` parenthetical notes up to 160 chars, removed the `_validate_iban` length tautology, tightened unlabelled `SWIFT_BIC` (`EXEMPLARXXX` rejected) and unlabelled `REFERENCE` prefixes (`ISO2700100` rejected).
    - Split `REFERENCE` into unambiguous ID labels/acronyms vs ambiguous single prose words requiring explicit ID suffix or delimiter; added unlabelled UK electricity MPAN S-line (`S 01 801 004 12 0003 1234 567`), Mod-11 NHS numbers, Verhoeff Aadhaar, and negative lookbehind preventing IBAN collisions.
  - `backend/app/detector/engine.py` & `frontend/lib/server/detector.ts`: Validated `_cross_block_id` candidates with pattern validators, added `_table_row_ids` / `tableRowEntities` for 2–8 column header→value table rows, added financial/ID labels to `LABEL_WORDS` (stopping spaCy `ORGANISATION` bleed on `IBAN`, `D.O.B.`, etc.), synced `ROLE_PREFIX_REGEX` (removing `|` so pipe headers aren't misread as `PERSON` and skipping all-`LABEL_WORDS` spans) and `NON_PERSON_ROLE_WORDS`, and prioritized specific structured types ahead of generic `REFERENCE` in overlap resolution.
  - `backend/app/guard/checker.py` & `frontend/lib/server/guard.ts`: Removed `DOCUMENT_DATE` from blind regex `GUARDED_PATTERNS` so generic prompt dates aren't false-blocked (while `DATE_OF_BIRTH` and detected document dates remain strictly blocked).
  - `tests/test_detection_regressions.py`: Added `test_financial_ids_checksums_and_table_rows()` and `test_guard_does_not_false_block_legal_prompts()`.
- **Verification:**
  - `tests/test_detection_regressions.py`: all cases + new financial/table/guard tests passed.
  - `tests/eval.py` (`rules` and `gliner`): **105/105 (100.0% recall, 100.0% precision, 0 FP, outbound gate PASS)**.
  - `tests/test_gdpr_personal_data.py` (10/10), `tests/test_reviewer_fixes.py` (42/42), `tests/test_lawyer_feedback_detection.py` (8/8), `tests/test_gliner_ner.py`, `tests/test_document_export.py` (6/6): all passed.
  - `frontend/`: `npm run lint` and `npx tsc --noEmit` passed (0 errors, 0 warnings).

---

## [2026-12-28] - Add Indian address/PIN detection and tune over-masking precision (Amaan)
- **Decision:** Expanded `PHYSICAL_ADDRESS` for Indian/international structured addresses and PIN codes, and added strictly algorithmic over-masking filters in `patterns.py`, `gliner_ner.py`, and `engine.py` (zero hardcoded client names, zero schema/frontend changes).
- **Reason:** Lawyer testing reported (1) Indian addresses detected inconsistently across documents (`patterns.py` only covered UK postcodes/street suffixes and `gliner_ner.py` sets `EMIT_LOCATIONS = False`) and (2) non-private boilerplate/regulatory/defined-term phrases flagged across documents (confirmed in live Cloud Run logs and a zero-PII commercial boilerplate check: `Agreement`, `Master Services Agreement`, `the Company`, `SRA`, `Client National Insurance`, `illness`, `criminal offence`, `ico.org.uk`).
- **Key Changes:**
  - `backend/app/detector/patterns.py`: Added Indian/international address labels (`district`, `taluk`, `tehsil`, `state`), labelled PIN/postal/ZIP codes (`[1-8]\d{2}\s?\d{3}` / 5-digit ZIP), structured Indian prefixes (`H.No.`, `Plot No.`, `Sector`, `Phase`, `B-204`, `42/3`) + locality/road tokens (`Nagar`, `Colony`, `Marg`, `Path`, `Chowk`, `Vihar`, `Enclave`, `Layout`, `Cross`, `Main`, etc.), and comma-separated 6-digit PIN-anchored clauses; guarded `Master` in `PERSON_TITLES_REGEX` against contract/business nouns (`Master Services Agreement`, `Master Key`, etc.); broadened `National Insurance` negative lookahead in `COMPANY_REGEX` (fixes `Client National Insurance`).
  - `backend/app/detector/gliner_ner.py`: Added `_GENERIC_NOUN_ORGS` (`the Company`, `the Supplier`, `the Agreement`, etc.), `_PUBLIC_REGULATOR_ACRONYMS` (`SRA`, `ICO`, `FCA`, `HMRC`, etc.), and `_GENERIC_SPECIAL_CATEGORY_TERMS` (bare abstract boilerplate words like `illness`, `trade union action`, `criminal offence` — specific diagnoses/offences/bodies remain masked); raised `organisation` threshold `0.55 → 0.60`, `health condition`/`trade union` `0.70 → 0.72`, `criminal offence` `0.75 → 0.78`.
  - `backend/app/detector/engine.py`: In `_drop_public`, skipped `ONLINE_ID` URLs hosted strictly on public government/statutory/regulator domains (`.gov.uk`, `ico.org.uk`, `sra.org.uk`, `legislation.gov.uk`, `bailii.org`, etc.) while keeping personal/client URLs masked.
  - `tests/test_detection_regressions.py`: Added `test_indian_addresses_and_pin_codes()` and `test_commercial_boilerplate_and_public_urls_not_masked()`.
- **Verification:**
  - Zero-PII commercial boilerplate check: **6 → 0** false positives.
  - `detection_cases.py` (GLiNER): over-masks **4 → 2** (no new misses).
  - `tests/test_detection_regressions.py`: all passed.
  - `tests/test_gliner_ner.py`: passed (`ALL GLINER UNIT TESTS PASSED!`).
  - `tests/test_gdpr_personal_data.py`: **10/10** passed.
  - `tests/test_reviewer_fixes.py`: **42/42** passed.
  - `tests/test_lawyer_feedback_detection.py`: **8/8** passed.
  - `tests/eval.py` (`rules`): **105/105 (100.0% recall, 100.0% precision, 0 FP, outbound gate PASS)**.
  - `tests/eval.py` (`gliner`): **105/105 (100.0% recall, 100.0% precision, 0 FP, outbound gate PASS)**.

---

## [2026-12-28] - Fix Render / Cloud Run compatibility for f31807a without removing new frontend features (Amaan)
- **Decision:** Kept all files from `f31807a` (`frontend/app/api/**`, `frontend/lib/server/**`, root `package.json`, `.env.example`, and the 5 new npm dependencies) and applied only the minimal changes needed for clean builds and startup on Render, Cloud Run, and locally.
- **Reason:** `f31807a` added 5 dependencies (`docx`, `jszip`, `pdf-lib`, `unpdf`, `xlsx`) without updating `frontend/package-lock.json`, hardcoded `-p 3000` in `start` (breaking `$PORT` binding on Render/Cloud Run), added `output: "standalone"` (conflicting with `next start`), and dropped `NEXT_PUBLIC_API_URL` in favor of `NEXT_PUBLIC_BACKEND_URL || ''`.
- **Key Changes:**
  - `frontend/package-lock.json`: Synced with the 5 new dependencies in `frontend/package.json` (`npm --prefix frontend install --workspaces=false`).
  - `frontend/package.json`: Changed `"start"` from `"next start -p 3000 -H 0.0.0.0"` to `"next start -H 0.0.0.0"` so Next.js respects `$PORT` (`8080` on Cloud Run, `$PORT` on Render, `3000` locally).
  - `frontend/next.config.ts`: Removed `output: "standalone"` so `next start` works cleanly (kept `serverExternalPackages`).
  - `frontend/app/page.tsx`, `frontend/components/AICopilotDrawer.tsx`, `frontend/components/AILegalStudio.tsx`, `frontend/lib/restore.ts`: Supported both `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_BACKEND_URL` (falling back to `''` for same-origin Next.js API routes when neither is set).
  - `docs/DEVELOPER_GUIDE.md`: Removed the deleted `CustodyRail.tsx` entry.
- **Verification:**
  - `npm --prefix frontend install --workspaces=false`: succeeded (32 packages added, lockfile synced).
  - `npm --prefix frontend run lint`: passed (0 errors, 0 warnings).
  - `npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit`: passed (0 errors).

---

## [2026-12-28] - Update project documentation for Cloud Run, GLiNER default, and current architecture (Amaan)
- **Decision:** Updated all active markdown documentation to reflect the migration from Render (512 MB free tier) to GCP Cloud Run (`europe-west2`), GLiNER (`onnx-community/gliner_medium-v2.1` FP32 ONNX) startup loading with `tesseract-ocr` in Docker, in-place export/preview, config-driven AI dispatch, and relocated `docs/` spec paths.
- **Reason:** Documentation had drifted behind the codebase — `docs/DEVELOPER_GUIDE.md` still described the legacy Notion UI, `XXX_1`/`XYZ_2` jargon tokens, BYOK inputs, and Render free tier; `CLAUDE.md` and `.claude/skills/start-task/SKILL.md` had stale root-level spec links; `docs/ROADMAP.md` and `docs/private-llm-deployment.md` still referenced Render / 512 MB limits.
- **Key Changes:**
  - `docs/DEVELOPER_GUIDE.md`: Rewritten to match the current architecture, API routes, GLiNER/rules detector, local Tesseract OCR, `llm_dispatch.py` / `audit.py`, in-place export/preview, accessible UI components, and Cloud Run (`legal-backend` / `legal-frontend`) deployment.
  - `README.md`: Updated stack overview (GLiNER ONNX, PyMuPDF/ReportLab, Tesseract OCR, Cloud Run) and quick-start link to `docs/DEVELOPER_GUIDE.md`.
  - `CLAUDE.md`, `backend/CLAUDE.md`, `.claude/skills/start-task/SKILL.md`: Fixed `docs/` paths, updated API endpoint list and file map, added Cloud Run / GLiNER / in-place export runtime notes, and replaced the obsolete `DEVELOPER_GUIDE.md` warning.
  - `docs/private-llm-deployment.md`: Switched backend deployment reference from Render to Cloud Run (`legal-backend`) and noted the `private-gcp-ollama` slot alongside `cloud-deepseek` and `private-gpu-deepseek`.
  - `docs/ROADMAP.md`: Updated item 8 (noting existing `FormattedPreview.tsx` / `/api/documents/preview`) and item 9 (Cloud Run `2 vCPU / 4 GiB` sizing instead of 512 MB ceiling).
  - `PROJECT_CONTEXT_AND_RULES.md` (local, gitignored): Updated Ground Rule 5, stack overview, spec link, and performance/deployment notes for Cloud Run + GLiNER.
- **Verification:** Re-grepped all markdown docs (excluding historical `CHANGELOG.md` entries) to confirm no stale Render deployment instructions, `XXX_1`/`XYZ_2` references, BYOK references, or broken root-level spec paths remain. Documentation-only change (no code, schema, or test behavior modified).

---

## [2026-12-26] - GLiNER default startup loading, health/CORS hardening, and Cloud Run deployment (Amaan)
- **Decision:** Made GLiNER (`onnx-community/gliner_medium-v2.1`, FP32 ONNX) the default detector loaded once at FastAPI startup, added `/health`, tightened `ALLOWED_ORIGINS` env parsing, added `backend/backends.json`, and deployed both `legal-backend` and `legal-frontend` to Google Cloud Run (`europe-west2`).
- **Reason:** Eliminate cold per-request GLiNER model loading, ensure the Docker image runs completely offline (`HF_HUB_OFFLINE=1`) using the benchmarked medium FP32 ONNX model while keeping the rule-based pipeline intact, and deploy the full app with fail-closed backend config.
- **Key Changes:**
  - `backend/app/detector/gliner_ner.py`: Added `set_gliner_model()` so the startup-loaded model is registered as the shared singleton used by `DetectionEngine.detect_gliner()`.
  - `backend/app/main.py`: Added `@asynccontextmanager async def lifespan(app)` to load `GLINER_MODEL` (default `MODEL_NAME` = `onnx-community/gliner_medium-v2.1`, auto-enabling ONNX for `onnx-community/*`) once into `app.state.ner` and `set_gliner_model()`; switched `DETECTOR_MODE` default from `"rules"` to `"gliner"` (rules + GLiNER NER; `"rules"` remains opt-in for legacy spaCy NER); added `GET /health` alongside `GET /api/health`; tightened `ALLOWED_ORIGINS` to read strictly from env with whitespace trimming and fallback to `http://localhost:3000`.
  - `backend/backends.json`, `backend/.dockerignore`, `backend/.gcloudignore`, `backend/Dockerfile`, `backend/requirements.txt`, `backend/.env.example`: Added non-secret `backends.json` referenced via `LLM_BACKENDS_CONFIG=/app/backends.json`; pre-cached `onnx-community/gliner_medium-v2.1` FP32 ONNX in Docker with `HF_HUB_OFFLINE=1` and `DETECTOR_MODE=gliner`; re-enabled `spacy` + `en_core_web_sm` in `requirements.txt` (still used for stopword/POS helpers); added `tesseract-ocr` to `Dockerfile` for scanned PDF OCR; excluded `venv/`, `.env*`, `certs/`, and build artifacts from Docker/Cloud Build uploads.
  - `frontend/app/page.tsx`, `frontend/components/AICopilotDrawer.tsx`, `frontend/components/AILegalStudio.tsx`, `frontend/lib/restore.ts`: Switched API base URL to `process.env.NEXT_PUBLIC_API_URL` (with fallback to `NEXT_PUBLIC_BACKEND_URL` and `http://localhost:8000`).
  - `frontend/package.json`, `frontend/.gcloudignore`: Added `"engines": { "node": "22.x" }` and `.gcloudignore` for Cloud Run Buildpacks deploys.
  - `tests/test_gliner_ner.py`: Added `test_lifespan_health_and_cors_env` covering single startup load, default GLiNER upload routing, PyTorch/ONNX switching, `/health` & `/api/health`, and `ALLOWED_ORIGINS` CORS preflight.
  - `.gitignore`: Excluded `backend/certs/`, `backend/gcloud_logs.txt`, and `.vscode/`.
- **Verification:**
  - `tests/test_gliner_ner.py`: passed (`ALL GLINER UNIT TESTS PASSED!`).
  - `tests/test_summarize_endpoint.py` (with GLiNER default, `HF_HUB_OFFLINE=1`): passed (`ALL SUMMARIZE TESTS PASSED!`).
  - Offline host smoke test (`HF_HUB_OFFLINE=1`, default `onnx-community/gliner_medium-v2.1`): `/health` returned `{"status":"ok"}` and upload returned expected entities in 0.08s after startup load.
  - `npm --prefix frontend run lint` and `tsc --noEmit`: passed (0 errors, 0 warnings).
  - Live Cloud Run verification (`europe-west2`):
    - `legal-backend-00009-9l9` (`2 vCPU / 4 GiB`, peak startup ~2,187 MiB): `/health` → `{"status":"ok"}`, `/api/health` → `200 healthy`, CORS preflight matched `https://legal-frontend-949210101529.europe-west2.run.app`.
    - `legal-frontend-00001-tj5` (`1 vCPU / 512 MiB`): `GET /` → `200`; browser upload → detection → demo summary test passed.

---

## [2026-12-25] - Optional GLiNER NER backend (`DETECTOR_MODE=gliner`) with packing, dedupe, and noise filtering (Amaan)
- **Decision:** Added GLiNER (`onnx-community/gliner_medium-v2.1` via ONNX Runtime FP32 by default) as an opt-in `DETECTOR_MODE=gliner` NER stage inside `DetectionEngine`, keeping all existing deterministic regexes, public-span suppression, deceased exclusion, clustering, placeholder allocation, and outbound guard unchanged. Heavy dependencies live in `backend/requirements-gliner.txt` so `backend/requirements.txt` and Render's 512 MB free tier remain unaffected.
- **Reason:** Local benchmarking against fresh unseen legal documents (informal lowercase notes, non-Western names, messy forms, tech distractors, special-category data) showed GLiNER significantly outperforms `spaCy en_core_web_sm` raw NER (73.5% vs 55.9% recall and 4 vs 11 over-masks on `detection_cases.py`), while running orders of magnitude faster than CPU-hosted Qwen 2.5 7B. Packing, deduplication, and whitespace collapsing cut 26-page `Kabab-Ji.pdf` GLiNER inference from ~4.5 min down to ~65s on CPU (with 0/538 offset mismatches).
- **Key Changes:**
  - `backend/app/detector/gliner_ner.py` (new): Lazy singleton `GLiNERExtractor` with exact offset-mapped whitespace collapsing (`collapse_ws_with_map`), duplicate-block deduplication/replay, block packing (`GLINER_PACK_CHARS=1400`), length-sorted batching (`GLINER_BATCH_SIZE=4`), real multi-word ALL-CAPS `caps_pass` trigger, per-label thresholds, algorithmic stopword/generic-role/bare-title/bare-suffix filtering, and opt-in `GLINER_EMIT_LOCATIONS` / `GLINER_JOB_TITLES` toggles.
  - `backend/app/detector/engine.py`: Added `detect_gliner(doc_ir)` reusing `_prepare_blocks` / `_finalize_detection`, optional `preserve_ids` on `_drop_ordinary_words` so high-confidence lowercase single-word GLiNER `PERSON` candidates stay `uncertain`, and major speed fixes in `_person_aliases` (substring pre-filter, **5.85s → 0.08s** on 26-page `Kabab-Ji.pdf`) and `_expand_lowercase_names` (block index + combined regex + `select_pipes(disable=["ner", "parser"])`, **4.97s → 0.21s**). End-to-end 26-page `Kabab-Ji.pdf` dropped **87.4s → 52.1s** (`GLiNER _ner`: 49.0s, all `engine.py`: 3.2s; identical 538 entities).
  - `backend/app/main.py`: Routed `DETECTOR_MODE=gliner` to `detection_engine.detect_gliner(doc_ir)` (fails closed if optional deps are missing).
  - `backend/requirements-gliner.txt` (new) & `backend/.env.example`: Isolated optional GLiNER/ONNX dependencies and documented `GLINER_*` env vars.
  - `tests/test_gliner_ner.py` (new): Offline unit tests covering offset mapping, packing, real ALL-CAPS trigger, label thresholds, duplicate-block replay, noise filtering, lowercase preservation, and opt-in location emission.
- **Verification:**
  - `tests/test_gliner_ner.py`: all 6 offline unit checks passed.
  - `tests/test_detection_regressions.py` (`rules`): all 34 cases + unit checks passed.
  - `tests/eval.py` (`rules`): 105/105 recall (100.0%), 99.1% overall precision, 100.0% PERSON precision, outbound fail-safe gate passed.
  - Live `DETECTOR_MODE=gliner` (`backend\venv`, `onnx-community/gliner_medium-v2.1` FP32 ONNX):
    - `eval.py`: 103/105 recall (98.1%), 97.2% overall precision, **100.0% PERSON precision (0 FP)**, 100.0% ORGANISATION recall (85.7% P); only miss: 1 bare surname (2x); 20.42s across 7 docs incl. first-call model load.
    - `detection_cases.py` (34 cases, 5.56s): `gate_fails=0`, `same_fails=0`, `diff_fails=0`; 1 mask miss (dictionary-word name pair), 2 over-masks (defined-term phrase, hospital name).
  - Note: `onnx-community` quantized `model_int8.onnx`/`model_uint8.onnx`/`model_quantized.onnx` builds were tested and rejected for production because dynamic quantization suppressed lowercase-name confidence scores; default uses `onnx/model.onnx` (FP32).

---

## [2026-12-14] - Form-label filtering, passport/issue-date & address recall, and DOCX checkbox normalization (Amaan)
- **Decision:** Fixed form-document false positives (`Post Code`, `Street Name`, `YYYY`, `Female`, `Old Style Paper Type`, `the Criminal Records Bureau`, labelled surname fields, tab-spanning names), added cross-block `PASSPORT` / `DOCUMENT_DATE` (`Date of issue`) and labelled/abbreviated `PHYSICAL_ADDRESS` detection, and normalized Wingdings/Symbol checkbox glyphs in `.docx` parsing.
- **Reason:** Lawyer testing on a DBS identity application form surfaced vague form-label false positives, missed passport number/issue date across blocks, missed non-UK/abbreviated street addresses, and unreadable private-use Unicode checkbox glyphs.
- **Key Changes:**
  - `backend/app/detector/patterns.py`: Added `DOCUMENT_DATE` (mapped to `[DATE n]`) for `Date of issue`/`Date of expiry`/`Valid from`; expanded `PASSPORT` to allow parenthetical notes; added UK street abbreviations (`Rd.`, `St.`, `Ave.`, etc.) and labelled address fields (`Town`, `City`, `County`, `Country`, `Street Name...`, `Home Address`) to `PHYSICAL_ADDRESS`.
  - `backend/app/detector/engine.py`: Expanded `LABEL_WORDS` and `PUBLIC_VENUE_OR_CLAUSE` (statutory vetting bodies); added `First Name`/`Middle Name`/`Forename`/`Surname` to `ROLE_PREFIX_REGEX`; excluded street-suffix spans from `PERSON` and label-prefixed `ORG` spans; added `_cross_block_id` for standalone IDs following `Passport Number`/`Driving Licence Number` blocks; split NER spans on `\t` in `_split_lines`.
  - `backend/app/parser/docx_parser.py`: Normalized Wingdings/Symbol checkbox glyphs and `<w:sym>` codes to `[ ]` / `[x]` in `_run_text`.
  - `tests/test_detection_regressions.py`: Added `test_form_labels_and_public_bodies_not_masked`, `test_cross_block_passport_and_issue_date`, and `test_docx_checkbox_glyph_normalization`.
- **Verification:**
  - `tests/test_detection_regressions.py`: all cases passed (including 3 new form/passport/checkbox regressions).
  - `tests/test_gdpr_personal_data.py`: 10/10 passed.
  - `tests/eval.py`: 105/105 recall (100.0%), 99.1% overall precision, 100.0% PERSON precision, outbound fail-safe gate passed.

---

## [2026-12-12] - Remove browser-restoration step from IntakeScreen (Amaan)
- **Decision:** Removed the fourth step ("Names restored only in your browser") from the "What happens to your document" list on the home screen.
- **Key Changes:**
  - `frontend/components/IntakeScreen.tsx`: Removed the `Names restored only in your browser` `<Step>` and its unused `Undo2` icon import.
- **Verification:**
  - `npm --prefix frontend run lint`: passed (0 errors, 0 warnings).
  - `npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit`: passed (0 errors).

---

## [2026-12-12] - Fix Dialog focus-stealing bug when typing in Add a case note modal (Amaan)
- **Decision:** Stored `Dialog`'s `onClose` callback in a ref so the focus-management `useEffect` only depends on `[open]`.
- **Reason:** Passing an inline `onClose` arrow function (such as in `SideBySideReview.tsx`'s "Add a case note" modal) caused `Dialog`'s `useEffect` to re-run on every keystroke and reset focus back to the first form field (`Title`), preventing typing in the note textarea.
- **Key Changes:**
  - `frontend/components/ui.tsx`: Added `onCloseRef` in `Dialog` and removed `onClose` from the focus-trap `useEffect` dependency array.
- **Verification:**
  - `npm --prefix frontend run lint`: passed (0 errors, 0 warnings).
  - `npx --prefix frontend tsc -p frontend/tsconfig.json --noEmit`: passed (0 errors).

---

## [2026-12-12] - Skip `metadata` blocks in personal data detection (Amaan)
- **Decision:** Excluded blocks with `visibility == "metadata"` from `DetectionEngine.detect()`.
- **Reason:** Document properties (such as `Last Modified By` in `docProps/core.xml`) are already excluded from the visible review canvas and AI payload by default, so scanning them caused author/editor names not present in the document body to appear as phantom entities in Detected items.
- **Key Changes:**
  - `backend/app/detector/engine.py`: Filtered out `b.visibility == "metadata"` when building the `blocks` map in `DetectionEngine.detect()`.
  - `tests/test_detection_regressions.py`: Added `test_metadata_blocks_skipped_by_detector`.
- **Verification:**
  - `tests/test_detection_regressions.py`: all cases passed (including `test_metadata_blocks_skipped_by_detector`).
  - `tests/test_reviewer_fixes.py`: 42/42 passed.
  - `tests/eval.py`: 105/105 recall (100.0%), 99.1% overall precision, outbound fail-safe gate passed.
  - `tests/eval_ingestion.py`: 42/56 passed locally (14 failures are the known OCR checks on a machine without Tesseract).

---

## [2026-12-10] - Detector bug fixes, classification refactor, in-place export/preview, and UI/UX streamlining (Amaan)
- **Decision:** Fixed 9 detector/classification bugs from code review and lawyer feedback, extracted domain vocabularies into a dedicated data module, added in-place formatting-preserving export and preview for PDF/DOCX/XLSX, and streamlined the review/export UI.
- **Key Changes:**
  - **Detector & pattern fixes (`backend/app/detector/patterns.py`, `engine.py`, `vocab.py`):**
    - `MONETARY_AMOUNT` allows variable decimals (`(?:\.\d+)?`) so amounts like `£4.2m` and `£1.8 million` are not truncated; `COMPANY_VALUATION` moves `\b` inside the unit alternation so percentages (`35%`, `12.5 %`) match and captures only the value (`6x`, `35%`) rather than the label.
    - Moved capital-letter name patterns outside `(?i:...)` groups in `OPINION_ALLEGATION` and `INDIRECT_IDENTIFIER`, and required `am|pm|hrs` for dot-separated times so interest rates (`4.25 per cent`) do not match.
    - Guarded `HEALTH_DATA` (`prescribed`, `living with`, `experiencing`) and `CRIMINAL_DATA` (`charged with` + clause-boundary lookahead) against ordinary legal English; added standalone health terms (`depression`, `anxiety`, `stroke`, `dementia`, `HIV`, `psychiatrist`, etc.).
    - `_ner` keeps multi-word lowercase `PERSON` names at `uncertain`, `_expand_lowercase_names` extends overlapping `PERSON` candidates instead of skipping, `_drop_public` drops `REFERENCE`/`MATTER_REF` wholly inside public spans, `SORT_CODE` requires banking/account context (preventing `dd-mm-yy` date matches), and `_org_aliases` skips stems tagged `GPE`/`LOC` by NER.
    - Context-aware `classify_gdpr_category` using sentence context for `MONETARY_AMOUNT` and `ORGANISATION` (sole traders vs corporate entities), narrowed `EMOTIONAL_STATE_RE` (removed `cope`, `wellbeing`, bare `mental`), and defaulted `OPINION_ALLEGATION` and `INDIRECT_IDENTIFIER` to `uncertain`.
    - Extracted health, religion, trade-union, UK bank, and amount cue lists to `backend/app/detector/vocab.py`; deduplicated `_LOWER_ROLE_NAME_RE` into `ROLE_PREFIX_REGEX` and removed test-fitted filters in `engine.py`.
  - **In-place export & formatted preview (`backend/app/source_store.py`, `exporter.py`, `main.py`, `frontend/components/FormattedPreview.tsx`, `RedactedOnlyView.tsx`, `ExportModal.tsx`):**
    - Stored uploaded bytes per `doc_id` in `source_store.py` so PDFs (via PyMuPDF) and Word `.docx` files are redacted in place without losing original formatting, fonts, or tables, and exposed `POST /api/documents/preview` for formatted PDF/DOCX/XLSX previews in `RedactedOnlyView`.
  - **UI/UX streamlining (`SideBySideReview.tsx`, `GateBanner.tsx`, `TopBar.tsx`, `DocumentHeader.tsx`, `ui.tsx`, `restore.ts`, `page.tsx`):**
    - Removed GDPR article citations (`Art 4`, `Art 9`, `Art 10`) and separated custom category fields (`Personal data`, `Profession & employment`, `Health records`, `Special category`, `Criminal background`, `Corporate / business`, `Custom`) per `PERSONAL_DATA_SPECIFICATION.md`.
    - Enabled re-selecting highlighted text and changing entity categories inline in the **Detected items** panel.
    - Unified all `Save protected copy` actions into `ExportModal` (Word, PDF, Text) and removed the duplicate inline download bar.
    - Removed the `READY_WITH_WARNINGS` intake-notice acknowledgement gate, `<CustodyRail />` progress bar, `Quick ask` button, `Sections` / `Masked X of Y` header counters, `Include hidden sections` toggle, and `Mask something the scan missed` form.
- **Verification:**
  - `tests/test_detection_regressions.py` passed; `tests/test_gdpr_personal_data.py` (10/10), `tests/test_lawyer_feedback_detection.py` (8/8), and `tests/test_document_export.py` (6/6) passed; `tests/eval.py` passed (105/105, 100.0% recall, 98.1% precision).
  - `frontend/`: `npm run lint` and `npx tsc --noEmit` passed (0 errors, 0 warnings).

---

## [2026-12-10] - UI/UX redesign: custody rail, privacy-state colours, accessible workspace (Rishi)
- **Decision:** Rebuilt the frontend around the document's chain of custody. A rail under the top bar shows Upload → Review → Protected copy → **outbound guard on the firm boundary** → Ask AI → Restore in your browser, and every screen uses one colour language for privacy state: ochre for original personal data that stays inside the firm, teal for placeholders that may leave it, violet for items the solicitor added, amber for anything that needs a decision. Frontend only: no backend, API, schema or data-shape changes.
- **Reason:** The old Notion-style UI duplicated navigation (sidebar and tabs), used emoji as icons, hid the guard state, and did not show clearly what leaves the firm. Several controls were mouse-only (clickable highlights, modals without focus handling), and the review screen dropped line breaks. Two UI/UX skills were added to guide the work.
- **Key Changes:**
  - `.claude/skills/frontend-design` (Anthropic, Apache-2.0, copied unmodified) and `.claude/skills/ui-ux-pro-max` (nextlevelbuilder, MIT, SKILL.md and markdown references only; its scripts and data were left out on purpose).
  - `frontend/app/globals.css`, `layout.tsx`: Tailwind v4 design tokens (privacy-state palette, radii, shadows), Public Sans for the UI, Source Serif 4 for document text, IBM Plex Mono for placeholder tokens, global focus ring, reduced-motion support. `layout.tsx` no longer uses the generated `LayoutProps` type, which fixes the known `tsc` error on `main`.
  - `frontend/components/ui.tsx` (new): Button, IconButton (an accessible name is required), Badge, Token, ProtectedText, Panel, Segmented (radio group), Dialog (focus trap, Escape, focus returns to the opener), shared input styles and entity-type labels.
  - `frontend/components/CustodyRail.tsx` (new): workflow steps with the guard state (`AI blocked` / `Review needed` / `Clear to send`) derived from the existing `gatePassed` logic. Ask AI stays disabled until the guard is clear.
  - Every screen redesigned: intake (plain-language promise and "what happens to your document"), review (serif document, highlights are keyboard buttons with `aria-pressed`, line breaks kept, mask/unmask switches, uncertain-items gate first, hidden-sections option shown), protected copy (an "exactly what AI receives" assurance plus a compare view), Ask AI (provider radio cards, "What the AI sees", answers restored in the browser by default), detected items table, notes, export (files containing personal data are labelled), Quick ask drawer.
  - Behaviour fixes inside the frontend: the Quick ask drawer now shows a locked state when the gate is closed and restores names in its answers using `lib/restore.ts`; case notes open from the sidebar and work without a document; the sidebar is an overlay on small screens; placeholder chips now match multi-word types such as `[NI NUMBER 1]`.
  - `frontend/components/Header.tsx` removed (unused). `frontend/lib/types.ts`: lint comment only, no type change.
  - **Brought up to date with `main`:** these features from `main` were rebuilt in the new design rather than merged line by line:
    - **Exports:** `.docx`/`.pdf`/`.txt` exports (placeholders or blacked out, optional case notes) in the Export dialog and the protected-copy view. The exports now report errors; `main`'s protected-copy download failed silently.
    - **AI prompts:**
      - a practice-area lens, detected from the document and overridable per document; it is derived rather than set in an effect, so an override cannot carry over to the next document
      - task presets in categories, which fill the prompt box for review before sending; Enter sends
      - the preset name shown on the question
      - failed answers marked "Not sent", with no copy or save actions
    - **GDPR tiers:** a GDPR tier badge, filter and CSV column, and custom categories with their own GDPR tier, created from the side panel or the selection popover.
    - **Intake notices:** the acknowledgement sits below the workspace, as on `main`, with "Action required · AI locked" wording; the lock reason points to it.
  - **Layout fixes found while checking the merge:**
    - the selection popover is placed against its real height, so its controls no longer fall off-screen
    - the add-term field and the filter search no longer collapse in the narrow side panel at 1024px
    - preset titles no longer clip
- **Verification:**
  - After merging `main`: pytest 239 passed; `tests/eval.py` passed (PERSON recall 100%, precision 98.3%); `npm run lint` and `npx tsc --noEmit` clean (0 errors, 0 warnings).
  - Browser check of the merged UI with synthetic documents only:
    - custom category created from the panel and from the popover (`[PRIVILEGE 1]`, `[DEAL TERMS 1]`)
    - GDPR filter
    - Word/PDF/Text export from both places: all returned 200 with the right file type; downloads stubbed in the page
    - practice-area detection, presets and the Enter-to-send error path ("Nothing was sent")
    - a hidden-content PDF: notices plus 4 uncertain items keep AI locked until both are resolved
    - Quick ask, detected items, 1440, 1024 and 375px widths
  - Before the merge, backend tests (run unchanged): 211 passed. `tests/eval.py` passed. `tests/eval_ingestion.py`: 42/56, the 14 failures are the known OCR checks on a machine without Tesseract.
  - `npm run lint`: clean. `npx tsc --noEmit`: clean, including `layout.tsx`.
  - Checked in the browser against the local API using synthetic documents only (`syntheticSamples.ts` and a synthetic meeting note): upload, review, keyboard unmask, select-to-mask popover, uncertain-item gate locking Ask AI and Quick ask, then unlocking, protected copy, compare view, detected items, notes, export dialog, Quick ask drawer, and 390px mobile. Before/after screenshots were captured at 1440px and 390px.
  - Not verified: a full AI round trip with a real provider (no API keys on this machine, and the UI hides the demo tier), so restored answers were not seen in the browser.

---

## [2026-12-10] - Detector finds names by grammatical role: bare first names and unseen full names (Rishi)
- **Decision:** A capitalised proper noun that fills a slot only a person fills is now a person candidate, read from spaCy's dependency parse: the subject of a verb of speech or thought (e.g. `"<Name> said"`), the object of a verb of contact (e.g. `"Call <Full Name>"`, `"met <First Name>"`) or the object of `"with/to/from"` after one (e.g. `"spoke with <First Name>"`, `"heard from <First Name>"`). A full name found this way is confident; a single name is uncertain, so the lawyer must decide on it before any AI call.
- **Reason:** In a synthetic attendance note, bare first names and an unseen full name went through unmasked and one name was masked as an organisation. spaCy's small model (kept for the 512 MB host limit) misses names it has not seen or labels them as places, but its parse of the sentence is still right. First and preferred names are direct identifiers (PERSONAL_DATA_SPECIFICATION.md §2A). Fixed by grammatical rules, not by listing names.
- **Key Changes:**
  - `backend/app/detector/engine.py`:
    - new `person_role_spans()` with generic verb and preposition sets
    - `_ner` adds role-found people, and the role replaces a one-word ORG/place label on the same words
    - multi-word ORG/place labels ("Companies House") still win
    - skipped: nouns with a determiner or possessive ("the Company agreed"), calendar words, labels, department words ("call Reception"), spans with an organisation word
    - `NON_PERSON_ROLE_WORDS` gains common department words
  - Frontend lint errors already on `main` fixed so the new CI `make lint` step passes: `catch (err: any)` → `unknown` with a safe message, note `category` props typed as `LegalNote['category']`, and lint comments with reasons on the two one-time effect state updates in `page.tsx` and on `locator` in `lib/types.ts` (mirrors `Dict[str, Any]`). No behaviour change. `tsc` still has only the known `LayoutProps` error (non-blocking in CI).
  - `tests/detection_cases.py`: 4 new cases (attendance note, first names that spaCy labels as places, request objects, places and days after contact verbs that must stay unmasked) and 1 same-person pair.
- **Verification:**
  - `make test`: pytest 228 passed. `tests/eval.py` passed with figures identical to the base commit (PERSON recall 100%, precision 98.3%). `tests/eval_ingestion.py`: 42/56 locally; the 14 failures are the known OCR checks without Tesseract.
  - Entities detected on every document in `tests/synthetic/` and `tests/fixtures/lor.txt` are the same as before.
  - Known limits:
    - a company that is the subject of a speech verb with no organisation word ("Acme said") is now an uncertain PERSON (it was previously missed)
    - a sentence-initial name that spaCy tags as a common noun is still missed unless the name appears elsewhere in a person role

---

## [2026-12-10] - Server-side outbound guard blocks by default; Claude Code project setup (Rishi)
- **Decision:** `/api/llm/summarize` now blocks a request whenever the outbound guard finds client data still visible, unless an operator explicitly sets `ENABLE_OUTBOUND_GUARD=false`. Added shared project instructions and tooling so each task can run in its own short Claude Code session.
- **Reason:** Blocking was opt-in (`ENABLE_OUTBOUND_GUARD` defaulted to false and was missing from `.env.example`), so a direct API call with a client's name in the instruction reached the AI even though the UI gate would have stopped it. That contradicted the fail-closed, Privacy by Design principle. Separately, project rules lived in a gitignored file and in long chat histories, so every new session had to be re-briefed.
- **Key Changes:**
  - `backend/app/main.py`: guard flag defaults to on; any value other than `false` keeps blocking.
  - `CLAUDE.md`, `backend/CLAUDE.md`, `frontend/CLAUDE.md` (new): privacy rules, commands, code map, definition of done, known issues.
  - `.claude/settings.json` (new): allows test/lint commands, denies reading `.env` files. `.claude/skills/start-task` and `finish-task` (new): `/start-task` and `/finish-task` commands.
  - `Makefile` (new): `setup`, `dev-api`, `dev-web`, `test`, `eval`, `lint`, `typecheck`, `check`. Prefers Python 3.12 (spaCy has no wheels for 3.14 yet).
  - `backend/requirements-dev.txt` (new): adds pytest. `.github/workflows/ci.yml` (new): backend tests with Tesseract, frontend lint, non-blocking typecheck.
  - `README.md`: macOS quick start via `make`; `.gitignore`: `.DS_Store`, local Claude files, `.pytest_cache`.
- **Verification:**
  - `pytest tests --ignore=tests/test_live_backends.py`: 211 passed (previously 2 failures in `test_summarize_endpoint.py` without the flag set). With `ENABLE_OUTBOUND_GUARD=false` those 2 blocking tests fail, confirming the opt-out still works.
  - `tests/eval.py`: passed. `tests/eval_ingestion.py`: 42/56 locally, the 14 failures are OCR checks on a machine without Tesseract (scans correctly blocked).
  - Frontend lint/typecheck not run (Node not installed on this machine).

---

## [2026-12-10] - Hybrid Self-Prompts, Multi-Format Export (.docx/.pdf/.txt), UX Polish & Lawyer Detection/GDPR Expansion
- **Decision:** Finalised Everyday Legal Task Presets with a hybrid practice-area precontext model, moved intake observation acknowledgement below the review workspace with clear action-required styling, added `.docx`/`.pdf`/`.txt` processed document export preserving redactions and annotations, and expanded UK GDPR detection, classification tiers, and custom annotation categories.
- **Key Changes:**
  - **Hybrid Self-Prompts & Practice-Area Precontext (`frontend/lib/prompts.ts`, `frontend/components/AILegalStudio.tsx`, `frontend/components/AICopilotDrawer.tsx`, `backend/app/llm/client.py`, `backend/app/models.py`):**
    - Enabled 6 static MVP presets across 4 categories (*Document Understanding*, *Legal Analysis*, *Drafting Assistance*, *Compliance*), plus deterministic practice-area detection (`real_estate`, `arbitration`, `litigation`, `employment`, `commercial`) and contextual suggestions (`Suggested`) that precontext the backend system prompt.
    - Updated preset selection to preview the full prompt in a multi-line `<textarea>` before sending.
  - **Intake Acknowledgement UX (`frontend/components/GateBanner.tsx`, `frontend/app/page.tsx`, `frontend/components/RedactedOnlyView.tsx`):**
    - Positioned `READY_WITH_WARNINGS` acknowledgement below the review/redacted workspace with high-visibility amber `Action Required · AI Locked` callout and inline lock reason.
  - **Multi-Format Document Export (`backend/app/exporter.py`, `backend/app/main.py`, `backend/requirements.txt`, `frontend/lib/restore.ts`, `frontend/components/ExportModal.tsx`, `frontend/components/RedactedOnlyView.tsx`):**
    - Added `POST /api/documents/export` supporting `.docx`, `.pdf` (ReportLab), and `.txt`, preserving `restorable` (`[TYPE N]`) or `permanent` (`████` / `[REDACTED]`) redactions alongside saved lawyer annotations and redaction counts.
  - **Detection, GDPR Classification & Custom Categories (`backend/app/detector/patterns.py`, `backend/app/detector/names.py`, `backend/app/detector/engine.py`, `frontend/components/SideBySideReview.tsx`, `frontend/components/EntityDatabaseTable.tsx`):**
    - Added `gdpr_category` (`ORDINARY_PERSONAL`, `SPECIAL_CATEGORY`, `CRIMINAL_OFFENCE`, `CORPORATE_BUSINESS`, `CUSTOM`) and `gdpr_summary` to distinguish personal data, Art 9 special category data, Art 10 criminal data, and corporate/company information.
    - Expanded `OPINION_ALLEGATION` (subjective opinions & emotional state, classified as `SPECIAL_CATEGORY` when emotional/mental-health related), `HEALTH_DATA`, `SPECIAL_CATEGORY`, `INDIRECT_IDENTIFIER` (combined indirect identifiers & incident timelines), `PERSONAL_ATTRIBUTE` (prose height, weight, physical appearance), `PHYSICAL_ADDRESS` (standalone flat/apartment/unit numbers), `COMPANY_REG_NUMBER`, `COMPANY_VALUATION`, and `BUSINESS_INFO`.
    - Fixed lowercase full-name expansion (`_expand_lowercase_names` and multi-word `name_occurrences` for mixed/lowercase full names).
    - Added user-created custom annotation categories in `SideBySideReview.tsx` and GDPR tier filters/badges across `SideBySideReview.tsx` and `EntityDatabaseTable.tsx`.
- **Verification:**
  - `tests/test_lawyer_feedback_detection.py`: 8/8 passing.
  - `tests/test_gdpr_personal_data.py`: 10/10 passing.
  - `tests/test_reviewer_fixes.py`: 42/42 passing.
  - `tests/test_detection_regressions.py`: 30/30 passing.
  - `tests/eval.py`: 105/105 (100.0% recall, 99.1% precision, 0 misses, outbound fail-safe gate passed).
  - `tests/test_document_export.py`: 3/3 passing (`.txt`, `.docx`, `.pdf`).
  - `tsc -p frontend/tsconfig.json --noEmit`: 0 TypeScript errors.

---

## [2026-12-08] - Private model tier made DeepSeek-ready, visible but switched off (Rishi)
- **Decision:** Amaan's `cloud-deepseek` and `private-gpu-deepseek` backends are prepared for a DeepSeek model, but stay visible and **disabled** until `CLOUD_DEEPSEEK_ENABLED=true` is set. Nothing is deployed to any cloud yet; the choice between managed in-region (AWS Bedrock London / Azure UK South) and dedicated GPUs is recorded in `docs/private-llm-deployment.md` for the team to decide.
- **Reason:** The tier, the options endpoint and the greyed-out card already existed, so the new work is making it safe to turn on later: a model that prints its reasoning must not leak that scratch work into the answer, DeepSeek's own China-hosted API must never be reachable as "private", and a configured endpoint must not be selectable until someone approves it.
- **Key Changes:**
  - `backend/app/llm/llm_dispatch.py`: `strip_reasoning()` removes `<think>…</think>` (complete, unclosed, or lone closing tag) before the guard and the lawyer see the answer; a reply with no answer left fails closed (`DispatchError`). New `enabled_env` kill switch and `status_note`; the private host allowlist check now runs whenever a URL is set, even while switched off; each disabled backend reports why (`status_note`).
  - `backend/backends.example.json`: private default model `deepseek-ai/DeepSeek-V4-Flash-0731` (override with `CLOUD_DEEPSEEK_MODEL`), `enabled_env`, `strip_reasoning`, `max_tokens` 4096 for reasoning headroom, and `api.deepseek.com` / `chat.deepseek.com` added to `disallowed_private_hosts`.
  - `backend/app/models.py`, `frontend/lib/types.ts`, `frontend/components/AILegalStudio.tsx`: optional `status_note` on `AIOptionInfo`, shown under the "Unavailable" badge. No other UI change.
  - `backend/.env.example`: `CLOUD_DEEPSEEK_ENABLED=false`.
  - `docs/private-llm-deployment.md` (new): the self-host-the-weights rule, managed vs dedicated options with cost shape, the controls required before switch-on, the switch-on and rollback steps.
  - `scripts/check_private_llm.py` (new): smoke test for the private endpoint. Forces the tier on for one process only, checks the startup safety rules, that the model is listed, and that a reply comes back with reasoning removed and `[PERSON 1]` kept. Never prints the key.
  - Decision recorded in the runbook: managed, in a UK region, starting with AWS Bedrock London (in-region DeepSeek V3.x, OpenAI-compatible, configuration only). Azure's newer DeepSeek models are `global-standard`, so not suitable for client data.
- **Verification:**
  - `tests/test_llm_dispatch.py`: all passing (new: reasoning stripping, reasoning-only reply fails closed, kill switch off/on, DeepSeek API host refused while switched off, example config ships both DeepSeek slots visible but off).
  - `tests/test_summarize_endpoint.py` 7/7, `tests/eval_ingestion.py` 56/56, `tests/eval.py` passed, `tests/test_reviewer_fixes.py` 42/42, `tests/test_detection_regressions.py` and `tests/test_gdpr_personal_data.py` passing.
  - `tsc --noEmit`: no new errors (`app/layout.tsx` `LayoutProps` was already failing on `main`).

---

## [2026-12-07] - Personal Data Identification Specification & UK GDPR Detector/Guard Tuning
- **Decision:** Saved the authoritative UK GDPR / DPA 2018 Personal Data Identification specification to `PERSONAL_DATA_SPECIFICATION.md`, tuned `PATTERNS` in `backend/app/detector/patterns.py` to close gaps against it (with zero hardcoded names), and fixed a redaction/guard boundary bug in `GuardEngine._unmask`.
- **Reason:** Aligns detection strictly with UK GDPR Art 4(1)/4(5)/9/10 and ICO guidance (including vehicle registrations, physiological/mental health assessments, philosophical beliefs, criminal investigations/suspicion, and indirect/employment/financial/family attributes), while preventing masked `Label: [PLACEHOLDER]` sentences from bridging across adjacent labels during outbound guard scanning.
- **Key Changes:**
  - `PERSONAL_DATA_SPECIFICATION.md` (new) & `PROJECT_CONTEXT_AND_RULES.md`: Recorded the full personal data specification (direct/indirect identifiers, physical/physiological, mental/psychological, economic/financial, cultural/social, professional/employment, opinions/allegations, Art 9, Art 10, exclusions, contextual identification) and linked it as a mandatory rule.
  - `backend/app/detector/patterns.py`:
    - Added `VEHICLE_REG` (`[VEHICLE n]`) for labelled and UK DVLA vehicle registration numbers.
    - Expanded `HEALTH_DATA` (physiological measurements, injuries, mental/psychological/cognitive assessments, emotional distress), `SPECIAL_CATEGORY` (`philosophical beliefs`), `CRIMINAL_DATA` (investigations, proceedings, suspected activity, acquitted/prosecuted), and `PERSONAL_ATTRIBUTE` (pension, tax code, benefits, debt/loans/mortgage, employer/department/dismissal/grievance/disciplinary, education/degree, family/spouse/dependants, nationality/age, allegations/complaints).
    - Fixed trailing punctuation capture (`[^\s.;]`) on labelled GDPR patterns so sentence-ending `.` and `;` are never swallowed into entity values.
  - `backend/app/guard/checker.py`: Updated `GuardEngine._unmask` to replace placeholders with `" ; "` instead of `" "`, preventing `Label: [PLACEHOLDER]` from matching across into the next `Label:` on the outbound scan.
  - `tests/test_gdpr_personal_data.py`: Added `spec_vehicle_physiological_mental_indirect_and_criminal_investigation` and standalone `__main__` runner.
- **Verification:**
  - `tests/test_gdpr_personal_data.py`: 9/9 tests passing.
  - `tests/eval.py`: 105/105 recall (100.0%), 99.1% overall precision, fail-safe gate passed.
  - `tests/test_reviewer_fixes.py`: 42/42 tests passing.
  - `tests/test_detection_regressions.py`: 30/30 cases passing.

---

## [2026-11-30] - Config-Driven Dual-Mode AI Dispatch, Audit Logging, BYOK-Free UI & Algorithmic NER Filtering
- **Decision:** Replaced client-supplied BYOK credentials (`provider`, `api_key`, `model`) with a config-driven, fail-closed AI dispatcher supporting `demo`, `standard`, and `private` tiers, added metadata-only audit logging per dispatch, and tightened algorithmic NER false-positive filtering in `DetectionEngine`.
- **Reason:** Eliminates browser-side API key handling, enforces host allowlist/blocklist boundaries for private GPU endpoints, records verifiable compliance metadata without storing client text or secrets, and stops spaCy/ALL-CAPS headings from flagging lowercase words, stopwords, or function-word spans as entities.
- **Key Changes:**
  - `backend/app/llm/llm_dispatch.py` (new): Fail-closed OpenAI-compatible dispatcher (`Dispatcher`, `Backend`, `BackendConfig`, `DispatchResult`, `DispatchError`) with separate connect/read timeouts, transient retry handling (`429`, `502`, `503`), and `disallowed_private_hosts` validation.
  - `backend/app/llm/audit.py` (new): Metadata-only `record_audit_event` writer (`AuditRecord` JSON logging, optional `AUDIT_LOG_PATH` append) that never stores document text, prompts, filenames, entity values, or API keys.
  - `backend/backends.example.json` & `backend/.env.example` (new): Environment-driven configuration templates for `standard` and `private` tiers.
  - `backend/app/models.py` & `backend/app/main.py`: Replaced BYOK fields on `SummarizeRequest` with `tier: Literal["demo", "standard", "private"]`, added `GET /api/llm/options` (`AIOptionsResponse` / `AIOptionInfo`), and wired `record_audit_event` into `/api/llm/summarize` for `success`, `dispatch_blocked`, and `dispatch_error` outcomes.
  - `backend/app/llm/client.py`: Routed live AI summarization through `llm_dispatch` while preserving offline `demo` mode.
  - `backend/app/detector/engine.py`: Rejected `CAPS_HEADING_REGEX` matches containing spaCy stopwords, skipped all-lowercase NER spans and spans composed solely of stopwords or function POS tags (`DET`, `ADP`, `CCONJ`, `SCONJ`, `PRON`, `AUX`, `PART`, `PUNCT`), and guarded against empty `words` in `ORGANISATION` filtering.
  - `frontend/app/page.tsx`, `frontend/components/AILegalStudio.tsx`, `frontend/components/AICopilotDrawer.tsx`, `frontend/lib/types.ts`: Removed BYOK key/provider inputs and wired tier selection from `/api/llm/options`.
  - `tests/test_llm_dispatch.py`, `tests/test_live_backends.py` (new), `tests/test_summarize_endpoint.py`: Added unit and endpoint coverage for config validation, fail-closed dispatch, tier options, and audit records.

---

## [2026-11-29] - GDPR Art 4(1)/9/10 Personal Data Detection, Deceased Exclusion & CV Noise Filters
- **Decision:** Expanded detection and placeholder coverage to UK GDPR Article 4(1), Article 9 (special category), and Article 10 (criminal offence) data categories, excluded explicitly deceased individuals from PII masking/blocking per UK GDPR Art 4(1) / DPA 2018 s.3(2), and added CV noise filters.
- **Reason:** Ensures sensitive categories (health, biometric/genetic, race/religion/union/political/sexual orientation, criminal convictions, location coordinates, online identifiers, and personal attributes) are masked before AI dispatch, while preventing deceased individuals' names from triggering false blocks (keeping living relatives and executors protected).
- **Key Changes:**
  - `backend/app/detector/patterns.py`: Added `LOCATION_COORDS`, `ONLINE_ID`, `HEALTH_DATA`, `BIOMETRIC_GENETIC`, `SPECIAL_CATEGORY`, `CRIMINAL_DATA`, and `PERSONAL_ATTRIBUTE` to `PATTERNS` and `PLACEHOLDER_PREFIX`. Replaced `LATE_PERSON_REGEX` with `DECEASED_PERSON_REGEX`.
  - `backend/app/detector/engine.py`: Added `_deceased_info` and `_drop_deceased` to exclude explicitly deceased individuals while preserving structured identifiers, organisations with corporate indicators, and living individuals.
  - `backend/app/guard/checker.py`: Added `_without_deceased` so deceased names are blanked out before checking `PERSON` surface forms in outbound/inbound scans, and stripped/ignored empty regex captures.
  - `tests/test_gdpr_personal_data.py` (new) & `tests/detection_cases.py`: Added verification cases for GDPR Art 4(1)/9/10 categories, deceased exclusion, and CV noise filtering.

---

## [2026-11-20] - Week 3/4: Punch List Hardening, Non-Western Name Resolution, Universal Phone Detection & Intake Redesign (Engineer A)
- **Decision:** Resolved all 15 punch-list vulnerability and precision gaps (P0 leak risks and P1 recall/precision gaps), enhanced personal identifier patterns (universal UK/international mobile and telephone detection, ordinals/ISO in DOB, 10-digit NHS numbers, card Luhn check), resolved non-Western name recognition and bare first-name cluster linking, eliminated redundant prompt-NER blocks in `main.py`, redesigned the frontend intake notice, and added a dual-mode redaction viewer.
- **Reason:** Closes core security and usability blockers:
  - People with names containing venue-like substrings were silently dropped by substring venue matching.
  - ALL-CAPS names and bracketed sensitive identifiers were bypassing the outbound guard.
  - Normal legal queries (e.g. policy/regulatory terms or monetary caps) were falsely blocked by a redundant prompt-NER pass.
  - Spouses sharing a surname and disparate entities were suffering placeholder collisions and type/placeholder mismatches.
  - Standalone non-Western first names were misclassified by spaCy as ORG or assigned separate clusters rather than sharing the full name's placeholder.
  - Mobile numbers in UK (`07xxx`), international (`+91`, `+1`), and labelled (`Mob`, `Tel. no:`) formats were missed.
  - The loud, flashing "INTAKE NOTICE" banner was visually disruptive on clean, ready documents.
- **Key Changes:**
  - `backend/app/detector/names.py` (new): Created dedicated entity parsing library (`parse_person()`, `is_strong_form()`, `person_forms()`, `has_org_indicator()`, `org_stem()`). Distinguishes distinctive surnames requiring hard outbound blocks from common dictionary words routed to lawyer review. Handles Celtic/Norman particle names (`Ní`, `Ó`, `Mc`, `Mac`, `de`, `van`).
  - `backend/app/detector/engine.py`:
    - Refactored to 7-stage deterministic pipeline (public legal span suppression, candidate generation with case-folding, evidence filtering, person clustering, span overlap resolution, typed placeholder allocation, occurrence propagation).
    - Added first-name ORG reclassification to `PERSON` for single words matching confirmed full names.
    - Added bare-cluster merging so standalone first names link into owner clusters and share `[PERSON 1]` without numbering gaps or phantom clusters.
  - `backend/app/detector/patterns.py`:
    - Replaced substring matching in `PUBLIC_VENUE_OR_CLAUSE` with word-boundary regex (`\b(?:court|tribunal|...)\b`).
    - Extended `COMPANY_REGEX` for ALL-CAPS corporate suffixes.
    - Overhauled `PHONE` to pure Python regex supporting all UK mobiles, international E.164 (`+91`, `+1`, `+44`, `+92`, `+33`), bracketed, hyphenated, and labelled prefixes (`Mob`, `Tel. no:`, `Contact No:`).
    - Enhanced `DATE_OF_BIRTH` with ordinals (`14th of March 1980`), ISO dates, and prefixes.
    - Added NHS 10-digit number pattern to `REFERENCE`.
    - Added Luhn checksum validation to `CREDIT_CARD` and standard `[CARD n]` placeholder format.
    - Added HMCTS claim numbers (`KB-2026-000123`) to `MATTER_REF`.
  - `backend/app/guard/checker.py`:
    - Outbound gate enforces uppercase alias checks to prevent ALL-CAPS bypasses.
    - Restricted placeholder bypass to authenticated `PLACEHOLDER_REGEX` (`[TYPE n]`); bracketed PII is inspected and blocked.
    - Full defense-in-depth scan on document and prompt for raw structured PII when `active_entities` is empty.
    - Split hard blocks from soft review warnings (`review_items`) with lawyer acknowledgement workflow.
  - `backend/app/main.py`:
    - Removed redundant prompt-NER pass that falsely blocked standard legal terminology.
    - Integrated clean block vs. review dispatch handling.
  - `backend/app/parser/docx_parser.py`:
    - Fixed nested table extraction to inspect the nearest table ancestor only (`next(p.iterancestors(W + "tbl"), None) is tbl`), preventing dropped paragraphs in nested tables.
  - `backend/app/llm/client.py`:
    - Implemented `_generate_demo_legal_briefing` for structured, plain-English legal executive briefings in offline/demo mode.
  - `frontend/components/GateBanner.tsx` & `frontend/app/page.tsx`:
    - Suppressed intake banner when document status is `READY`.
    - Reordered intake notice below `DocumentHeader` to preserve visual hierarchy.
    - Refined typography and replaced pulsing red badges with institutional legal styling.
  - `frontend/components/RedactedOnlyView.tsx`:
    - Added dual-mode view switcher ("Clean Redacted" vs "Side-by-Side Comparison") with color-coded placeholder chips and navigation actions.
  - `tests/test_reviewer_fixes.py`: Expanded from 20 to 42 verification tests (Punches 1–19).
  - `tests/test_detection_regressions.py` & `tests/detection_cases.py` (new): 30-case regression suite with gate parity checks.
  - `tests/fixtures/lor.txt` (new): Real-world recommendation letter fixture verifying Indian mobiles and non-Western name forms.
- **Verification:**
  - `tests/test_reviewer_fixes.py`: 42/42 tests passing.
  - `tests/test_detection_regressions.py`: 30/30 cases passing.
  - `tests/eval.py`: 105/105 recall (100.0%), 99.1% overall precision, 0 false negatives, fail-safe gate passed.
  - `frontend`: `tsc --noEmit --incremental false` passed with 0 errors.

---

## [2026-11-17] - Week 3: PDF hidden content, local OCR with a confidence gate, audit-record proposal (Engineer B)
- **Decision:** The PDF parser now surfaces everything in a PDF that is not body text, and scanned pages are read locally with Tesseract instead of being passed through unread. A scanned page that cannot be read, is read below the minimum confidence, falls beyond the OCR page limit, or meets a server without Tesseract now **blocks** the document. The backend stays on Render's native Python runtime (no Docker, decided 17 Nov), so in production scanned PDFs are blocked with advice to upload a text-based version; OCR runs wherever Tesseract is installed.
- **Reason:** Before this change a scanned letter came back with no text at all and the gate still said `READY_WITH_WARNINGS`, so a scan could reach the AI step with nothing on it screened. Dropdown options, link targets, attachments and bookmarks were never read, and an unapplied redaction mark was reported only as its note, not as text still sitting in the file.
- **Key Changes:**
  - `backend/app/parser/pdf_parser.py`: rewritten. New block types `ocr_text`, `scan_unread`, `form_options`, `hyperlink`, `redaction_mark`, `attachment`, `bookmark`, `metadata`, plus the existing `paragraph`, `form_field`, `annotation`. Annotations of every subtype with their author; FreeText and Stamp count as on the page, the rest as hidden. Unapplied `/Redact` marks report the text still underneath. All form field types (text, checkbox, dropdown) and every dropdown option. Embedded files listed; small text attachments read and screened, others named in a warning. Bookmarks, Info and XMP properties as blocks. Password-protected PDFs blocked with a plain reason. Engineer A's layout-mode text extraction kept.
  - `backend/app/parser/ocr.py` (new): pages rendered with pypdfium2 (no Poppler needed) and read with Tesseract one page at a time. Per-page confidence = word confidences weighted by word length. Settings by environment variable: `OCR_ENABLED` (true), `OCR_MAX_PAGES` (20), `OCR_DPI` (300), `OCR_WARN_CONFIDENCE` (0.80), `OCR_BLOCK_CONFIDENCE` (0.60), `OCR_PAGE_TIMEOUT` (60 s). Tesseract pinned to one thread (`OMP_THREAD_LIMIT=1`): measured 3x faster per page and steadier on a fractional CPU.
  - `backend/app/parser/intake.py`: any block carrying `locator["gate_block_reason"]` makes the document `BLOCKED`, with the reason(s) shown to the lawyer. Parsers can now stop a document without each one re-implementing the gate.
  - `requirements.txt` adds `pytesseract`, `pypdfium2`, `Pillow` (all pip-only). Tesseract itself is a separate program; `TESSERACT_CMD` points at it when it is not on `PATH`. Where it is missing, OCR is logged once as unavailable and every scanned page blocks the document with one plain sentence and advice: upload the Word or text-based PDF, or make the scan searchable on your own computer first.
  - No Docker: a pip-only engine was tried for the free tier and rejected. RapidOCR peaked at about 850 MB on one page (Render free allows 512 MB) and its confidence did not separate good scans from unreadable ones (95% on the scan Tesseract rightly rejects), so it could not drive the gate.
  - `DEVELOPER_GUIDE.md`: parser section rewritten (it still said intake "immediately issues READY"), local Tesseract install steps, and Render deployment notes explaining why scans block in production.
  - `docs/proposals/audit-event.md` (new): proposed `AuditEvent` record for deliverable 10: metadata only, hash-chained per matter, file names never stored, with three questions for Engineer A.
  - `tests/synthetic/pdf_depth/` (new): generator plus four PDFs: a text-layer witness statement seeding 13 off-page items, and clear, poor and unreadable scans. `tests/eval_ingestion.py` now also checks gate status, gate reasons and warnings, and three configuration cases (OCR page limit, OCR switched off, no Tesseract on the server), all of which must block.
- **Measurements (development machine, 17 Nov):**
  - Clean 300 dpi scan: OCR confidence 0.94 to 0.95, all seeded items read, about 0.5 to 0.8 s per page single-threaded.
  - Memory where Tesseract is available: API process with spaCy peaks at about 306 MB during a 2-page OCR job; Tesseract adds about 65 MB per page at 300 dpi; about 370 MB worst case. Recorded for when OCR moves to a host that can run it.
  - **Thresholds need a second look.** On degraded scans, pages at 79% and 63% confidence (both "warn but allow" under the agreed 0.80 / 0.60) produced misreads that let a client surname and parts of identifiers through the detector; a 67% page leaked nothing and a 45% page blocked correctly. Small sample, but it says the warn band is not safe by itself. Recommendation for the team: raise `OCR_BLOCK_CONFIDENCE` to about 0.75, or make every OCR page in the warn band an uncertain item the lawyer must confirm. Defaults left at the agreed values pending that decision.
  - Detector gap found while testing (Engineer A's lane): the reference `TF-2026-0417` is missed even on a perfect scan and in plain text.
- **Verification:** `tests/eval_ingestion.py` 56/56; `tests/eval.py` 105/105 recall, 96.3% PERSON precision; both re-run in a clean Python 3.12 environment with the versions a fresh install resolves (pypdf 7.1, spaCy 3.8.18); uploads checked end to end through the running API (clear scan screened, unreadable scan blocked, witness statement 26 entities).
- **Not done (needs other people):** V's real DOCX, XLSX and PDF test documents have not arrived; they go through `eval_ingestion.py` when they do.

---

## [2026-11-17] - Deployment: spaCy model pinned at build time (Engineer B)
- **Decision:** `en_core_web_sm` 3.8.0 is pinned in `backend/requirements.txt` as a direct wheel URL so Render installs it during the build.
- **Reason:** `spacy_loader.get_nlp()` falls back to `spacy.cli.download()` at runtime, which on the free tier means a network download on the first upload after every cold start, and a failed request if the instance cannot reach GitHub at that moment. The fallback stays as a safety net; it should no longer be hit.
- **Verification:** model loads at import; `tests/eval.py` 105/105 recall, 96.3% precision; `tests/eval_ingestion.py` 25/25.

---

## [2026-11-11] - Week 2 (part 2): XLSX hidden-content ingestion (Engineer B)
- **Decision:** The XLSX parser now loads each workbook twice (cached values and formulas) and surfaces everything in the file that is not on screen: hidden rows and columns, cell comments, formula text, hyperlinks, sheet headers and footers, dropdown (data-validation) lists, defined-name constants and all workbook properties. Hidden and very-hidden sheets were already covered.
- **Reason:** With `data_only=True` alone, any formula cell whose result was never calculated by Excel (script-generated files, some export tools) came back as `None` and vanished without a warning. Values in hidden rows and hidden columns were reported as visible. Comments, mailto links, headers/footers, dropdown options and defined names were never read, and properties were captured but never detected on.
- **Key Changes:**
  - `backend/app/parser/xlsx_parser.py`: rewritten. New block types `hidden_row`, `hidden_column`, `hidden_sheet_cell`, `comment`, `formula`, `hyperlink`, `header_footer`, `data_validation`, `defined_name`, `metadata`; `visibility` stays within `visible` / `hidden` / `metadata` so no frontend change. Each block text starts with a plain location prefix (`[Sheet, row 4, hidden row]`) in lower case so it does not read as a name to the detector. Formula blocks record the cached value when there is one and say "no cached value" when there is not; a warning tells the lawyer to open and save in Excel if results matter. Sheets over 5,000 rows are truncated with a warning rather than hanging the free-tier instance.
  - `tests/synthetic/xlsx_depth/`: a synthetic schedule of loss seeding 12 hidden-item types, its generator and `*.expected.json`.
  - `tests/eval_ingestion.py`: now 25/25 across DOCX and XLSX.
  - `tests/eval.py`: 92/92 recall; PERSON precision 72.4% → 76.7% (the lower-case location prefixes stop the capitalised-words rule firing on "Row").
  - Not in this PR: PDF annotations and OCR (week 3).

---

## [2026-11-07] - Week 2 (part 1): DOCX hidden-content ingestion (Engineer B)
- **Decision:** The DOCX parser now walks the WordprocessingML XML directly instead of relying on `python-docx` paragraph text, so every place a name can hide in a Word file reaches the detector.
- **Reason:** `paragraph.text` only reads runs that are direct children of the paragraph. Text inside a tracked insertion (`w:ins`) and deleted text (`w:delText`) were silently dropped, hidden-formatted runs (`w:vanish`) were merged into visible text with no flag, and comments, footnotes, headers, footers, text boxes and custom properties were never read at all. Document properties were captured as metadata but never turned into blocks, so author names never went through detection.
- **Key Changes:**
  - `backend/app/parser/docx_parser.py`: rewritten. New block types `tracked_insertion`, `tracked_deletion`, `hidden_text`, `comment`, `header_footer`, `footnote`, `endnote`, `textbox`, `metadata`. `visibility` stays within `visible` / `hidden` / `metadata` so the review screen and `restore.ts` need no change; the kind shows as the existing `[type]` badge. Tracked insertions are included in the visible paragraph (they are on the page) and also reported as their own flagged block with the author. Table rows keep the previous one-block-per-row shape; nested tables and tables inside headers are covered. All six header/footer variants per section. All core properties plus `docProps/custom.xml`. Comment authors recorded as metadata.
  - Warnings now name what was found ("1 deleted text block(s) still in the file, 1 review comment(s), …") and add a plain instruction when deleted or hidden text remains in the file.
  - `tests/synthetic/docx_depth/`: a synthetic attendance note seeding all 13 hidden-item types, its generator script, and `*.expected.json` ground truth.
  - `tests/eval_ingestion.py`: new harness; every seeded hidden item must surface in a block of the expected type; exit 1 on a miss so it can gate merges alongside `eval.py`. Result: 13/13.
  - `tests/eval.py` still passes (92/92 recall). PERSON precision moved 73.6% → 72.4% because property values are now detected on; this is the honest number.
  - Not in this PR: XLSX depth (next), PDF annotations and OCR (week 3).

---

## [2026-11-16] - Week 2/3: Identity Resolution, Reviewer Feedback & Guard Hardening (Engineer A - PR 5)
- **Decision:** Fully resolved all 13 issues and gaps raised in reviewer feedback across entity placeholders, alias resolution, outbound guard fail-safes, structured pattern protection, and pattern validators.
- **Reason:** Satisfies Phase 1 Week 2/3 core governance requirements: eliminates cross-category placeholder pollution, prevents over-aggressive entity conversion, secures the outbound guard fail-safe when active entities are omitted, stops false blocks on common English words, protects structured PII from being swallowed, and ensures strict adherence to Ground Rule 1 (zero hardcoded name lists).
- **Key Changes:**
  - `backend/app/detector/engine.py`:
    - **Typed Registry Key & Late Allocation:** Added `entity_type` to `EntityRegistry` key `(prefix, text)`. Allocated placeholders only after all candidate extraction, reclassification, identity clustering, and deduplication are complete. Completely prevents reclassified parenthetical-role person names from receiving an organisation placeholder (`[ORG 1]`).
    - **Dropped First-Name Reclassification:** Dropped first-name cross-referencing for organisations so commercial brands containing personal first names are never converted to people based on first name alone.
    - **Role Regex Restraint & Punctuation:** Restricted `ROLE_PREFIX_REGEX` delimiters to `:` and `-` (excluding bare commas). Added non-person role filters (`resources`, `team`, `department`, `not provided`). Set unconfirmed role-based matches to `tier: "uncertain"` (0.75).
    - **Initial-Based Disambiguation:** Extended surname resolution to resolve initials (e.g. `<Initial>. <Surname>` resolves to the matching full name cluster).
    - **Ambiguous Titled Mentions:** Marked ambiguous titled references (when multiple people share the same surname) as `tier: "uncertain"` (0.70) rather than creating an artificial confident third cluster.
    - **Organisation Stemming & Alias Resolution:** Added `extract_org_stem` to derive distinctive core stems from multi-word organisation names, added stem to `surface_forms`, and detected standalone stem mentions as uncertain aliases.
    - **Structured Span Protection:** In `_deduplicate_spans`, carved out absolute protection for structured patterns (`PATTERNS`). Structured values (e.g. labelled dates of birth) can never be swallowed, trimmed, or overridden by adjacent or enclosing uncertain spans.
    - **User-Authored Metadata Scanning:** Scanned user-authored metadata fields (`author`, `creator`, `last_modified_by`, `title`, `subject`) for PII entities while ignoring software generator metadata (`Producer`, `Application`).
    - **Honest Docstring:** Updated module docstrings to truthfully describe lexical determiners, legal syntax, and boilerplate filters.
  - `backend/app/guard/checker.py`:
    - **Defense-in-Depth Structured Scan:** Updated `check_outbound` to scan both document text and prompt for raw structured PII directly, ensuring the gate blocks unmasked PII even if `active_entities: []`.
    - **Case-Sensitive Word Boundary Matching:** Made name surface form matching case-sensitive so ordinary lowercase dictionary words are never falsely blocked.
    - **Organisation Stem Harmonization:** Updated corporate stem extraction to strip suffixes like `logistics`, `partners`, `services`, `solicitors`, and `systems`.
  - `backend/app/main.py`:
    - **Unconditional Outbound Guard:** Removed `if active_entities:` guard bypass in `/api/llm/summarize`; `GuardEngine.check_outbound` is now unconditionally enforced on every dispatch.
  - `backend/app/detector/patterns.py`:
    - **UK Phone Generalization:** Extended `PHONE` regex to match `+44 (0) ...` telephone formats.
    - **Contextual Sort Code Validation:** Restricted `SORT_CODE` regex to hyphenated pairs (`\d{2}-\d{2}-\d{2}`) or explicit sort code context, preventing random dates like `12 03 26` from triggering false positive sort codes.
  - `tests/test_reviewer_fixes.py`:
    - Implemented a 20-test automated verification suite covering all reviewer feedback items.
- **Verification:**
  - `tests/eval.py`: **100.0% Recall** across all 13 types, **98.3% PERSON Precision**, **100.0% ORGANISATION Precision**, **99.1% Overall Precision**, 0 misses, fail-safe gate passed.
  - `tests/test_reviewer_fixes.py`: **20 / 20 tests passing**.
  - `npm --prefix frontend run build`: **0 TypeScript / Turbopack build errors**.

---

## [2026-11-15] - Week 2: Statistical NER via spaCy & Deletion of Brittle Rules (Engineer A - PR 4)
- **Decision:** Replaced `seq_pattern` (capitalized sequences), `party_verb_pattern`, and arbitrary block-order heuristics in `engine.py` with statistical NER via a singleton spaCy `en_core_web_sm` model. Added `canonical_id`, `surface_forms`, and `tier` (`confident` / `uncertain` / `manual`) to `DetectedEntity`. Supported compact international phone numbers (`+\d{8,14}`). Restricted corporate regex to horizontal whitespace. Updated `SideBySideReview.tsx` uncertain review gate to be driven by `tier`. Updated `IntakeScreen.tsx` privacy claim.
- **Reason:** Fulfills Week 2 milestone: statistical NER eliminates test-suite tuning and removes the 14 false-positive backlog items (table row labels in `.xlsx` and capitalized titles in `.docx`) while maintaining 100% recall and staying within Render Free Tier memory limits (~120 MB RAM used of 512 MB). Also resolves real-world CV intake issues: compact unspaced phone numbers (`+91...`) and multi-line corporate bridging.
- **Key Changes:**
  - `backend/app/detector/spacy_loader.py`: Singleton `get_nlp()` loader initializing `en_core_web_sm` once with lemmatizer disabled and auto-download fallback.
  - `backend/app/detector/patterns.py`: Generalized `PHONE` regex to match compact international phone numbers (`+\d{8,14}`); restricted `COMPANY_REGEX` to horizontal whitespace (`[ \t]+`) to prevent multiline false merges.
  - `backend/app/detector/engine.py`: Refactored `DetectionEngine` to use spaCy for `PERSON` and `ORGANISATION` while preserving regex validators for structured UK PII. Deleted `seq_pattern`, `party_verb_pattern`, and arbitrary header heuristics. Added algorithmic alias and canonical resolution.
  - `backend/app/models.py`: Added `canonical_id: Optional[str]`, `surface_forms: List[str]`, and `tier: str` to `DetectedEntity`.
  - `frontend/lib/types.ts`: Synchronized TypeScript `DetectedEntity` interface with `canonical_id`, `surface_forms`, and `tier`.
  - `frontend/components/SideBySideReview.tsx`: Updated `isUncertain` gate calculation to check `ent.tier === 'uncertain'` rather than a hardcoded 0.94 cutoff.
  - `frontend/components/IntakeScreen.tsx`: Replaced legacy "Local & Ephemeral" statement with accurate server-side processing notice.
  - `PROJECT_CONTEXT_AND_RULES.md`: Established persistent ground rules and architecture reference.
- **Verification:** Evaluated against 7 synthetic test documents with 105 seeded entities:
  - **Overall Recall:** **100.0%** (105 / 105)
  - **Overall Precision:** **100.0%** (105 / 105)
  - **PERSON Precision:** **100.0%** (0 false positives, meeting $\ge 90.0\%$ target)
  - **ORGANISATION Precision:** **100.0%** (meeting $\ge 85.0\%$ target)
  - **Outbound Fail-Safe Gate:** Passed
  - **Next.js Production Build:** Passed with 0 TypeScript errors.

---

## [2026-11-13] - Week 2: Dependency Preparation & Pattern Generalization (Engineer A - PR 3)
- **Decision:** Added `spacy>=3.8.0` dependency to `backend/requirements.txt`, removed hardcoded test-specific words from patterns, generalized matter reference format for initials, added hyphenated surname recognition, and supported ampersands in law firm names.
- **Reason:** Sets up the foundation for Week 2 statistical NER and prevents test-suite overfitting while expanding coverage for genuine UK legal documents.
- **Key Changes:**
  - `backend/requirements.txt`: Added `spacy>=3.8.0`.
  - `backend/app/detector/patterns.py`: Generalized `MATTER_REF` regex; updated `PERSON_TITLES_REGEX` and `ROLE_BASED_PERSON_REGEX` to support hyphenated names; updated `COMPANY_REGEX` to support ampersands in corporate entities.
  - `backend/app/detector/engine.py`: Updated party verb matching for hyphenated surnames; restricted noun-sequence matching to common names.
- **Verification:** Evaluated against 7 synthetic test documents with 105 seeded entities.

---

## [2026-11-13] - Week 1: Shared Models Schema - Inbound Warnings & Active Entities (Engineer A - PR 2)
- **Decision:** Updated shared schema in `backend/app/models.py` (`models.py` change) to make `active_entities: List[DetectedEntity]` an explicit field on `SummarizeRequest` and return `inbound_warnings: List[str]` as a dedicated structured field on `SummarizeResponse`.
- **Reason:** Inbound governance notices (flags for real identifiers or new tokens introduced by the model) were previously string-concatenated into the raw Markdown summary. Moving this to a structured schema separates governance telemetry from model output and enables clean UI alert rendering.
- **Key Changes:**
  - `backend/app/models.py`: Added `active_entities: List[DetectedEntity]` to `SummarizeRequest`; added `inbound_warnings: List[str]` to `SummarizeResponse`.
  - `backend/app/main.py`: Updated `/api/llm/summarize` to return `inbound_warnings` as a typed list rather than injecting warning text into `summary`.
  - `frontend/lib/types.ts`: Added `inbound_warnings?: string[]` to `AIChatMessage`.
  - `frontend/app/page.tsx`: Updated `handleExecutePrompt` to return `{ summary, inbound_warnings }`.
  - `frontend/components/AILegalStudio.tsx`: Rendered inbound warnings in a dedicated alert banner beside/above the output text; updated protection claim text to reflect server-side parsing and browser-side restoration.
  - `frontend/components/AICopilotDrawer.tsx`: Updated response handler to support structured summary payload.
- **Verification:** `npx tsc --noEmit` passed with 0 errors.

---

## [2026-11-13] - Week 1: Evaluation Harness Honesty & Unseen Benchmark (Engineer A - PR 1)
- **Decision:** Added unseen test documents from the review and upgraded `tests/eval.py` to measure Precision alongside Recall and print a complete false-positive backlog with sentence context.
- **Reason:** Satisfies Phase 1 Week 1 mandate: "Make the harness honest. Record the real baseline. Print the false-positive backlog."
- **Key Changes:**
  - `tests/synthetic/test_06_adebayo_attendance_note.txt` & `.json`: Attendance note exercising hyphenated surnames, law firms with ampersands, child/client distinction, and un-prefixed surname aliases.
  - `tests/synthetic/test_07_no_personal_data_clause.txt` & `.json`: Zero-PII commercial contract boilerplate (governing law, jurisdiction, severability) to evaluate false positive rates.
  - `tests/eval.py`: Added `FalsePositiveRecord` accumulator; added precision targets (`PERSON: >= 90%`, `ORGANISATION: >= 85%`); prints detailed false-positive backlog table with document name and sentence context; gates build failure on precision drop.
- **Verification:** Baseline recorded on 7 synthetic test documents (105 seeded entities). Baseline surfaced false-positive backlog items to be resolved via statistical NER in Week 2.

---

## [2026-11-05] - Week 1 Hygiene: Fail-Safe Gate Enforcement, CORS, Error Handling & Model Defaults (Engineer B)
- **Decision:** Closed the week-1 hygiene items from the Phase 1 plan: the fail-safe gate is now enforced end to end, the API only answers the frontend origin, no exception text or provider error body reaches the browser, and the three provider defaults point at models that still exist.
- **Reason:** `GateBanner` was imported but never rendered, so intake warnings and blocks were invisible and the AI view was reachable from the sidebar regardless of document state. CORS was `*` with credentials. Intake and provider errors echoed internals (including, in OpenAI's case, the API key). All three default model IDs were retired or scheduled for shutdown.
- **Key Changes:**
  - `frontend/app/page.tsx`: single `gatePassed` rule (not `BLOCKED`, warnings acknowledged, zero unresolved uncertain items). All view changes go through `selectView`, which refuses the AI view until the gate passes; `handleExecutePrompt` refuses too, so the Copilot drawer cannot bypass it. `GateBanner` is now rendered above `DocumentHeader`.
  - `frontend/components/GateBanner.tsx`: `READY_WITH_WARNINGS` shows an "I have reviewed these notices" acknowledgement; `BLOCKED` can never proceed.
  - `frontend/components/Sidebar.tsx`, `DocumentHeader.tsx`: `aiLocked` prop disables the AI buttons with a tooltip until the gate passes.
  - `frontend/components/SideBySideReview.tsx`: reports unresolved uncertain count upward via `onUnresolvedUncertainChange`.
  - `frontend/components/AILegalStudio.tsx`, `AICopilotDrawer.tsx`: `ENABLE_PHASE2_EXTENDED_TASKS` now read from `NEXT_PUBLIC_ENABLE_PHASE2_TASKS` (default off).
  - `backend/app/main.py`: CORS origins from `ALLOWED_ORIGINS` env var plus localhost; `allow_credentials=False`; methods limited to GET/POST/OPTIONS. Intake failures logged server-side, generic message returned.
  - `backend/app/parser/intake.py`: parse exceptions logged; `gate_reason` no longer quotes the exception.
  - `backend/app/llm/client.py`: `_provider_error` logs the provider body with the API key redacted and returns a plain message by status (bad key, unknown model, rate limit, unreachable). Gemini key moved from the URL query string to the `x-goog-api-key` header. Defaults `claude-sonnet-5-5`, `gpt-6-luna`, `gemini-3.8-flash` (sources in code comment), overridable via `DEFAULT_MODEL_OPENAI|ANTHROPIC|GEMINI`. System prompt updated from `XXX_1` jargon to typed placeholders.
  - **Deployment note:** set `ALLOWED_ORIGINS=https://aigov-frontend.onrender.com` on the Render backend before deploying, or the live frontend will be refused.
  - Verification: `next build` clean; `tests/eval.py` 92/92 recall, fail-safe gate OK; CORS preflight accepts the configured origin and rejects others; bogus-key and corrupt-file paths return generic messages with the key redacted in logs.

---

## [2026-11-04] - Deliverables 5, 6, 8 & 9: Server-Side Fail-Safe, Output Review & Review Gating
- **Decision:** Integrated server-side fail-safe outbound check, inbound output scanning, task lock to Summarise, output review side-by-side mode, and review screen deduplication with uncertain items gating.
- **Reason:** Satisfies Phase 1 exit criteria: outbound check must catch deliberately unmasked aliases; prompt must be screened; single task focus; side-by-side raw/restored review with restore count; and review screen must deduplicate repeated entities and gate on unresolved items.
- **Key Changes:**
  - `backend/app/guard/checker.py`: Algorithmic alias and surface form generation (surnames, honorific + surname, initial + surname, corporate suffixes, compact formats) with word-boundary regex matching (`\b...\b`). Zero hardcoding.
  - `backend/app/main.py`: Server-side outbound guard and prompt screening directly inside `/api/llm/summarize`. Any unmasked alias in text or prompt aborts dispatch before LLM inference. Inbound scan verification on response. Models schema kept frozen.
  - `frontend/components/AILegalStudio.tsx` & `AICopilotDrawer.tsx`: Feature-flagged off 5 extra workflows (`ENABLE_PHASE2_EXTENDED_TASKS = false`), locking Phase 1 to Executive Legal Summary. Added outbound gate status badge beside custom prompt input.
  - `frontend/components/AILegalStudio.tsx`: Implemented Deliverable 9 Output Review with toggleable/split views (Restored View, Protected AI Output, Side-by-Side), live placeholder restoration counter, and unrestored token alert badges.
  - `frontend/components/SideBySideReview.tsx`: Deduplicated entity list by unique value with mention counter (e.g. `[ORG 1] (3×)`). Added Uncertain Items Gate with mandatory Confirm/Dismiss resolution. Gated the "Open in AI Assistant" button until all uncertain items are resolved. Updated preview header to `PROTECTED PREVIEW (TYPED PLACEHOLDERS)`.
  - `tests/eval.py`: Added automated harness test for deliberately unmasked aliases (`run_fail_safe_harness_test`), verifying that leaving an unmasked alias in document text or prompt triggers a block. Added build failure exit code.
  - Verification: `tests/eval.py` passed with 100% recall (92/92, 0 misses) and `[OK] Outbound Fail-Safe Gate`. TypeScript check passed with 0 errors.

---

## [2026-11-02] - Deliverables 2 & 4: Typed Placeholders & Pattern De-hardcoding
- **Decision:** Replaced random jargon tokens (`XXX_1`, `XYZ_2`) with semantic typed placeholders (`[PERSON 1]`, `[ORG 2]`, `[ACCOUNT 1]`).
- **Reason:** In legal analysis, the AI must understand semantic roles (employer vs employee, bank vs claim amount) while keeping client data 100% masked.
- **Key Changes:**
  - Implemented `EntityRegistry` in `engine.py` with universal dynamic type fallback (zero crashes on unknown/custom types) and alias unification (linking titled and bare-surname mentions to the same full-name placeholder).
  - Cleaned `patterns.py`: completely removed test-specific surnames from `COMMON_FIRST_NAMES` and fixed role regex prefix case-sensitivity.
  - Implemented `restoreProtectedText()` and typed placeholder generation in `frontend/lib/restore.ts`.
  - Updated all UI components, database tables, and exports to typed placeholders.
  - Verification: 100% target recall (92/92 detected, 0 misses, 73.6% precision).

---

## [2026-11-01] - Project Legal Branding & File Cleanup
- **Decision:** Removed hardcoded proprietary names (`LexGateway`, `Notion AI Studio`) in favor of generic working title **Project Legal**.
- **Reason:** Permanent product branding is not yet finalized; avoids customer confusion and lock-in.
- **Key Changes:**
  - Renamed frontend components: `NotionSidebar.tsx` → `Sidebar.tsx`, `NotionTopBar.tsx` → `TopBar.tsx`, `NotionPageHeader.tsx` → `DocumentHeader.tsx`.
  - Updated UI labels, export headers, documentation, and `localStorage` keys to `Project Legal`.

---

## [2026-11-01] - Deliverable 0: Evaluation Harness & Synthetic Benchmark
- **Decision:** Built an automated, multi-format objective evaluation test suite before shipping further detector modifications.
- **Reason:** Adheres to Phase 1 governance (*"Nothing ships without a test-set number"*); prevents regression without hardcoding detector logic.
- **Key Changes:**
  - Created `tests/eval.py` to ingest test files and compute Precision, Recall, and F1 per category.
  - Added multi-format synthetic corpus (`.txt`, `.docx`, `.xlsx`, `.pdf`) covering 11 UK/international PII categories in `tests/synthetic/`.
  - **Baseline Result:** 100% recall (92/92 target entities detected, 0 misses).

---

## [2026-11-01] - Customer Testing Feedback Fixes (Lawyer User Testing)

### 1. Dynamic Document Summarization
- **Decision:** Replaced static offline litigation template in `backend/app/llm/client.py` with dynamic text/entity extraction.
- **Reason:** Lawyers testing contracts, deeds, or court orders were confused by canned dispute summaries about unrelated parties.

### 2. Enhanced Name & Alias Resolution
- **Decision:** Expanded entity detection in `patterns.py` and `engine.py` to support single-surname honorifics, signatory prefixes, capitalized headings, and full-name alias chaining.
- **Reason:** Testing missed solo titled surnames, roles ("Sworn by"), title headings, and failed to link subsequent first-name mentions to full names.

### 3. PDF Intake & Scanned Form Handling
- **Decision:** Upgraded `pdf_parser.py` to use layout mode and extract AcroForm interactive form fields; flagged image-only scans as `READY_WITH_WARNINGS`.
- **Reason:** Official forms and court orders had empty text in standard extractors; hard errors on scanned docs blocked user workflows.

### 4. Direct Save & Inline Matter Notes
- **Decision:** Added 1-click **Save Document** download in top bar and an **Add Note to Matter** modal directly in `SideBySideReview.tsx`.
- **Reason:** Improved legal review workflow by enabling lawyers to download protected text and log notes without leaving the review screen.

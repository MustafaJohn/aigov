# LegalTech AI Governance Gateway (MVP)

A safe-AI legal gateway enabling solicitors and law firms to use AI tools on client material with confidence that confidential client information is protected.

> **Core Principle — Privacy by Design:** Privacy is built into the architecture of the platform, not bolted on as an optional feature. Client documents are parsed, scanned for UK GDPR personal and confidential data, masked behind placeholders, and gated by an unconditional outbound/inbound check before any AI call—while original client details are restored strictly in the user's browser and audit logs store metadata only.

---

## Architecture Overview

- **Frontend (`frontend/`):** Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS v4, Lucide Icons).
  - Pure client-side entity resolution & key restoration (original client details stay in the browser).
  - Side-by-side review interface (Original IR vs Protected Preview), formatted in-place preview, and dedicated Final Redacted Document stage.
  - Fail-safe Gate indicators (Ready / Ready with Warnings / Blocked).
  - Outbound leakage guard and metadata-only audit receipt.
- **Backend (`backend/`):** Python 3.12 (FastAPI, uvicorn, pydantic, python-docx, openpyxl, pypdf, PyMuPDF, ReportLab, spaCy, GLiNER ONNX, Tesseract OCR).
  - Uniform Internal Representation (IR) parsing for `.docx`, `.xlsx`, `.pdf`, `.txt`, including hidden content and local Tesseract OCR.
  - UK GDPR Art. 4(1)/9/10 detection combining structured validators, regex patterns, and startup-loaded **GLiNER** (`onnx-community/gliner_medium-v2.1` FP32 ONNX by default via `DETECTOR_MODE=gliner`; legacy spaCy mode available via `DETECTOR_MODE=rules`).
  - Formatting-preserving in-place redaction export & preview (`.docx`, `.pdf`, `.xlsx`, `.txt`).
  - Config-driven, fail-closed AI dispatch (`demo`, `standard`, and `private` tiers via `LLM_BACKENDS_CONFIG` / `backend/backends.json`) with metadata-only audit logging.
- **Deployment:** Google Cloud Run (`europe-west2`) — backend via Docker (`backend/Dockerfile`, `2 vCPU / 4 GiB`, `tesseract-ocr`, pre-cached GLiNER ONNX with `HF_HUB_OFFLINE=1`), frontend via Buildpacks (Node `22.x`, `1 vCPU / 512 MiB`, `NEXT_PUBLIC_API_URL`).

---

## Quick Start

From the repo root (macOS / Linux):

```bash
make setup     # once: backend venv + deps + spaCy model, frontend npm install, backend/.env
make dev-api   # backend at http://localhost:8000 (Swagger docs at /docs)
make dev-web   # frontend at http://localhost:3000 (in a second terminal)
make test      # backend tests + detection/ingestion evals
```

On Windows without `make`: create `backend\venv`, install CPU-only PyTorch and `pip install -r backend\requirements-dev.txt`,
then `uvicorn app.main:app --reload --port 8000` from `backend\` and `npm run dev` from `frontend\`.

See [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) for the full architecture and Cloud Run deployment guide.
Working with Claude Code: project rules and commands live in `CLAUDE.md`; start each piece of work
in a fresh session with `/start-task` and close it with `/finish-task`.

---

## 4-Step User Journey

1. **Intake & Parse:** Upload a `.docx`, `.xlsx`, or `.pdf` file (or click **"Load Synthetic Case"** for an instant 1-click test).
2. **Review & Gate:** Inspect the side-by-side view, toggle between **Restorable** placeholders (`[PERSON 1]`) and **Permanent** redaction (`████`), and inspect/override individual entity protections.
3. **Outbound Guard & Dispatch:** Pre-flight gate automatically verifies zero raw client names or personal data leak into the payload or custom instructions. Select an enabled AI tier (`demo`, `standard`, or `private`).
4. **Restored Summary & Audit Record:** Real client details are restored inside the browser session using the local key map. Review the tamper-evident cryptographic receipt with zero client data retention.

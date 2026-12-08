# LegalTech AI Governance Gateway (MVP)

A safe-AI legal gateway enabling solicitors and law firms to use AI tools on client material with confidence that confidential client information is protected.

> **Core Principle — Privacy by Design:** Privacy is built into the architecture of the platform, not bolted on as an optional feature. Client documents are parsed, scanned for UK GDPR personal and confidential data, masked behind placeholders, and gated by an unconditional outbound/inbound check before any AI call—while original client details are restored strictly in the user's browser and audit logs store metadata only.

---

## Architecture Overview

- **Frontend (`frontend/`):** Next.js (App Router, TypeScript, Tailwind CSS, Lucide Icons).
  - Pure client-side entity resolution & key restoration (original client details stay in the browser).
  - Side-by-side review interface (Original IR vs Protected Preview) and dedicated Final Redacted Document stage.
  - Fail-safe Gate indicators (Ready / Ready with Warnings / Blocked).
  - Outbound leakage guard and metadata-only audit receipt.
- **Backend (`backend/`):** Python (FastAPI, uvicorn, pydantic, python-docx, openpyxl, pypdf, spaCy).
  - Uniform Internal Representation (IR) parsing for `.docx`, `.xlsx`, `.pdf`, `.txt`, including hidden content and local OCR.
  - UK GDPR Art. 4(1)/9/10 detection combining structured validators, regex patterns, and statistical NER.
  - Config-driven, fail-closed AI dispatch (`demo`, `standard`, and `private` dedicated GPU tiers) with metadata-only audit logging.

---

## Quick Start

### 1. Start the Python Backend

```bash
cd backend
# Virtual environment is already created in backend/venv
.\venv\Scripts\activate
uvicorn app.main:app --reload --port 8000
```
Backend runs at `http://localhost:8000`. Swagger API docs are at `http://localhost:8000/docs`.

### 2. Start the TypeScript Frontend

```bash
cd frontend
npm run dev
```
Frontend runs at `http://localhost:3000`.

---

## 4-Step User Journey

1. **Intake & Parse:** Upload a `.docx`, `.xlsx`, or `.pdf` file (or click **"Load Synthetic Case"** for an instant 1-click test).
2. **Review & Gate:** Inspect the side-by-side view, toggle between **Restorable** placeholders (`[PERSON 1]`) and **Permanent** redaction (`████`), and inspect/override individual entity protections.
3. **Outbound Guard & Dispatch:** Pre-flight gate automatically verifies zero raw client names or personal data leak into the payload or custom instructions. Select an enabled AI tier (`demo`, `standard`, or `private`).
4. **Restored Summary & Audit Record:** Real client details are restored inside the browser session using the local key map. Review the tamper-evident cryptographic receipt with zero client data retention.

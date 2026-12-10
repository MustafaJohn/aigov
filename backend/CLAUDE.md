# Backend (FastAPI)

- Python virtualenv lives in `backend/venv` (`make setup` creates it). Use `backend/venv/bin/python`.
- Run the API from `backend/`: `venv/bin/uvicorn app.main:app --reload --port 8000`.
- Config comes from `backend/.env` (copy `.env.example`; never commit the real one) and the backends
  file `backends.example.json` (or `LLM_BACKENDS_CONFIG` in production).
- Flow of a request: `parser/intake.py` → IR → `detector/engine.py` → masked text →
  `guard/checker.py` (blocks unless `ENABLE_OUTBOUND_GUARD=false`) → `llm/llm_dispatch.py` →
  inbound check on the reply (warnings only) → response.
- `llm_dispatch.py` validates backends at startup and refuses unsafe configs; keep new backends
  config-driven, not hard-coded.
- Tests import the app by adding `backend/` to `sys.path`, so modules are imported as `app.…`.
- Tesseract (OCR) is optional; where it is missing, scanned pages are blocked with a reason, not
  silently skipped.

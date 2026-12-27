# Backend (FastAPI)

- Python virtualenv lives in `backend/venv` (`make setup` creates it). Use `backend/venv/bin/python`.
- Run the API from `backend/`: `venv/bin/uvicorn app.main:app --reload --port 8000`.
- Config comes from `backend/.env` (copy `.env.example`; never commit the real one) and the backends
  file `backends.json` / `backends.example.json` (`LLM_BACKENDS_CONFIG` in production).
- Flow of a request: `parser/intake.py` → IR → `detector/engine.py` → masked text →
  `guard/checker.py` (blocks unless `ENABLE_OUTBOUND_GUARD=false`) → `llm/llm_dispatch.py` →
  inbound check on the reply (warnings only) → response.
- Detection defaults to `DETECTOR_MODE=gliner` (`onnx-community/gliner_medium-v2.1` FP32 ONNX), loaded
  once in FastAPI `lifespan` (`app/main.py`) and registered via `set_gliner_model()`. Set
  `DETECTOR_MODE=rules` for legacy spaCy `en_core_web_sm` NER.
- Export & preview (`POST /api/documents/export`, `POST /api/documents/preview`) use `source_store.py`
  and `exporter.py` to redact PDF/DOCX/XLSX files in place when original bytes are still in memory.
- Production deploys to **GCP Cloud Run (`europe-west2`)** via `backend/Dockerfile` (`2 vCPU / 4 GiB`,
  `HF_HUB_OFFLINE=1`, `LLM_BACKENDS_CONFIG=/app/backends.json`, `tesseract-ocr` installed).
- `llm_dispatch.py` validates backends at startup and refuses unsafe configs; keep new backends
  config-driven, not hard-coded.
- Tests import the app by adding `backend/` to `sys.path`, so modules are imported as `app.…`.
- Tesseract (OCR) is included in the Docker image; on local machines without Tesseract, scanned pages
  are blocked with a reason, not silently skipped.

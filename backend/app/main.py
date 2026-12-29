import os
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from dotenv import load_dotenv

load_dotenv()
from fastapi import FastAPI, UploadFile, File, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, List

from app.models import (
    DocumentIR,
    DetectionResult,
    DetectedEntity,
    OutboundCheckRequest,
    OutboundCheckResponse,
    SummarizeRequest,
    SummarizeResponse,
    AIOptionsResponse,
    AuditRecord,
    ExportDocumentRequest,
)
from app.exporter import export_processed_document, preview_processed_document
from app.parser.intake import intake_file
from app.detector.engine import DetectionEngine
from app.detector.gliner_ner import MODEL_NAME, ONNX_FILE, set_gliner_model
from app.guard.checker import GuardEngine
from app.source_store import store_source_document
from app.llm.client import execute_llm_summary
from app.llm.llm_dispatch import get_dispatcher  # DispatchError unused while private LLM NER is disabled
from app.llm.audit import record_audit_event

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("aigov.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    detector_mode = os.getenv("DETECTOR_MODE", "gliner").strip().lower()
    if detector_mode != "rules":
        from gliner import GLiNER

        model_name = os.getenv("GLINER_MODEL", "").strip() or MODEL_NAME
        use_onnx = model_name.startswith("onnx-community/")
        logger.info("Loading GLiNER model '%s' at startup (onnx=%s)...", model_name, use_onnx)
        if use_onnx:
            model = GLiNER.from_pretrained(model_name, load_onnx_model=True, onnx_model_file=ONNX_FILE)
        else:
            model = GLiNER.from_pretrained(model_name)
        app.state.ner = model
        set_gliner_model(model, model_name=model_name, use_onnx=use_onnx)
        logger.info("GLiNER model '%s' loaded at startup.", model_name)
    else:
        logger.info("DETECTOR_MODE=rules: skipping GLiNER startup load.")
    yield


app = FastAPI(
    title="LegalTech AI Governance MVP Backend",
    version="0.1.0",
    description="Secure, fail-safe intake, PII detection, outbound guard, and BYOK LLM proxy.",
    lifespan=lifespan,
)

# CORS: only the frontend origin(s) may call this API. Set ALLOWED_ORIGINS as a
# comma-separated list, e.g. "https://aigov-frontend.onrender.com". Defaults to localhost:3000 for dev.
# allow_credentials is off: the API uses no cookies, and "*" with credentials is invalid anyway.
_raw_origins = os.getenv("ALLOWED_ORIGINS", "").strip() or "http://localhost:3000"
ALLOWED_ORIGINS = [o.strip() for o in _raw_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

detection_engine = DetectionEngine()
dispatcher = get_dispatcher()

class IntakeResponse(BaseModel):
    ir: DocumentIR
    detection: DetectionResult

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "service": "LegalTech AI Governance Gateway",
        "version": "0.1.0"
    }

@app.post("/api/documents/upload", response_model=IntakeResponse)
def upload_document(
    file: UploadFile = File(...)
):
    try:
        content = file.file.read()
        filename = file.filename or "unknown.txt"
        
        # 1. Parse into standard IR & Gate report
        doc_ir = intake_file(filename, content)
        store_source_document(doc_ir.doc_id, filename, doc_ir.source.format, content)

        # 2. If blocked at intake, return immediately with empty entities
        if doc_ir.report.status == "BLOCKED":
            return IntakeResponse(
                ir=doc_ir,
                detection=DetectionResult(doc_id=doc_ir.doc_id, entities=[], total_entities=0)
            )

        # 3. Detect sensitive items ("gliner" local NER by default, or "rules" legacy regex + spaCy).
        detector_mode = os.getenv("DETECTOR_MODE", "gliner").strip().lower()
        if detector_mode == "rules":
            detection_res = detection_engine.detect(doc_ir)
        # --- Private LLM NER disabled (replaced by DETECTOR_MODE=gliner) ---
        # elif detector_mode == "hybrid":
        #     backend_name = os.getenv("PRIVATE_DETECTION_BACKEND", "private-gcp-ollama").strip() or "private-gcp-ollama"
        #     try:
        #         private_backend = dispatcher.for_tier("private", backend_name=backend_name)
        #     except DispatchError:
        #         private_backend = None
        #     detection_res = await detection_engine.detect_hybrid(doc_ir, private_backend)
        else:
            detection_res = detection_engine.detect_gliner(doc_ir)

        return IntakeResponse(
            ir=doc_ir,
            detection=detection_res
        )
    except Exception:
        # Full traceback stays in server logs; the client gets a generic message. The exception text
        # can contain file contents or library internals and must not reach the browser.
        logger.exception("Document intake failed for %s", file.filename)
        raise HTTPException(status_code=500, detail="The document could not be processed. Try another file or format.")

@app.post("/api/documents/export")
def export_document(request: ExportDocumentRequest):
    try:
        payload, media_type, out_filename = export_processed_document(request)
        return Response(
            content=payload,
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{out_filename}"'},
        )
    except Exception:
        logger.exception("Document export failed for %s (%s)", request.filename, request.format)
        raise HTTPException(status_code=500, detail="Could not generate the exported document.")


@app.post("/api/documents/preview")
def preview_document(request: ExportDocumentRequest):
    try:
        payload, media_type = preview_processed_document(request)
        return Response(content=payload, media_type=media_type)
    except Exception:
        logger.exception("Document preview failed for %s", request.filename)
        raise HTTPException(status_code=500, detail="Could not generate the formatted preview.")

@app.post("/api/guard/outbound-check", response_model=OutboundCheckResponse)
def outbound_check(request: OutboundCheckRequest):
    return GuardEngine.check_outbound(request)

@app.get("/api/llm/options", response_model=AIOptionsResponse)
def llm_options():
    return dispatcher.options()


@app.post("/api/llm/summarize", response_model=SummarizeResponse)
async def summarize(request: SummarizeRequest):
    active_entities: List[DetectedEntity] = request.active_entities
    entities_by_type: Dict[str, int] = {}
    for ent in active_entities:
        entities_by_type[ent.type] = entities_by_type.get(ent.type, 0) + 1

    outbound_res = GuardEngine.check_outbound(OutboundCheckRequest(
        doc_id="server_check",
        protected_text=request.protected_text,
        active_entities=active_entities or [],
        user_prompt=request.instructions or ""
    ))
    leak_count = len(outbound_res.leaked_items) + len(outbound_res.prompt_leaks)

    def _write_audit(outcome: str, dispatch_res=None, inbound_count: int = 0) -> None:
        record_audit_event(AuditRecord(
            timestamp=datetime.now(timezone.utc).isoformat(),
            tier=request.tier,
            backend_name=dispatch_res.backend_name if dispatch_res else None,
            model=dispatch_res.model if dispatch_res else None,
            region=dispatch_res.region if dispatch_res else None,
            prompt_tokens=dispatch_res.prompt_tokens if dispatch_res else None,
            completion_tokens=dispatch_res.completion_tokens if dispatch_res else None,
            total_tokens=dispatch_res.total_tokens if dispatch_res else None,
            entities_by_type=entities_by_type,
            outbound_leak_count=leak_count,
            inbound_warning_count=inbound_count,
            outcome=outcome,
        ))

    def blocked(message: str) -> SummarizeResponse:
        _write_audit("dispatch_blocked")
        return SummarizeResponse(
            success=False,
            summary="",
            tier=request.tier,
            model="",
            outbound_leak_count=leak_count,
            error=message,
        )

    # Fail closed: the guard blocks unless an operator explicitly sets ENABLE_OUTBOUND_GUARD=false.
    enable_outbound_guard = os.getenv("ENABLE_OUTBOUND_GUARD", "true").strip().lower() != "false"
    if enable_outbound_guard:
        if not outbound_res.passed:
            found = outbound_res.leaked_items + [f"{p} (in your instruction)" for p in outbound_res.prompt_leaks]
            return blocked(f"{outbound_res.explanation} Still visible: {'; '.join(found[:4])}"
                           + (f" and {len(found) - 4} more." if len(found) > 4 else "."))
        if outbound_res.review_items and not request.acknowledged_review_items:
            return blocked(f"{outbound_res.explanation} Please confirm these are fine to send: {'; '.join(outbound_res.review_items[:4])}"
                           + (f" and {len(outbound_res.review_items) - 4} more." if len(outbound_res.review_items) > 4 else "."))

    allow_selection = os.getenv("ALLOW_CLIENT_TIER_SELECTION", "true").strip().lower() == "true"
    if not allow_selection and request.tier != "demo":
        return blocked("Client AI tier selection is disabled by administrator policy.")

    # Dispatch to configured tier backend
    response, dispatch_res = await execute_llm_summary(request)

    if not response.success:
        _write_audit("dispatch_error")
        return response

    if response.summary:
        response.inbound_warnings = GuardEngine.check_inbound(response.summary, active_entities or [])
    _write_audit("success", dispatch_res, len(response.inbound_warnings))
    return response

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)

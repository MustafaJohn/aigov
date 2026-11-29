"""
Metadata-only audit record writer for AI dispatch events.
Never stores document text, prompts, filenames, entity values, or API keys.
"""
import logging
import os
from pathlib import Path

from app.models import AuditRecord

logger = logging.getLogger("aigov.audit")


def record_audit_event(record: AuditRecord) -> None:
    payload = record.model_dump_json()
    logger.info("AUDIT %s", payload)
    log_path = os.getenv("AUDIT_LOG_PATH", "").strip()
    if log_path:
        path = Path(log_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as fh:
            fh.write(payload + "\n")

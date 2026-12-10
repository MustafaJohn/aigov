"""Tests for multi-format processed document export (.docx, .pdf, .txt)."""
import io
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from docx import Document
from pypdf import PdfReader

from app.exporter import export_processed_document
from app.models import ExportDocumentRequest


def _sample_request(fmt: str, redaction_mode: str = "restorable", include_annotations: bool = True) -> ExportDocumentRequest:
    return ExportDocumentRequest(
        filename="Witness_Statement.docx",
        format=fmt,
        redaction_mode=redaction_mode,
        include_hidden=False,
        include_annotations=include_annotations,
        blocks=[
            {"id": "b1", "type": "heading", "text": "Witness Statement", "visibility": "visible", "order": 0},
            {
                "id": "b2",
                "type": "paragraph",
                "text": "I, Alice Vance, confirm that Acme Holdings Ltd agreed to pay £50,000.",
                "visibility": "visible",
                "order": 1,
            },
            {
                "id": "b3",
                "type": "paragraph",
                "text": "Internal hidden metadata note",
                "visibility": "hidden",
                "order": 2,
            },
        ],
        entities=[
            {
                "id": "e1",
                "block_id": "b2",
                "start": 3,
                "end": 14,
                "text": "Alice Vance",
                "type": "PERSON",
                "placeholder": "[PERSON 1]",
                "is_active": True,
            },
            {
                "id": "e2",
                "block_id": "b2",
                "start": 29,
                "end": 46,
                "text": "Acme Holdings Ltd",
                "type": "ORGANISATION",
                "placeholder": "[ORG 1]",
                "is_active": True,
            },
        ],
        notes=[
            {
                "title": "Liability Observation",
                "content": "Verify [ORG 1] indemnity cap before settlement.",
                "category": "Risk",
                "created_at": "2026-12-10",
            }
        ],
    )


def test_export_txt_preserves_redactions_and_annotations():
    payload, media_type, out_name = export_processed_document(_sample_request("txt", "restorable", True))
    assert media_type.startswith("text/plain")
    assert out_name == "redacted-Witness_Statement.txt"
    body = payload.decode("utf-8")
    assert "[PERSON 1]" in body
    assert "[ORG 1]" in body
    assert "Alice Vance" not in body
    assert "Acme Holdings Ltd" not in body
    assert "Internal hidden metadata note" not in body
    assert "Liability Observation" in body
    assert "Verify [ORG 1] indemnity cap before settlement." in body


def test_export_docx_preserves_redactions_and_annotations():
    payload, media_type, out_name = export_processed_document(_sample_request("docx", "permanent", True))
    assert "wordprocessingml.document" in media_type
    assert out_name == "redacted-Witness_Statement.docx"
    doc = Document(io.BytesIO(payload))
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "████" in full_text
    assert "Alice Vance" not in full_text
    assert "Acme Holdings Ltd" not in full_text
    assert "Liability Observation" in full_text


def test_export_pdf_preserves_redactions_and_annotations():
    payload, media_type, out_name = export_processed_document(_sample_request("pdf", "restorable", True))
    assert media_type == "application/pdf"
    assert out_name == "redacted-Witness_Statement.pdf"
    reader = PdfReader(io.BytesIO(payload))
    pdf_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "[PERSON 1]" in pdf_text
    assert "[ORG 1]" in pdf_text
    assert "Alice Vance" not in pdf_text
    assert "Liability Observation" in pdf_text


if __name__ == "__main__":
    test_export_txt_preserves_redactions_and_annotations()
    test_export_docx_preserves_redactions_and_annotations()
    test_export_pdf_preserves_redactions_and_annotations()
    print("All document export tests passed (3/3)")

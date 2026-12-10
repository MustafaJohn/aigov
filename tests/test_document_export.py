"""Tests for multi-format processed document export (.docx, .pdf, .txt)."""
import io
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from docx import Document
import pymupdf as fitz
import openpyxl
from pypdf import PdfReader

from app.exporter import export_processed_document, preview_processed_document
from app.models import ExportDocumentRequest
from app.source_store import store_source_document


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


def test_export_pdf_inplace_preserves_layout_and_removes_text():
    src = fitz.open()
    page = src.new_page()
    page.insert_text((72, 72), "CONFIDENTIAL LETTERHEAD", fontsize=14, fontname="helv")
    page.insert_text((72, 110), "Dear Alice Vance, please pay Acme Holdings Ltd.", fontsize=11, fontname="helv")
    pdf_bytes = src.tobytes()

    store_source_document("doc_pdf_1", "letter.pdf", "pdf", pdf_bytes)
    req = ExportDocumentRequest(
        doc_id="doc_pdf_1",
        filename="letter.pdf",
        format="pdf",
        redaction_mode="restorable",
        include_annotations=False,
        entities=[
            {"id": "e1", "block_id": "b1", "start": 5, "end": 16, "text": "Alice Vance", "type": "PERSON", "placeholder": "[PERSON 1]", "is_active": True},
            {"id": "e2", "block_id": "b1", "start": 29, "end": 46, "text": "Acme Holdings Ltd", "type": "ORGANISATION", "placeholder": "[ORG 1]", "is_active": True},
        ],
    )
    payload, media_type, _ = export_processed_document(req)
    assert media_type == "application/pdf"
    out = fitz.open(stream=payload, filetype="pdf")
    assert len(out) == 1
    extracted = out[0].get_text()
    assert "CONFIDENTIAL LETTERHEAD" in extracted
    assert "Alice Vance" not in extracted
    assert "Acme Holdings Ltd" not in extracted
    assert "[PERSON 1]" in extracted
    assert "[ORG 1]" in extracted


def test_export_docx_inplace_preserves_formatting_and_tables():
    doc = Document()
    p = doc.add_paragraph()
    r1 = p.add_run("Client: ")
    r1.bold = True
    r2 = p.add_run("Alice Vance")
    r2.italic = True
    tbl = doc.add_table(rows=1, cols=2)
    tbl.cell(0, 0).text = "Counterparty"
    tbl.cell(0, 1).text = "Acme Holdings Ltd"
    buf = io.BytesIO()
    doc.save(buf)

    store_source_document("doc_docx_1", "contract.docx", "docx", buf.getvalue())
    req = ExportDocumentRequest(
        doc_id="doc_docx_1",
        filename="contract.docx",
        format="docx",
        redaction_mode="restorable",
        include_annotations=False,
        entities=[
            {"id": "e1", "block_id": "b1", "start": 8, "end": 19, "text": "Alice Vance", "type": "PERSON", "placeholder": "[PERSON 1]", "is_active": True},
            {"id": "e2", "block_id": "b2", "start": 0, "end": 17, "text": "Acme Holdings Ltd", "type": "ORGANISATION", "placeholder": "[ORG 1]", "is_active": True},
        ],
    )
    payload, _, _ = export_processed_document(req)
    out = Document(io.BytesIO(payload))
    assert out.paragraphs[0].runs[0].bold is True
    assert out.paragraphs[0].runs[1].italic is True
    assert out.paragraphs[0].runs[1].text == "[PERSON 1]"
    assert out.tables[0].cell(0, 1).text == "[ORG 1]"


def test_preview_docx_and_xlsx_html():
    from app.models import ExportDocumentRequest as _Req  # already imported

    payload_docx, mt_docx = preview_processed_document(
        _Req(
            doc_id="doc_docx_1",
            filename="contract.docx",
            format="pdf",
            redaction_mode="restorable",
            entities=[
                {"id": "e1", "block_id": "b1", "start": 8, "end": 19, "text": "Alice Vance", "type": "PERSON", "placeholder": "[PERSON 1]", "is_active": True},
                {"id": "e2", "block_id": "b2", "start": 0, "end": 17, "text": "Acme Holdings Ltd", "type": "ORGANISATION", "placeholder": "[ORG 1]", "is_active": True},
            ],
        )
    )
    assert mt_docx.startswith("text/html")
    html_docx = payload_docx.decode("utf-8")
    assert "<table>" in html_docx and "<strong>Client: </strong>" in html_docx
    assert "[PERSON 1]" in html_docx and "[ORG 1]" in html_docx
    assert "Alice Vance" not in html_docx

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Schedule"
    ws.append(["Claimant", "Alice Vance"])
    xbuf = io.BytesIO()
    wb.save(xbuf)
    store_source_document("doc_xlsx_1", "loss.xlsx", "xlsx", xbuf.getvalue())

    payload_xlsx, mt_xlsx = preview_processed_document(
        _Req(
            doc_id="doc_xlsx_1",
            filename="loss.xlsx",
            format="pdf",
            redaction_mode="restorable",
            entities=[
                {"id": "e1", "block_id": "b1", "start": 0, "end": 11, "text": "Alice Vance", "type": "PERSON", "placeholder": "[PERSON 1]", "is_active": True},
            ],
        )
    )
    assert mt_xlsx.startswith("text/html")
    html_xlsx = payload_xlsx.decode("utf-8")
    assert "Schedule" in html_xlsx and "[PERSON 1]" in html_xlsx and "Alice Vance" not in html_xlsx


if __name__ == "__main__":
    test_export_txt_preserves_redactions_and_annotations()
    test_export_docx_preserves_redactions_and_annotations()
    test_export_pdf_preserves_redactions_and_annotations()
    test_export_pdf_inplace_preserves_layout_and_removes_text()
    test_export_docx_inplace_preserves_formatting_and_tables()
    test_preview_docx_and_xlsx_html()
    print("All document export & preview tests passed (6/6)")

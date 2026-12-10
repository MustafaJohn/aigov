"""
Multi-format exporter (.docx, .pdf, .txt) for processed legal documents.
Preserves both redactions (restorable placeholders or permanent redaction bars)
and annotations (redaction summary counts and saved lawyer case notes).
"""
from __future__ import annotations

import io
import os
import re
from collections import Counter
from typing import List, Tuple
from xml.sax.saxutils import escape

from docx import Document
from docx.enum.text import WD_COLOR_INDEX
from docx.shared import Inches, Pt, RGBColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from app.models import Block, DetectedEntity, ExportDocumentRequest


def sanitize_export_filename(raw_name: str, ext: str) -> str:
    """Strip directory components, existing extension, and unsafe characters."""
    base = os.path.basename(raw_name or "document")
    stem = os.path.splitext(base)[0]
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-") or "document"
    return f"redacted-{safe}.{ext}"


def _eligible_blocks(blocks: List[Block], include_hidden: bool) -> List[Block]:
    out: List[Block] = []
    for b in blocks:
        if b.visibility == "visible":
            out.append(b)
        elif include_hidden and b.visibility in ("hidden", "metadata"):
            out.append(b)
    return out


def _block_segments(
    block: Block,
    entities: List[DetectedEntity],
    redaction_mode: str,
) -> List[Tuple[str, str]]:
    """
    Split a block's text into ordered ('text', str) and ('redacted', str) segments
    using non-overlapping active entity spans.
    """
    active = sorted(
        (e for e in entities if e.block_id == block.id and e.is_active and 0 <= e.start < e.end <= len(block.text)),
        key=lambda e: (e.start, -(e.end - e.start)),
    )

    segments: List[Tuple[str, str]] = []
    cursor = 0
    for ent in active:
        if ent.start < cursor:
            continue
        if ent.start > cursor:
            segments.append(("text", block.text[cursor:ent.start]))
        if redaction_mode == "permanent":
            replacement = "████"
        else:
            replacement = ent.placeholder or "[PROTECTED]"
        segments.append(("redacted", replacement))
        cursor = ent.end

    if cursor < len(block.text):
        segments.append(("text", block.text[cursor:]))

    if not segments:
        segments.append(("text", block.text))
    return segments


def _redaction_counts(entities: List[DetectedEntity]) -> Counter:
    return Counter(e.type for e in entities if e.is_active)


def _export_txt(req: ExportDocumentRequest) -> bytes:
    blocks = _eligible_blocks(req.blocks, req.include_hidden)
    counts = _redaction_counts(req.entities)
    mode_label = "Permanent Redaction" if req.redaction_mode == "permanent" else "Restorable Placeholders ([TYPE N])"

    lines: List[str] = [
        f"PROCESSED LEGAL DOCUMENT: {req.filename}",
        f"Protection Mode: {mode_label}",
        f"Active Redactions: {sum(counts.values())}",
        "=" * 72,
        "",
    ]

    for b in blocks:
        segs = _block_segments(b, req.entities, req.redaction_mode)
        rendered = "".join(text for _, text in segs)
        if b.type == "heading":
            lines.append(rendered.upper())
            lines.append("-" * min(len(rendered), 60))
        else:
            lines.append(rendered)
        lines.append("")

    if req.include_annotations:
        lines.append("=" * 72)
        lines.append("ANNOTATIONS & REDACTION SUMMARY")
        lines.append("-" * 72)
        if counts:
            summary_items = ", ".join(f"{k}: {v}" for k, v in sorted(counts.items()))
            lines.append(f"Redacted Entities by Type: {summary_items}")
        else:
            lines.append("Redacted Entities by Type: None")
        lines.append("")
        if req.notes:
            lines.append(f"Case Notes & Annotations ({len(req.notes)}):")
            lines.append("")
            for idx, note in enumerate(req.notes, start=1):
                cat = note.category or "General"
                dt = f" | {note.created_at}" if note.created_at else ""
                lines.append(f"[{idx}] {note.title} ({cat}{dt})")
                lines.append(note.content)
                lines.append("")

    return "\n".join(lines).encode("utf-8")


def _export_docx(req: ExportDocumentRequest) -> bytes:
    doc = Document()
    for section in doc.sections:
        section.top_margin = Inches(0.8)
        section.bottom_margin = Inches(0.8)
        section.left_margin = Inches(0.9)
        section.right_margin = Inches(0.9)

    blocks = _eligible_blocks(req.blocks, req.include_hidden)
    counts = _redaction_counts(req.entities)
    mode_label = "Permanent Redaction" if req.redaction_mode == "permanent" else "Restorable Placeholders ([TYPE N])"

    title_p = doc.add_heading(f"Processed Document: {req.filename}", level=1)
    title_p.runs[0].font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    meta_p = doc.add_paragraph()
    meta_run = meta_p.add_run(
        f"Protection Mode: {mode_label}  |  Active Redactions: {sum(counts.values())}"
    )
    meta_run.font.size = Pt(9.5)
    meta_run.font.color.rgb = RGBColor(0x47, 0x55, 0x69)

    doc.add_paragraph("_" * 65)

    for b in blocks:
        segs = _block_segments(b, req.entities, req.redaction_mode)
        if b.type == "heading":
            p = doc.add_heading("", level=2)
        else:
            p = doc.add_paragraph()
            p.paragraph_format.space_after = Pt(6)

        for kind, text in segs:
            run = p.add_run(text)
            if kind == "redacted":
                run.bold = True
                if req.redaction_mode == "permanent":
                    run.font.highlight_color = WD_COLOR_INDEX.BLACK
                    run.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
                else:
                    run.font.highlight_color = WD_COLOR_INDEX.YELLOW
                    run.font.color.rgb = RGBColor(0x92, 0x40, 0x0E)
            elif b.type != "heading":
                run.font.size = Pt(10.5)
                run.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    if req.include_annotations:
        doc.add_page_break()
        ann_heading = doc.add_heading("Annotations & Redaction Summary", level=1)
        ann_heading.runs[0].font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

        summary_p = doc.add_paragraph()
        if counts:
            summary_items = ", ".join(f"{k}: {v}" for k, v in sorted(counts.items()))
            summary_p.add_run(f"Redacted Entities by Type: {summary_items}").font.size = Pt(10)
        else:
            summary_p.add_run("Redacted Entities by Type: None").font.size = Pt(10)

        if req.notes:
            doc.add_heading(f"Case Notes & Lawyer Annotations ({len(req.notes)})", level=2)
            for idx, note in enumerate(req.notes, start=1):
                cat = note.category or "General"
                dt = f" · {note.created_at}" if note.created_at else ""
                np = doc.add_paragraph()
                nr = np.add_run(f"{idx}. {note.title} [{cat}{dt}]")
                nr.bold = True
                nr.font.size = Pt(10.5)
                nr.font.color.rgb = RGBColor(0x31, 0x2E, 0x81)

                bp = doc.add_paragraph(note.content)
                bp.paragraph_format.left_indent = Inches(0.2)
                bp.paragraph_format.space_after = Pt(8)
                for r in bp.runs:
                    r.font.size = Pt(10)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _pdf_markup_text(segments: List[Tuple[str, str]], redaction_mode: str) -> str:
    parts: List[str] = []
    for kind, text in segments:
        safe = escape(text).replace("\n", "<br/>")
        if kind == "redacted":
            if redaction_mode == "permanent":
                parts.append('<font backColor="#0F172A" color="#FFFFFF"><b> [REDACTED] </b></font>')
            else:
                parts.append(f'<font backColor="#FEF3C7" color="#92400E"><b>{safe}</b></font>')
        else:
            parts.append(safe)
    return "".join(parts)


def _export_pdf(req: ExportDocumentRequest) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=f"Processed Document - {req.filename}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "LegalTitle",
        parent=styles["Heading1"],
        fontSize=14,
        leading=18,
        spaceAfter=4,
    )
    meta_style = ParagraphStyle(
        "LegalMeta",
        parent=styles["Normal"],
        fontSize=9,
        leading=12,
        textColor="#475569",
        spaceAfter=12,
    )
    heading_style = ParagraphStyle(
        "LegalSubHeading",
        parent=styles["Heading2"],
        fontSize=11.5,
        leading=15,
        spaceBefore=8,
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        "LegalBody",
        parent=styles["Normal"],
        fontSize=10,
        leading=14,
        spaceAfter=6,
    )
    note_title_style = ParagraphStyle(
        "NoteTitle",
        parent=styles["Normal"],
        fontSize=10,
        leading=13,
        textColor="#312E81",
        spaceBefore=6,
        spaceAfter=2,
    )

    blocks = _eligible_blocks(req.blocks, req.include_hidden)
    counts = _redaction_counts(req.entities)
    mode_label = "Permanent Redaction" if req.redaction_mode == "permanent" else "Restorable Placeholders ([TYPE N])"

    story = [
        Paragraph(escape(f"Processed Document: {req.filename}"), title_style),
        Paragraph(
            escape(f"Protection Mode: {mode_label} | Active Redactions: {sum(counts.values())}"),
            meta_style,
        ),
    ]

    for b in blocks:
        segs = _block_segments(b, req.entities, req.redaction_mode)
        markup = _pdf_markup_text(segs, req.redaction_mode)
        style = heading_style if b.type == "heading" else body_style
        story.append(Paragraph(markup or "&nbsp;", style))

    if req.include_annotations:
        story.append(Spacer(1, 10))
        story.append(Paragraph("Annotations &amp; Redaction Summary", heading_style))
        if counts:
            summary_items = ", ".join(f"{k}: {v}" for k, v in sorted(counts.items()))
            story.append(Paragraph(escape(f"Redacted Entities by Type: {summary_items}"), body_style))
        else:
            story.append(Paragraph("Redacted Entities by Type: None", body_style))

        if req.notes:
            story.append(Paragraph(escape(f"Case Notes & Lawyer Annotations ({len(req.notes)})"), heading_style))
            for idx, note in enumerate(req.notes, start=1):
                cat = note.category or "General"
                dt = f" | {note.created_at}" if note.created_at else ""
                story.append(
                    Paragraph(f"<b>{escape(f'{idx}. {note.title} [{cat}{dt}]')}</b>", note_title_style)
                )
                safe_content = escape(note.content).replace("\n", "<br/>")
                story.append(Paragraph(safe_content, body_style))

    doc.build(story)
    return buf.getvalue()


def export_processed_document(req: ExportDocumentRequest) -> Tuple[bytes, str, str]:
    """
    Generate exported bytes, MIME type, and safe download filename for .docx, .pdf, or .txt.
    """
    out_filename = sanitize_export_filename(req.filename, req.format)
    if req.format == "docx":
        return (
            _export_docx(req),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            out_filename,
        )
    if req.format == "pdf":
        return (_export_pdf(req), "application/pdf", out_filename)
    return (_export_txt(req), "text/plain; charset=utf-8", out_filename)

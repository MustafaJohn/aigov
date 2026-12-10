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
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.shared import Inches, Pt, RGBColor
from docx.table import Table
from docx.text.paragraph import Paragraph as DocxParagraph
import pymupdf as fitz  # PyMuPDF
import openpyxl
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from app.models import Block, DetectedEntity, ExportDocumentRequest
from app.source_store import get_source_document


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


def _active_replacements(entities: List[DetectedEntity], redaction_mode: str) -> List[Tuple[str, str]]:
    """Return unique (original_text, replacement) pairs sorted longest-first."""
    seen = set()
    pairs: List[Tuple[str, str]] = []
    for ent in sorted(entities, key=lambda e: len(e.text or ""), reverse=True):
        if not ent.is_active or not ent.text:
            continue
        if ent.text in seen:
            continue
        seen.add(ent.text)
        repl = ent.placeholder if redaction_mode == "restorable" else "\u2588" * max(4, min(len(ent.text), 12))
        pairs.append((ent.text, repl))
    return pairs


def _replace_in_paragraph_runs(paragraph, target: str, replacement: str) -> None:
    """Replace all occurrences of `target` across `paragraph.runs` while preserving run formatting."""
    runs = paragraph.runs
    if not runs:
        return
    full_text = "".join(r.text for r in runs)
    if target not in full_text:
        return
    matches = list(re.finditer(re.escape(target), full_text))
    for m in reversed(matches):
        s_idx, e_idx = m.start(), m.end()
        pos = 0
        start_run = end_run = -1
        s_off = e_off = 0
        for i, r in enumerate(runs):
            r_len = len(r.text)
            if start_run == -1 and pos + r_len > s_idx:
                start_run = i
                s_off = s_idx - pos
            if pos + r_len >= e_idx:
                end_run = i
                e_off = e_idx - pos
                break
            pos += r_len
        if start_run == -1 or end_run == -1:
            continue
        if start_run == end_run:
            t = runs[start_run].text
            runs[start_run].text = t[:s_off] + replacement + t[e_off:]
        else:
            runs[start_run].text = runs[start_run].text[:s_off] + replacement
            for k in range(start_run + 1, end_run):
                runs[k].text = ""
            runs[end_run].text = runs[end_run].text[e_off:]


def _iter_table_paragraphs(table):
    for row in table.rows:
        for cell in row.cells:
            for p in cell.paragraphs:
                yield p
            for nested in cell.tables:
                yield from _iter_table_paragraphs(nested)


def _export_docx_inplace(req: ExportDocumentRequest, original_bytes: bytes) -> bytes:
    """Redact the original .docx in place, preserving styles, tables, headers, footers, and layout."""
    doc = Document(io.BytesIO(original_bytes))
    pairs = _active_replacements(req.entities, req.redaction_mode)

    all_paragraphs = list(doc.paragraphs)
    for tbl in doc.tables:
        all_paragraphs.extend(_iter_table_paragraphs(tbl))
    for sec in doc.sections:
        for container in (sec.header, sec.footer, sec.first_page_header, sec.first_page_footer):
            if container is not None:
                all_paragraphs.extend(container.paragraphs)
                for tbl in container.tables:
                    all_paragraphs.extend(_iter_table_paragraphs(tbl))

    for p in all_paragraphs:
        for target, repl in pairs:
            _replace_in_paragraph_runs(p, target, repl)

    if not req.include_hidden:
        props = doc.core_properties
        props.author = ""
        props.last_modified_by = ""
        props.title = ""
        props.subject = ""
        props.comments = ""
        props.keywords = ""

    if req.include_annotations and req.notes:
        doc.add_page_break()
        doc.add_heading(f"Case Notes & Lawyer Annotations ({len(req.notes)})", level=2)
        for idx, note in enumerate(req.notes, start=1):
            cat = note.category or "General"
            dt = f" | {note.created_at}" if note.created_at else ""
            p_title = doc.add_paragraph()
            r_title = p_title.add_run(f"{idx}. {note.title} [{cat}{dt}]")
            r_title.bold = True
            doc.add_paragraph(note.content)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _export_pdf_inplace(req: ExportDocumentRequest, original_bytes: bytes) -> bytes:
    """Redact the original PDF pages in place via PyMuPDF, preserving exact layout and removing text."""
    doc = fitz.open(stream=original_bytes, filetype="pdf")
    pairs = _active_replacements(req.entities, req.redaction_mode)

    for page in doc:
        redacted_rects: List[fitz.Rect] = []
        for target, repl in pairs:
            for rect in page.search_for(target):
                if any(r.contains(rect) for r in redacted_rects):
                    continue
                redacted_rects.append(rect)
                if req.redaction_mode == "permanent":
                    page.add_redact_annot(rect, fill=(0, 0, 0))
                else:
                    fontsize = max(6.0, min(10.5, rect.height * 0.72))
                    page.add_redact_annot(
                        rect,
                        text=repl,
                        fill=(0.94, 0.96, 0.95),
                        text_color=(0.04, 0.32, 0.27),
                        fontsize=fontsize,
                    )
        page.apply_redactions()

    if not req.include_hidden:
        doc.set_metadata({})

    if req.include_annotations and req.notes:
        notes_page = doc.new_page()
        lines = [f"Case Notes & Lawyer Annotations ({len(req.notes)})", ""]
        for idx, note in enumerate(req.notes, start=1):
            cat = note.category or "General"
            dt = f" | {note.created_at}" if note.created_at else ""
            lines.append(f"{idx}. {note.title} [{cat}{dt}]")
            lines.append(note.content)
            lines.append("")
        margin = 50
        rect = fitz.Rect(margin, margin, notes_page.rect.width - margin, notes_page.rect.height - margin)
        notes_page.insert_textbox(rect, "\n".join(lines), fontsize=10, fontname="helv")

    return doc.tobytes(garbage=4, deflate=True)


def export_processed_document(req: ExportDocumentRequest) -> Tuple[bytes, str, str]:
    """
    Generate exported bytes, MIME type, and safe download filename for .docx, .pdf, or .txt.
    When the original uploaded PDF or DOCX is available for `req.doc_id` and matches the
    requested format, redactions are applied in place to preserve original formatting.
    """
    out_filename = sanitize_export_filename(req.filename, req.format)
    src = get_source_document(req.doc_id)
    if req.format == "docx":
        payload = _export_docx_inplace(req, src.content) if (src and src.format == "docx") else _export_docx(req)
        return (
            payload,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            out_filename,
        )
    if req.format == "pdf":
        payload = _export_pdf_inplace(req, src.content) if (src and src.format == "pdf") else _export_pdf(req)
        return (payload, "application/pdf", out_filename)
    return (_export_txt(req), "text/plain; charset=utf-8", out_filename)


_TOKEN_HTML_RE = re.compile(r"(\[[A-Z][A-Z0-9 ]{1,24} \d+\])")


def _highlight_tokens_html(escaped_html: str) -> str:
    return _TOKEN_HTML_RE.sub(r'<span class="tok">\1</span>', escaped_html)


def _wrap_preview_html(body_html: str, page_css: str = "") -> bytes:
    default_css = (
        "body{font-family:'Segoe UI',system-ui,-apple-system,sans-serif;color:#18212f;background:#f4f5f7;"
        "margin:0;padding:18px;line-height:1.4;font-size:11pt;}"
        ".page{background:#fff;margin:0 auto;box-shadow:0 1px 3px rgba(0,0,0,.08);box-sizing:border-box;}"
        "h1,h2,h3,h4{color:inherit;margin:.6em 0 .3em;line-height:1.25;}"
        "p{margin:0 0 .4em;min-height:1em;}"
        "table{border-collapse:collapse;width:100%;margin:.6em 0;}"
        "th,td{border:1px solid #d0d7de;padding:5px 8px;text-align:left;vertical-align:top;}"
        "th{background:#f4f5f7;font-weight:600;}"
        ".sheet-title{font-size:13px;font-weight:600;color:#556070;margin:1.2em 0 .4em;text-transform:uppercase;letter-spacing:.03em;}"
        ".tok{background:#e3f2ee;color:#0a5246;border:1px solid #a7d7cb;border-radius:3px;"
        "padding:0 3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em;font-weight:600;}"
    )
    doc_html = (
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<style>{default_css}{page_css}</style></head><body>"
        f"<div class='page'>{body_html}</div></body></html>"
    )
    return doc_html.encode("utf-8")


def _docx_para_html(p: DocxParagraph, default_font: str = "", default_size_pt: float = 0.0) -> str:
    style_name = (p.style.name or "").lower() if p.style else ""
    tag = "p"
    if style_name.startswith("heading 1") or style_name == "title":
        tag = "h1"
    elif style_name.startswith("heading 2") or style_name == "subtitle":
        tag = "h2"
    elif style_name.startswith("heading"):
        tag = "h3"

    p_styles: List[str] = []
    align_map = {
        WD_ALIGN_PARAGRAPH.CENTER: "center",
        WD_ALIGN_PARAGRAPH.RIGHT: "right",
        WD_ALIGN_PARAGRAPH.JUSTIFY: "justify",
    }
    align = align_map.get(p.alignment)
    if align:
        p_styles.append(f"text-align:{align}")
    pf = p.paragraph_format
    if pf.space_before is not None:
        p_styles.append(f"margin-top:{pf.space_before.pt:.1f}pt")
    if pf.space_after is not None:
        p_styles.append(f"margin-bottom:{pf.space_after.pt:.1f}pt")
    if pf.left_indent is not None and pf.left_indent.pt:
        p_styles.append(f"margin-left:{pf.left_indent.pt:.1f}pt")
    if pf.first_line_indent is not None and pf.first_line_indent.pt:
        p_styles.append(f"text-indent:{pf.first_line_indent.pt:.1f}pt")
    style_attr = f' style="{";".join(p_styles)}"' if p_styles else ""

    parts: List[str] = []
    for run in p.runs:
        if not run.text:
            continue
        r_styles: List[str] = []
        fname = run.font.name or default_font
        if fname:
            safe_font = escape(fname).replace("'", "")
            r_styles.append(f"font-family:'{safe_font}',serif,sans-serif")
        fsize = run.font.size.pt if run.font.size else default_size_pt
        if fsize:
            r_styles.append(f"font-size:{fsize:.1f}pt")
        if run.font.color and run.font.color.rgb:
            r_styles.append(f"color:#{run.font.color.rgb}")

        txt = _highlight_tokens_html(escape(run.text).replace("\n", "<br/>"))
        if run.bold:
            txt = f"<strong>{txt}</strong>"
        if run.italic:
            txt = f"<em>{txt}</em>"
        if run.underline:
            txt = f"<u>{txt}</u>"
        if run.font.strike:
            txt = f"<s>{txt}</s>"
        if r_styles:
            txt = f'<span style="{";".join(r_styles)}">{txt}</span>'
        parts.append(txt)
    inner = "".join(parts) or "&nbsp;"
    return f"<{tag}{style_attr}>{inner}</{tag}>"


def _docx_table_html(tbl: Table, default_font: str = "", default_size_pt: float = 0.0) -> str:
    rows_html: List[str] = []
    for r_idx, row in enumerate(tbl.rows):
        cells_html: List[str] = []
        cell_tag = "th" if r_idx == 0 else "td"
        for cell in row.cells:
            cell_parts = [_docx_para_html(p, default_font, default_size_pt) for p in cell.paragraphs]
            cells_html.append(f"<{cell_tag}>{''.join(cell_parts)}</{cell_tag}>")
        rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
    return f"<table>{''.join(rows_html)}</table>"


def _preview_docx_html(req: ExportDocumentRequest, original_bytes: bytes) -> bytes:
    redacted_bytes = _export_docx_inplace(req, original_bytes)
    doc = Document(io.BytesIO(redacted_bytes))

    normal_font = ""
    normal_size = 0.0
    if "Normal" in doc.styles:
        nf = doc.styles["Normal"].font
        if nf.name:
            normal_font = nf.name
        if nf.size:
            normal_size = nf.size.pt

    page_css_parts: List[str] = []
    if doc.sections:
        sec = doc.sections[0]
        w_in = sec.page_width.inches if sec.page_width else 8.27
        mt = sec.top_margin.inches if sec.top_margin else 0.75
        mr = sec.right_margin.inches if sec.right_margin else 0.75
        mb = sec.bottom_margin.inches if sec.bottom_margin else 0.75
        ml = sec.left_margin.inches if sec.left_margin else 0.75
        page_css_parts.append(f".page{{max-width:{w_in:.2f}in;padding:{mt:.2f}in {mr:.2f}in {mb:.2f}in {ml:.2f}in;}}")
    else:
        page_css_parts.append(".page{max-width:8.27in;padding:0.75in;}")
    if normal_font:
        safe_nf = escape(normal_font).replace("'", "")
        page_css_parts.append(f"body{{font-family:'{safe_nf}',serif,sans-serif;}}")
    if normal_size:
        page_css_parts.append(f"body{{font-size:{normal_size:.1f}pt;}}")

    parts: List[str] = []
    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            parts.append(_docx_para_html(DocxParagraph(child, doc), normal_font, normal_size))
        elif isinstance(child, CT_Tbl):
            parts.append(_docx_table_html(Table(child, doc), normal_font, normal_size))
    return _wrap_preview_html("".join(parts), "".join(page_css_parts))


def _preview_xlsx_html(req: ExportDocumentRequest, original_bytes: bytes) -> bytes:
    wb = openpyxl.load_workbook(io.BytesIO(original_bytes), data_only=True)
    pairs = _active_replacements(req.entities, req.redaction_mode)
    parts: List[str] = []
    for ws in wb.worksheets:
        if ws.sheet_state != "visible" and not req.include_hidden:
            continue
        parts.append(f'<div class="sheet-title">{escape(ws.title)}</div><table>')
        for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
            if not any(v is not None and str(v).strip() for v in row):
                continue
            cell_tag = "th" if r_idx == 0 else "td"
            cells: List[str] = []
            for val in row:
                s = "" if val is None else str(val)
                for target, repl in pairs:
                    if target in s:
                        s = s.replace(target, repl)
                cells.append(f"<{cell_tag}>{_highlight_tokens_html(escape(s))}</{cell_tag}>")
            parts.append(f"<tr>{''.join(cells)}</tr>")
        parts.append("</table>")
    return _wrap_preview_html("".join(parts))


def preview_processed_document(req: ExportDocumentRequest) -> Tuple[bytes, str]:
    """
    Build an in-browser formatted preview: native redacted PDF for PDFs,
    or formatting-preserving HTML for DOCX, XLSX, and plain-text fallbacks.
    """
    src = get_source_document(req.doc_id)
    if src and src.format == "pdf":
        return (_export_pdf_inplace(req, src.content), "application/pdf")
    if src and src.format == "docx":
        return (_preview_docx_html(req, src.content), "text/html; charset=utf-8")
    if src and src.format == "xlsx":
        return (_preview_xlsx_html(req, src.content), "text/html; charset=utf-8")

    parts: List[str] = []
    for b in _eligible_blocks(req.blocks, req.include_hidden):
        segs = _block_segments(b, req.entities, req.redaction_mode)
        line = "".join(
            f'<span class="tok">{escape(seg)}</span>' if is_redacted else escape(seg)
            for seg, is_redacted in segs
        )
        tag = "h2" if b.type == "heading" else "p"
        parts.append(f"<{tag}>{line or '&nbsp;'}</{tag}>")
    return (_wrap_preview_html("".join(parts)), "text/html; charset=utf-8")

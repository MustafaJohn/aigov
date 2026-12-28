"""
Regression suite for detection + outbound gate. Run:  pytest tests/test_detection_regressions.py -q

Three invariants are checked for every case:
  1. must_mask:      every occurrence of the string is inside a detected span
  2. must_not_mask:  no detected span touches the string
  3. gate parity:    masking every detected span and running the outbound guard PASSES.
                     If this fails, the lawyer sees "Security gate blocked dispatch" on a
                     document the tool itself redacted (lawyer test, IHS email).
"""
import os, re, sys
try:
    import pytest
except ImportError:
    class _MockPytest:
        class mark:
            @staticmethod
            def parametrize(*args, **kwargs):
                def decorator(fn):
                    return fn
                return decorator
    pytest = _MockPytest()

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
sys.path.insert(0, os.path.dirname(__file__))

from app.parser.intake import intake_file                      # noqa: E402
from app.detector.engine import DetectionEngine                # noqa: E402
from app.guard.checker import GuardEngine                      # noqa: E402
from app.models import Block, OutboundCheckRequest                    # noqa: E402
from detection_cases import CASES, SAME_PERSON, DIFFERENT_PEOPLE  # noqa: E402

ENGINE = DetectionEngine()
_cache = {}


def run(case):
    if case["name"] not in _cache:
        ir = intake_file(f"{case['name']}.txt", case["text"].encode("utf-8"))
        _cache[case["name"]] = (ir, ENGINE.detect(ir))
    return _cache[case["name"]]


def occurrences(text, s):
    return [(m.start(), m.end()) for m in re.finditer(re.escape(s), text)]


def spans_by_block(det):
    out = {}
    for e in det.entities:
        out.setdefault(e.block_id, []).append(e)
    return out


def protected_text(ir, det):
    """What the review screen sends: every block with every detected span replaced by its placeholder."""
    by_block = spans_by_block(det)
    parts = []
    for b in ir.blocks:
        t = b.text
        for e in sorted(by_block.get(b.id, []), key=lambda e: e.start, reverse=True):
            t = t[:e.start] + e.placeholder + t[e.end:]
        parts.append(t)
    return "\n\n".join(parts)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_must_mask(case):
    ir, det = run(case)
    by_block = spans_by_block(det)
    missed = []
    for s in case["must_mask"]:
        for b in ir.blocks:
            for (a, z) in occurrences(b.text, s):
                if not any(e.start <= a and z <= e.end for e in by_block.get(b.id, [])):
                    missed.append(f"{s!r} in {b.id}")
    assert not missed, f"unmasked: {missed}"


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_must_not_mask(case):
    ir, det = run(case)
    by_block = spans_by_block(det)
    wrong = []
    for s in case["must_not_mask"]:
        for b in ir.blocks:
            for (a, z) in occurrences(b.text, s):
                hits = [e for e in by_block.get(b.id, []) if e.start < z and a < e.end]
                wrong += [f"{s!r} hit by {e.type}:{e.text!r}" for e in hits]
    assert not wrong, f"over-masked: {wrong}"


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_gate_parity(case):
    ir, det = run(case)
    res = GuardEngine.check_outbound(OutboundCheckRequest(
        doc_id=ir.doc_id, protected_text=protected_text(ir, det),
        active_entities=det.entities, user_prompt="Summarise this document."))
    assert res.passed, f"gate blocked its own redaction: {res.leaked_items[:5]}"


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_type_matches_placeholder(case):
    _, det = run(case)
    bad = [(e.text, e.type, e.placeholder) for e in det.entities
           if (e.type == "PERSON") != e.placeholder.startswith("[PERSON")
           or (e.type == "ORGANISATION") != e.placeholder.startswith("[ORG")]
    assert not bad, bad


def _placeholder(case_name, text):
    case = next(c for c in CASES if c["name"] == case_name)
    _, det = run(case)
    hits = {e.placeholder for e in det.entities if e.text == text}
    assert hits, f"{text!r} not detected"
    return hits


@pytest.mark.parametrize("case_name,a,b", SAME_PERSON)
def test_same_person(case_name, a, b):
    assert _placeholder(case_name, a) == _placeholder(case_name, b)


@pytest.mark.parametrize("case_name,a,b", DIFFERENT_PEOPLE)
def test_different_people(case_name, a, b):
    assert not (_placeholder(case_name, a) & _placeholder(case_name, b))


# ---------------- Outbound guard ----------------
from app.models import DetectedEntity  # noqa: E402


def _ent(text, typ="PERSON", ph="[PERSON 1]"):
    return DetectedEntity(id="e", block_id="b", start=0, end=len(text), text=text, type=typ, placeholder=ph)


def _check(doc, ents, prompt=""):
    return GuardEngine.check_outbound(OutboundCheckRequest(doc_id="d", protected_text=doc, active_entities=ents, user_prompt=prompt))


def test_guard_blocks_all_caps_name():
    assert not _check("BETWEEN: JOHN ALDRIDGE Claimant", [_ent("John Aldridge")]).passed


def test_guard_blocks_bracketed_name_and_ni():
    assert not _check("Witness: [JOHN ALDRIDGE]", [_ent("John Aldridge")]).passed
    assert not _check("NI: [AB 12 34 56 C]", []).passed


def test_guard_ignores_issued_placeholders():
    assert _check("[PERSON 1] wrote to [ORG 2].", [_ent("John Aldridge"), _ent("Acme Ltd", "ORGANISATION", "[ORG 2]")]).passed


@pytest.mark.parametrize("raw", ["DOB: 01/02/1985", "Lives at BS1 4DJ", "Ref IHS204518736"])
def test_guard_structured_without_entities(raw):
    assert not _check(raw, []).passed


def test_guard_single_word_alias_is_review_not_block():
    res = _check("[PERSON 1] applied. Grant of probate was issued.", [_ent("Rose Grant")])
    assert res.passed and res.review_items


def test_guard_does_not_flag_lowercase_words():
    assert _check("Prices rose after the grant.", [_ent("Rose Grant")]).passed


def test_monetary_amount_variable_decimals():
    text = "The settlement was £4.2m, with £1.8 million in cash and $500.5k in bonds."
    ir = intake_file("amounts.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    masked = [e.text for e in det.entities if e.type == "MONETARY_AMOUNT"]
    assert masked == ["£4.2m", "£1.8 million", "$500.5k"]


def test_company_valuation_shareholding_percentages():
    text = "He holds a shareholding of 35% in the company and an equity stake of 12.5 %."
    ir = intake_file("shareholding.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    masked = [e.text for e in det.entities if e.type == "COMPANY_VALUATION"]
    assert masked == ["35%", "12.5 %"]


def test_company_valuation_masks_value_not_label():
    text = "The agreed EBITDA multiple of 6x values the business at £4.2m."
    ir = intake_file("ebitda.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    vals = [e.text for e in det.entities if e.type == "COMPANY_VALUATION"]
    assert vals == ["6x"]


def test_classification_context_and_uncertain_tiers():
    text = (
        "The £4.2m acquisition completed. His annual salary was £45,000. "
        "John Smith Plumbing invoiced Meridian Builders Ltd. "
        "Marcus Bell was unable to cope with the workload. "
        "The rate was fixed with interest at 4.25 per cent."
    )
    ir = intake_file("classify_ctx.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    deal = next(e for e in det.entities if e.type == "MONETARY_AMOUNT" and e.text == "£4.2m")
    salary = next(e for e in det.entities if e.type == "MONETARY_AMOUNT" and e.text == "£45,000")
    assert deal.gdpr_category == "CORPORATE_BUSINESS"
    assert salary.gdpr_category == "ORDINARY_PERSONAL"

    from app.detector.patterns import classify_gdpr_category
    assert classify_gdpr_category("ORGANISATION", "John Smith Plumbing") == "ORDINARY_PERSONAL"
    assert classify_gdpr_category("ORGANISATION", "Acme Services", "sole trader") == "ORDINARY_PERSONAL"
    corp = next(e for e in det.entities if e.type == "ORGANISATION" and e.text.rstrip(".") == "Meridian Builders Ltd")
    assert corp.gdpr_category == "CORPORATE_BUSINESS"

    opinion = next(e for e in det.entities if e.type == "OPINION_ALLEGATION")
    assert opinion.tier == "uncertain"
    assert opinion.gdpr_category == "ORDINARY_PERSONAL"

    assert not any(e.type == "INDIRECT_IDENTIFIER" and "4.25" in e.text for e in det.entities)


def test_opinion_allegation_case_sensitive_names():
    text = (
        "The courier service was unreliable. "
        "The data was unreliable and incomplete. "
        "The market was volatile in 2022."
    )
    ir = intake_file("opinion_fp.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    opinions = [e for e in det.entities if e.type == "OPINION_ALLEGATION"]
    assert opinions == []


def test_health_and_criminal_ordinary_legal_english():
    text = (
        "Notice was served in the prescribed form. "
        "She is living with her mother in Leeds. "
        "The company is experiencing cash-flow difficulties. "
        "The trustee charged with administering the fund resigned."
    )
    ir = intake_file("ordinary_legal.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    bad = [e for e in det.entities if e.type in ("HEALTH_DATA", "CRIMINAL_DATA")]
    assert bad == []


def test_criminal_span_stops_at_clause():
    text = "He was convicted of theft in 2019 and was later employed by the Council."
    ir = intake_file("criminal_clause.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    crim = [e.text for e in det.entities if e.type == "CRIMINAL_DATA"]
    assert crim == ["theft"]


def test_health_recall_common_conditions():
    samples = [
        ("She has depression and anxiety.", ["depression", "anxiety"]),
        ("He had a stroke in 2021 and now has dementia.", ["stroke", "dementia"]),
        ("She is HIV positive.", ["HIV positive"]),
        ("He was off work for six weeks with depression.", ["depression"]),
        ("She sees a psychiatrist monthly.", ["psychiatrist"]),
    ]
    for idx, (text, expected) in enumerate(samples):
        ir = intake_file(f"health_{idx}.txt", text.encode("utf-8"))
        det = ENGINE.detect(ir)
        health = [e.text.lower() for e in det.entities if e.type == "HEALTH_DATA"]
        for exp in expected:
            assert any(exp.lower() in h for h in health), f"Missing {exp!r} in {text!r}: got {health}"


def test_arther_bell_lowercase_and_overlap():
    ir = intake_file("arther.txt", b"Mr Arther bell attended the meeting.")
    det = ENGINE.detect(ir)
    people = [e.text for e in det.entities if e.type == "PERSON"]
    assert "Mr Arther bell" in people

    ir_lower = intake_file("arther_lower.txt", b"arther bell attended the meeting.")
    det_lower = ENGINE.detect(ir_lower)
    lower_people = [e for e in det_lower.entities if e.type == "PERSON" and "arther bell" in e.text.lower()]
    assert lower_people and all(e.tier == "uncertain" for e in lower_people)


def test_public_reference_and_sort_code_dates():
    text = "Under the Pensions Order 2005, the hearing is listed for 12-03-26."
    ir = intake_file("public_ref_date.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    assert not any(e.type in ("REFERENCE", "MATTER_REF") and e.text == "2005" for e in det.entities)
    assert not any(e.type == "SORT_CODE" and e.text == "12-03-26" for e in det.entities)


def test_org_stem_skips_gpe_city_names():
    text = "Manchester University is based in Manchester. London Logistics Ltd operates in London."
    ir = intake_file("org_city.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    orgs = [e.text for e in det.entities if e.type == "ORGANISATION"]
    assert "Manchester" not in orgs
    assert "London" not in orgs


def test_metadata_blocks_skipped_by_detector():
    ir = intake_file("meta_skip_test.txt", b"Client Ms Amelia Hart attended the clinic.")
    ir.blocks.append(
        Block(
            id="docx_meta_last_modified_by",
            type="metadata",
            text="Last Modified By: Vanshika Agarwal",
            visibility="metadata",
            order=len(ir.blocks),
        )
    )
    det = ENGINE.detect(ir)
    assert all(e.block_id != "docx_meta_last_modified_by" for e in det.entities)
    assert any(e.text == "Ms Amelia Hart" and e.type == "PERSON" for e in det.entities)


def test_form_labels_and_public_bodies_not_masked():
    text = (
        "Disclosure & Barring Service Identity Form for Standard\n"
        "Male [ ] Female\n"
        "Used from YYYY to: YYYY\n"
        "1. Street Name and Number/House name - 203 Westminster Bridge Rd\n"
        "Town - London. Post Code - SE1 7FS\n"
        "3. Street Name and Number/House name - Sackville Street\n"
        "Town - Saharanpur, Uttar Pradesh  Post Code\n"
        "Old Style Paper Type\n"
        "I consent to the Criminal Records Bureau completing checks.\n"
        "Name: Priya Patel\tSignature: Priya\n"
    )
    ir = intake_file("dbs_form_synthetic.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    masked_texts = {e.text for e in det.entities}
    for fp in ("Post Code", "Street Name", "Street", "YYYY", "Female", "Old Style Paper Type", "the Criminal Records Bureau"):
        assert fp not in masked_texts, f"Unexpected false positive {fp!r} in {masked_texts}"
    assert "203 Westminster Bridge Rd" in masked_texts
    assert "Sackville Street" in masked_texts
    assert "Saharanpur, Uttar Pradesh" in masked_texts
    assert "SE1 7FS" in masked_texts
    assert "Priya Patel" in masked_texts
    assert not any("Signature" in e.text for e in det.entities)


def test_cross_block_passport_and_issue_date():
    text = (
        "Passport Number (Any current and valid passport or UK Biometric residence permit)\n"
        "P9182736\n"
        "Date of issue - 20/06/2023\n"
    )
    ir = intake_file("passport_synthetic.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    assert any(e.type == "PASSPORT" and e.text == "P9182736" for e in det.entities)
    assert any(e.type == "DOCUMENT_DATE" and e.text == "20/06/2023" for e in det.entities)


def test_comma_list_not_surname_first():
    text = "Stack: AWS, Azure, GCP. Vector: FAISS, Pinecone. Tools: SQL, Python. Hearing list: SMITH, John v PATEL, Meena."
    ir = intake_file("comma_list.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    person_texts = {e.text for e in det.entities if e.type == "PERSON"}
    assert "SMITH, John" in person_texts
    assert "PATEL, Meena" in person_texts
    assert "AWS, Azure" not in person_texts
    assert "Azure, GCP" not in person_texts
    assert "FAISS, Pinecone" not in person_texts
    assert "SQL, Python" not in person_texts


def test_docx_checkbox_glyph_normalization():
    import io
    import docx

    doc = docx.Document()
    doc.add_paragraph("Title\tMr \uf072\tMrs \uf0fe")
    buf = io.BytesIO()
    doc.save(buf)
    ir = intake_file("checkboxes.docx", buf.getvalue())
    assert any("Mr [ ]" in b.text and "Mrs [x]" in b.text for b in ir.blocks)


def test_dbs_form_docx_end_to_end():
    """Full synthetic DBS form .docx matching real layout without committing personal data."""
    import io
    import docx

    doc = docx.Document()
    paragraphs = [
        "Disclosure & Barring Service Identity Form for Standard and Enhanced Disclosures",
        "Company name of employer – Acme Legal Clinic",
        "Position applied for – Student Advisor",
        "Title \tMr   \uf072   Mrs \uf072   Miss \uf072   Ms \uf0fe   Other \uf072",
        "Male \uf072\t Female \uf0fe",
        "First Name- Priya",
        "Surname - Nair",
        "Date of Birth – 14/03/1998",
        "Mobile Number - +44 7700900123",
        "Email – priya.nair@example.com",
        "1 Any other surname used: ……………………………        Used from YYYY\t\tto: YYYY",
        "1. Street Name and Number/House name- 102 High Street Rd",
        "Town- London.  Post Code- SE1 7FS",
        "COUNTRY – United Kingdom",
        "3. Street Name and Number/House name – Sackville Street",
        "Town – Manchester   Post Code M1 3BB",
        "4. Street Name and Number/House name -",
        "Town – Saharanpur, Uttar Pradesh  Post Code",
        "COUNTRY - India",
        "Passport Number (Any current and valid passport or UK Biometric residence permit)",
        "P9182736",
        "Date of issue – 20/06/2023",
        "Photocard         YES  \t\uf0fe\tOld Style Paper Type (No longer valid after 08/06/15)         YES  \t\uf072",
        "I consent to the Criminal Records Bureau completing various data checks for my Disclosure.",
        "Name: Priya Nair\tSignature:  Priya",
    ]
    for p in paragraphs:
        doc.add_paragraph(p)

    buf = io.BytesIO()
    doc.save(buf)
    ir = intake_file("dbs_form_synthetic.docx", buf.getvalue())
    det = ENGINE.detect(ir)
    masked = {(e.type, e.text) for e in det.entities}
    masked_texts = {e.text for e in det.entities}

    # Must detect all synthetic personal data
    assert ("ORGANISATION", "Acme Legal Clinic") in masked
    assert ("PERSON", "Priya") in masked
    assert ("PERSON", "Nair") in masked
    assert ("PERSON", "Priya Nair") in masked
    assert ("DATE_OF_BIRTH", "14/03/1998") in masked
    assert ("PHONE", "+44 7700900123") in masked
    assert ("EMAIL", "priya.nair@example.com") in masked
    assert ("PHYSICAL_ADDRESS", "102 High Street Rd") in masked
    assert ("PHYSICAL_ADDRESS", "London") in masked
    assert ("UK_POSTCODE", "SE1 7FS") in masked
    assert ("PHYSICAL_ADDRESS", "Sackville Street") in masked
    assert ("PHYSICAL_ADDRESS", "Manchester") in masked
    assert ("UK_POSTCODE", "M1 3BB") in masked
    assert ("PHYSICAL_ADDRESS", "Saharanpur, Uttar Pradesh") in masked
    assert ("PASSPORT", "P9182736") in masked
    assert ("DOCUMENT_DATE", "20/06/2023") in masked

    # Must NOT flag vague form labels or statutory bodies
    for fp in ("Post Code", "Street Name", "Street", "YYYY", "Female", "Old Style Paper Type", "the Criminal Records Bureau"):
        assert fp not in masked_texts, f"Unexpected false positive {fp!r}"
    assert not any("Signature" in t for t in masked_texts)

    # Checkboxes normalized
    assert any("Ms [x]" in b.text and "Mr   [ ]" in b.text for b in ir.blocks)


def test_indian_addresses_and_pin_codes():
    text = (
        "Residential details (synthetic):\n"
        "Address 1: H.No. 12-3-456, Banjara Hills, Hyderabad - 500034.\n"
        "Address 2: Plot No. 14, Sector 18, Gurugram, 122015.\n"
        "Address 3: B-204, Shanti Nagar, Andheri West, Mumbai 400053.\n"
        "Address 4: 42/3, 4th Cross, Indiranagar, Bengaluru, 560038.\n"
        "Address 5: 14 MG Marg, Prayagraj 211001.\n"
        "Address 6: PIN Code: 110001.\n"
        "Order total is 125000 units and invoice number is 400053."
    )
    ir = intake_file("indian_addresses.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    addrs = [e.text for e in det.entities if e.type == "PHYSICAL_ADDRESS"]
    joined = " | ".join(addrs)
    for expected in ("500034", "122015", "400053", "560038", "211001", "110001"):
        assert expected in joined, f"Missing Indian address/PIN {expected!r} in {addrs}"
    assert "Banjara Hills" in joined
    assert "Shanti Nagar" in joined
    assert "MG Marg" in joined
    assert "125000" not in joined, f"Bare quantity 125000 falsely masked as address: {addrs}"


def test_commercial_boilerplate_and_public_urls_not_masked():
    text = (
        "Standard Commercial Terms\n"
        "1. 'Agreement' means this Master Services Agreement. 'Company' means the Company.\n"
        "2. Force Majeure covers illness, strike, trade union action, war, fraud, or criminal offence.\n"
        "3. Comply with SRA guidance and https://ico.org.uk/for-organisations/ and https://www.gov.uk/guidance.\n"
        "4. Contact Master Arthur Pendelton at https://personal-portfolio.example.com for details.\n"
        "5. Client was diagnosed with type 2 diabetes and convicted of fraud in 2024."
    )
    ir = intake_file("boilerplate_precision.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    texts = {e.text for e in det.entities}
    assert "Agreement" not in texts
    assert "Master Services Agreement" not in texts
    assert "the Company" not in texts
    assert "SRA" not in texts
    assert not any("ico.org.uk" in t or "gov.uk" in t for t in texts)
    # Real PII must still be masked!
    assert "Master Arthur Pendelton" in texts
    assert any("personal-portfolio.example.com" in t for t in texts)
    assert any("type 2 diabetes" in t for t in texts)
    assert any("fraud" in t for t in texts)


def test_financial_ids_checksums_and_table_rows():
    from app.detector.patterns import iban_mod97_ok, mrz_check_digits_ok, nhs_mod11_ok, verhoeff_ok
    from app.models import Block, DocumentIR

    # Direct checksum unit assertions
    assert iban_mod97_ok("GB29 NWBK 6016 1331 9268 19")
    assert not iban_mod97_ok("GB00 ABCD 1234 5678 9012 34")
    assert nhs_mod11_ok("485 777 3457")
    assert not nhs_mod11_ok("485 777 3456")
    assert verhoeff_ok("2345 6789 0120") or not verhoeff_ok("9999 8888 7777")
    assert not mrz_check_digits_ok("1234567897GBR8501014M3001012<<<<<<<<<<<<<<06")

    # Inline banking/ID edge cases: routing across newlines, sort-code separators, masked tails,
    # BACS rows, EU IBAN with no REF collision, invalid DOBs, unlabelled MPAN & NHS
    text = (
        "IFSC: SBIN0001234\n"
        "BSB: 062-000\n"
        "ABA Routing: 021000021\n"
        "20-45-67 / 12345678\n"
        "20-45-67 | 87654321\n"
        "20-45-67 - 11223344\n"
        "Account ending in 9876\n"
        "Card ending in 4242\n"
        "Debit card: **** 4242\n"
        "01/03/2026 BACS 44556677 £500.00\n"
        "DE89 3704 0044 0532 0130 00\n"
        "IBAN: GB00 ABCD 1234 5678 9012 34\n"
        "SWIFT: NWBKGB2L\n"
        "EXEMPLARXXX\n"
        "DOB: 31/02/1990\n"
        "DOB: 99/99/9999\n"
        "DOB: 29/02/2024\n"
        "Student ID: S20241234\n"
        "S 01 801 004 12 0003 1234 567\n"
        "485 777 3457\n"
        "485 777 3456\n"
        "ISO2700100\n"
    )
    ir = intake_file("financial_industrial.txt", text.encode("utf-8"))
    det = ENGINE.detect(ir)
    pairs = {(e.type, e.text) for e in det.entities}

    # Routing codes must NOT swallow newlines or drop BSB
    assert ("ROUTING_CODE", "SBIN0001234") in pairs
    assert ("ROUTING_CODE", "062-000") in pairs
    assert ("ROUTING_CODE", "021000021") in pairs
    # Sort-code separators
    assert ("ACCOUNT_NUMBER", "12345678") in pairs
    assert ("ACCOUNT_NUMBER", "87654321") in pairs
    assert ("ACCOUNT_NUMBER", "11223344") in pairs
    # Masked tails capture digits/stars, not "ending in"
    assert ("ACCOUNT_NUMBER", "9876") in pairs
    assert not any("ending in" in e.text.lower() for e in det.entities)
    assert ("CREDIT_CARD", "4242") in pairs
    assert ("CREDIT_CARD", "**** 4242") in pairs
    # Bank statement transaction row
    assert ("ACCOUNT_NUMBER", "44556677") in pairs
    # Valid EU IBAN must not collide with REFERENCE; invalid labelled IBAN gets lower confidence
    assert ("IBAN", "DE89 3704 0044 0532 0130 00") in pairs
    assert not any(e.type == "REFERENCE" and "3704 0044" in e.text for e in det.entities)
    eu_iban = next(e for e in det.entities if e.type == "IBAN" and e.text.startswith("DE89"))
    synth_iban = next(e for e in det.entities if e.type == "IBAN" and e.text.startswith("GB00"))
    assert eu_iban.confidence == 1.0
    assert synth_iban.confidence < 1.0
    # Unlabelled non-bank word ending in XXX must not be SWIFT_BIC
    assert ("SWIFT_BIC", "NWBKGB2L") in pairs
    assert ("SWIFT_BIC", "EXEMPLARXXX") not in pairs
    # Calendar-invalid DOBs rejected; leap day accepted
    assert ("DATE_OF_BIRTH", "29/02/2024") in pairs
    assert ("DATE_OF_BIRTH", "31/02/1990") not in pairs
    assert ("DATE_OF_BIRTH", "99/99/9999") not in pairs
    # Student ID, MPAN S-line, valid NHS detected; invalid NHS & ISO code rejected
    assert ("REFERENCE", "S20241234") in pairs
    assert ("REFERENCE", "S 01 801 004 12 0003 1234 567") in pairs
    assert ("REFERENCE", "485 777 3457") in pairs
    assert ("REFERENCE", "485 777 3456") not in pairs
    assert not any(e.text == "ISO2700100" for e in det.entities)

    # Multi-column table row mapping + cross-block validation
    r_cls = DocumentIR.model_fields["report"].annotation
    s_cls = DocumentIR.model_fields["source"].annotation
    cells = ["Sort Code", "Account Number", "IBAN", "SWIFT", "20-45-67", "12345678", "GB29 NWBK 6016 1331 9268 19", "NWBKGB2L", "DOB", "99/99/9999", "Student ID", "20240012"]
    tbl_ir = DocumentIR(
        doc_id="tbl",
        source=s_cls(format="txt", filename="tbl.txt", size_bytes=10, sha256="0" * 64, pages_or_sheets=1),
        metadata=[],
        blocks=[Block(id=f"b_{i}", type="paragraph", text=t, visibility="visible", locator={"line": i}, order=i) for i, t in enumerate(cells)],
        report=r_cls(status="READY", summary="ok", pages_or_sheets=1, total_blocks=len(cells), warnings=[], hidden_items_count=0),
    )
    tbl_pairs = {(e.type, e.text) for e in ENGINE.detect(tbl_ir).entities}
    assert ("SORT_CODE", "20-45-67") in tbl_pairs
    assert ("ACCOUNT_NUMBER", "12345678") in tbl_pairs
    assert ("IBAN", "GB29 NWBK 6016 1331 9268 19") in tbl_pairs
    assert ("SWIFT_BIC", "NWBKGB2L") in tbl_pairs
    assert ("REFERENCE", "20240012") in tbl_pairs
    assert ("DATE_OF_BIRTH", "99/99/9999") not in tbl_pairs


def test_guard_does_not_false_block_legal_prompts():
    safe_prompts = [
        "Please review National 2024 guidance.",
        "Summarise Entry 123 of the agreement.",
        "Check Share 100 valuation clause.",
        "See Title 2024 amendments.",
        "What does Register 1234 require?",
        "Effective date: 1 Jan 2025.",
        "The agreement expires on 31 Dec 2027.",
        "Review Certificate 2024 requirements.",
        "Explain Permit 2024 obligations.",
        "Check Order 12345 in Schedule 2.",
        "What is the impact of Loan 2024 terms?",
        "Check the statement from 01/01/2026.",
        "Case 2024 overview",
        "ISO2700100",
    ]
    for p in safe_prompts:
        res = GuardEngine.check_outbound(
            OutboundCheckRequest(doc_id="t", protected_text="", user_prompt=p, active_entities=[])
        )
        assert res.passed, f"Unexpected guard block on {p!r}: {res.prompt_leaks}"
    for leak in ["DOB: 14/05/1992", "IBAN: GB29 NWBK 6016 1331 9268 19", "SWIFT: NWBKGB2L"]:
        res = GuardEngine.check_outbound(
            OutboundCheckRequest(doc_id="t", protected_text="", user_prompt=leak, active_entities=[])
        )
        assert not res.passed, f"Guard failed to block {leak!r}"


if __name__ == "__main__":
    print("=" * 70)
    print("RUNNING DETECTION REGRESSION SUITE")
    print("=" * 70)
    for case in CASES:
        print(f"[CASE] Testing {case['name']}...")
        test_must_mask(case)
        test_must_not_mask(case)
        test_gate_parity(case)
        test_type_matches_placeholder(case)
    for case_name, a, b in SAME_PERSON:
        test_same_person(case_name, a, b)
    for case_name, a, b in DIFFERENT_PEOPLE:
        test_different_people(case_name, a, b)
    test_guard_blocks_all_caps_name()
    test_guard_blocks_bracketed_name_and_ni()
    test_guard_ignores_issued_placeholders()
    for raw in ["DOB: 01/02/1985", "Lives at BS1 4DJ", "Ref IHS204518736"]:
        test_guard_structured_without_entities(raw)
    test_guard_single_word_alias_is_review_not_block()
    test_guard_does_not_flag_lowercase_words()
    test_monetary_amount_variable_decimals()
    test_company_valuation_shareholding_percentages()
    test_company_valuation_masks_value_not_label()
    test_classification_context_and_uncertain_tiers()
    test_opinion_allegation_case_sensitive_names()
    test_health_and_criminal_ordinary_legal_english()
    test_criminal_span_stops_at_clause()
    test_health_recall_common_conditions()
    test_arther_bell_lowercase_and_overlap()
    test_public_reference_and_sort_code_dates()
    test_org_stem_skips_gpe_city_names()
    test_metadata_blocks_skipped_by_detector()
    test_form_labels_and_public_bodies_not_masked()
    test_cross_block_passport_and_issue_date()
    test_docx_checkbox_glyph_normalization()
    test_dbs_form_docx_end_to_end()
    test_indian_addresses_and_pin_codes()
    test_commercial_boilerplate_and_public_urls_not_masked()
    test_financial_ids_checksums_and_table_rows()
    test_guard_does_not_false_block_legal_prompts()
    print("=" * 70)
    print("ALL DETECTION REGRESSION SUITE CASES PASSED!")
    print("=" * 70)

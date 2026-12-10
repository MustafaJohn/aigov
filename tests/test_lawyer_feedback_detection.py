"""
Verification tests for lawyer feedback detection & classification requirements:
1. Subjective opinions & emotional state (classified as Special Category)
2. Indirect identifiers & lowercase full-name bug ('Arther' + 'arther bell')
3. Expanded Special Category health-related information
4. Distinction between Ordinary Personal Data, Special Category Data, Criminal Offence Data & Corporate Data
5. Company registration numbers (UK Companies House, CRN, VAT, Charity, LEI)
6. Company valuations & commercial business info
7. Company information vs identifiable individual (sole trader / sole director)
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.detector.engine import DetectionEngine
from app.guard.checker import GuardEngine
from app.models import Block, DocumentIR, OutboundCheckRequest, ParseReport, SourceInfo

ENGINE = DetectionEngine()


def _detect(text: str, doc_id: str = "lawyer_fb"):
    ir = DocumentIR(
        doc_id=doc_id,
        source=SourceInfo(format="txt", filename=f"{doc_id}.txt", size_bytes=len(text), sha256="0" * 64),
        blocks=[Block(id="b1", type="paragraph", text=text, visibility="visible", order=0)],
        report=ParseReport(status="READY", summary="ok", total_blocks=1),
    )
    return ir, ENGINE.detect(ir)


def _mask(text: str, det) -> str:
    out = text
    for e in sorted(det.entities, key=lambda x: x.start, reverse=True):
        out = out[:e.start] + e.placeholder + out[e.end:]
    return out


def test_1_subjective_opinions_and_emotional_state():
    text = (
        "Appraisal note: Marcus Bell was unreliable and too emotional during client calls. "
        "His emotional state was visibly distressed and erratic. "
        "Separately, management considered him consistently behind schedule."
    )
    _, det = _detect(text, "opinions")
    opinions = [e for e in det.entities if e.type == "OPINION_ALLEGATION"]
    assert any("unreliable and too emotional" in e.text for e in opinions), det.entities
    assert any("distressed and erratic" in e.text for e in opinions), det.entities
    emotional_ents = [e for e in opinions if "emotional" in e.text or "distressed" in e.text]
    assert all(e.gdpr_category == "SPECIAL_CATEGORY" for e in emotional_ents), emotional_ents


def test_2_lowercase_full_name_arther_bell_and_indirect_identifiers():
    text = (
        "Witness log: Arther attended the morning meeting. Later, arther bell was unreliable and too emotional.\n"
        "Also, the managing director of Meridian Builders Ltd, a 42-year-old male living in Leeds, "
        "was dismissed on 14 March 2025. His spouse and two children live nearby."
    )
    ir, det = _detect(text, "arther_and_indirect")
    persons = [e for e in det.entities if e.type == "PERSON"]
    person_texts = [e.text for e in persons]
    assert "Arther" in person_texts, persons
    assert "arther bell" in person_texts, persons
    # Both Arther and arther bell share the same PERSON placeholder
    ph_arther = next(e.placeholder for e in persons if e.text == "Arther")
    ph_full = next(e.placeholder for e in persons if e.text == "arther bell")
    assert ph_arther == ph_full, (ph_arther, ph_full)

    indirects = [e for e in det.entities if e.type == "INDIRECT_IDENTIFIER"]
    indirect_joined = " | ".join(e.text for e in indirects)
    assert "managing director of Meridian Builders Ltd" in indirect_joined or "Meridian Builders Ltd" in [e.text for e in det.entities], det.entities
    assert "42-year-old male" in indirect_joined, indirects
    assert "dismissed on 14 March 2025" in indirect_joined, indirects
    assert "His spouse and two children" in indirect_joined, indirects

    masked = _mask(text, det)
    gate = GuardEngine.check_outbound(
        OutboundCheckRequest(
            doc_id=ir.doc_id,
            protected_text=masked,
            active_entities=det.entities,
            user_prompt="Summarise.",
        )
    )
    assert gate.passed, gate.leaked_items


def test_3_health_special_category_prose():
    text = (
        "The employee has type 2 diabetes and is taking medication for hypertension. "
        "She was admitted to hospital for spinal surgery and referred to occupational health "
        "for physiotherapy and counselling sessions."
    )
    _, det = _detect(text, "health_prose")
    health = [e for e in det.entities if e.type == "HEALTH_DATA"]
    joined = " | ".join(e.text.lower() for e in health)
    assert "type 2 diabetes" in joined, health
    assert "hypertension" in joined, health
    assert "spinal surgery" in joined, health
    assert "physiotherapy" in joined, health
    assert "counselling sessions" in joined, health
    assert all(e.gdpr_category == "SPECIAL_CATEGORY" for e in health)


def test_4_gdpr_tier_distinction():
    text = (
        "Employee: Priya Patel (NI: QQ 12 34 56 C). "
        "Diagnosis: Asthma. Religion: Sikh. "
        "Conviction: Fraud Act 2006. "
        "Employer: Oakridge Holdings Ltd, Company No. 08451234, annual turnover of £12.5 million."
    )
    _, det = _detect(text, "gdpr_tiers")
    cats = {e.gdpr_category for e in det.entities}
    assert "ORDINARY_PERSONAL" in cats, det.entities
    assert "SPECIAL_CATEGORY" in cats, det.entities
    assert "CRIMINAL_OFFENCE" in cats, det.entities
    assert "CORPORATE_BUSINESS" in cats, det.entities
    assert det.gdpr_summary.get("SPECIAL_CATEGORY", 0) >= 2
    assert det.gdpr_summary.get("CRIMINAL_OFFENCE", 0) >= 1
    assert det.gdpr_summary.get("CORPORATE_BUSINESS", 0) >= 3


def test_5_company_registration_numbers():
    text = (
        "Northgate Engineering Ltd (Company Registration Number: 08451234, VAT No. GB123456789). "
        "Scottish subsidiary SC451234 and LLP OC389102. Charity No. 1123456."
    )
    _, det = _detect(text, "company_regs")
    regs = [e for e in det.entities if e.type == "COMPANY_REG_NUMBER"]
    reg_texts = [e.text for e in regs]
    for expected in ("08451234", "GB123456789", "SC451234", "OC389102", "1123456"):
        assert expected in reg_texts, f"Missing {expected} in {reg_texts}"
    assert all(e.gdpr_category == "CORPORATE_BUSINESS" for e in regs)


def test_6_company_valuations_and_business_info():
    text = (
        "Target company valuation of £18.5 million with EBITDA of £2.4m and net assets of £4.1 million. "
        "SIC code: 62020. Ultimate parent: Meridian Capital Group. "
        "Credit facility: £5m revolving facility."
    )
    _, det = _detect(text, "valuations_business")
    vals = [e for e in det.entities if e.type == "COMPANY_VALUATION"]
    biz = [e for e in det.entities if e.type == "BUSINESS_INFO"]
    corp = [e for e in det.entities if e.gdpr_category == "CORPORATE_BUSINESS"]
    assert len(vals) >= 3, vals
    assert any("62020" in e.text for e in biz), biz
    assert any("Meridian Capital Group" in e.text for e in corp), corp
    assert all(e.gdpr_category == "CORPORATE_BUSINESS" for e in vals + biz)


def test_7_company_vs_identifiable_individual():
    text = (
        "David Harper trading as Harper Plumbing Services entered a contract with "
        "Apex Logistics Ltd (CRN: 10928374, enterprise value of £6.2 million)."
    )
    _, det = _detect(text, "sole_trader_vs_corp")
    persons = [e for e in det.entities if e.type == "PERSON"]
    corp = [e for e in det.entities if e.gdpr_category == "CORPORATE_BUSINESS"]
    assert any("David Harper" in e.text for e in persons), persons
    assert all(e.gdpr_category == "ORDINARY_PERSONAL" for e in persons)
    assert any("10928374" in e.text for e in corp), corp
    assert any("6.2 million" in e.text for e in corp), corp
    assert any("Apex Logistics Ltd" in e.text for e in corp), corp


def test_8_height_weight_flat_appearance_and_incident_timeline():
    text = (
        "Incident Report:\n"
        "Witness lives at Flat 12, Cedar House (separate from Apartment 4B).\n"
        "Physical description: Male, 5ft 10in, weighing 82 kg, athletic build, short curly hair, "
        "blue eyes, wears glasses, with a visible scar on his left cheek.\n"
        "Incident timeline:\n"
        "14/10/2025 09:30 - The altercation occurred on 14 October 2025 at 09:30am.\n"
        "10:15am - Police were called at 10:15am; ambulance arrived at 10:28am."
    )
    ir, det = _detect(text, "physical_flat_timeline")
    by_text = [e.text for e in det.entities]
    joined = " | ".join(by_text)
    assert "Flat 12, Cedar House" in by_text, det.entities
    assert "Apartment 4B" in by_text, det.entities
    assert "5ft 10in" in joined, det.entities
    assert "82 kg" in joined, det.entities
    assert "athletic build" in joined, det.entities
    assert "short curly hair" in joined, det.entities
    assert "blue eyes" in joined, det.entities
    assert "wears glasses" in joined, det.entities
    assert "visible scar on his left cheek" in joined, det.entities
    assert "14 October 2025 at 09:30am" in joined or "14/10/2025 09:30" in joined, det.entities
    assert "10:15am" in joined, det.entities

    masked = _mask(text, det)
    gate = GuardEngine.check_outbound(
        OutboundCheckRequest(
            doc_id=ir.doc_id,
            protected_text=masked,
            active_entities=det.entities,
            user_prompt="Summarise the timeline.",
        )
    )
    assert gate.passed, gate.leaked_items


if __name__ == "__main__":
    test_1_subjective_opinions_and_emotional_state()
    print("[PASS] 1. Subjective opinions & emotional state (Special Category)")
    test_2_lowercase_full_name_arther_bell_and_indirect_identifiers()
    print("[PASS] 2. Lowercase 'arther bell' + 'Arther' linking & indirect identifiers")
    test_3_health_special_category_prose()
    print("[PASS] 3. Expanded health-related Special Category data")
    test_4_gdpr_tier_distinction()
    print("[PASS] 4. Distinction: Ordinary vs Special Category vs Criminal vs Corporate")
    test_5_company_registration_numbers()
    print("[PASS] 5. Company registration numbers (UK & VAT/Charity)")
    test_6_company_valuations_and_business_info()
    print("[PASS] 6. Company valuations & business info")
    test_7_company_vs_identifiable_individual()
    print("[PASS] 7. Company info vs identifiable individual (sole trader)")
    test_8_height_weight_flat_appearance_and_incident_timeline()
    print("[PASS] 8. Height, weight, flat number, appearance & incident timeline")
    print("ALL 8 LAWYER FEEDBACK DETECTION TESTS PASSING!")

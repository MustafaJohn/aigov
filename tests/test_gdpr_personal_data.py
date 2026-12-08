"""
Strict UK GDPR / DPA 2018 personal data compliance tests.
Covers every condition in the legal guideline:
  - Art 4(1) direct & indirect identifiers (names, ID numbers, addresses, phone location, online tags)
  - Art 4(1) physical, physiological, genetic, mental, economic, cultural, social & everyday attributes
  - Art 9 Special Category data (race/ethnicity, political opinions, religion, trade union, genetic, biometric, health, sexual orientation)
  - Art 10 & DPA 2018 s.11(2) criminal convictions, alleged offences, sentencing
  - Section 6 exclusions: deceased persons (not personal data), truly anonymous data, pseudonymised data (still personal data)
  - Outbound gate parity: masking detected entities passes; leaving any raw item unmasked blocks.
"""
import os
import sys

try:
    import pytest
except ImportError:  # Allow standalone execution without pytest installed
    pytest = None

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.detector.engine import DetectionEngine
from app.guard.checker import GuardEngine
from app.models import Block, DocumentIR, OutboundCheckRequest, ParseReport, SourceInfo

ENGINE = DetectionEngine()


def _make_ir(text: str, doc_id: str = "gdpr_test") -> DocumentIR:
    return DocumentIR(
        doc_id=doc_id,
        source=SourceInfo(format="txt", filename=f"{doc_id}.txt", size_bytes=len(text), sha256="0" * 64),
        blocks=[Block(id="b1", type="paragraph", text=text, visibility="visible", order=0)],
        report=ParseReport(status="READY", summary="ok", total_blocks=1),
    )


def _mask_text(text: str, det) -> str:
    masked = text
    for e in sorted(det.entities, key=lambda x: x.start, reverse=True):
        masked = masked[:e.start] + e.placeholder + masked[e.end:]
    return masked


GDPR_CASES = [
    dict(
        name="art4_name_tags_and_online_location",
        text=(
            "Name: Priya Shah. Student ID: STU-2026-8812. Passport: 541298765. "
            "NI: QQ 12 34 56 C. Home: Flat 3, 41 Elm Street, Croydon CR0 2PL. "
            "Phone location: 51.5074, -0.1278. Username: pshah_92. Handle: @priya_shah92. "
            "IP address: 192.168.1.45. MAC address: 00:1A:2B:3C:4D:5E."
        ),
        must_mask=[
            "Priya Shah", "STU-2026-8812", "541298765", "QQ 12 34 56 C",
            "Flat 3, 41 Elm Street", "CR0 2PL", "51.5074, -0.1278",
            "pshah_92", "@priya_shah92", "192.168.1.45", "00:1A:2B:3C:4D:5E",
        ],
        must_not_mask=[],
    ),
    dict(
        name="art4_everyday_and_key_considerations",
        text=(
            "Work record for Mr Daniel Evans.\n"
            "Job title: Senior Paralegal\n"
            "Salary: £52,000 per annum\n"
            "Qualifications: LLB (Hons), LPC\n"
            "Hobbies: Chess and marathon running\n"
            "Height: 180cm\n"
            "Council tax ref: CT-9941203"
        ),
        must_mask=[
            "Daniel Evans", "Senior Paralegal", "£52,000", "LLB (Hons), LPC",
            "Chess and marathon running", "180cm", "CT-9941203",
        ],
        must_not_mask=[],
    ),
    dict(
        name="art9_special_categories",
        text=(
            "Client: Ms Amara Okafor.\n"
            "Ethnicity: Black British\n"
            "Political affiliation: Green Party\n"
            "Religion: Christian\n"
            "Trade union membership: UNISON member\n"
            "Sexual orientation: Bisexual\n"
            "Diagnosis: Type 2 Diabetes\n"
            "Medication: Metformin 500mg\n"
            "She was diagnosed with generalised anxiety disorder in 2024.\n"
            "DNA profile: STR-8812-UK\n"
            "Fingerprint template: FP-44901"
        ),
        must_mask=[
            "Amara Okafor", "Black British", "Green Party", "Christian",
            "UNISON member", "Bisexual", "Type 2 Diabetes", "Metformin 500mg",
            "generalised anxiety disorder", "STR-8812-UK", "FP-44901",
        ],
        must_not_mask=[],
    ),
    dict(
        name="art10_criminal_data",
        text=(
            "Defendant: Mr Liam Byrne.\n"
            "Conviction: Fraud Act 2006\n"
            "Sentencing: 12 months suspended sentence\n"
            "He was previously arrested for common assault and charged with theft."
        ),
        must_mask=[
            "Liam Byrne", "Fraud Act 2006", "12 months suspended sentence",
            "common assault", "theft",
        ],
        must_not_mask=[],
    ),
    dict(
        name="sec6_deceased_not_personal_data",
        text=(
            "ESTATE OF THE LATE MARGARET ANNE FOSTER\n"
            "Deceased: Arthur Pendelton.\n"
            "Jane Doe (deceased) left no will.\n"
            "Living executor: Mr Robert Foster (son), email robert.foster@example.net."
        ),
        must_mask=["Robert Foster", "robert.foster@example.net"],
        must_not_mask=["MARGARET ANNE FOSTER", "Arthur Pendelton", "Jane Doe"],
    ),
    dict(
        name="sec6_pseudonymised_still_personal_data",
        text=(
            "Participant ID: SUB-042.\n"
            "Subject code: P-991.\n"
            "Employee ID: EMP-4410."
        ),
        must_mask=["SUB-042", "P-991", "EMP-4410"],
        must_not_mask=[],
    ),
    dict(
        name="sec6_truly_anonymous_clause_not_masked",
        text=(
            "Under UK GDPR Article 9, special category data includes race, religion, "
            "health, and trade union membership. Aggregate statistics show 12% growth."
        ),
        must_mask=[],
        must_not_mask=["Article 9", "race", "religion", "health", "trade union membership", "12%"],
    ),
    dict(
        name="spec_vehicle_physiological_mental_indirect_and_criminal_investigation",
        text=(
            "Accident report for Ms Nadia Patel. Vehicle reg: BD21 XYZ. "
            "Heart rate: 118 bpm. Blood pressure: 150/95 mmHg. "
            "Mental health assessment: Acute stress reaction. "
            "Philosophical belief: Ethical veganism. "
            "Employer: Northgate Logistics. Department: Regional Operations. "
            "Dismissal date: 14 March 2025. Pension: Defined Benefit Scheme. "
            "Spouse: Tariq Patel. He was suspected of fraud and under investigation for false accounting."
        ),
        must_mask=[
            "Nadia Patel", "BD21 XYZ", "118 bpm", "150/95 mmHg",
            "Acute stress reaction", "Ethical veganism", "Northgate Logistics",
            "Regional Operations", "14 March 2025", "Defined Benefit Scheme",
            "Tariq Patel", "fraud", "false accounting",
        ],
        must_not_mask=[],
    ),
    dict(
        name="employment_grievance_prose_health_opinion_and_indirect_pi",
        text=(
            "Grievance investigation note: the only female team leader in the Manchester Office "
            "was signed off work with work-related stress and panic attacks. "
            "Her line manager described her as unreliable and too emotional during the review."
        ),
        must_mask=[
            "the only female team leader in the Manchester Office",
            "work-related stress",
            "panic attacks",
            "Her line manager",
            "unreliable and too emotional",
        ],
        must_not_mask=[],
    ),
]


def _parametrize_gdpr(fn):
    return pytest.mark.parametrize("case", GDPR_CASES, ids=lambda c: c["name"])(fn) if pytest else fn


@_parametrize_gdpr
def test_gdpr_must_mask_and_gate_parity(case):
    ir = _make_ir(case["text"], case["name"])
    det = ENGINE.detect(ir)

    for expected in case["must_mask"]:
        assert any(expected in e.text or e.text in expected for e in det.entities), (
            f"Expected {expected!r} to be masked in {case['name']}; got {[(e.type, e.text) for e in det.entities]}"
        )

    for forbidden in case["must_not_mask"]:
        assert not any(forbidden in e.text or e.text in forbidden for e in det.entities), (
            f"Expected {forbidden!r} NOT to be masked in {case['name']}; got {[(e.type, e.text) for e in det.entities]}"
        )

    masked = _mask_text(case["text"], det)
    gate = GuardEngine.check_outbound(
        OutboundCheckRequest(
            doc_id=ir.doc_id,
            protected_text=masked,
            active_entities=det.entities,
            user_prompt="Summarise this document.",
        )
    )
    assert gate.passed, f"Outbound gate blocked its own redaction: {gate.leaked_items}"


def test_gdpr_outbound_blocks_unmasked_special_category_and_online_id():
    raw = "Client @priya_shah92 has Diagnosis: Type 2 Diabetes and Conviction: Theft."
    ir = _make_ir(raw, "unmasked_block")
    det = ENGINE.detect(ir)
    gate = GuardEngine.check_outbound(
        OutboundCheckRequest(
            doc_id=ir.doc_id,
            protected_text=raw,
            active_entities=det.entities,
            user_prompt="Summarise.",
        )
    )
    assert not gate.passed
    assert len(gate.leaked_items) >= 3


if __name__ == "__main__":
    for case in GDPR_CASES:
        test_gdpr_must_mask_and_gate_parity(case)
        print(f"[PASS] {case['name']}")
    test_gdpr_outbound_blocks_unmasked_special_category_and_online_id()
    print("[PASS] test_gdpr_outbound_blocks_unmasked_special_category_and_online_id")
    print(f"ALL {len(GDPR_CASES) + 1} GDPR PERSONAL DATA TESTS PASSING!")

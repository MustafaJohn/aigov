"""Unit tests for the optional GLiNER NER module (offline, no model download required)."""
import os
import sys
from unittest.mock import patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.detector.engine import DetectionEngine  # noqa: E402
from app.detector.gliner_ner import (  # noqa: E402
    GLiNERConfig,
    GLiNERExtractor,
    build_label_config,
    collapse_ws_with_map,
    needs_real_caps_pass,
    pack_units,
    split_collapsed,
)
from app.models import Block, DocumentIR, ParseReport, SourceInfo  # noqa: E402
from app.parser.intake import intake_file  # noqa: E402


class _FakeGLiNER:
    """Minimal stand-in returning scripted spans matched by substring inside each chunk."""

    def __init__(self, script):
        self.script = script
        self.calls = []

    def batch_predict_entities(self, texts, labels, threshold=0.5, batch_size=4):
        self.calls.extend(texts)
        out = []
        for t in texts:
            preds = []
            for needle, lbl, score in self.script:
                idx = t.find(needle)
                if idx != -1:
                    preds.append({"start": idx, "end": idx + len(needle), "text": needle, "label": lbl, "score": score})
            out.append(preds)
        return out


def test_collapse_ws_with_map_exact_offsets():
    raw = "   Lord          Hamblen\tand   Nadia   Benali   "
    col, os_map, oe_map = collapse_ws_with_map(raw)
    assert col == "Lord Hamblen and Nadia Benali"
    target = "Nadia Benali"
    s = col.index(target)
    e = s + len(target)
    assert raw[os_map[s]:oe_map[e - 1]] == "Nadia   Benali"

    target2 = "Lord Hamblen"
    s2 = col.index(target2)
    e2 = s2 + len(target2)
    assert raw[os_map[s2]:oe_map[e2 - 1]] == "Lord          Hamblen"


def test_pack_units_respects_max_chars():
    units = [("k1", "a" * 500, 0), ("k2", "b" * 500, 0), ("k3", "c" * 600, 0)]
    packed = pack_units(units, max_chars=1200)
    assert len(packed) == 2
    assert len(packed[0][1]) == 2  # k1 + k2
    assert len(packed[1][1]) == 1  # k3
    assert len(split_collapsed("x" * 3000, 1400)) == 3


def test_needs_real_caps_pass():
    assert needs_real_caps_pass("BETWEEN: JOHN ALDRIDGE\nClaimant")
    assert not needs_real_caps_pass("Judgment [2021] UKSC 48 involving KFG and PLC.")
    assert not needs_real_caps_pass("See HMRC guidance.")


def test_label_config_defaults_and_opt_in():
    cfg = GLiNERConfig(
        model_name="onnx-community/gliner_medium-v2.1",
        use_onnx=True,
        onnx_file="onnx/model.onnx",
        base_threshold=0.50,
        batch_size=4,
        pack_chars=1400,
        emit_locations=False,
        include_job_titles=False,
    )
    lmap, scores = build_label_config(cfg)
    assert "job title" not in lmap
    assert scores["health condition"] >= 0.70

    cfg_jt = GLiNERConfig(**{**cfg.__dict__, "include_job_titles": True})
    lmap_jt, scores_jt = build_label_config(cfg_jt)
    assert lmap_jt["job title"] == "PERSONAL_ATTRIBUTE"
    assert scores_jt["job title"] >= 0.85


def test_detect_gliner_dedup_pack_noise_and_lowercase_preservation():
    fake = _FakeGLiNER([
        ("of", "person", 0.90),
        ("for", "person", 0.90),
        ("judge", "person", 0.90),
        ("both parties", "person", 0.90),
        ("Ltd", "organisation", 0.90),
        ("Lord", "person", 0.90),
        ("JJSC", "person", 0.90),
        ("rory", "person", 0.88),
        ("Nadia Benali", "person", 0.96),
        ("HeaderCorp", "organisation", 0.91),
        ("Swindon", "location", 0.92),
    ])
    cfg = GLiNERConfig(
        model_name="fake",
        use_onnx=False,
        onnx_file="",
        base_threshold=0.50,
        batch_size=4,
        pack_chars=1400,
        emit_locations=False,
        include_job_titles=False,
    )
    extractor = GLiNERExtractor(cfg, model=fake)
    eng = DetectionEngine()

    doc_ir = DocumentIR(
        doc_id="gliner_test",
        source=SourceInfo(filename="test.txt", format="txt", size_bytes=100, sha256="0" * 64, pages_or_sheets=1),
        metadata=[],
        blocks=[
            Block(id="b1", type="paragraph", text="HeaderCorp   —   Running Header", visibility="visible", order=0),
            Block(id="b2", type="paragraph", text="HeaderCorp   —   Running Header", visibility="visible", order=1),
            Block(
                id="b3",
                type="paragraph",
                text="spoke with rory. Nadia Benali of Swindon met the judge for both parties. Lord JJSC Ltd.",
                visibility="visible",
                order=2,
            ),
        ],
        report=ParseReport(status="READY", summary="ok", total_blocks=3, warnings=[]),
    )

    with patch("app.detector.engine.get_gliner_extractor", return_value=extractor):
        det = eng.detect_gliner(doc_ir)

    # Identical header blocks b1 and b2 were packed once and replayed to both blocks
    assert len(fake.calls) == 1
    header_hits = [e for e in det.entities if e.text == "HeaderCorp"]
    assert {e.block_id for e in header_hits} == {"b1", "b2"}

    # Exact offset round-trip on every returned entity
    by_id = {b.id: b.text for b in doc_ir.blocks}
    for e in det.entities:
        assert by_id[e.block_id][e.start:e.end] == e.text

    # Noise dropped, genuine names kept (lowercase single-word 'rory' preserved as uncertain)
    texts = {e.text for e in det.entities}
    for bad in ("of", "for", "judge", "both parties", "Ltd", "Lord", "JJSC", "Swindon"):
        assert bad not in texts, f"Noise {bad!r} leaked through: {texts}"
    assert "Nadia Benali" in texts
    rory = next(e for e in det.entities if e.text == "rory")
    assert rory.type == "PERSON" and rory.tier == "uncertain"


def test_detect_gliner_emit_locations_opt_in():
    fake = _FakeGLiNER([("Saharanpur", "location", 0.92)])
    cfg = GLiNERConfig(
        model_name="fake",
        use_onnx=False,
        onnx_file="",
        base_threshold=0.50,
        batch_size=4,
        pack_chars=1400,
        emit_locations=True,
        include_job_titles=False,
    )
    extractor = GLiNERExtractor(cfg, model=fake)
    eng = DetectionEngine()
    ir = intake_file("loc.txt", b"She relocated to Saharanpur.")
    with patch("app.detector.engine.get_gliner_extractor", return_value=extractor):
        det = eng.detect_gliner(ir)
    hit = next(e for e in det.entities if e.text == "Saharanpur")
    assert hit.type == "PHYSICAL_ADDRESS" and hit.tier == "uncertain"


def test_lifespan_health_and_cors_env():
    """Verify startup lifespan loads GLiNER once into app.state.ner and gliner_ner singleton, upload defaults to GLiNER, /health works, and ALLOWED_ORIGINS reads from env."""
    import importlib
    import types
    from fastapi.testclient import TestClient
    import app.detector.gliner_ner as gliner_ner

    fake_model = _FakeGLiNER([("Nadia Benali", "person", 0.96)])
    loaded_calls = []

    class _StubGLiNER:
        @classmethod
        def from_pretrained(cls, model_name, **kwargs):
            loaded_calls.append((model_name, kwargs))
            return fake_model

    stub_module = types.SimpleNamespace(GLiNER=_StubGLiNER)
    orig_extractor = gliner_ner._extractor
    try:
        env = {
            "ALLOW_EXAMPLE_BACKENDS_CONFIG": "true",
            "ALLOWED_ORIGINS": "https://app.example.com, https://staging.example.com",
        }
        with patch.dict(os.environ, env), patch.dict(sys.modules, {"gliner": stub_module}):
            os.environ.pop("DETECTOR_MODE", None)
            os.environ.pop("GLINER_MODEL", None)
            import app.main as main_mod
            importlib.reload(main_mod)

            assert main_mod.ALLOWED_ORIGINS == ["https://app.example.com", "https://staging.example.com"]
            with TestClient(main_mod.app) as client:
                assert loaded_calls == [
                    (
                        gliner_ner.MODEL_NAME,
                        {"load_onnx_model": True, "onnx_model_file": gliner_ner.ONNX_FILE},
                    )
                ]
                assert main_mod.app.state.ner is fake_model
                assert gliner_ner.get_gliner_extractor().model is fake_model
                assert client.get("/health").json() == {"status": "ok"}
                assert client.get("/api/health").status_code == 200
                preflight = client.options(
                    "/health",
                    headers={
                        "Origin": "https://app.example.com",
                        "Access-Control-Request-Method": "GET",
                    },
                )
                assert preflight.headers.get("access-control-allow-origin") == "https://app.example.com"
                up = client.post(
                    "/api/documents/upload",
                    files={"file": ("note.txt", b"Please call Nadia Benali at noon.", "text/plain")},
                )
                assert up.status_code == 200
                texts = {e["text"] for e in up.json()["detection"]["entities"]}
                assert "Nadia Benali" in texts
                assert fake_model.calls, "Default upload route should invoke GLiNER"

        loaded_calls.clear()
        with patch.dict(
            os.environ,
            {
                "ALLOW_EXAMPLE_BACKENDS_CONFIG": "true",
                "GLINER_MODEL": "urchade/gliner_medium-v2.1",
            },
        ), patch.dict(sys.modules, {"gliner": stub_module}):
            import app.main as main_mod
            importlib.reload(main_mod)
            with TestClient(main_mod.app):
                assert loaded_calls == [("urchade/gliner_medium-v2.1", {})]
    finally:
        gliner_ner._extractor = orig_extractor


if __name__ == "__main__":
    test_collapse_ws_with_map_exact_offsets()
    test_pack_units_respects_max_chars()
    test_needs_real_caps_pass()
    test_label_config_defaults_and_opt_in()
    test_detect_gliner_dedup_pack_noise_and_lowercase_preservation()
    test_detect_gliner_emit_locations_opt_in()
    test_lifespan_health_and_cors_env()
    print("ALL GLINER UNIT TESTS PASSED!")

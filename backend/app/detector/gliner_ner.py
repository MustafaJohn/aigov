"""
Optional GLiNER NER extractor (`DETECTOR_MODE=gliner`).

Replaces spaCy NER (`_ner`) inside `DetectionEngine` while keeping all deterministic
structured regexes, rule-based matchers, public-span suppression, deceased exclusion,
clustering, placeholder allocation, and outbound guard intact.

Speed optimizations built in (verified on 26-page PDFs with 0 offset mismatches):
  1. Whitespace collapsing with exact character-offset mapping back to original IR blocks.
  2. Duplicate-block deduplication (repeated page headers/footers run once, replayed).
  3. Block packing into ~`GLINER_PACK_CHARS` windows + length-sorted batching.
  4. Real multi-word ALL-CAPS `caps_pass` trigger (ignores single acronyms like UKSC/KFG).
  5. Optional ONNX Runtime FP32 (`GLINER_ONNX=true`, default for `onnx-community/*`).

Dependencies live in `backend/requirements-gliner.txt` (kept out of `requirements.txt`
so Render free tier stays unaffected).
"""
import logging
import re
import time
import uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set, Tuple

from app.detector.names import TITLE_GENDER, has_org_indicator
from app.detector.patterns import PATTERNS, SURNAME_FIRST_REGEX
from app.models import DetectedEntity

logger = logging.getLogger("aigov.detector.gliner_ner")

# All GLiNER settings live right here in one place (no env-var sprawl).
MODEL_NAME = "onnx-community/gliner_small-v2.1"
USE_ONNX = True
ONNX_FILE = "onnx/model.onnx"   # FP32; avoid onnx-community INT8/uint8 (drops lowercase-name scores)
BASE_THRESHOLD = 0.50
BATCH_SIZE = 1
PACK_CHARS = 1400
MAX_WORDS_PER_CHUNK = 300   # keeps chunks safely under GLiNER's 384-token limit (avoids silent truncation)
EMIT_LOCATIONS = False
INCLUDE_JOB_TITLES = False
_SEP = "\n\n"

_BARE_SUFFIXES = {
    "ltd", "limited", "llc", "llp", "plc", "inc", "corp", "corpn",
    "co", "jsc", "sal", "sa", "ag", "gmbh", "bv", "nv", "uk",
}
_BARE_TITLES = {
    "mr", "mrs", "ms", "miss", "dr", "prof", "lord", "lady", "sir",
    "dame", "judge", "justice", "jjsc", "lj", "dpsc", "qc", "kc",
}
_GENERIC_NOUN_PERSONS = {
    "person", "people", "individual", "party", "parties", "both", "both parties",
    "judge", "judges", "arbitrator", "arbitrators", "court", "courts", "tribunal",
    "claimant", "defendant", "respondent", "appellant", "applicant", "plaintiff",
    "witness", "solicitor", "counsel", "barrister", "lawyer", "attorney",
    "enforcement", "government", "state", "ministry", "secretary", "director",
    "manager", "employee", "employer", "worker", "client", "customer", "seller",
    "buyer", "landlord", "tenant", "executor", "trustee", "beneficiary",
    "centres", "centre", "center", "centers",
}
_GENERIC_NOUN_ORGS = {
    "company", "the company", "supplier", "the supplier", "buyer", "the buyer",
    "seller", "the seller", "client", "the client", "employer", "the employer",
    "employee", "the employee", "landlord", "the landlord", "tenant", "the tenant",
    "customer", "the customer", "vendor", "the vendor", "contractor", "the contractor",
    "consultant", "the consultant", "agreement", "the agreement", "party", "parties",
    "both parties", "provider", "the provider", "service provider", "recipient",
    "the recipient", "controller", "the controller", "processor", "the processor",
    "borrower", "the borrower", "lender", "the lender", "guarantor", "the guarantor",
    "issuer", "the issuer", "investor", "the investor", "licensor", "the licensor",
    "licensee", "the licensee", "assignor", "the assignor", "assignee", "the assignee",
    "firm", "the firm", "court", "courts", "tribunal", "government", "state",
    "parliament", "police", "crown", "the crown",
}
_PUBLIC_REGULATOR_ACRONYMS = {
    "sra", "ico", "fca", "pra", "bsb", "lsb", "hmrc", "dwp", "dvla",
    "acas", "cqc", "cma", "ofcom", "ofgem", "ofsted", "nhs", "dbs",
}
_GENERIC_SPECIAL_CATEGORY_TERMS = {
    # Generic abstract health words (specific diagnoses like "type 2 diabetes" stay masked)
    "illness", "disease", "injury", "injuries", "bodily injury", "medical",
    "medical condition", "medical expenses", "health", "health condition",
    "disability", "sickness", "condition", "treatment", "medication",
    "symptom", "symptoms", "allergy", "allergies", "mental health", "physical health",
    # Generic abstract Art. 9 words (specific bodies like "Unite the Union" stay masked)
    "trade union", "trade union action", "union", "strike", "religion",
    "religious belief", "religious beliefs", "philosophical belief", "philosophical beliefs",
    "political opinion", "political opinions", "race", "ethnicity", "ethnic origin",
    "sexual orientation", "sex life", "faith", "belief", "beliefs",
    # Generic abstract Art. 10 boilerplate nouns (regex still catches "convicted of fraud", etc.)
    "criminal offence", "criminal offense", "offence", "offense", "crime",
    "criminal", "criminal record", "criminal conviction", "conviction",
    "sentence", "sentencing", "investigation", "regulatory investigation",
    "breach", "material breach", "misconduct", "wrongdoing", "allegation",
    "alleged offence", "fraud", "bribery", "war",
}
_ALL_CAPS_SEQ_RE = re.compile(r"\b[A-Z]{2,}(?:[ \t]+[A-Z]{2,}){1,}\b")


def collapse_ws_with_map(text: str) -> Tuple[str, List[int], List[int]]:
    """
    Collapse runs of horizontal whitespace (' ', '\\t') to a single space and strip leading/trailing
    horizontal whitespace, returning per-character (orig_start, orig_end) maps into `text`.
    """
    out_chars: List[str] = []
    orig_starts: List[int] = []
    orig_ends: List[int] = []
    n = len(text)
    i = 0
    while i < n and text[i] in (" ", "\t"):
        i += 1
    while i < n:
        if text[i] in (" ", "\t"):
            j = i
            while j < n and text[j] in (" ", "\t"):
                j += 1
            if j < n:
                out_chars.append(" ")
                orig_starts.append(i)
                orig_ends.append(j)
            i = j
        else:
            out_chars.append(text[i])
            orig_starts.append(i)
            orig_ends.append(i + 1)
            i += 1
    return "".join(out_chars), orig_starts, orig_ends


def split_collapsed(text: str, max_chars: int, max_words: int = MAX_WORDS_PER_CHUNK) -> List[Tuple[int, int]]:
    """Split a collapsed string into (start, end) slices each <= max_chars and <= max_words."""
    n = len(text)
    if n <= max_chars and len(text.split()) <= max_words:
        return [(0, n)]
    slices: List[Tuple[int, int]] = []
    s = 0
    while s < n:
        e = min(n, s + max_chars)
        if e < n:
            sp = text.rfind("\n", s, e)
            if sp <= s + 200:
                sp = text.rfind(". ", s, e)
            if sp > s + 200:
                e = sp + 1
        # Enforce word ceiling so GLiNER never silently truncates past 384 tokens.
        sub = text[s:e]
        words = list(re.finditer(r"\S+", sub))
        if len(words) > max_words:
            e = s + words[max_words - 1].end()
        slices.append((s, e))
        s = e
        while s < n and text[s].isspace():
            s += 1
    return slices


def needs_real_caps_pass(text: str) -> bool:
    """Only run a normal-case pass when text has 2+ consecutive ALL-CAPS words (not bare acronyms)."""
    return bool(_ALL_CAPS_SEQ_RE.search(text))


@dataclass
class _PackedSeg:
    pack_start: int
    pack_end: int
    canon_key: str
    col_start: int


@dataclass
class GLiNERConfig:
    model_name: str = MODEL_NAME
    use_onnx: bool = USE_ONNX
    onnx_file: str = ONNX_FILE
    base_threshold: float = BASE_THRESHOLD
    batch_size: int = BATCH_SIZE
    pack_chars: int = PACK_CHARS
    emit_locations: bool = EMIT_LOCATIONS
    include_job_titles: bool = INCLUDE_JOB_TITLES


def build_label_config(cfg: GLiNERConfig) -> Tuple[Dict[str, str], Dict[str, float]]:
    """Build label -> entity type map and per-label minimum confidence thresholds."""
    bt = cfg.base_threshold
    label_map: Dict[str, str] = {
        "person": "PERSON",
        "organisation": "ORGANISATION",
        "address": "PHYSICAL_ADDRESS",
        "health condition": "HEALTH_DATA",
        "trade union": "SPECIAL_CATEGORY",
        "criminal offence": "CRIMINAL_DATA",
    }
    min_scores: Dict[str, float] = {
        "person": bt,
        "organisation": max(bt, 0.60),
        "address": max(bt, 0.55),
        "health condition": max(bt, 0.72),
        "trade union": max(bt, 0.72),
        "criminal offence": max(bt, 0.78),
    }
    if cfg.emit_locations:
        label_map["location"] = "GPE"
        min_scores["location"] = max(bt, 0.55)
    if cfg.include_job_titles:
        label_map["job title"] = "PERSONAL_ATTRIBUTE"
        min_scores["job title"] = max(bt, 0.85)
    return label_map, min_scores


def pack_units(units: List[Tuple[str, str, int]], max_chars: int) -> List[Tuple[str, List[_PackedSeg]]]:
    """Pack (canon_key, text_slice, col_start) into windows up to `max_chars`."""
    packed: List[Tuple[str, List[_PackedSeg]]] = []
    buf: List[str] = []
    segs: List[_PackedSeg] = []
    cur_len = 0
    for key, txt, col_start in units:
        if not txt:
            continue
        add_len = len(txt) + (len(_SEP) if buf else 0)
        if buf and cur_len + add_len > max_chars:
            packed.append((_SEP.join(buf), segs))
            buf, segs, cur_len = [], [], 0
        start = cur_len + (len(_SEP) if buf else 0)
        buf.append(txt)
        segs.append(_PackedSeg(start, start + len(txt), key, col_start))
        cur_len = start + len(txt)
    if buf:
        packed.append((_SEP.join(buf), segs))
    return packed


def _make_entity(block_id: str, start: int, end: int, text: str, type_: str, confidence: float, tier: str = "confident") -> DetectedEntity:
    return DetectedEntity(
        id=f"ent_{uuid.uuid4().hex[:10]}",
        block_id=block_id,
        start=start,
        end=end,
        text=text,
        type=type_,
        placeholder="",
        confidence=confidence,
        is_active=True,
        surface_forms=[text],
        tier=tier,
    )


class GLiNERExtractor:
    """Thread-safe-enough singleton wrapper around a loaded GLiNER model."""

    def __init__(self, cfg: GLiNERConfig, model: Optional[Any] = None) -> None:
        self.cfg = cfg
        self.label_map, self.min_scores = build_label_config(cfg)
        self.labels = list(self.label_map.keys())
        self.min_fetch_threshold = min(self.min_scores.values())
        if model is not None:
            self.model = model
        else:
            try:
                from gliner import GLiNER
            except ImportError as exc:
                raise RuntimeError(
                    "DETECTOR_MODE=gliner requires optional dependencies. "
                    "Install them with: pip install -r backend/requirements-gliner.txt"
                ) from exc
            t0 = time.perf_counter()
            if cfg.use_onnx:
                logger.info("Loading GLiNER ONNX model '%s' (%s)...", cfg.model_name, cfg.onnx_file)
                self.model = GLiNER.from_pretrained(
                    cfg.model_name,
                    load_onnx_model=True,
                    onnx_model_file=cfg.onnx_file,
                )
            else:
                logger.info("Loading GLiNER PyTorch model '%s'...", cfg.model_name)
                self.model = GLiNER.from_pretrained(cfg.model_name)
            logger.info(
                "GLiNER loaded in %.2fs (onnx=%s, thr=%.2f, pack=%d, bs=%d, emit_locations=%s).",
                time.perf_counter() - t0, cfg.use_onnx, cfg.base_threshold,
                cfg.pack_chars, cfg.batch_size, cfg.emit_locations,
            )

    def _run_packed(
        self,
        units: List[Tuple[str, str, int]],
    ) -> Tuple[Dict[str, List[Tuple[int, int, str, float]]], int, float]:
        packed = pack_units(units, self.cfg.pack_chars)
        if not packed:
            return {}, 0, 0.0
        order = sorted(range(len(packed)), key=lambda i: len(packed[i][0]))
        sorted_texts = [packed[i][0] for i in order]

        t0 = time.perf_counter()
        if hasattr(self.model, "inference"):
            all_preds: List[List[Dict[str, Any]]] = []
            for i in range(0, len(sorted_texts), self.cfg.batch_size):
                batch = sorted_texts[i:i + self.cfg.batch_size]
                all_preds.extend(
                    self.model.inference(
                        batch,
                        self.labels,
                        threshold=self.min_fetch_threshold,
                        batch_size=len(batch),
                    )
                )
        elif hasattr(self.model, "batch_predict_entities"):
            all_preds = []
            for i in range(0, len(sorted_texts), self.cfg.batch_size):
                batch = sorted_texts[i:i + self.cfg.batch_size]
                all_preds.extend(
                    self.model.batch_predict_entities(
                        batch,
                        self.labels,
                        threshold=self.min_fetch_threshold,
                        batch_size=len(batch),
                    )
                )
        else:
            all_preds = [
                self.model.predict_entities(t, self.labels, threshold=self.min_fetch_threshold)
                for t in sorted_texts
            ]
        infer_s = time.perf_counter() - t0

        by_key: Dict[str, List[Tuple[int, int, str, float]]] = {}
        for orig_idx, preds in zip(order, all_preds):
            _, segs = packed[orig_idx]
            for p in preds:
                ps = int(p["start"])
                pe = int(p["end"])
                lbl = str(p.get("label", "")).lower()
                sc = float(p.get("score", 0.5))
                if sc < self.min_scores.get(lbl, self.cfg.base_threshold):
                    continue
                for seg in segs:
                    ov_s = max(ps, seg.pack_start)
                    ov_e = min(pe, seg.pack_end)
                    if ov_e > ov_s:
                        col_s = seg.col_start + (ov_s - seg.pack_start)
                        col_e = seg.col_start + (ov_e - seg.pack_start)
                        by_key.setdefault(seg.canon_key, []).append((col_s, col_e, lbl, sc))
        return by_key, len(packed), infer_s

    def extract(
        self,
        blocks: Dict[str, str],
        ner_ids: Set[str],
        doc_lower_words: Set[str],
        ner_places: Set[str],
        nlp: Any,
        label_words: Set[str],
        function_words: Set[str],
        non_person_role_words: Set[str],
        public_venue_re: re.Pattern,
        street_suffix_re: re.Pattern,
        split_lines_fn: Any,
        strip_possessive_fn: Any,
        caps_normalised_fn: Any,
        overlaps_fn: Any,
    ) -> Tuple[List[DetectedEntity], Set[str]]:
        """
        Run GLiNER across `blocks` and return `(entities, preserve_ids)`.
        `preserve_ids` holds high-confidence lowercase single-word PERSON ids so
        `_drop_ordinary_words` keeps them as `uncertain` for human review.
        """
        t0 = time.perf_counter()
        out: List[DetectedEntity] = []
        preserve_ids: Set[str] = set()
        postcodes = {bid: [m.span() for m in PATTERNS["UK_POSTCODE"]["regex"].finditer(t)] for bid, t in blocks.items()}

        def is_stopword_only(text: str) -> bool:
            words = re.findall(r"[A-Za-z]+", text)
            if not words:
                return True
            return all(
                w.lower() in function_words
                or w.lower() in label_words
                or nlp.vocab[w.lower()].is_stop
                for w in words
            )

        def is_generic_person_noise(clean: str, score: float) -> bool:
            low = clean.lower().strip(".,;:")
            words = [w.lower().strip(".,;:") for w in low.split()]
            if not words:
                return True
            if low in _GENERIC_NOUN_PERSONS or low in _BARE_TITLES or low in _BARE_SUFFIXES:
                return True
            if all(
                w in _GENERIC_NOUN_PERSONS
                or w in non_person_role_words
                or w in function_words
                or nlp.vocab[w].is_stop
                for w in words
            ):
                return True
            if clean.islower() and len(words) == 1 and score < 0.70:
                return True
            return False

        block_maps: Dict[str, Tuple[str, List[int], List[int]]] = {}
        canon_to_bids: Dict[str, List[str]] = {}
        for bid, text in blocks.items():
            if not text or not text.strip():
                continue
            col, os_map, oe_map = collapse_ws_with_map(text)
            if not col:
                continue
            block_maps[bid] = (col, os_map, oe_map)
            canon_to_bids.setdefault(col, []).append(bid)

        base_units: List[Tuple[str, str, int]] = []
        caps_units: List[Tuple[str, str, int]] = []
        for col in canon_to_bids:
            for sl_s, sl_e in split_collapsed(col, self.cfg.pack_chars):
                sub = col[sl_s:sl_e]
                base_units.append((col, sub, sl_s))
                if needs_real_caps_pass(sub):
                    caps_units.append((col, caps_normalised_fn(sub), sl_s))

        base_preds, n_base, inf_base = self._run_packed(base_units)
        caps_preds, n_caps, inf_caps = self._run_packed(caps_units) if caps_units else ({}, 0, 0.0)

        dropped_noise = 0
        seen_spans: Set[Tuple[str, int, int, str]] = set()

        for col, bids in canon_to_bids.items():
            combined = [(cs, ce, lbl, sc, False) for (cs, ce, lbl, sc) in base_preds.get(col, [])]
            combined += [(cs, ce, lbl, sc, True) for (cs, ce, lbl, sc) in caps_preds.get(col, [])]
            if not combined:
                continue

            for bid in bids:
                original = blocks[bid]
                _, os_map, oe_map = block_maps[bid]
                n_map = len(os_map)
                for col_s, col_e, raw_label, score, from_caps_pass in combined:
                    mapped = self.label_map.get(raw_label)
                    if not mapped or (from_caps_pass and mapped != "PERSON"):
                        continue
                    if col_s < 0 or col_e <= col_s or col_s >= n_map:
                        continue
                    s = os_map[col_s]
                    e = oe_map[min(col_e, n_map) - 1]
                    raw_span = original[s:e]

                    if mapped == "GPE":
                        place = strip_possessive_fn(re.sub(r"\s*\([^)]*\)?", "", raw_span).strip()).lower()
                        if place and not is_stopword_only(place):
                            ner_places.add(place)
                        if not self.cfg.emit_locations:
                            continue
                        mapped = "PHYSICAL_ADDRESS"

                    for seg_text, seg_start in split_lines_fn(raw_span, s):
                        clean = re.sub(r"\s*\([^)]*\)?", "", seg_text)
                        clean = re.sub(r"^[•\-\*\s|:.,;]+|[•\-\*\s|:.,;]+$", "", clean).strip()
                        if len(clean) < 2 or re.fullmatch(r"[\d.\s\-_/]+", clean) or re.match(r"^\d+\.\d+", clean):
                            dropped_noise += 1
                            continue
                        if is_stopword_only(clean):
                            dropped_noise += 1
                            continue
                        low = clean.lower()
                        if low in _BARE_SUFFIXES or low in _BARE_TITLES or public_venue_re.search(clean):
                            dropped_noise += 1
                            continue
                        clean = strip_possessive_fn(clean)
                        pos = seg_text.find(clean)
                        cs = seg_start + (pos if pos != -1 else 0)
                        ce = cs + len(clean)

                        if (
                            mapped in ("PERSON", "ORGANISATION")
                            and any(overlaps_fn((cs, ce), pc) for pc in postcodes.get(bid, []))
                            and not has_org_indicator(clean)
                        ):
                            continue

                        cand: Optional[DetectedEntity] = None
                        if mapped == "PERSON":
                            if "+" in clean or "/" in clean or any(c.isdigit() for c in clean) or (clean.isupper() and len(clean) <= 3):
                                dropped_noise += 1
                                continue
                            if re.search(r"(?i)\s(?:v|vs|and|&)\.?\s", f" {clean} "):
                                dropped_noise += 1
                                continue
                            if street_suffix_re.search(clean) or ("," in clean and not SURNAME_FIRST_REGEX.fullmatch(clean)):
                                dropped_noise += 1
                                continue
                            if is_generic_person_noise(clean, score):
                                dropped_noise += 1
                                continue
                            if from_caps_pass:
                                words = [w for w in re.findall(r"[^\W\d_]+", clean) if len(w) >= 3 and w.lower() not in function_words]
                                if len(clean.split()) < 2 or all(w.lower() in doc_lower_words or w.lower() in label_words for w in words):
                                    dropped_noise += 1
                                    continue
                            tier = "uncertain" if (clean.islower() or len(clean.split()) < 2 or score < 0.60) else "confident"
                            cand = _make_entity(bid, cs, ce, clean, "PERSON", round(score, 3), tier)
                            if clean.islower() and score >= 0.70:
                                preserve_ids.add(cand.id)
                        elif mapped == "ORGANISATION":
                            if street_suffix_re.search(clean) or "national insurance" in low:
                                dropped_noise += 1
                                continue
                            if low in _GENERIC_NOUN_ORGS or low in _PUBLIC_REGULATOR_ACRONYMS:
                                dropped_noise += 1
                                continue
                            if clean.islower() and score < 0.70:
                                dropped_noise += 1
                                continue
                            if clean.isupper() and len(clean.split()) >= 2 and not has_org_indicator(clean):
                                dropped_noise += 1
                                continue
                            label_prefix = re.match(r"^([A-Za-z\s]+?)\s*[:\-–—]\s+.+$", clean)
                            if label_prefix and all(w in label_words for w in label_prefix.group(1).lower().split()):
                                dropped_noise += 1
                                continue
                            words = clean.split()
                            titled = words[0].strip(".,").lower() in TITLE_GENDER
                            if titled:
                                cand = _make_entity(bid, cs, ce, clean, "PERSON", round(max(score, 0.9), 3), "confident")
                            else:
                                tier = "confident" if score >= 0.65 else "uncertain"
                                cand = _make_entity(bid, cs, ce, clean, "ORGANISATION", round(score, 3), tier)
                        elif mapped in ("PHYSICAL_ADDRESS", "PERSONAL_ATTRIBUTE", "HEALTH_DATA", "SPECIAL_CATEGORY", "CRIMINAL_DATA"):
                            if mapped in ("HEALTH_DATA", "SPECIAL_CATEGORY", "CRIMINAL_DATA") and low in _GENERIC_SPECIAL_CATEGORY_TERMS:
                                dropped_noise += 1
                                continue
                            tier = "uncertain" if (raw_label == "location" or score < 0.75) else "confident"
                            cand = _make_entity(bid, cs, ce, clean, mapped, round(score, 3), tier)

                        if cand:
                            key = (bid, cs, ce, cand.type)
                            if key not in seen_spans:
                                seen_spans.add(key)
                                ner_ids.add(cand.id)
                                out.append(cand)

        logger.info(
            "GLiNER NER: %d blocks (%d deduped) -> %d packed chunks (%d base + %d caps) | "
            "infer=%.2fs total=%.2fs | kept=%d dropped_noise=%d",
            len(block_maps), len(block_maps) - len(canon_to_bids),
            n_base + n_caps, n_base, n_caps,
            inf_base + inf_caps, time.perf_counter() - t0, len(out), dropped_noise,
        )
        return out, preserve_ids


_extractor: Optional[GLiNERExtractor] = None


def get_gliner_extractor() -> GLiNERExtractor:
    """Lazy singleton loader so GLiNER is loaded once only when `DETECTOR_MODE=gliner` is used."""
    global _extractor
    if _extractor is None:
        _extractor = GLiNERExtractor(GLiNERConfig())
    return _extractor


def set_gliner_model(model: Any, model_name: str = MODEL_NAME, use_onnx: bool = False) -> GLiNERExtractor:
    """Register a pre-loaded GLiNER model (e.g. from FastAPI lifespan) as the shared singleton."""
    global _extractor
    _extractor = GLiNERExtractor(
        GLiNERConfig(model_name=model_name, use_onnx=use_onnx),
        model=model,
    )
    return _extractor

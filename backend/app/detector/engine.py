"""
Detection engine: finds personal and confidential details in a DocumentIR and assigns each a
typed placeholder ([PERSON 1], [ORG 2], [REF 1] ...).

Pipeline (one method per stage, in order):
  1. public spans     public legal references (legislation, case numbers, ECLI, courts, EU
                      institutions, glossed foreign bodies). NER never masks inside these.
  2. candidates       structured patterns (always win), rule-based names and organisations, and
                      spaCy NER. Text in capitals is also read in normal case, so pleadings
                      headings ("JOHN ALDRIDGE") are found.
  3. evidence filters ordinary-word NER guesses are dropped using the document's own evidence
                      (the word also appears in lower case, or is an acronym of lower-case words).
  4. people           mentions are clustered into individuals (surname, first name, initial,
                      honorific gender), and every alias of each individual is found.
  5. spans            overlaps resolved; structured values can never be swallowed.
  6. placeholders     allocated from the final type of each span, so a type change during
                      overlap resolution can never leave an ORG with a [PERSON n] placeholder.
  7. propagation      every further occurrence of a detected value is masked too, so the outbound
                      gate never finds an unmasked copy of something the tool itself detected.

Rules are generic English/UK legal-drafting conventions. No client, matter or test-document
values belong here.
"""
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from app.models import DocumentIR, DetectedEntity, DetectionResult
from app.detector.spacy_loader import get_nlp
# Private LLM NER disabled (replaced by DETECTOR_MODE=gliner). Keep commented for reference.
# from app.detector.llm_ner import extract_entities_with_llm
from app.detector.gliner_ner import get_gliner_extractor

logger = logging.getLogger("aigov.detector.engine")
from app.detector.names import (
    TITLE_GENDER, ORDINARY_NAME_WORDS, PersonName, has_org_indicator, is_all_caps, lowercase_words,
    name_occurrences, org_stem, parse_person, person_forms, NAME_TOKEN,
)
from app.detector.patterns import (
    PATTERNS, PLACEHOLDER_PREFIX, PERSON_TITLES_REGEX, PARTICLE_NAME_REGEX, SURNAME_FIRST_REGEX,
    COMPANY_REGEX, BANK_REGEX, PUBLIC_LEGAL_REFERENCE_REGEX, PUBLIC_INSTITUTION_REGEX,
    GLOSSED_PUBLIC_BODY_REGEX, CITED_CASE_NAME_REGEX, DECEASED_PERSON_REGEX, classify_gdpr_category,
    strong_structured_confidence,
)

# A NER span containing one of these whole words is a court, venue or standard clause heading
PUBLIC_VENUE_OR_CLAUSE = re.compile(
    r"\b(?:court|tribunal|justice\s+centre|magistrates|jurisdiction|severability|entire\s+agreement|governing\s+law|confidentiality|warranties|indemnities|"
    r"disclosure\s*(?:&|and)\s*barring\s+service|criminal\s+records\s+bureau)\b",
    re.IGNORECASE,
)
STREET_SUFFIX = re.compile(r"\b(?:road|street|avenue|lane|drive|way|close|grove|gardens|terrace|square|crescent)$", re.IGNORECASE)

# Form/table field labels and legal role nouns. A NER span made only of these words is a label
# ("Matter Ref", "Role", "Client"), not a name.
LABEL_WORDS = {"attendance", "note", "tel", "telephone", "email", "e-mail", "phone", "mob", "mobile", "row", "ledger",
               "party", "parties", "notice", "claimant", "respondent", "defendant", "agreement", "executive",
               "dob", "d.o.b", "client", "matter", "ref", "reference", "our", "your", "signed", "dated", "name",
               "role", "title", "position", "contact", "address", "date", "amount", "account", "sort", "code",
               "status", "type", "description", "notes", "total", "department", "number", "no",
               # form-field labels & date-format placeholders
               "post", "postcode", "street", "town", "city", "county", "country", "surname", "forename",
               "forenames", "middle", "first", "last", "birth", "gender", "sex", "male", "female", "other",
               "yes", "no", "month", "year", "yyyy", "mm", "dd", "signature", "finder", "disclosure",
               "certificate", "photocard", "paper", "style", "old", "applicant", "declaration",
               "identification", "passport", "driving", "licence", "license", "biometric", "residence",
               "permit", "valid", "issue", "expiry",
               # financial & official ID field labels (prevents spaCy tagging labels as ORGANISATION)
               "iban", "swift", "bic", "ifsc", "bsb", "aba", "routing", "micr", "nino",
               "student", "learner", "brp", "brc", "utr", "paye", "nhs", "mpan", "mprn",
               "dbs", "acro", "ssn", "aadhaar", "pan", "d.o.b.", "d/o/b",
               # document-structure headings
               "order", "judgment", "schedule", "exhibit", "defence", "particulars", "claim", "statement", "witness",
               "consent", "application", "appendix", "annex", "between", "recitals", "background", "summary",
               # email/memo header labels
               "from", "to", "subject", "re", "fw", "fwd", "cc", "bcc", "sent", "received"}
STRUCTURED_CONFIDENCE_1 = {
    "NI_NUMBER", "SORT_CODE", "ACCOUNT_NUMBER", "IBAN", "SWIFT_BIC", "ROUTING_CODE", "MRZ",
    "CREDIT_CARD", "UK_POSTCODE", "EMAIL", "DRIVING_LICENCE", "DATE_OF_BIRTH",
}
COMPOSITE_PROSE_PATTERNS = {"INDIRECT_IDENTIFIER", "BUSINESS_INFO", "OPINION_ALLEGATION", "PERSONAL_ATTRIBUTE"}
HIGH_PRIORITY_STRUCTURED = set(PATTERNS.keys()) - COMPOSITE_PROSE_PATTERNS
FUNCTION_WORDS = {"the", "your", "our", "their", "and", "for", "with", "from", "this", "that", "into", "onto", "upon"}
CORPORATE_ACRONYMS = {"LLP", "PLC", "LTD", "LLC", "INC"}

# "WITNESS STATEMENT OF MEENA PATEL"
CAPS_HEADING_REGEX = re.compile(r"\b(?:STATEMENT|AFFIDAVIT|DEED|MEMORANDUM)\s+OF\s+([A-Z]{2,}(?:\s+[A-Z]{2,}){1,2})\b")

# "Employee: Marcus Sterling", "Prepared by - Jane Doe", "signed by: arther bell"
_ROLE_NAME = rf"{NAME_TOKEN}(?: +{NAME_TOKEN}){{1,2}}"
_LOWER_NAME_SEQ = r"[a-zà-ÿ]{2,}(?:-[a-zà-ÿ]{2,})?(?: +[a-zà-ÿ]{2,}(?:-[a-zà-ÿ]{2,})?){0,2}"
ROLE_PREFIX_REGEX = re.compile(
    r"(?i:\b(?:Claimant|Respondent|Defendant|Plaintiff|Appellant|Solicitor|Counsel|Fee\s+Earner|Partner|Director|Witness|"
    r"Author|Client|Party(?:\s+[A-Z])?|Name|Full\s+Name|First\s+Name|Middle\s+Name|Forename|Surname|"
    r"Former\s+Name|Previous\s+Name|New\s+Name|Maiden\s+Name|Account\s+(?:Name|Holder)|"
    r"Candidate|Employee|Applicant|Executive|Prepared\s+by|Signed\s+by|Attn|Attention|Dear)\b)"
    rf"[ \t]*[:\-–=][ \t]*(?:(?i:Mr|Mrs|Ms|Miss|Dr)\.?[ \t]+)?({_ROLE_NAME}|{_LOWER_NAME_SEQ})(?!\w)"
)
_LOWER_TITLE_NAME_RE = re.compile(
    rf"\b(?:mr|mrs|ms|miss|dr|prof)\.?[ \t]+({_LOWER_NAME_SEQ})\b"
)
# "Marcus Sterling (Executive)"
PARENTHETICAL_ROLE_REGEX = re.compile(
    rf"({_ROLE_NAME})[ \t]*\((?:Executive|Employee|Director|Partner|Witness|Client|Claimant|Respondent|Defendant)\)"
)
NON_PERSON_ROLE_WORDS = {"human", "resources", "team", "department", "division", "not", "provided", "applicable",
                         "unknown", "none", "corporate", "commercial", "litigation", "finance", "legal",
                         "reception", "accounts", "admin", "support", "payroll", "compliance", "management", "security",
                         "facilities", "operations", "sales", "marketing", "procurement", "it", "hr",
                         "current", "savings", "saving", "checking", "deposit", "personal", "business", "joint",
                         "student", "basic", "classic", "premier", "platinum", "client", "trust", "escrow"}

def _verb_forms(*bases: str) -> Set[str]:
    """'call' -> call, calls, called, calling (the pipeline runs without a lemmatizer)."""
    out: Set[str] = set()
    for b in bases:
        stem = b[:-1] if b.endswith("e") else b
        out |= {b, b + "s", stem + "ed", stem + "ing"}
    return out


# Grammatical slots that only a person fills. spaCy's small model often misses a bare first name
# or a full name it has not seen ('Harper', 'Rowan Ashby'), or labels it a place or organisation
# ('met Imogen' -> GPE, 'Morgan said' -> ORG). Its parse is still right, so the role decides.
# Subject of a verb of speech or thought: 'Morgan said', 'Harper confirmed'
PERSON_SUBJECT_VERBS = _verb_forms(
    "say", "tell", "speak", "explain", "confirm", "agree", "ask", "reply", "state", "admit", "deny",
    "complain", "insist", "allege", "testify", "recall", "remember", "believe", "think", "feel", "mention",
    "email", "phone", "call", "telephone", "text", "resign", "attend", "instruct", "apologise", "apologize",
) | {"said", "told", "spoke", "spoken", "thought", "felt", "rang", "wrote", "written", "met", "says"}
# Object of a verb of contact: 'Call Rowan Ashby', 'met Imogen', 'emailed Priya', 'ask Saoirse'
PERSON_OBJECT_VERBS = _verb_forms(
    "call", "phone", "telephone", "ring", "email", "text", "ask", "tell", "contact", "instruct", "advise",
    "interview", "remind", "thank", "inform", "chase", "introduce", "meet", "message", "cc", "copy", "brief",
) | {"met", "told", "rang", "copied", "ccd", "cc'd"}
# Object of a preposition after a verb or noun of contact: 'spoke with Harper', 'wrote to Rowan Ashby',
# 'heard from Theo', 'a call from Priya'
PERSON_PREP_HEADS = {
    "with": _verb_forms("speak", "talk", "meet", "agree", "chat", "liaise") | {"spoke", "spoken", "met", "meeting", "call", "conversation", "discussion"},
    "to": _verb_forms("speak", "talk", "write", "send", "email", "explain", "say", "forward", "hand", "give", "report",
                      "complain", "introduce", "reply", "pass") | {"spoke", "spoken", "wrote", "written", "sent", "said", "gave", "given", "letter", "email", "message"},
    "from": _verb_forms("hear", "receive") | {"heard", "call", "email", "letter", "message", "text", "note", "visit"},
}
_CALENDAR_WORD = re.compile(
    r"^(?:mon|tues|wednes|thurs|fri|satur|sun)day$|^(?:january|february|march|april|may|june|july|august|september|october|november|december)$",
    re.IGNORECASE)
_NON_NAME_ENTS = {"DATE", "TIME", "MONEY", "PERCENT", "QUANTITY", "ORDINAL", "CARDINAL", "LAW", "NORP", "LANGUAGE", "EVENT", "WORK_OF_ART", "PRODUCT"}


def _title_case_word(w: str) -> bool:
    return len(w) >= 2 and w[0].isupper() and any(c.islower() for c in w[1:])


def person_role_spans(doc) -> List[Tuple[int, int]]:
    """
    Character spans of proper nouns that fill a person-only slot in the parse (see the verb sets
    above). The span is the noun plus the proper-noun compounds before it ('Rowan Ashby'). Words in
    capitals, calendar words, labels and spans with an organisation word are never returned.
    """
    spans: List[Tuple[int, int]] = []
    for tok in doc:
        if tok.dep_ in ("compound", "flat") and tok.head.pos_ == "PROPN":
            continue                                            # the head of the name decides
        head = tok.head
        role = False
        if tok.dep_ in ("nsubj", "nsubjpass") and head.lower_ in PERSON_SUBJECT_VERBS:
            role = True
        elif tok.dep_ in ("dobj", "dative", "iobj") and head.lower_ in PERSON_OBJECT_VERBS:
            role = True
        elif tok.dep_ == "pobj" and head.dep_ == "prep" and head.lower_ in PERSON_PREP_HEADS \
                and head.head.lower_ in PERSON_PREP_HEADS[head.lower_]:
            role = True
        if not role:
            continue
        # Mid-sentence capitals mark a name even when the tagger says NOUN; at a sentence start only PROPN does
        if tok.pos_ != "PROPN" and not (tok.pos_ == "NOUN" and not tok.is_sent_start):
            continue
        if any(c.dep_ in ("det", "poss") for c in tok.children):
            continue                                            # 'the Company agreed', 'our Client said': a role, not a name
        name = [tok]
        i = tok.i - 1
        while i >= 0 and doc[i].pos_ == "PROPN" and doc[i].dep_ in ("compound", "flat") and doc[i].head.i in {t.i for t in name}:
            name.insert(0, doc[i])
            i -= 1
        words = [t.text for t in name]
        if not all(_title_case_word(w) for w in words) or any(t.is_stop for t in name):
            continue
        if any(_CALENDAR_WORD.match(w) or w.lower() in LABEL_WORDS or w.lower() in NON_PERSON_ROLE_WORDS for w in words):
            continue
        if any(t.ent_type_ in _NON_NAME_ENTS for t in name):
            continue
        text = doc.text[name[0].idx:name[-1].idx + len(name[-1].text)]
        if has_org_indicator(text) or PUBLIC_VENUE_OR_CLAUSE.search(text):
            continue
        spans.append((name[0].idx, name[-1].idx + len(name[-1].text)))
    return spans


_CAPS_WORD = re.compile(r"(?<![\w'’-])[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+(?![\w'’-])")


def caps_normalised(text: str) -> str:
    """Same text with words in capitals rewritten in normal case; offsets are unchanged."""
    def fix(m: re.Match) -> str:
        w = m.group()
        if w in CORPORATE_ACRONYMS:
            return w
        t = w.title()
        return t if len(t) == len(w) else w
    return _CAPS_WORD.sub(fix, text)


_CAPS_RUN = re.compile(r"(?<![\w'’-])[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+[ \t]+[A-ZÀ-Þ][A-ZÀ-Þ'’\-]+(?![\w'’-])")


def needs_caps_pass(text: str) -> bool:
    """A name in capitals is at least two capitalised words; a lone acronym (KB, UK, IHS) is not."""
    return bool(_CAPS_RUN.search(text))


def _strip_possessive(name: str) -> str:
    return re.sub(r"['’]s?$", "", name) if re.search(r"\w['’]s?$", name) else name


def _has_caps_word(span: str) -> bool:
    return any(is_all_caps(w) for w in span.split())


_RELATIVE = r"(?:wife|husband|spouse|widow|widower|mother|father|mum|dad|son|daughter|sister|brother|grandmother|grandfather|aunt|uncle|niece|nephew|cousin|stepmother|stepfather|stepson|stepdaughter)"
_RELATIVE_BEFORE = re.compile(rf"\b{_RELATIVE}\b[\s,:-]*$", re.IGNORECASE)
_RELATIVE_AFTER = re.compile(rf"^[\s,]*\((?:my|his|her|their|the\s+\w+'s)\s+{_RELATIVE}\)", re.IGNORECASE)


def is_relative_mention(text: str, start: int, end: int) -> bool:
    """'his wife, Mrs Vance' / 'Mrs Patel (my mother)': a titled mention that names a relative is a different person."""
    return bool(_RELATIVE_BEFORE.search(text[max(0, start - 30):start]) or _RELATIVE_AFTER.search(text[end:end + 40]))


# Full Name ("Short") / (the "Short") / (hereinafter "Short")
_DEFINED_TERM = re.compile(r"^\s*\(\s*(?:hereinafter\s+(?:called\s+|referred\s+to\s+as\s+)?)?(the\s+)?[\"“”'‘’]([^\"“”'‘’]{2,40})[\"“”'‘’]\s*\)", re.IGNORECASE)


def _overlaps(a: Tuple[int, int], b: Tuple[int, int]) -> bool:
    return max(a[0], b[0]) < min(a[1], b[1])


@dataclass
class PersonCluster:
    cluster_id: str
    canonical_name: str
    surname: str
    first_name: Optional[str] = None
    initials: Set[str] = field(default_factory=set)
    gender: str = "U"
    tier: str = "confident"
    confidence: float = 0.90


class EntityRegistry:
    """One placeholder per (type, canonical key) within a document."""
    def __init__(self) -> None:
        self.counters: Dict[str, int] = {}
        self.registry: Dict[Tuple[str, str], Tuple[str, str]] = {}

    def allocate(self, entity_type: str, key: str) -> Tuple[str, str]:
        prefix = PLACEHOLDER_PREFIX.get(entity_type, entity_type.replace("_", " "))
        lookup = (prefix, key.strip().lower())
        if lookup not in self.registry:
            self.counters[prefix] = self.counters.get(prefix, 0) + 1
            n = self.counters[prefix]
            self.registry[lookup] = (f"canon_{prefix.lower().replace(' ', '_')}_{n}", f"[{prefix} {n}]")
        return self.registry[lookup]


def _entity(block_id: str, start: int, end: int, text: str, type_: str, confidence: float, tier: str = "confident") -> DetectedEntity:
    return DetectedEntity(id=f"ent_{uuid.uuid4().hex[:10]}", block_id=block_id, start=start, end=end, text=text,
                          type=type_, placeholder="", confidence=confidence, is_active=True, surface_forms=[text], tier=tier)


class DetectionEngine:
    def __init__(self) -> None:
        self.nlp = get_nlp()

    # ------------------------------------------------------------------------------------------
    def _prepare_blocks(self, doc_ir: DocumentIR):
        blocks: Dict[str, str] = {
            b.id: b.text
            for b in doc_ir.blocks
            if b.visibility != "metadata" and b.text and b.text.strip()
        }
        block_order = {bid: i for i, bid in enumerate(blocks)}
        doc_lower_words = lowercase_words("\n".join(blocks.values()))

        public = self._public_spans(blocks)
        deceased_spans, deceased_names = self._deceased_info(blocks)
        cands: List[DetectedEntity] = []
        for bid, text in blocks.items():
            cands += self._structured(bid, text)
            cands += self._rule_based(bid, text, text)
            if needs_caps_pass(text):
                cands += [c for c in self._rule_based(bid, caps_normalised(text), text) if _has_caps_word(c.text)]
        items = list(blocks.items())
        for i in range(len(items) - 1):
            _, prev_text = items[i]
            curr_bid, curr_text = items[i + 1]
            cands += self._cross_block_id(prev_text, curr_bid, curr_text)
        cands += self._table_row_ids(items)
        return blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names, cands

    def _finalize_detection(
        self,
        doc_ir: DocumentIR,
        blocks: Dict[str, str],
        block_order: Dict[str, int],
        doc_lower_words: Set[str],
        public: Dict[str, List[Tuple[int, int]]],
        deceased_spans: Dict[str, List[Tuple[int, int]]],
        deceased_names: Set[str],
        cands: List[DetectedEntity],
        ner_ids: Set[str],
        ner_places: Set[str],
        preserve_ids: Optional[Set[str]] = None,
    ) -> DetectionResult:
        cands = self._drop_public(cands, public, ner_ids)
        cands = self._drop_deceased(cands, deceased_spans, deceased_names)
        parsed = self._reclassify_orgs_as_people(cands)
        cands += self._expand_lowercase_names(blocks, cands, parsed, public, deceased_spans)
        cands = self._drop_ordinary_words(cands, ner_ids, parsed, doc_lower_words, blocks, preserve_ids=preserve_ids)

        clusters, assignment = self._cluster_people(cands, parsed, blocks)
        alias_of: Dict[str, str] = {}
        cands += self._defined_term_aliases(blocks, cands, assignment, alias_of)
        cands += self._person_aliases(blocks, clusters, assignment, deceased_spans)
        cands += self._org_aliases(blocks, cands, ner_places, alias_of)

        kept = self._deduplicate_spans(cands, blocks)
        self._allocate(kept, assignment, block_order, alias_of)
        kept += self._propagate(kept, blocks, public, deceased_spans)
        self._surface_forms(kept, assignment)

        kept.sort(key=lambda e: (block_order.get(e.block_id, 0), e.start))
        counts: Dict[str, int] = {}
        gdpr_summary: Dict[str, int] = {}
        for e in kept:
            btext = blocks.get(e.block_id, "")
            left = max(0, e.start - 80)
            right = min(len(btext), e.end + 80)
            sent_start = max(btext.rfind(". ", left, e.start) + 2 if ". " in btext[left:e.start] else left,
                             btext.rfind("\n", left, e.start) + 1 if "\n" in btext[left:e.start] else left)
            dot_end = btext.find(". ", e.end, right)
            nl_end = btext.find("\n", e.end, right)
            ends = [p for p in (dot_end, nl_end) if p != -1]
            sent_end = min(ends) if ends else right
            e.gdpr_category = classify_gdpr_category(e.type, e.text, btext[sent_start:sent_end])
            counts[e.type] = counts.get(e.type, 0) + 1
            gdpr_summary[e.gdpr_category] = gdpr_summary.get(e.gdpr_category, 0) + 1
        return DetectionResult(
            doc_id=doc_ir.doc_id,
            entities=kept,
            total_entities=len(kept),
            entities_by_type=counts,
            gdpr_summary=gdpr_summary,
        )

    def detect(self, doc_ir: DocumentIR) -> DetectionResult:
        t0 = time.perf_counter()
        blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names, cands = self._prepare_blocks(doc_ir)
        ner_ids: Set[str] = set()
        ner_places: Set[str] = set()
        cands += self._ner(blocks, ner_ids, doc_lower_words, ner_places)
        res = self._finalize_detection(
            doc_ir, blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names,
            cands, ner_ids, ner_places,
        )
        logger.info(
            "Rules detection completed in %.2fs (blocks=%d, entities=%d).",
            time.perf_counter() - t0,
            len(blocks),
            res.total_entities,
        )
        return res

    def detect_gliner(self, doc_ir: DocumentIR) -> DetectionResult:
        """
        GLiNER detection: deterministic regexes + rule-based matchers + GLiNER NER.
        Replaces spaCy `_ner` while keeping all existing downstream governance stages.
        Fails closed (raises) if GLiNER optional dependencies are missing or fail to load.
        """
        t0 = time.perf_counter()
        blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names, cands = self._prepare_blocks(doc_ir)
        ner_ids: Set[str] = set()
        ner_places: Set[str] = set()
        extractor = get_gliner_extractor()
        gliner_cands, preserve_ids = extractor.extract(
            blocks=blocks,
            ner_ids=ner_ids,
            doc_lower_words=doc_lower_words,
            ner_places=ner_places,
            nlp=self.nlp,
            label_words=LABEL_WORDS,
            function_words=FUNCTION_WORDS,
            non_person_role_words=NON_PERSON_ROLE_WORDS,
            public_venue_re=PUBLIC_VENUE_OR_CLAUSE,
            street_suffix_re=STREET_SUFFIX,
            split_lines_fn=self._split_lines,
            strip_possessive_fn=_strip_possessive,
            caps_normalised_fn=caps_normalised,
            overlaps_fn=_overlaps,
        )
        cands += gliner_cands
        res = self._finalize_detection(
            doc_ir, blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names,
            cands, ner_ids, ner_places, preserve_ids=preserve_ids,
        )
        logger.info(
            "GLiNER detection completed in %.2fs (blocks=%d, entities=%d).",
            time.perf_counter() - t0,
            len(blocks),
            res.total_entities,
        )
        return res

    # --- Private LLM NER (disabled; replaced by DETECTOR_MODE=gliner) ---
    # async def detect_hybrid(self, doc_ir: DocumentIR, backend: Optional[Any]) -> DetectionResult:
    #     """
    #     Hybrid detection: deterministic regexes + rule-based matchers + private LLM NER.
    #     Falls back to local spaCy NER if the private LLM is unavailable or fails.
    #     """
    #     t0 = time.perf_counter()
    #     blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names, cands = self._prepare_blocks(doc_ir)
    #     ner_ids: Set[str] = set()
    #     ner_places: Set[str] = set()
    #     fallback_reason: Optional[str] = None
    #
    #     if backend is None:
    #         fallback_reason = "not configured or disabled"
    #         cands += self._ner(blocks, ner_ids, doc_lower_words, ner_places)
    #     else:
    #         spacy_ids: Set[str] = set()
    #         spacy_cands = self._ner(blocks, spacy_ids, doc_lower_words, ner_places)
    #         try:
    #             llm_ids: Set[str] = set()
    #             llm_cands = await extract_entities_with_llm(
    #                 blocks=blocks,
    #                 backend=backend,
    #                 ner_ids=llm_ids,
    #                 ner_places=ner_places,
    #                 label_words=LABEL_WORDS,
    #                 public_venue_re=PUBLIC_VENUE_OR_CLAUSE,
    #                 street_suffix_re=STREET_SUFFIX,
    #             )
    #             # True union with Policy §8 confidence tiers:
    #             # - both spaCy and LLM agree -> "confident" (Confirmed)
    #             # - only one detector found it -> "uncertain" (Suggested)
    #             for lc in llm_cands:
    #                 agreed = any(
    #                     sc.block_id == lc.block_id and _overlaps((sc.start, sc.end), (lc.start, lc.end))
    #                     for sc in spacy_cands
    #                 )
    #                 lc.tier = "confident" if agreed else "uncertain"
    #             for sc in spacy_cands:
    #                 agreed = any(
    #                     lc.block_id == sc.block_id and _overlaps((lc.start, lc.end), (sc.start, sc.end))
    #                     for lc in llm_cands
    #                 )
    #                 if not agreed:
    #                     sc.tier = "uncertain"
    #                     cands.append(sc)
    #                     ner_ids.add(sc.id)
    #             cands += llm_cands
    #             ner_ids |= llm_ids
    #         except Exception as exc:
    #             logger.warning("Private LLM detection failed (%s); falling back to local rules + spaCy.", type(exc).__name__)
    #             fallback_reason = type(exc).__name__
    #             cands += spacy_cands
    #             ner_ids |= spacy_ids
    #
    #     if fallback_reason is not None:
    #         warning = f"Private AI detector was unavailable ({fallback_reason}); fell back to local rules and spaCy."
    #         if warning not in doc_ir.report.warnings:
    #             doc_ir.report.warnings.append(warning)
    #         if doc_ir.report.status == "READY":
    #             doc_ir.report.status = "READY_WITH_WARNINGS"
    #
    #     res = self._finalize_detection(
    #         doc_ir, blocks, block_order, doc_lower_words, public, deceased_spans, deceased_names,
    #         cands, ner_ids, ner_places,
    #     )
    #     logger.info(
    #         "Hybrid detection completed in %.2fs (blocks=%d, entities=%d, fallback=%s).",
    #         time.perf_counter() - t0,
    #         len(blocks),
    #         res.total_entities,
    #         fallback_reason or "none",
    #     )
    #     return res

    # ------------------------------------------------------------------------------------------
    # 1. Public spans
    # ------------------------------------------------------------------------------------------
    def _public_spans(self, blocks: Dict[str, str]) -> Dict[str, List[Tuple[int, int]]]:
        glossed: Set[str] = set()
        for text in blocks.values():
            for m in GLOSSED_PUBLIC_BODY_REGEX.finditer(text):
                for name in (m.group(1), m.group(2)):               # the body and its English gloss
                    name = re.sub(r"(?i)^the\s+", "", name).strip()
                    if len(name) >= 3:
                        glossed.add(name)
        spans: Dict[str, List[Tuple[int, int]]] = {}
        for bid, text in blocks.items():
            s = [m.span() for rx in (PUBLIC_LEGAL_REFERENCE_REGEX, PUBLIC_INSTITUTION_REGEX) for m in rx.finditer(text)]
            s += [m.span(g) for m in CITED_CASE_NAME_REGEX.finditer(text) for g in (1, 2) if m.group(g)]
            for name in glossed:
                s += [m.span() for m in re.finditer(rf"(?<!\w){re.escape(name)}(?!\w)", text)]
            if s:
                spans[bid] = s
        return spans

    @staticmethod
    def _deceased_info(blocks: Dict[str, str]) -> Tuple[Dict[str, List[Tuple[int, int]]], Set[str]]:
        """
        Identify spans and full names explicitly marked as deceased ('the late ...', 'Deceased: ...',
        '... (deceased)'). Under UK GDPR Art 4(1) / DPA 2018 s.3(2), information about deceased
        individuals is not personal data. Living relatives/executors remain protected.
        """
        spans: Dict[str, List[Tuple[int, int]]] = {}
        names: Set[str] = set()
        for bid, text in blocks.items():
            for scan_text in (text, caps_normalised(text)) if needs_caps_pass(text) else (text,):
                for m in DECEASED_PERSON_REGEX.finditer(scan_text):
                    g = 1 if m.group(1) else 2
                    s, e = m.span(g)
                    spans.setdefault(bid, []).append((s, e))
                    p = parse_person(text[s:e])
                    if p.clean:
                        names.add(p.clean.lower())
                    if p.first and p.surname:
                        names.add(f"{p.first} {p.surname}".lower())
        return spans, names

    @staticmethod
    def _drop_deceased(cands: List[DetectedEntity], deceased_spans: Dict[str, List[Tuple[int, int]]],
                       deceased_names: Set[str]) -> List[DetectedEntity]:
        if not deceased_spans and not deceased_names:
            return cands
        kept: List[DetectedEntity] = []
        for c in cands:
            if c.type in PATTERNS or (c.type == "ORGANISATION" and has_org_indicator(c.text)):
                kept.append(c)
                continue
            if any(_overlaps((c.start, c.end), ds) for ds in deceased_spans.get(c.block_id, [])):
                continue
            p = parse_person(c.text)
            if p.clean and p.clean.lower() in deceased_names:
                continue
            kept.append(c)
        return kept

    # ------------------------------------------------------------------------------------------
    # 2. Candidates
    # ------------------------------------------------------------------------------------------
    _CROSS_BLOCK_RULES = (
        (r"(?i)^(?:passport|ppt|e-?passport)(?:\s+(?:no\.?|number|num|id))?(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "PASSPORT", r"(?i)^[A-Z0-9][A-Z0-9-]{5,12}$"),
        (r"(?i)^(?:driving\s+licen[cs]e|driver(?:'?s)?\s+licen[cs]e|dl\s+no\.?|driver\s+no\.?)(?:\s+(?:no\.?|number))?(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "DRIVING_LICENCE", r"(?i)^[A-Z0-9][A-Z0-9\s-]{6,20}$"),
        (r"(?i)^(?:iban(?:\s+(?:no\.?|number|code))?|international\s+bank\s+account(?:\s+(?:no\.?|number))?)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "IBAN", r"(?i)^[A-Z]{2}\d{2}(?:[ \t-]?[A-Z0-9]{2,4}){3,8}$"),
        (r"(?i)^(?:swift(?:\s*(?:\/|-|\s+or\s+)?\s*bic)?|bic(?:\s*(?:\/|-|\s+or\s+)?\s*swift)?|swift\s*code|bic\s*code|bank\s+identifier\s+code)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "SWIFT_BIC", r"(?i)^[A-Z]{4}[ \t]?[A-Z]{2}[ \t]?[A-Z0-9]{2}(?:[ \t]?[A-Z0-9]{3})?$"),
        (r"(?i)^(?:ifsc(?:\s+code)?|bsb(?:\s+(?:no\.?|number|code))?|aba(?:\s+(?:routing|no\.?|number))?|routing\s+(?:no\.?|number|code)|branch\s+code|micr(?:\s+code)?)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "ROUTING_CODE", r"(?i)^[A-Z0-9][A-Z0-9 \t-]{4,14}[A-Z0-9]$"),
        (r"(?i)^(?:(?:bank|current|savings?|client|trust|deposit|loan|mortgage|joint|business|card|member|building\s+society)\s+)?(?:acc(?:ount)?(?:\s+(?:no\.?|number|num|id|#))?|acct?\.?|a\/c(?:\s+(?:no\.?|number))?|roll(?:\s+(?:no\.?|number))?)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "ACCOUNT_NUMBER", r"(?i)^(?:(?:\*{4,}|X{4,}|•{4,})[ \t-]?\d{3,6}|\d{2}(?:[ -]\d{2}){3}|\d{4}[ -]\d{4}(?:[ -]\d{4})?(?:[ -]\d{1,4})?|\d{3}[ -]\d{3}[ -]\d{2,6}|\d{6,18})$"),
        (r"(?i)^(?:sort(?:\s+code)?|s\/c|bank\s+code)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "SORT_CODE", r"^(?:\d{2}[-\s]\d{2}[-\s]\d{2}|\d{6})$"),
        (r"(?i)^(?:national\s+insurance(?:\s+(?:no\.?|number))?|ni(?:\s+(?:no\.?|number))?|nino)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "NI_NUMBER", r"(?i)^(?:[A-CEGHJ-PR-TW-Z]{2}|QQ)[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?[A-D]$"),
        (r"(?i)^(?:dob|d\.o\.b\.?|d\/o\/b|date\s+of\s+birth|birth\s*date)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "DATE_OF_BIRTH", r"(?i)^(?:\d{4}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}|\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{2,4}|\d{1,2}[ \t]+\d{1,2}[ \t]+\d{4}|\d{1,2}(?:st|nd|rd|th)?[ \t]+(?:of[ \t]+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t,/-]+\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?[ \t,]+\d{2,4}|\d{8})$"),
        (r"(?i)^(?:date\s+of\s+(?:issue|expiry|expiration|marriage|civil\s+partnership|death|divorce|adoption|registration|decree\s+absolute|final\s+order|grant)|issue\s+date|expiry\s+date|expiration\s+date|valid\s+(?:from|until|to)|statement\s+date)(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "DOCUMENT_DATE", r"(?i)^(?:\d{4}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}|\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[ \t]+(?:of[ \t]+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t,/-]+\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?[ \t,]+\d{2,4})$"),
        (r"(?i)^(?:student|learner|pupil|candidate|enrol+ment|matriculation|ucas(?:\s+personal)?|slc|employee|staff|payroll|works|dbs(?:\s+certificate)?|disclosure|acro|pnc|gro|entry|register|home\s+office|ho|share|brp|brc|uan|gwf|vaf|ihs|cos|cas|uln|utr|paye|nhs|mrn|title|land\s+registry|lpa|opg|cop|council\s+tax|mpan|mprn|meter(?:\s+serial)?|policy|claim|mortgage|loan|certificate|national\s+id(?:entity)?|identity\s+card|id\s+card|firearms?(?:\s+certificate)?|shotgun(?:\s+certificate)?|benefit|universal\s+credit|ssn|tin|pan|nid|aadhaar|uidai|application|customer|client|member(?:ship)?|reference|ref|id)(?:\s*(?:no\.?|number|num|id|code|ref(?:erence)?))?(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?$", "REFERENCE", r"(?i)^[A-Z0-9][A-Z0-9 \t\-/.]{1,26}[A-Z0-9]$"),
    )

    @classmethod
    def _is_cross_block_label(cls, text: str) -> bool:
        t = text.strip()
        return bool(t) and any(re.match(rx, t) for rx, _, _ in cls._CROSS_BLOCK_RULES)

    @classmethod
    def _cross_block_id(cls, prev_text: str, curr_bid: str, curr_text: str) -> List[DetectedEntity]:
        """Match an ID, financial number, DOB, or reference sitting alone in the block right after its label."""
        prev = prev_text.strip()
        curr = curr_text.strip()
        if not prev or not curr or len(curr) > 36 or not any(ch.isdigit() for ch in curr):
            return []
        for label_rx, ent_type, val_rx in cls._CROSS_BLOCK_RULES:
            if re.match(label_rx, prev) and re.fullmatch(val_rx, curr):
                # Reject bare 4-digit calendar years after generic single-word labels (e.g. "Certificate" / "2024")
                if ent_type == "REFERENCE" and re.fullmatch(r"(?:19|20)\d{2}", curr) and not re.search(
                    r"(?i)\b(?:no\.?|number|num|id|code|ref(?:erence)?)\b|[:#|=]$", prev
                ):
                    continue
                validator = PATTERNS.get(ent_type, {}).get("validate")
                if validator:
                    synth_full = f"{prev} {curr}"
                    try:
                        ok = validator(curr, synth_full)
                    except TypeError:
                        ok = validator(curr)
                    if not ok:
                        continue
                start = curr_text.find(curr)
                s = start if start >= 0 else 0
                conf = strong_structured_confidence(ent_type, curr, f"{prev} {curr}") if ent_type in STRUCTURED_CONFIDENCE_1 else 0.96
                return [_entity(curr_bid, s, s + len(curr), curr, ent_type, conf)]
        return []

    @classmethod
    def _table_row_ids(cls, items: List[Tuple[str, str]]) -> List[DetectedEntity]:
        """Map a header row of 2..8 consecutive label blocks to the immediately following row of value blocks."""
        out: List[DetectedEntity] = []
        n = len(items)
        i = 0
        while i < n:
            if not cls._is_cross_block_label(items[i][1]):
                i += 1
                continue
            j = i
            while j < n and (j - i) < 8 and cls._is_cross_block_label(items[j][1]):
                j += 1
            width = j - i
            if 2 <= width <= 8 and j + width <= n:
                # Only treat as a horizontal header row if the following `width` blocks are not all labels
                vals = items[j:j + width]
                if not all(cls._is_cross_block_label(v[1]) for v in vals):
                    for col in range(width):
                        label_text = items[i + col][1]
                        val_bid, val_text = vals[col]
                        out += cls._cross_block_id(label_text, val_bid, val_text)
                    i = j + width
                    continue
            i = j
        return out

    def _structured(self, bid: str, text: str) -> List[DetectedEntity]:
        out = []
        for p_name, p in PATTERNS.items():
            for m in p["regex"].finditer(text):
                g = next((i for i in range(1, (p["regex"].groups or 0) + 1) if m.group(i)), 0)
                s, e = m.span(g)
                value = text[s:e]
                if p.get("validate"):
                    validator = p["validate"]
                    try:
                        ok = validator(value, m.group(0))
                    except TypeError:
                        ok = validator(value)
                    if not ok:
                        continue
                conf = (
                    strong_structured_confidence(p_name, value, m.group(0))
                    if p_name in STRUCTURED_CONFIDENCE_1
                    else (0.90 if p_name in COMPOSITE_PROSE_PATTERNS else 0.96)
                )
                tier = "uncertain" if p_name in ("OPINION_ALLEGATION", "INDIRECT_IDENTIFIER") else "confident"
                out.append(_entity(bid, s, e, value, p_name, conf, tier))
        return out

    def _rule_based(self, bid: str, text: str, original: str) -> List[DetectedEntity]:
        """Rule-based names/organisations on `text`; spans and values are taken from `original`."""
        out: List[DetectedEntity] = []

        def add(s: int, e: int, type_: str, conf: float, tier: str = "confident") -> None:
            value = _strip_possessive(original[s:e].strip())
            if value:
                out.append(_entity(bid, s, s + len(value), value, type_, conf, tier))

        for m in COMPANY_REGEX.finditer(text):
            add(m.start(), m.end(), "ORGANISATION", 0.96)
        for m in BANK_REGEX.finditer(text):
            add(m.start(), m.end(), "ORGANISATION", 0.96)
        for m in PERSON_TITLES_REGEX.finditer(text):
            add(m.start(), m.end(), "PERSON", 0.95)
        for m in PARTICLE_NAME_REGEX.finditer(text):
            if not PUBLIC_VENUE_OR_CLAUSE.search(m.group()):
                add(m.start(), m.end(), "PERSON", 0.92)
        for m in CAPS_HEADING_REGEX.finditer(original):
            tokens = m.group(1).split()
            if not any(self.nlp.vocab[t.lower()].is_stop for t in tokens):
                add(m.start(1), m.end(1), "PERSON", 0.95)
        for m in SURNAME_FIRST_REGEX.finditer(original):
            if re.match(r"\s*,\s*[A-Z]", original[m.end():]) or re.search(r",\s*$", original[:m.start()]):
                continue                                      # 3+ item comma list ("SQL, Python, Docker"), not "SURNAME, Forename"
            toks = [t for t in self.nlp(m.group(0)) if not t.is_punct and not t.is_space]
            if toks and (all(t.pos_ == "NOUN" for t in toks) or toks[0].ent_type_ == "ORG"):
                continue                                      # 2-item noun/acronym list ("FAISS, Pinecone", "SQL, Python")
            add(m.start(), m.end(), "PERSON", 0.90)
        for m in ROLE_PREFIX_REGEX.finditer(text):
            val = m.group(1)
            words = val.split()
            if all(w.lower() in LABEL_WORDS for w in words):
                continue
            if val.islower():
                if len(words) >= 2 and not any(
                    self.nlp.vocab[w].is_stop or w in LABEL_WORDS or w in FUNCTION_WORDS or w in NON_PERSON_ROLE_WORDS
                    for w in words
                ):
                    add(m.start(1), m.end(1), "PERSON", 0.80, "uncertain")
            elif not any(w.lower() in NON_PERSON_ROLE_WORDS for w in words) and not STREET_SUFFIX.search(val):
                add(m.start(1), m.end(1), "PERSON", 0.75, "uncertain")
        for m in PARENTHETICAL_ROLE_REGEX.finditer(text):
            if not any(w.lower() in NON_PERSON_ROLE_WORDS for w in m.group(1).split()):
                add(m.start(1), m.end(1), "PERSON", 0.90)
        for m in _LOWER_TITLE_NAME_RE.finditer(original):
            words = m.group(1).split()
            if words and not any(
                self.nlp.vocab[w].is_stop or w in LABEL_WORDS or w in FUNCTION_WORDS or w in NON_PERSON_ROLE_WORDS
                for w in words
            ) and not all(w in ORDINARY_NAME_WORDS for w in words):
                add(m.start(), m.end(), "PERSON", 0.85)
        return out

    def _ner(
        self,
        blocks: Dict[str, str],
        ner_ids: Set[str],
        doc_lower_words: Set[str],
        ner_places: Optional[Set[str]] = None,
    ) -> List[DetectedEntity]:
        """spaCy over every block, plus a normal-case reading of blocks that contain capitals."""
        items = list(blocks.items())
        caps_items = [(bid, t) for bid, t in items if needs_caps_pass(t)]
        docs = list(self.nlp.pipe([t for _, t in items] + [caps_normalised(t) for _, t in caps_items], batch_size=16))
        out: List[DetectedEntity] = []
        postcodes = {bid: [m.span() for m in PATTERNS["UK_POSTCODE"]["regex"].finditer(t)] for bid, t in items}

        for idx, ((bid, original), doc) in enumerate(zip(items + caps_items, docs)):
            from_caps_pass = idx >= len(items)
            # A multi-word ORG/place label ('Companies House') is more reliable than the role, so it
            # stands; a one-word label on a name ('Morgan' -> ORG, 'Imogen' -> GPE) gives way.
            roles = [] if from_caps_pass else [
                r for r in person_role_spans(doc)
                if not any(ent.label_ != "PERSON" and len(ent) >= 2 and _overlaps((ent.start_char, ent.end_char), r) for ent in doc.ents)
            ]
            for s, e in roles:
                if any(ent.label_ == "PERSON" and ent.start_char <= s and e <= ent.end_char for ent in doc.ents):
                    continue                                  # spaCy already has this person
                text = original[s:e]
                full = len(text.split()) >= 2
                cand = _entity(bid, s, e, text, "PERSON", 0.88 if full else 0.75, "confident" if full else "uncertain")
                ner_ids.add(cand.id)
                out.append(cand)
            for ent in doc.ents:
                if from_caps_pass and ent.label_ != "PERSON":
                    continue
                if ent.label_ != "PERSON" and any(_overlaps((ent.start_char, ent.end_char), r) for r in roles) \
                        and not has_org_indicator(ent.text):
                    continue                                  # 'met Imogen' (GPE), 'Morgan said' (ORG): the role wins
                if ner_places is not None and ent.label_ in ("GPE", "LOC"):
                    place = _strip_possessive(re.sub(r"\s*\([^)]*\)?", "", ent.text).strip()).lower()
                    if place:
                        ner_places.add(place)
                for seg_text, seg_start in self._split_lines(original[ent.start_char:ent.end_char], ent.start_char):
                    clean = re.sub(r"\s*\([^)]*\)?", "", seg_text)
                    clean = re.sub(r"^[•\-\*\s|:]+|[•\-\*\s|:]+$", "", clean).strip()
                    is_multi_lower_person = clean.islower() and ent.label_ == "PERSON" and len(clean.split()) >= 2
                    if len(clean) < 2 or (clean.islower() and not is_multi_lower_person) or re.fullmatch(r"[\d.\s\-_/]+", clean) or re.match(r"^\d+\.\d+", clean):
                        continue
                    ent_tokens = [t for t in ent if not t.is_space]
                    if ent_tokens and all(
                        t.is_stop or t.pos_ in ("DET", "ADP", "CCONJ", "SCONJ", "PRON", "AUX", "PART", "PUNCT")
                        for t in ent_tokens
                    ):
                        continue
                    low = clean.lower()
                    if all(w in LABEL_WORDS for w in re.findall(r"[\w.-]+", low)) or PUBLIC_VENUE_OR_CLAUSE.search(clean):
                        continue
                    clean = _strip_possessive(clean)
                    pos = seg_text.find(clean)
                    s = seg_start + (pos if pos != -1 else 0)
                    e = s + len(clean)

                    cand: Optional[DetectedEntity] = None
                    if any(_overlaps((s, e), pc) for pc in postcodes.get(bid, [])) and not has_org_indicator(clean):
                        continue                              # "Leicester LE2 7QP" / "Manchester M60" end an address; not a name
                    if ent.label_ == "PERSON":
                        if "+" in clean or "/" in clean or any(c.isdigit() for c in clean) or (clean.isupper() and len(clean) <= 3):
                            continue
                        if len(clean.split()) == 1 and (re.match(r"^[A-Z][a-z]+[A-Z]", clean) or (len(ent) == 1 and ent[0].pos_ in ("VERB", "ADJ", "ADV"))):
                            continue
                        if re.search(r"(?i)\s(?:v|vs|and|&)\.?\s", f" {clean} "):
                            continue                          # "John v PATEL" spans two parties
                        if STREET_SUFFIX.search(clean):
                            continue                          # "Sackville Street" is a street, not a person
                        if "," in clean and not SURNAME_FIRST_REGEX.fullmatch(clean):
                            continue
                        if from_caps_pass:
                            # Capitals read in normal case: only full names whose words are not
                            # ordinary words of this document ("WITNESS STATEMENT" is not a person).
                            words = [w for w in re.findall(r"[^\W\d_]+", clean) if len(w) >= 3 and w.lower() not in FUNCTION_WORDS]
                            if len(clean.split()) < 2 or not _has_caps_word(clean) or not words \
                                    or all(w.lower() in doc_lower_words or w.lower() in LABEL_WORDS for w in words):
                                continue
                        full = len(clean.split()) >= 2
                        if clean.islower():
                            cand = _entity(bid, s, e, clean, "PERSON", 0.75, "uncertain")
                        else:
                            cand = _entity(bid, s, e, clean, "PERSON", 0.92 if full else 0.70, "confident" if full else "uncertain")
                    elif ent.label_ in ("ORG", "FAC"):
                        if STREET_SUFFIX.search(clean) or "national insurance" in low:
                            continue
                        if clean.isupper() and len(clean.split()) >= 2 and not has_org_indicator(clean):
                            continue
                        if re.search(r"\s+[-–—]\s+(?:Your|My|Our|The|A|An|New|Update|Notice|Alert|Welcome|Confirmation|Receipt|Summary)\b", clean, re.IGNORECASE):
                            continue
                        label_prefix = re.match(r"^([A-Za-z\s]+?)\s*[:\-–—]\s+.+$", clean)
                        if label_prefix and all(w in LABEL_WORDS for w in label_prefix.group(1).lower().split()):
                            continue                          # "Surname - Agarwal" is a labelled field, not an org
                        words = clean.split()
                        titled = words[0].strip(".,").lower() in TITLE_GENDER
                        celtic = len(words) in (2, 3) and bool(re.match(r"^(?:O'|Mc|Mac)[A-Z][a-z]+", words[-1]))
                        if titled or celtic:
                            cand = _entity(bid, s, e, clean, "PERSON", 0.95 if titled else 0.90)
                        elif has_org_indicator(clean):
                            cand = _entity(bid, s, e, clean, "ORGANISATION", 0.90)
                        else:
                            if "+" in clean or "/" in clean or clean.endswith(("&", "+", "/")) or re.fullmatch(r"[A-Z]{2,3}s?", clean):
                                continue
                            if len(words) == 1 and (re.match(r"^[A-Z][a-z]+[A-Z]", clean) or (len(ent) == 1 and ent[0].pos_ in ("VERB", "ADJ", "ADV"))):
                                continue
                            cand = _entity(bid, s, e, clean, "ORGANISATION", 0.75, "uncertain")
                    if cand:
                        ner_ids.add(cand.id)
                        out.append(cand)
        return out

    @staticmethod
    def _split_lines(text: str, base: int) -> List[Tuple[str, int]]:
        if "\n" not in text and "\r" not in text and "\t" not in text and "  " not in text and "|" not in text:
            return [(text, base)]
        out, cur = [], 0
        for line in re.split(r"([\r\n\t|]+| {2,})", text):
            if line and line.strip() and not re.fullmatch(r"[\r\n\t| ]+", line):
                off = text.find(line, cur)
                if off != -1:
                    cur = off + len(line)
                    out.append((line, base + off))
            elif line:
                cur += len(line)
        return out

    # ------------------------------------------------------------------------------------------
    # 3. Evidence filters
    # ------------------------------------------------------------------------------------------
    @staticmethod
    def _drop_public(cands: List[DetectedEntity], public: Dict[str, List[Tuple[int, int]]], ner_ids: Set[str]) -> List[DetectedEntity]:
        """
        NER guesses and organisation patterns that touch a public legal reference are dropped
        ('EC' inside 'Directive 95/46/EC'). Structured values are never dropped, except URLs
        pointing strictly to public statutory/government/regulator domains. Rule-based person
        matches (honorifics, roles) are dropped only when wholly inside a public span.
        """
        _public_url_re = re.compile(
            r"^https?://(?:[\w-]+\.)*(?:"
            r"gov\.uk|gov|judiciary\.uk|parliament\.uk|supremecourt\.uk|"
            r"legislation\.gov\.uk|ico\.org\.uk|sra\.org\.uk|lawsociety\.org\.uk|"
            r"fca\.org\.uk|acas\.org\.uk|bailii\.org|curia\.europa\.eu|eur-lex\.europa\.eu"
            r")(?::\d+)?(?:/|$|\?|#)",
            re.IGNORECASE,
        )
        kept: List[DetectedEntity] = []
        for c in cands:
            if c.type == "ONLINE_ID" and _public_url_re.match(c.text.strip()):
                continue
            kept.append(c)
        cands = kept
        kept = []
        for c in cands:
            spans = public.get(c.block_id, [])
            if not spans:
                kept.append(c)
                continue
            if c.type in ("REFERENCE", "MATTER_REF"):
                if any(s[0] <= c.start and c.end <= s[1] for s in spans):
                    continue
                kept.append(c)
                continue
            if c.type in PATTERNS:
                kept.append(c)
                continue
            if c.id in ner_ids or c.type == "ORGANISATION":
                if any(_overlaps((c.start, c.end), s) for s in spans):
                    continue
            elif any(s[0] <= c.start and c.end <= s[1] for s in spans):
                continue
            kept.append(c)
        return kept

    @staticmethod
    def _reclassify_orgs_as_people(cands: List[DetectedEntity]) -> Dict[str, PersonName]:
        """
        spaCy often labels people as ORG. An ORG without an organisation word becomes a PERSON
        if it carries an honorific, ends in a surname confirmed elsewhere in the document, or
        matches a confirmed person's first name.
        """
        parsed = {c.id: parse_person(c.text) for c in cands if c.type == "PERSON"}
        confirmed = {p.surname.lower() for p in parsed.values()
                     if p.surname and len(p.surname) >= 3 and (p.is_full or p.honorific)}
        first_names = {p.first.lower() for p in parsed.values() if p.is_full and p.first and len(p.first) >= 3}
        full_names = {p.clean.lower() for p in parsed.values() if p.is_full}
        for c in cands:
            # "Oluwaseun Adeyemi of Flat 3" tagged ORG: keep the person, drop the address tail
            if c.type == "ORGANISATION" and not has_org_indicator(c.text) and " of " in c.text:
                left = c.text.split(" of ")[0].strip()
                if parse_person(left).clean.lower() in full_names:
                    c.text, c.end, c.type = left, c.start + len(left), "PERSON"
                    parsed[c.id] = parse_person(left)
                    continue
            if c.type == "ORGANISATION" and not has_org_indicator(c.text) and " " not in c.text.strip() \
                    and c.text.lower() in first_names:
                c.type, c.tier, c.confidence = "PERSON", "uncertain", 0.75
                parsed[c.id] = parse_person(c.text)
                continue
            if c.type == "ORGANISATION" and not has_org_indicator(c.text):
                p = parse_person(c.text)
                if p.honorific or (p.surname and p.surname.lower() in confirmed):
                    c.type = "PERSON"
                    parsed[c.id] = p
        return parsed

    def _expand_lowercase_names(
        self,
        blocks: Dict[str, str],
        cands: List[DetectedEntity],
        parsed: Dict[str, PersonName],
        public: Dict[str, List[Tuple[int, int]]],
        deceased_spans: Dict[str, List[Tuple[int, int]]],
    ) -> List[DetectedEntity]:
        """
        Recover mixed-case or all-lowercase full names when a distinctive single-token person name
        was already identified (e.g. 'Arther' identified -> 'arther bell' also recovered as PERSON).
        Validates the trailing surname token with spaCy POS tags to avoid verbs/stopwords.
        """
        seeds: Set[str] = set()
        for c in cands:
            if c.type != "PERSON":
                continue
            p = parsed.get(c.id) or parse_person(c.text)
            for tok in (p.first, p.surname, p.clean if len(c.text.split()) == 1 else None):
                if not tok:
                    continue
                low = tok.strip().lower()
                if (
                    len(low) >= 3
                    and " " not in low
                    and low not in ORDINARY_NAME_WORDS
                    and low not in LABEL_WORDS
                    and low not in FUNCTION_WORDS
                    and low not in NON_PERSON_ROLE_WORDS
                    and not self.nlp.vocab[low].is_stop
                ):
                    seeds.add(tok.strip())

        if not seeds:
            return []

        # Index candidates by block_id (avoids O(N^2) scan) and compile one regex for all seeds.
        cands_by_block: Dict[str, List[DetectedEntity]] = {}
        for c in cands:
            cands_by_block.setdefault(c.block_id, []).append(c)

        seed_alt = "|".join(re.escape(s) for s in sorted(seeds, key=len, reverse=True))
        rx = re.compile(rf"(?<!\w)(?i:(?:{seed_alt}))[ \t]+([a-zà-ÿ]{{2,}}(?:-[a-zà-ÿ]{{2,}})?)(?!\w)")
        seeds_lower = {s.lower() for s in seeds}

        added: List[DetectedEntity] = []
        docs_cache: Dict[str, object] = {}
        for bid, text in blocks.items():
            text_low = text.lower()
            if not any(s in text_low for s in seeds_lower):
                continue
            block_cands = cands_by_block.get(bid, ())
            block_pub = public.get(bid, ())
            block_dec = deceased_spans.get(bid, ())
            for m in rx.finditer(text):
                overlapping = [c for c in block_cands if _overlaps(m.span(), (c.start, c.end))]
                if any(c.type != "PERSON" or (c.start <= m.start() and m.end() <= c.end) for c in overlapping):
                    continue
                second = m.group(1).lower()
                if (
                    second in LABEL_WORDS
                    or second in FUNCTION_WORDS
                    or second in NON_PERSON_ROLE_WORDS
                    or self.nlp.vocab[second].is_stop
                ):
                    continue
                if any(_overlaps(m.span(), s) for s in block_pub):
                    continue
                if any(_overlaps(m.span(), s) for s in block_dec):
                    continue
                doc = docs_cache.get(bid)
                if doc is None:
                    with self.nlp.select_pipes(disable=["ner", "parser"]):
                        doc = self.nlp(text)
                    docs_cache[bid] = doc
                tok = next((t for t in doc if t.idx <= m.start(1) < t.idx + len(t.text)), None)
                if tok is not None and tok.pos_ not in ("PROPN", "NOUN"):
                    continue
                if overlapping:
                    target = overlapping[0]
                    target.start = min(target.start, m.start())
                    target.end = max(target.end, m.end())
                    target.text = text[target.start:target.end]
                    target.surface_forms = [target.text]
                    target.tier = "confident"
                    target.confidence = max(target.confidence, 0.88)
                    parsed[target.id] = parse_person(target.text)
                else:
                    ent = _entity(bid, m.start(), m.end(), m.group(), "PERSON", 0.88, "confident")
                    parsed[ent.id] = parse_person(ent.text)
                    added.append(ent)
        return added

    def _drop_ordinary_words(self, cands: List[DetectedEntity], ner_ids: Set[str], parsed: Dict[str, PersonName],
                             doc_lower_words: Set[str], blocks: Dict[str, str],
                             preserve_ids: Optional[Set[str]] = None) -> List[DetectedEntity]:
        """
        Drop uncorroborated NER guesses that the document itself shows are ordinary words:
          - a single-word PERSON guess whose word also appears in lower case ('Request' when the
            document says 'this request'), unless it is a known first name or surname of someone
          - an uncertain ORG guess whose content words mostly appear in lower case
            ('Surcharge', 'Gmail - Your Immigration Health Surcharge')
          - an uncertain ALL-CAPS ORG guess that the document defines as the initials of
            lower-case words ('immigration health surcharge (IHS)')
        Organisations with a legal suffix, and anything a rule (honorific, role, pattern) found,
        are never dropped here.
        """
        # First names and surnames the document confirms (rule-based finds, or any full name)
        known_names: Set[str] = set()
        for c in cands:
            if c.type != "PERSON":
                continue
            p = parsed.get(c.id) or parse_person(c.text)
            if c.id not in ner_ids or p.is_full:
                known_names.update(x.lower() for x in (p.first, p.surname) if x)
        all_text = "\n".join(blocks.values())
        paren_acronyms = set(re.findall(r"\(\s*([A-Z]{2,6})\s*\)", all_text))
        place_words = {w for c in cands if c.type == "PHYSICAL_ADDRESS" for w in re.findall(r"[A-Z][a-z]+", c.text)}

        def ordinary(word: str) -> bool:
            return word.lower() in doc_lower_words

        kept = []
        for c in cands:
            if c.id not in ner_ids or c.tier != "uncertain" or (preserve_ids and c.id in preserve_ids):
                kept.append(c)
                continue
            words = [w for w in re.findall(r"[^\W\d_]+", c.text) if len(w) >= 3 and w.lower() not in FUNCTION_WORDS]
            if c.type == "PERSON" and len(c.text.split()) == 1:
                if c.text.lower() not in known_names and (
                    ordinary(c.text) or c.text in place_words or re.search(r"(?:ed|ing)$", c.text)
                ):
                    continue
            elif c.type == "ORGANISATION":
                if len(words) == 1 and re.search(r"(?:ed|ing)$", c.text):
                    continue
                if words and sum(ordinary(w) for w in words) / len(words) >= 0.75:
                    continue
                if c.text.isupper() and 2 <= len(c.text) <= 6 and c.text in paren_acronyms \
                        and self._is_acronym_of_ordinary_words(c.text, all_text, ordinary):
                    continue
            kept.append(c)
        return kept

    @staticmethod
    def _is_acronym_of_ordinary_words(acr: str, text: str, ordinary) -> bool:
        n = len(acr)
        rx = re.compile(r"((?:[^\W\d_]+[\s\-]+){%d})\(\s*%s\s*\)" % (n, re.escape(acr)))
        for m in rx.finditer(text):
            words = re.findall(r"[^\W\d_]+", m.group(1))
            if "".join(w[0] for w in words).upper() == acr and all(ordinary(w) for w in words):
                return True
        return False

    # ------------------------------------------------------------------------------------------
    # 4. People: clustering and aliases
    # ------------------------------------------------------------------------------------------
    @staticmethod
    def _cluster_people(cands: List[DetectedEntity], parsed: Dict[str, PersonName], blocks: Dict[str, str]):
        """
        Group person mentions into individuals by surname, then by first name. Titled mentions
        ('Mrs Patel') join the single compatible full-name cluster; if two are compatible the
        mention is left uncertain rather than guessed. Initials pick between same-surname people.
        """
        by_surname: Dict[str, List[DetectedEntity]] = {}
        for c in cands:
            if c.type == "PERSON":
                p = parsed.setdefault(c.id, parse_person(c.text))
                by_surname.setdefault((p.surname or p.clean).lower(), []).append(c)

        clusters: List[PersonCluster] = []
        assignment: Dict[str, PersonCluster] = {}

        def new_cluster(key: str, members: List[DetectedEntity], tier: str = "confident") -> PersonCluster:
            ps = [parsed[m.id] for m in members]
            canonical = max(members, key=lambda m: len(m.text)).text
            first = next((p.first for p in ps if p.first), None)
            cl = PersonCluster(cluster_id=f"cluster_{key}_{len(clusters)}", canonical_name=canonical,
                               surname=ps[0].surname or key, first_name=first,
                               initials={p.initial for p in ps if p.initial},
                               gender=next((p.gender for p in ps if p.gender != "U"), "U"),
                               tier=tier, confidence=max(m.confidence for m in members))
            clusters.append(cl)
            for m in members:
                assignment[m.id] = cl
            return cl

        def uncertain(c: DetectedEntity) -> None:
            c.tier, c.confidence = "uncertain", 0.70

        for skey, members in by_surname.items():
            full: Dict[str, List[DetectedEntity]] = {}
            titled: Dict[str, List[DetectedEntity]] = {}
            bare: List[DetectedEntity] = []
            for c in members:
                p = parsed[c.id]
                if p.is_full and p.first:
                    full.setdefault(p.first.lower(), []).append(c)
                elif p.honorific:
                    titled.setdefault(p.honorific.lower(), []).append(c)
                else:
                    bare.append(c)

            made: List[PersonCluster] = []
            if full:
                made = [new_cluster(f"{skey}_{fk}", ms) for fk, ms in full.items()]
                for title_key, ms in titled.items():
                    g = TITLE_GENDER.get(title_key, "U")
                    compatible = [cl for cl in made if g == "U" or cl.gender in ("U", g)]
                    for c in ms:
                        if len(compatible) == 1 and not is_relative_mention(blocks.get(c.block_id, ""), c.start, c.end):
                            if g != "U" and compatible[0].gender == "U":
                                compatible[0].gender = g
                            assignment[c.id] = compatible[0]
                        else:
                            uncertain(c)
            elif titled:
                genders = {TITLE_GENDER.get(t, "U") for t in titled} - {"U"}
                if len(genders) <= 1:
                    made = [new_cluster(f"{skey}_titled", [c for ms in titled.values() for c in ms])]
                else:
                    made = [new_cluster(f"{skey}_{t}", ms) for t, ms in titled.items()]
            elif bare:
                tier = "confident" if any(c.tier == "confident" for c in bare) else "uncertain"
                cl = new_cluster(f"{skey}_bare", bare, tier)
                cl.cluster_id += "_bare"
                continue

            for c in bare:
                p = parsed[c.id]
                by_initial = [cl for cl in made if p.initial and p.initial in cl.initials]
                target = by_initial[0] if len(by_initial) == 1 else (made[0] if len(made) == 1 else None)
                if target:
                    assignment[c.id] = target
                else:
                    uncertain(c)

        by_first: Dict[str, List[PersonCluster]] = {}
        for cl in clusters:
            if cl.first_name:
                by_first.setdefault(cl.first_name.lower(), []).append(cl)
        for cl in [c for c in clusters if c.cluster_id.endswith("_bare")]:
            owners = by_first.get(cl.surname.lower(), [])
            if len(owners) == 1 and " " not in cl.surname:
                for eid, assigned in list(assignment.items()):
                    if assigned is cl:
                        assignment[eid] = owners[0]
                clusters.remove(cl)
        return clusters, assignment

    @staticmethod
    def _person_aliases(blocks: Dict[str, str], clusters: List[PersonCluster], assignment: Dict[str, PersonCluster],
                        deceased_spans: Optional[Dict[str, List[Tuple[int, int]]]] = None) -> List[DetectedEntity]:
        """
        Find every further mention of each person: surname alone, with an honorific, with an
        initial, and the first name alone when no one else in the document shares it. Matches
        are in the name's own case or in capitals only. A gendered honorific that contradicts the
        person ('Mrs Hale' next to 'Mr Daniel Hale') is a different person and is kept apart.
        """
        out: List[DetectedEntity] = []
        surname_count: Dict[str, int] = {}
        first_count: Dict[str, int] = {}
        for cl in clusters:
            surname_count[cl.surname.lower()] = surname_count.get(cl.surname.lower(), 0) + 1
            if cl.first_name:
                first_count[cl.first_name.lower()] = first_count.get(cl.first_name.lower(), 0) + 1

        titles = ["Mr", "Mrs", "Ms", "Miss", "Dr", "Prof", "Lord", "Lady", "Sir", "Master", "Dame"]
        block_lower = {bid: text.lower() for bid, text in blocks.items()}
        for cl in clusters:
            if len(cl.surname.replace(" ", "")) < 3:
                continue
            sur_low = cl.surname.lower()
            shared = surname_count[sur_low] > 1
            forms = {cl.surname} | {f"{t}{d} {cl.surname}" for t in titles for d in ("", ".")}
            forms |= {f"{i}{sep}{cl.surname}" for i in cl.initials for sep in (". ", ".", " ")}
            if cl.first_name:
                forms.add(f"{cl.first_name} {cl.surname}")

            for bid, text in blocks.items():
                if sur_low not in block_lower[bid]:
                    continue
                for form in forms:
                    if form.lower() not in block_lower[bid]:
                        continue
                    for m in name_occurrences(text, form):
                        if deceased_spans and any(_overlaps(m.span(), ds) for ds in deceased_spans.get(bid, [])):
                            continue
                        p = parse_person(m.group())
                        conf, tier, target = min(0.90, cl.confidence), cl.tier, cl
                        if p.initial and p.initial not in cl.initials:
                            continue                                    # another person's initial
                        g = TITLE_GENDER.get((p.honorific or "").lower(), "U")
                        if p.honorific and not p.first and is_relative_mention(text, m.start(), m.end()):
                            target, tier, conf = None, "uncertain", 0.70   # 'his wife, Mrs Vance'
                        elif g != "U" and cl.gender not in ("U", g):
                            target, tier, conf = None, "uncertain", 0.70   # gender contradicts: a different person
                        elif shared and not p.first and not p.initial:
                            same = [c for c in clusters if c.surname.lower() == cl.surname.lower() and g != "U" and c.gender == g]
                            target = same[0] if len(same) == 1 else None
                            if target is None:
                                tier, conf = "uncertain", 0.70
                        ent = _entity(bid, m.start(), m.end(), m.group(), "PERSON", conf, tier)
                        out.append(ent)
                        if target:
                            assignment[ent.id] = target

            if cl.first_name and len(cl.first_name) >= 3 and first_count.get(cl.first_name.lower()) == 1:
                first_low = cl.first_name.lower()
                for bid, text in blocks.items():
                    if first_low not in block_lower[bid]:
                        continue
                    for m in name_occurrences(text, cl.first_name):
                        if deceased_spans and any(_overlaps(m.span(), ds) for ds in deceased_spans.get(bid, [])):
                            continue
                        ent = _entity(bid, m.start(), m.end(), m.group(), "PERSON", 0.75, "uncertain")
                        out.append(ent)
                        assignment[ent.id] = cl
        return out

    @staticmethod
    def _defined_term_aliases(blocks: Dict[str, str], cands: List[DetectedEntity], assignment: Dict[str, PersonCluster],
                              alias_of: Dict[str, str]) -> List[DetectedEntity]:
        """
        'Ashworth Care Homes Limited ("Ashworth")': the defined short name is an alias of the full
        name, so every later 'Ashworth' gets the same placeholder. Only a term that shares words or
        initials with the full name counts; role terms such as ("the Company") are not aliases.
        """
        out: List[DetectedEntity] = []
        block_lower = {bid: text.lower() for bid, text in blocks.items()}
        for c in cands:
            if c.type not in ("PERSON", "ORGANISATION"):
                continue
            m = _DEFINED_TERM.match(blocks.get(c.block_id, "")[c.end:])
            if not m or m.group(1):
                continue
            term = m.group(2).strip()
            term_low = term.lower()
            full_words = re.findall(r"[^\W_]+", c.text)
            term_words = re.findall(r"[^\W_]+", term)
            initials = "".join(w[0] for w in full_words if w[0].isupper()).upper()
            if not term_words or not (set(w.lower() for w in term_words) <= set(w.lower() for w in full_words) or term.upper() == initials):
                continue
            for bid, text in blocks.items():
                if term_low not in block_lower[bid]:
                    continue
                for occ in name_occurrences(text, term):
                    ent = _entity(bid, occ.start(), occ.end(), occ.group(), c.type, 0.90)
                    out.append(ent)
                    if c.type == "PERSON" and c.id in assignment:
                        assignment[ent.id] = assignment[c.id]
                    alias_of[ent.id] = c.text
        return out

    @staticmethod
    def _org_aliases(
        blocks: Dict[str, str],
        cands: List[DetectedEntity],
        ner_places: Set[str] = frozenset(),
        alias_of: Optional[Dict[str, str]] = None,
    ) -> List[DetectedEntity]:
        """'Halden' wherever 'Halden Logistics Ltd' was found, unless NER tagged that stem as a place (GPE/LOC)."""
        stem_to_full = {
            org_stem(c.text): c.text
            for c in cands
            if c.type == "ORGANISATION" and has_org_indicator(c.text)
        }
        out = []
        block_lower = {bid: text.lower() for bid, text in blocks.items()}
        for stem, full_name in stem_to_full.items():
            stem_low = stem.lower()
            if (
                len(stem) < 3
                or stem_low in FUNCTION_WORDS
                or stem_low in ner_places
                or re.fullmatch(r"[A-Z]{2,}s?", stem)
            ):
                continue
            for bid, text in blocks.items():
                if stem_low not in block_lower[bid]:
                    continue
                for m in name_occurrences(text, stem):
                    ent = _entity(bid, m.start(), m.end(), m.group(), "ORGANISATION", 0.85, "uncertain")
                    out.append(ent)
                    if alias_of is not None:
                        alias_of[ent.id] = full_name
        return out

    # ------------------------------------------------------------------------------------------
    # 6. Placeholders and 7. propagation
    # ------------------------------------------------------------------------------------------
    @staticmethod
    def _allocate(kept: List[DetectedEntity], assignment: Dict[str, PersonCluster], block_order: Dict[str, int],
                  alias_of: Dict[str, str]) -> None:
        """Numbered in reading order, from each span's final type."""
        registry = EntityRegistry()
        by_id = {e.id: e for e in kept}
        alias_by_text: Dict[str, str] = {}
        for eid, full_name in alias_of.items():
            ent = by_id.get(eid)
            if ent is not None:
                alias_by_text[" ".join(ent.text.lower().split())] = full_name
        for e in sorted(kept, key=lambda e: (block_order.get(e.block_id, 0), e.start)):
            if e.type == "PERSON":
                cl = assignment.get(e.id)
                key = f"cluster:{cl.cluster_id}" if cl else f"text:{' '.join(alias_of.get(e.id, e.text).lower().split())}"
            elif e.type == "ORGANISATION":
                norm = " ".join(e.text.lower().split())
                target = alias_of.get(e.id) or alias_by_text.get(norm)
                if target:
                    key = org_stem(target)
                elif has_org_indicator(e.text) and not re.search(r"\b[A-Z]{2,}s?\s*&", e.text):
                    key = org_stem(e.text)
                else:
                    key = norm
            else:
                key = re.sub(r"[\s\-]", "", e.text)
            e.canonical_id, e.placeholder = registry.allocate(e.type, key)

    @staticmethod
    def _propagate(kept: List[DetectedEntity], blocks: Dict[str, str], public: Dict[str, List[Tuple[int, int]]],
                   deceased_spans: Optional[Dict[str, List[Tuple[int, int]]]] = None) -> List[DetectedEntity]:
        """
        Mask every other occurrence of each detected value with the same placeholder. Without
        this, NER may tag an acronym or name in some places and miss others, and the outbound
        gate then blocks on the unmasked occurrences.
        """
        taken: Dict[str, List[Tuple[int, int]]] = {}
        for e in kept:
            taken.setdefault(e.block_id, []).append((e.start, e.end))
        block_lower = {bid: text.lower() for bid, text in blocks.items()}
        seen: Set[Tuple[str, str]] = set()
        added: List[DetectedEntity] = []
        for e in sorted(kept, key=lambda e: -len(e.text)):          # longest first, so 'Halden Ltd' beats 'Halden'
            key = (e.type, e.text)
            if key in seen or len(e.text.strip()) < 2:
                continue
            seen.add(key)
            needle_low = e.text.lower()
            is_name = e.type in ("PERSON", "ORGANISATION")
            exact_rx = None if is_name else re.compile(rf"(?<![\w@.]){re.escape(e.text)}(?![\w@])")
            for bid, text in blocks.items():
                if needle_low not in block_lower[bid]:
                    continue
                if is_name:
                    hits = name_occurrences(text, e.text)
                else:
                    hits = exact_rx.finditer(text)
                for m in hits:
                    span = m.span()
                    if any(_overlaps(span, t) for t in taken.get(bid, [])):
                        continue
                    if e.type in ("PERSON", "ORGANISATION") and any(_overlaps(span, p) for p in public.get(bid, [])):
                        continue
                    if e.type == "PERSON" and deceased_spans and any(_overlaps(span, ds) for ds in deceased_spans.get(bid, [])):
                        continue
                    copy = e.model_copy(update={"id": f"ent_{uuid.uuid4().hex[:10]}", "block_id": bid, "start": span[0],
                                                "end": span[1], "text": m.group(), "surface_forms": list(e.surface_forms)})
                    added.append(copy)
                    taken.setdefault(bid, []).append(span)
        return added

    @staticmethod
    def _surface_forms(kept: List[DetectedEntity], assignment: Dict[str, PersonCluster]) -> None:
        for e in kept:
            forms = list(e.surface_forms or [e.text])
            if e.type == "PERSON":
                cl = assignment.get(e.id)
                forms += sorted(person_forms(cl.canonical_name if cl else e.text))
            elif e.type == "ORGANISATION":
                stem = org_stem(e.text)
                if stem != e.text:
                    forms.append(stem)
            e.surface_forms = list(dict.fromkeys(f for f in forms if f))

    # ------------------------------------------------------------------------------------------
    # 5. Overlap resolution
    # ------------------------------------------------------------------------------------------
    def _deduplicate_spans(self, entities: List[DetectedEntity], block_texts: Dict[str, str]) -> List[DetectedEntity]:
        """
        Resolve overlapping spans per block. Structured values (NI, DOB, references...) always win
        and can never be swallowed; a name span that runs into one is trimmed before it.
        """
        by_block: Dict[str, List[DetectedEntity]] = {}
        for ent in entities:
            by_block.setdefault(ent.block_id, []).append(ent)

        result: List[DetectedEntity] = []
        for block_id, ents in by_block.items():
            text = block_texts.get(block_id, "")
            structured = [e for e in ents if e.type in HIGH_PRIORITY_STRUCTURED]
            cleaned: List[DetectedEntity] = []
            for ent in ents:
                if ent.type in PATTERNS:
                    cleaned.append(ent)
                    continue
                hit = next((s for s in structured if _overlaps((ent.start, ent.end), (s.start, s.end))), None)
                if hit is None:
                    cleaned.append(ent)
                elif ent.start < hit.start:
                    trimmed = text[ent.start:hit.start].strip()
                    if len(trimmed) >= 3 and trimmed.lower() not in ("dob", "date of birth", "date", "tel", "acc", "account"):
                        ent.end, ent.text = ent.start + len(trimmed), trimmed
                        cleaned.append(ent)

            def _prio(x: DetectedEntity) -> int:
                if x.type in ("ONLINE_ID", "EMAIL"):
                    return -1
                if x.type == "REFERENCE":
                    return 1
                if x.type in HIGH_PRIORITY_STRUCTURED:
                    return 0
                if x.type not in PATTERNS:
                    return 2
                return 3

            cleaned.sort(key=lambda x: (x.start, _prio(x), -x.confidence, -(x.end - x.start)))
            merged: List[DetectedEntity] = []
            for ent in cleaned:
                if not merged or ent.start >= merged[-1].end:
                    merged.append(ent)
                    continue
                prev = merged[-1]
                if ent.end <= prev.end:                                   # enclosed
                    if _prio(ent) < _prio(prev):
                        merged[-1] = ent
                    elif ent.confidence > prev.confidence and (ent.start, ent.end) == (prev.start, prev.end):
                        merged[-1] = ent
                    else:
                        prev.surface_forms = list(dict.fromkeys(prev.surface_forms + [ent.text] + ent.surface_forms))
                    continue
                if prev.type in PATTERNS or ent.type in PATTERNS:          # partial overlap with a structured value
                    if prev.type in PATTERNS:
                        ent.start = prev.end
                        ent.text = text[ent.start:ent.end].strip()
                        if len(ent.text) >= 3:
                            merged.append(ent)
                    else:
                        prev.end = ent.start
                        prev.text = text[prev.start:prev.end].strip()
                        prev.end = prev.start + len(prev.text)
                        if len(prev.text) < 3:
                            merged[-1] = ent
                        else:
                            merged.append(ent)
                    continue
                # Partial overlap of two name spans: merge
                new_start, new_end = min(prev.start, ent.start), max(prev.end, ent.end)
                new_text = text[new_start:new_end] if text else ent.text
                org_word = has_org_indicator(prev.text) or has_org_indicator(ent.text)
                if org_word or "ORGANISATION" in (prev.type, ent.type):
                    dom_type, conf, tier = "ORGANISATION", max(prev.confidence, ent.confidence), ("confident" if org_word else "uncertain")
                else:
                    best = prev if prev.confidence >= ent.confidence else ent
                    dom_type, conf, tier = best.type, best.confidence, best.tier
                prev.surface_forms = list(dict.fromkeys(prev.surface_forms + ent.surface_forms + [new_text, prev.text, ent.text]))
                prev.start, prev.end, prev.text = new_start, new_end, new_text
                prev.type, prev.confidence, prev.tier = dom_type, conf, tier
            result.extend(merged)
        return result

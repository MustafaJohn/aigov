import re

from app.detector.names import NAME_TOKEN, PARTICLE_RE
from app.detector.vocab import (
    CORPORATE_AMOUNT_CUES,
    HEALTH_TERMS,
    PERSONAL_AMOUNT_CUES,
    RELIGION_DENOMINATIONS,
    TRADE_UNION_ABBREVIATIONS,
    UK_BANK_PATTERNS,
    WORSHIP_PLACES,
)


def luhn_ok(value: str) -> bool:
    """Payment card check digit. A 16-digit number that fails it is a reference, not a card."""
    digits = [int(c) for c in value if c.isdigit()]
    if len(digits) < 13:
        return False
    total = 0
    for i, d in enumerate(reversed(digits)):
        if i % 2:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


# UK and International PII regular expression patterns
PATTERNS = {
    "NI_NUMBER": {
        "regex": re.compile(r"\b(?:[A-CEGHJ-PR-TW-Z]{2}|QQ)\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b", re.IGNORECASE),
        "label": "National Insurance No.",
    },
    "SORT_CODE": {
        # UK Sort Code: require sort-code label or banking/account-number context (avoids dd-mm-yy dates like 12-03-26)
        "regex": re.compile(
            r"(?i:\b(?:sort(?:\s+code)?|s\/c|bank\s+code)\s*[:\-–#|]?\s*)(\d{2}[-\s]\d{2}[-\s]\d{2})\b"
            r"|(?i:\b(?:trust\s+account|bank\s+account|account|acct|a\/c|iban|barclays|hsbc|lloyds|natwest|santander|monzo|starling|halifax|nationwide)\b[^.\n]{0,20}?)(\d{2}-\d{2}-\d{2})\b"
            r"|\b(\d{2}-\d{2}-\d{2})(?=(?:\s*[,\/]\s*|\s+(?:acct?|account(?:\s+no\.?)?)?\s*[:#\-]?\s*)\d{8,10}\b)"
        ),
        "label": "Sort Code",
    },
    "ACCOUNT_NUMBER": {
        # Require bank/account context: Account, Account Number, Account No, A/C, Bank Acc
        "regex": re.compile(r"(?i:\b(?:acc(?:ount)?(?:\s+(?:no\.?|number))?|a\/c|bank\s+acc(?:ount)?)\s*[:#\-|]?\s*)(\d{8,10})\b"),
        "label": "Bank Account No.",
    },
    "CREDIT_CARD": {
        "regex": re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b"),
        "label": "Card Number",
        "validate": luhn_ok,
    },
    "UK_POSTCODE": {
        "regex": re.compile(r"\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b", re.IGNORECASE),
        "label": "UK Postcode",
    },
    "PHYSICAL_ADDRESS": {
        "regex": re.compile(
            r"\b(?:(?:Flat|Apartment|Apt\.?|Unit|Suite|Room|House)\s+[A-Za-z0-9-]+\s*,\s*)?"
            r"\d{1,4}[A-Za-z]?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+"
            r"(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Lane|Ln\.?|Drive|Dr\.?|Grove|Gr\.?|Way|Close|Cl\.?|Gardens|Court|Ct\.?|Boulevard|Blvd\.?|Hill|Walk|Terrace|Terr\.?|Square|Sq\.?|Crescent|Cres\.?|Place|Pl\.?|Mews|Row|Green|Park|Rise|View|Vale|Parade|Wharf|Quay|Circus|Broadway|Alley|Heath|Common|Mount|Ridge|Estate)"
            r"(?:,\s*[A-Z][a-z]+)?(?=\b|[.,;\s]|$)"
            r"|(?i:\b(?:Flat|Apartment|Apt\.?|Unit|Suite|Room)\s+(?:No\.?\s*)?(?:[A-Z]?\d{1,4}[A-Za-z]?|\d{1,4}-[A-Za-z0-9]+)(?:\s*,\s*[A-Z][A-Za-z0-9\s'&-]{2,35}(?:House|Court|Mansions|Apartments|Tower|Lodge|Place|Building|Block|Hall|Mews))?)\b"
            # Labelled address fields (UK and international forms)
            r"|(?i:\b(?:(?:home|postal|residential|current|previous)\s+address|street\s+name(?:\s+and\s+number)?(?:/house\s+name)?|town|city|county|country|district|taluk|tehsil|state)\b[ \t]*[:\-–][ \t]*)"
            r"(?![.…\s]*(?:$|post\s*code|pin\s*code|county|country))([A-Za-z0-9][A-Za-z0-9\s,'&-]{1,65}?)(?=(?:[ \t]+(?:Post\s*Code|Postcode|PIN\s*Code|Pincode|County|Country)\b|\t|[.;\n…]+|$))"
            # Labelled Indian PIN / postal / ZIP codes
            r"|(?i:\b(?:pin(?:\s*code)?|postal\s*code|zip(?:\s*code)?)\b[ \t]*[:\-–]?[ \t]*)([1-8]\d{2}[ \t]?\d{3}|\d{5}(?:-\d{4})?)(?![\w-])"
            # Indian / international structured addresses (H.No., Plot No., Sector, Phase, Nagar, Marg, etc.)
            r"|\b(?:(?:H\.?\s*No\.?|House\s+No\.?|Door\s+No\.?|D\.?\s*No\.?|Plot\s+No\.?|Survey\s+No\.?|Khasra\s+No\.?|Block|Sector|Phase|Pocket|Ward)\s*[A-Za-z0-9][A-Za-z0-9/\-]*|[A-Z]-\d{1,4}[A-Za-z]?|\d{1,4}[A-Za-z]?/\d{1,4}[A-Za-z]?|\d{1,4}-\d{1,4}-\d{1,5})"
            r"(?:[ \t]*,[ \t]*[A-Za-z0-9][A-Za-z0-9\s.'&-]{1,40}){0,4}"
            r"[ \t]*,[ \t]*[A-Za-z][A-Za-z\s.'&-]{1,35}\b(?:Nagar|Colony|Marg|Path|Chowk|Vihar|Enclave|Layout|Extension|Extn\.?|Puram|Bagh|Ganj|Bazar|Bazaar|Mohalla|Gali|Peth|Cross|Main|Sector|Phase|Road|Rd\.?|Street|St\.?|Avenue|Ave\.?|Lane|Ln\.?|Hills?|Residency|Heights|Towers?|Apartments?|Society|Complex)\b"
            r"(?:[ \t]*,[ \t]*[A-Za-z][A-Za-z\s.'&]{0,34}[A-Za-z.]){0,3}(?:(?:[ \t]*[-–,:][ \t]*|[ \t]+)[1-8]\d{2}[ \t]?\d{3})?(?![\w-])"
            # Unlabelled Indian address clauses anchored by a comma-separated locality/city + 6-digit PIN code
            r"|\b(?:(?:H\.?\s*No\.?|House\s+No\.?|Door\s+No\.?|Plot\s+No\.?|Flat(?:\s+No\.?)?|Block|Sector|Phase|[A-Z]-\d{1,4}|\d{1,4}[A-Za-z]?[/-]?\d{0,4}[A-Za-z]?)[ \t]*[A-Za-z0-9][A-Za-z0-9\s.'&-]{0,35},[ \t]*)"
            r"(?:[A-Za-z0-9][A-Za-z0-9\s.'&-]{1,35},[ \t]*){0,4}"
            r"[A-Za-z][A-Za-z\s.]{2,30}(?:[ \t]*[,:\-–][ \t]*|[ \t]+)[1-8]\d{2}[ \t]?\d{3}(?![\w-])"
            # Standalone Indian locality/road token with building/sector number (e.g. "14 MG Marg, Prayagraj" or "Sector 18, Noida")
            r"|\b(?:(?:Sector|Phase|Block|Plot)\s+\d{1,3}[A-Za-z]?[ \t]*,[ \t]*[A-Za-z][A-Za-z\s.]{2,30}|\d{1,4}[A-Za-z]?\s+(?:[A-Z][A-Za-z.]*\s+){1,3}(?:Marg|Path|Nagar|Colony|Vihar|Enclave|Layout|Puram|Bagh|Ganj|Chowk|Cross|Main)(?:[ \t]*,[ \t]*[A-Za-z][A-Za-z\s.]{2,30})?)(?:[ \t]*[-–,][ \t]*[1-8]\d{2}[ \t]?\d{3})?(?![\w-])"
        ),
        "label": "Street Address",
    },
    "LOCATION_COORDS": {
        "regex": re.compile(
            r"(?i:(?:lat(?:itude)?|lon(?:gitude)?|gps|location|coords?|coordinates?)[ \t]*[:\-–]?[ \t]*)?"
            r"(-?\d{1,2}\.\d{4,8}[ \t]*°?[ \t]*[NS]?[ \t]*[,;][ \t]*-?\d{1,3}\.\d{4,8}[ \t]*°?[ \t]*[EW]?)\b"
        ),
        "label": "Location Coordinates",
    },
    "ONLINE_ID": {
        "regex": re.compile(
            r"https?://[^\s<>\"{}|\\^`\[\]]+(?<![.,;:!?)])"
            r"|\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b"
            r"|\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b"
            r"|(?<![\w.])@[A-Za-z][A-Za-z0-9_.]{2,29}\b(?!\.[A-Za-z]{2,})"
            r"|(?i:\b(?:username|user\s+id|handle|online\s+(?:tag|id|identifier)|cookie\s+id|device\s+id|imei|imsi|mac\s+address|ip\s+address|social\s+media|linkedin|twitter|instagram)[ \t]*[:\-–][ \t]*)([A-Za-z0-9@_/-][A-Za-z0-9@._/-]{2,59}(?<![.:]))"
        ),
        "label": "Online Identifier",
    },
    "EMAIL": {
        "regex": re.compile(r"\b[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+\b"),
        "label": "Email Address",
    },
    "PHONE": {
        "regex": re.compile(
            r"(?<![\w£$€])(?:"
            # 1. UK Mobile & Landline: +44, 0044 (with optional (0)), or domestic 0
            r"(?:(?:\+44|0044)[\s.-]?(?:\(0\)[\s.-]?)?|0)"
            r"(?:"
            r"7\d{3}[\s.-]?\d{3}[\s.-]?\d{3}"           # 07xxx xxx xxx (UK mobile)
            r"|7\d{3}[\s.-]?\d{6}"                      # 07xxx xxxxxx (UK mobile standard)
            r"|7\d{2}[\s.-]?\d{3}[\s.-]?\d{4}"          # 07xx xxx xxxx (UK mobile)
            r"|7\d{8,9}"                                # 07xxxxxxxxx (UK mobile compact)
            r"|2\d[\s.-]?\d{4}[\s.-]?\d{4}"             # 020 xxxx xxxx (London)
            r"|1\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}"   # 01xxx xxxxxx (UK Geographic)
            r"|1\d{8,9}"                                # 01xxxxxxxxx (compact geographic)
            r"|3\d{2}[\s.-]?\d{3,4}[\s.-]?\d{3,4}"     # 03xx xxx xxxx (UK Business)
            r"|800[\s.-]?\d{3,4}[\s.-]?\d{3,4}"        # 0800 xxx xxxx (UK Freephone)
            r"|8\d{2}[\s.-]?\d{3,4}[\s.-]?\d{3,4}"     # 08xx xxx xxxx (UK Special)
            r")"
            # 2. Bracketed UK area / mobile codes: (07xxx) xxxxxx, (020) xxxx xxxx, (01xxx) xxxxxx
            r"|\((?:07\d{3}|02\d|01\d{2,4})\)[\s.-]?\d{3,4}[\s.-]?\d{3,4}"
            # 3. International format (+ followed by country code and 7-15 grouped digits)
            r"|\+[1-9]\d{0,2}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?(?:\d{1,4}[\s.-]?){2,4}\d{2,4}"
            # 4. North American NANP: (xxx) xxx-xxxx, xxx-xxx-xxxx, +1-xxx-xxx-xxxx
            r"|(?:\+?1[\s.-]?)?\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}"
            r"|(?:\+?1[\s.-])?\d{3}[.-]\d{3}[.-]\d{4}"
            r"|\+1[\s.-]\d{3}[\s.-]\d{3}[\s.-]\d{4}"
            r")(?![\w£$€])"
            # 5. Labelled phone or mobile numbers (group 1 extracts phone value)
            r"|(?i:\b(?:tel(?:ephone)?|phone|mob(?:ile)?|cell(?:phone)?|contact(?:\s+(?:no|number|details))?|whats\s?app|direct\s+dial|direct\s+line|d\.d\.|fax|ph)\b\.?"
            r"\s*(?:no\b\.?|number|num)?\s*[:\-–]?\s*)"
            r"((?:\+?\d{1,4}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}(?:[\s.-]?\d{1,4})?)"
        ),
        "label": "Phone Number",
    },
    "PASSPORT": {
        "regex": re.compile(r"(?i:\b(?:passport|ppt|passport\s+no\.?|passport\s+number)(?:\s*\([^)]*\))?\s*[:#\-–]?\s*)([A-Z0-9]{8,10})\b"),
        "label": "Passport Number",
    },
    "DRIVING_LICENCE": {
        "regex": re.compile(r"(?i:\b(?:driving\s+licence|driver\s+licence|licence\s+no\.?)\s*[:#-]?\s*)([A-Z0-9\s]{8,18})\b|\b([A-Z]{5}\d{6}[A-Z0-9]{5})\b"),
        "label": "Driving Licence No.",
    },
    # UK GDPR Art 4(1) Direct Identifier: Vehicle registration numbers (labelled or standard UK DVLA format)
    "VEHICLE_REG": {
        "regex": re.compile(
            r"(?i:\b(?:vehicle\s+(?:reg(?:istration)?(?:\s+(?:no\.?|number))?|plate)|number\s+plate|vrn)\s*[:#\-–]?\s*)([A-Z0-9][A-Z0-9\s-]{3,9}[A-Z0-9])\b"
            r"|(?i:(?<!company\s)(?<!charity\s)(?<!vat\s)\breg(?:istration)?\s+(?:no\.?|number|plate)\s*[:#\-–]?\s*)((?=[A-Z0-9\s-]*[A-Z])[A-Z0-9][A-Z0-9\s-]{3,9}[A-Z0-9])\b"
            r"|\b([A-HJ-PR-Y]{2}\d{2}\s?[A-HJ-PR-Z]{3})\b"
        ),
        "label": "Vehicle Registration",
    },
    "MATTER_REF": {
        # Matter references: uppercase legal prefixes (MAT, REF, CLM, FILE, CAS, CASE, ACT, EMP) or uppercase law firm initials with year/number (e.g. KB/2026/0912)
        # HMCTS claim numbers (KB-2026-000123, CL-2025-000045) are publicly searchable and identify the matter.
        "regex": re.compile(r"\b(?:(?:MAT|REF|CLM|FILE|CAS|CASE|ACT|EMP)[\/-][A-Za-z0-9\/-]{4,15}|[A-Z]{2,4}[\/-]\d{4}[\/-][A-Za-z0-9\/-]{3,10}|[A-Z]{1,3}\d{0,2}-\d{4}-\d{6})\b"),
        "label": "Matter/Case Ref",
    },
    # Corporate / Business identifiers: UK Companies House, VAT, Charity & LEI registration numbers
    "COMPANY_REG_NUMBER": {
        "regex": re.compile(
            r"(?i:\b(?:company\s+(?:reg(?:istration)?\s*(?:no\.?|number)|no\.?|number)|co\.?\s*reg(?:istration)?\s*(?:no\.?|number)|"
            r"registered\s+(?:company\s+)?(?:no\.?|number)|crn|companies\s+house\s*(?:no\.?|number)|"
            r"registered\s+in\s+(?:england(?:\s+and\s+wales)?|scotland|northern\s+ireland|wales)\s*(?:under|with)?\s*(?:company\s+)?(?:no\.?|number)?|"
            r"(?:registered\s+)?charity\s+(?:reg(?:istration)?\s*)?(?:no\.?|number)|vat\s+(?:reg(?:istration)?\s*)?(?:no\.?|number)|lei)(?!\w)"
            r"[ \t]*(?:is[ \t]+)?[:#\-–(]?[ \t]*)([A-Z]{0,3}\d{6,10}[A-Z]?|GB\d{9,12}|[0-9A-Z]{20})\b"
            r"|\b((?:SC|NI|OC|SO|NC|SL|LP|FC|SE|CE|IP)\d{6}[A-Z]?)\b"
        ),
        "label": "Company Registration No.",
    },
    # Corporate financial valuations & metrics
    "COMPANY_VALUATION": {
        "regex": re.compile(
            r"(?i:\b(?:(?:pre-money|post-money|company|business|enterprise|equity|asset|portfolio|goodwill|fair\s+market)?\s*valuation|"
            r"enterprise\s+value|equity\s+value|market\s+capitalisation|market\s+cap|annual\s+(?:turnover|revenue)|net\s+assets|gross\s+revenue|"
            r"ebitda(?:\s+multiple)?|share\s+capital|purchase\s+price|deal\s+value|consideration\s+value|shareholding|equity\s+stake|majority\s+stake|minority\s+stake)\b"
            r"[ \t]*(?:of|at|is|was|estimated\s+at|valued\s+at)?[ \t]*[:\-–]?[ \t]*"
            r"((?:£|\$|€)\s?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|billion|thousand|mn|bn|k|m))?\b|\d+(?:\.\d+)?\s*(?:(?:million|billion|mn|bn|\s*x)\b|%)(?:\s*(?:GBP|USD|EUR|ordinary\s+shares|shares|equity))?))"
            r"|(?i:\bvalued\s+at\s+)((?:£|\$|€)\s?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|billion|thousand|mn|bn|k|m))?\b|\d+(?:\.\d+)?\s*(?:million|billion|mn|bn)\s+(?:GBP|USD|EUR)\b)"
        ),
        "label": "Company Valuation",
    },
    # Relevant commercial/corporate business metadata (non-personal unless tied to a sole trader)
    "BUSINESS_INFO": {
        "regex": re.compile(
            r"(?i:\b(?:registered\s+(?:office|address)|principal\s+place\s+of\s+business|trading\s+(?:name|as)|sic\s+code|business\s+sector|"
            r"parent\s+company|ultimate\s+parent|subsidiary\s+of|beneficial\s+owner(?:ship)?|person\s+with\s+significant\s+control|\bpsc\b|"
            r"credit\s+facility|loan\s+facility|incorporation\s+date|board\s+resolution|shareholder\s+structure)[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{1,86}[^\s.;])?)"
            r"|(?i:\btrading\s+as\s+)([A-Z][A-Za-z0-9\s&'.-]{2,45})(?=[.,;\n]|$)"
        ),
        "label": "Business Information",
    },
    "REFERENCE": {
        # Personal reference numbers, defined by shape rather than by scheme so unseen schemes are covered:
        #   1. a labelled value: "Policy number: PX-77120-B", "Booking ref: 8KQ2ZT", "UAN 3434-..."
        #   2. letters then 6+ digits: IHS204518736, GWF071234567, BRP ZU1234567, IHSC..., NHS-style prefixes
        #   3. four groups of four digits that fail the card check (UAN 3434-0459-5933-5592)
        #   4. exhibit marks (MP/1), which are the witness's initials
        # Values must contain a digit, so "reference to Article 3" or "Ref: see above" never match.
        "regex": re.compile(
            r"(?i:\b(?:(?:reference|ref|application|policy|claim|case|booking|customer|client|patient|membership|"
            r"student|employee|staff|payroll|personnel|participant|subject|donor|pseudonym|council\s+tax|pension|tax|national|"
            r"transaction|order|invoice|payment|account\s+ref|visa\s+application|certificate|registration|licence|permit|id)\s*(?:no\b\.?|number|num|id|code|ref(?:erence)?\b)?|"
            r"UAN|GWF|BRP(?:\s+(?:no\b\.?|number))?|UTR|PAYE(?:\s+ref)?|NHS(?:\s+(?:no\b\.?|number|id))?)\.?\s*(?:is\s+)?[:#]?\s*)"
            r"((?=[A-Z0-9\-/.\s]*\d)[A-Z0-9][A-Z0-9\-/.]{2,10}\s+\d{6,12}[A-Z]?|(?=[A-Z0-9\-/.]*\d)[A-Z0-9][A-Z0-9\-/.]{4,24}[A-Z0-9]|\d{3}[\s.-]?\d{3}[\s.-]?\d{4}|(?=[A-Z0-9\-/]*\d)[A-Z0-9][A-Z0-9\-/]{1,12})(?![\w-])"
            r"|\b(?:IHS|GWF|BRP|UAN|UTR)[-\s]?\d{6,12}[A-Z]?\b"
            r"|\b[A-Z]{2,5}\d{6,12}[A-Z]?\b"
            r"|\b\d{4}(?:[-\s]\d{4}){3}\b"
            r"|\b[A-Z]{2,3}/\d{1,3}\b(?!/)"          # exhibit marks carry the witness's initials: MP/1, JRS/12
        ),
        "label": "Reference Number",
    },
    "MONETARY_AMOUNT": {
        "regex": re.compile(r"(?:£|\$|€)\s?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|billion|thousand|k|m))?\b", re.IGNORECASE),
        "label": "Financial Amount",
    },
    "DATE_OF_BIRTH": {
        "regex": re.compile(
            r"(?i:\b(?:DOB|D\.O\.B\.|Date\s+of\s+Birth|birth\s+date|born(?:\s+on)?(?:\s+the)?)\s*(?:is\s+)?[:\-–]?\s*)"
            r"(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,]+\d{2,4})\b"
        ),
        "label": "Date of Birth",
    },
    "DOCUMENT_DATE": {
        "regex": re.compile(
            r"(?i:\b(?:date\s+of\s+(?:issue|expiry|expiration)|issue\s+date|expiry\s+date|valid\s+from|valid\s+until|expires?\s+on)\s*(?:is\s+)?[:\-–]?\s*)"
            r"(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,]+\d{2,4})\b"
        ),
        "label": "Document Date",
    },
    # UK GDPR Article 9: Health data (diagnoses, conditions, medication, disability, clinical treatment, physical & mental health)
    "HEALTH_DATA": {
        "regex": re.compile(
            r"(?i:\b(?:diagnosis|medical\s+(?:condition|examination|report|record|history|notes|restriction)|clinical\s+notes|gp\s+notes|prognosis|"
            r"health\s+(?:condition|status)|medication|prescription|treatment|allerg(?:y|ies)|disability(?:\s+status)?|injur(?:y|ies)|heart\s+rate|blood\s+pressure|bmi|"
            r"physical\s+(?:limitation|condition)|mental\s+(?:health(?:\s+assessment)?|state|wellbeing)|emotional\s+(?:wellbeing|distress)|"
            r"psychological\s+(?:report|assessment|state)|psychiatric\s+(?:report|assessment|history)|personality\s+assessment|cognitive\s+assessment|"
            r"hospital\s+admission|surgical\s+history|sick\s+days|sickness\s+absence|illness|symptoms|blood\s+(?:type|group))[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{0,78}[^\s.;])?)"
            r"|(?i:\b(?:diagnosed\s+with|suffers?\s+from|suffering\s+from|experiencing(?![ \t]+(?:cash[\s-]flow|financial|economic|technical|operational|supply|staffing|market|trading|commercial|logistical|system|network|service)?[ \t]*(?:difficulties|problems|issues|delays|shortages|disruption|downturn|losses|pressures|challenges)\b)|complaining\s+of|treated\s+for|undergoing\s+(?:treatment|therapy|surgery|counselling|rehabilitation)\s+for|"
            r"(?<!\bthe\s)(?<!\ba\s)(?<!\bas\s)prescribed(?![ \t]+(?:form|manner|format|period|time|limit|date|fee|amount|way|rules?|regulations?|requirements?|notice|process|procedure|terms|by|under|in)\b)|taking\s+medication\s+for|hospitalised\s+(?:for|with)|admitted\s+to\s+hospital\s+(?:for|with)|"
            r"referred\s+to\s+(?:occupational\s+health|psychiatry|physiotherapy|counselling)|recovering\s+from|medical\s+history\s+of|living\s+with(?![ \t]+(?:my|his|her|their|our)\b))[ \t]+)"
            r"(?!(?:in|on|at|since|during|after|before)\b)([A-Za-z0-9][A-Za-z0-9\s,'-]{1,58}\S)(?=[.,;\n]|$|\s+(?:and|which|since|in\s+\d{4}))"
            r"|(?i:\b(?:signed\s+off(?:\s+work)?|off\s+(?:work\s+)?sick|absent\s+from\s+work|sick\s+leave|medical\s+leave|fit\s+note|gp\s+(?:note|letter|report|referral)|"
            r"occupational\s+health\s+(?:referral|assessment|report)|reasonable\s+adjustments?|unfit\s+for\s+work)[ \t]+(?:due\s+to|for|with|citing|stating|regarding|relating\s+to)[ \t]+)"
            r"([A-Za-z0-9][A-Za-z0-9\s,'-]{2,60}[^\s.,;])(?=[.,;\n]|$|\s+(?:and|which|since|from|in\s+\d{4}))"
            r"|(?i:\b(?:" + "|".join(HEALTH_TERMS) + r")\b)"
        ),
        "label": "Health Data",
    },
    # UK GDPR Article 9: Genetic & biometric data used for identification
    "BIOMETRIC_GENETIC": {
        "regex": re.compile(
            r"(?i:\b(?:dna\s+(?:profile|sample|sequence|match|test)|genetic\s+(?:data|marker|test|profile|condition)|fingerprint(?:\s+(?:id|template|scan|data))?|face\s+scan|facial\s+recognition(?:\s+(?:id|template))?|retinal\s+scan|iris\s+scan|voiceprint|biometric\s+(?:data|id|template|identifier))[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{0,78}[^\s.;])?)"
            r"|\b(?:DNA\s+profile|fingerprint\s+template|biometric\s+ID)\s+[A-Z0-9-]{4,24}\b"
        ),
        "label": "Biometric/Genetic Data",
    },
    # UK GDPR Article 9: Race/ethnicity, political opinions, religion/philosophical beliefs, trade union, sexual orientation
    "SPECIAL_CATEGORY": {
        "regex": re.compile(
            r"(?i:\b(?:race|ethnic(?:ity|\s+background|\s+origin)?|religion|religious\s+beliefs?|philosophical\s+beliefs?|faith|political\s+(?:opinion|affiliation|party|views?)|trade\s+union(?:\s+membership)?|union\s+membership|sexual\s+orientation|sex\s+life)[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{0,78}[^\s.;])?)"
            r"|(?i:\bmember\s+of\s+(?:the\s+)?)([A-Z][A-Za-z\s&-]{2,40}?\s+(?:Union|Party))\b"
            r"|(?i:\b(?:practising\s+(?:" + "|".join(RELIGION_DENOMINATIONS) + r")|attends\s+(?:" + "|".join(WORSHIP_PLACES) + r")|same-sex\s+(?:partner|spouse|marriage))\b)"
            r"|\b(?:" + "|".join(TRADE_UNION_ABBREVIATIONS) + r")\s+(?:member|rep(?:resentative)?|steward)\b"
        ),
        "label": "Special Category Data",
    },
    # UK GDPR Article 10 & DPA 2018 s.11(2): Criminal convictions, offences, alleged offences, investigations, sentencing
    "CRIMINAL_DATA": {
        "regex": re.compile(
            r"(?i:\b(?:criminal\s+(?:record|conviction|offence|charge|history|investigation|proceedings|activity)|conviction|alleged\s+offence|suspected\s+(?:offence|criminal\s+activity)|offence|sentenc(?:e|ing)|bail\s+conditions?)[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{0,98}[^\s.;])?)"
            r"|(?i:\b(?:convicted\s+of|charged\s+with(?![ \t]+(?:administering|managing|overseeing|implementing|enforcing|investigating|reviewing|drafting|preparing|maintaining|operating|running|supervising|ensuring|carrying\s+out|the\s+(?:duty|duties|task|responsibility|function)|a\s+(?:duty|task|responsibility|function))\b)|arrested\s+for|pleaded\s+guilty\s+to|sentenced\s+to|suspected\s+of|under\s+investigation\s+for|prosecuted\s+for|acquitted\s+of)[ \t]+)(?!(?:in|on|at|since|during|after|before)\b)([^\n.;]{2,78}?[^\s.;])(?=[.,;\n]|$|\s+(?:and|which|since|but|who|while|whilst|before|after|in\s+\d{4}))"
        ),
        "label": "Criminal Offence Data",
    },
    # UK GDPR Article 4(1) / Art 9 (when emotional/mental state): Subjective opinions, behavioural observations & allegations
    "OPINION_ALLEGATION": {
        "regex": re.compile(
            r"(?i:\b(?:described|referred\s+to|characterised|characterized|labelled|labeled|perceived|regarded|viewed|noted|reported|assessed|considered|found|deemed|judged)\s+)"
            r"(?:(?i:him|her|them|the\s+(?:claimant|employee|grievant|complainant|worker|staff\s+member|applicant|respondent|defendant|witness))|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)"
            r"(?i:\s+(?:as|to\s+be)\s+)([^\n.;]{3,78}[^\s.;])"
            r"|(?i:\b(?:alleged\s+that\s+(?:he|she|they)\s+(?:was|were|had)|accused\s+(?:him|her|them)\s+of|complaints?\s+(?:that|about)\s+(?:him|her|them)\s+(?:being|was|were|having)?)[ \t]+)([^\n.;]{3,78}[^\s.;])"
            r"|(?i:\b(?:emotional\s+state|temperament|demeanour|performance\s+(?:review|rating|assessment|concerns?)|credibility\s+assessment)[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{1,76}[^\s.;])?)"
            r"|(?:\b(?i:he|she|they|the\s+(?:claimant|employee|worker|applicant|grievant|complainant|respondent|defendant|witness))|\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)"
            r"(?i:\s+(?:is|was|were|seemed|seems|appeared|appears|became|acted|behaved|sounded|felt)\s+)"
            r"((?:(?:very|too|overly|extremely|visibly|emotionally|mentally|increasingly|rather|quite|somewhat|consistently)\s+)?"
            r"(?:emotional(?:ly)?|unreliable|unstable|erratic|volatile|temperamental|distressed|anxious|depressed|stressed|overwhelmed|tearful|agitated|"
            r"hostile|aggressive|confrontational|defensive|abrasive|intimidating|uncooperative|insubordinate|disruptive|incompetent|untrustworthy|"
            r"dishonest|manipulative|negligent|burnt[\s-]out|fragile|demotivated|disengaged|underperforming|unable\s+to\s+cope|irrational|unprofessional)"
            r"(?:\s+(?:and|or|,)\s+(?:too\s+|very\s+|overly\s+|extremely\s+|emotionally\s+)?[a-z][a-z\s-]{2,35})?)(?=[.,;\n]|$|\s+(?:during|at|in|when|with|towards|around))"
            r"|(?i:\b(?:his|her|their)\s+(?:emotional\s+state|temperament|demeanour|attitude|behaviour|conduct)\s+(?:is|was|appeared|seemed|remained)\s+)([^\n.;]{3,65}[^\s.;])"
        ),
        "label": "Opinion/Emotional State",
    },
    # UK GDPR Article 4(1) & Recital 26: Indirect identifiers combining role, location, age, dates, incident or family details
    "INDIRECT_IDENTIFIER": {
        "regex": re.compile(
            r"\b((?i:(?:the\s+only|the\s+sole)\s+(?:female|male|woman|man|junior|senior|disabled|pregnant|black|asian|ethnic\s+minority)?[ \t]*[a-z][a-z\s-]{2,40}?\s+(?:in|at|for|of)\s+(?:the\s+)?)[A-Z][A-Za-z0-9\s&-]{2,40})(?=[.,;\n]|$|\s+(?:who|and|which))"
            r"|\b((?i:the\s+(?:managing\s+director|chief\s+executive|senior\s+partner|sole\s+(?:director|trader|proprietor|partner)|head\s+of\s+[a-z\s]{2,25}|regional\s+manager|branch\s+manager)\s+(?:of|at|in|for)\s+(?:the\s+)?)[A-Z][A-Za-z0-9\s&.-]{2,45})(?=[.,;\n]|$|\s+(?:who|and|which))"
            r"|(?i:\b((?:a|an)\s+\d{1,3}[\s-]year[\s-]old\s+(?:male|female|man|woman|patient|employee|claimant|solicitor|driver|resident|worker|student|client|individual)(?:\s+(?:living|residing|working|based|from|in|at|with)\s+[^\n.;]{3,50})?))(?=[.,;\n]|$)"
            r"|(?i:\b((?:patient|employee|resident|witness|claimant|individual|applicant|driver)\s+aged\s+\d{1,3}(?:\s+(?:with|in|at|from)\s+[^\n.;]{3,50})?))(?=[.,;\n]|$)"
            r"|(?i:\b((?:the\s+)?(?:neighbour|resident|witness|tenant|occupant)\s+(?:living|residing|staying|at|in)\s+(?:flat|apartment|apt\.?|unit|room|house)\s+[A-Za-z0-9-]+(?:\s+who\s+[^\n.;]{3,55})?))(?=[.,;\n]|$)"
            r"|\b((?:(?i:joined|appointed|promoted|dismissed|terminated|suspended|made\s+redundant|resigned|retired)|(?i:graduated)(?:\s+(?i:from)\s+[A-Z][A-Za-z\s&]{2,35})?)(?i:\s+(?:on|in)\s+(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?(?:\s+from\s+(?:the\s+)?[A-Za-z\s&-]{3,35})?))(?=[.,;\n]|$)"
            r"|(?i:\b((?:his|her|their|the\s+(?:claimant|employee|respondent|defendant|applicant|witness)['’]s)\s+(?:spouse|wife|husband|partner|widow|widower|son|daughter|child|children|mother|father|parent|sister|brother|dependant|dependants|next\s+of\s+kin)(?:\s+and\s+(?:two|three|four|\d+)\s+(?:children|dependants))?))\b(?!\s*,\s*(?:[A-Z]|;))"
            # Incident report dates, timestamps & chronology anchors
            r"|(?i:\b(?:date\s+of\s+(?:the\s+)?(?:incident|accident|event|offence|assault|grievance|injury)|incident\s+(?:date|time|date\s+and\s+time)|time\s+of\s+(?:the\s+)?(?:incident|accident|event))[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{1,60}[^\s.;])?)"
            r"|(?i:\b((?:the\s+)?(?:incident|accident|altercation|assault|collision|breach|grievance|argument|harassment|episode|theft)\s+(?:occurred|took\s+place|happened|began|escalated|was\s+reported|was\s+recorded|was\s+witnessed)\s+(?:on|at)\s+(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})(?:[ \t]+(?:at|around|between)[ \t]+[^\n.,;]{3,30})?))(?=[.,;\n]|$)"
            r"|(?i:\b(?:(?:called\s+(?:the\s+)?police|ambulance\s+arrived|reported\s+the\s+incident|witnessed\s+the\s+incident|attended\s+the\s+scene)\s+(?:on|at)\s+(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{1,2}[:.]\d{2}\s*(?:am|pm|hrs)?)))\b"
            r"|(?i:\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})(?:\s*,?\s*(?:at|around|approx\.?)\s*|\s*\(\s*)\d{1,2}[:.]\d{2}\s*(?:am|pm|hrs)?\)?)\b"
            r"|(?i:\b(?:at|around|approximately)\s+(?:(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm|hrs))?|(?:[01]?\d|2[0-3])\.[0-5]\d\s*(?:am|pm|hrs))(?:\s+on\s+(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}))?|between\s+\d{1,2}[:.]\d{2}\s*(?:am|pm|hrs)?\s+and\s+\d{1,2}[:.]\d{2}\s*(?:am|pm|hrs)?(?:\s+on\s+(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{2,4})?|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}))?)\b"
            r"|(?im:^[ \t]*(?:[-*•]\s*)?(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}(?:\s+\d{1,2}[:.]\d{2})?|\d{1,2}[:.]\d{2}\s*(?:am|pm|hrs)?)(?=[ \t]*[-–—:]))"
        ),
        "label": "Indirect Identifier",
    },
    # UK GDPR Article 4(1) personal attributes: economic, physical, cultural, social, professional, educational, family, indirect identifiers
    "PERSONAL_ATTRIBUTE": {
        "regex": re.compile(
            r"(?i:\b(?:salary|remuneration|annual\s+pay|wage|income|pension|tax\s+code|benefits?|welfare|debts?|loans?|mortgage|credit\s+(?:score|history)|financial\s+(?:interest|status)|"
            r"job\s+title|occupation|employer|workplace|department|employment\s+(?:date|history|status)|start\s+date|dismissal(?:\s+date)?|promotion|grievance|disciplinary\s+(?:record|action|outcome)|work\s+history|"
            r"education|university|college|degree|graduation\s+date|qualifications?|hobbies|interests|height|weight|appearance|physical\s+description|distinguishing\s+features?|build|complexion|facial\s+hair|hair(?:\s+colour)?|eye\s+colour|scars?|tattoos?|"
            r"marital\s+status|family\s+(?:status|relationship)|spouse|wife|husband|partner|children|dependants?|next\s+of\s+kin|cultural\s+background|nationality|citizenship|age|allegation|complaint)[ \t]*[:\-–][ \t]*)([^\s.;](?:[^\n.;]{0,78}?[^\s.,;])?)(?=[.;\n]|$|\s*,\s*(?:Company|Co\.?\s*Reg|CRN|VAT|Charity|LEI|annual|valuation|EBITDA|net\s+assets|share|registered|principal|NI|DOB|tel|email)\b)"
            r"|(?i:\b((?:his|her|their)\s+(?:line\s+manager|supervisor|gp|therapist|union\s+rep(?:resentative)?))\b)"
            # Prose height and weight
            r"|(?i:\b(?:height\s+(?:of|around|approx(?:imately)?\.?|was|is)\s+|weighing\s+|weighs\s+|weight\s+(?:of|around|approx(?:imately)?\.?|was|is)\s+))(\d{2,3}(?:\.\d+)?\s?(?:cm|kg|kilograms?|lbs?|pounds?|st(?:one)?(?:\s*\d{1,2}\s*(?:lbs?|pounds?))?)|[4-7](?:\s*(?:ft\.?|feet)\s*\d{1,2}(?:\s*(?:in\.?|inches?))?|['’]\s?\d{1,2}[\"”]?)|1\.\d{2}\s?m)\b"
            r"|(?i:\b(?:(?:1[4-9]\d|2[0-2]\d)\s?cm|1\.[4-9]\d\s?m\s+tall|[4-7]\s*(?:ft\.?|feet)(?:\s*\d{1,2}\s*(?:in\.?|inches?))?|(?:[4-9]\d|1\d{2}|2[0-5]\d)\s?(?:kg|kilograms?|lbs|pounds)|(?:[6-9]|1\d|2\d)\s*(?:stone|st)\s*(?:\d{1,2}\s*(?:lbs?|pounds?))?))\b"
            r"|\b[4-7]['’]\s?\d{1,2}[\"”]?(?!\d)"
            # Prose physical appearance & distinguishing characteristics
            r"|(?i:\b(?:(?:short|long|curly|straight|wavy|cropped|shoulder-length|dark|blonde|blond|fair|brown|black|grey|ginger|red|auburn|silver|white|thinning|receding)\s+){1,2}hair\b)"
            r"|(?i:\b(?:blue|brown|green|hazel|grey|amber)\s+eyes\b)"
            r"|(?i:\b(?:pale|fair|olive|dark|tanned|ruddy|freckled)\s+complexion\b)"
            r"|(?i:\b(?:slim|slender|medium|heavy|stocky|athletic|muscular|broad|slight|petite)\s+build\b)"
            r"|(?i:\b(?:wears|wearing)\s+(?:glasses|spectacles|a\s+hearing\s+aid|a\s+headscarf|a\s+turban|a\s+hijab)\b)"
            r"|(?i:\b(?:clean-shaven|full\s+beard|grey\s+beard|thick\s+beard|goatee|moustache|completely\s+bald|shaven\s+head)\b)"
            r"|(?i:\b(?:(?:visible|distinctive|prominent|facial|large|small)\s+)?(?:scar|scars|tattoo|tattoos|birthmark|piercing)(?:\s+(?:on|above|below|across|near)\s+(?:his|her|their|the)\s+[a-z\s]{2,28})?)\b"
            r"|(?i:\bwalks?\s+with\s+(?:a\s+)?(?:distinctive\s+|noticeable\s+|pronounced\s+)?limp)\b"
        ),
        "label": "Personal Attribute",
    },
}

# Placeholder prefix per entity type: what the LLM sees, e.g. [PERSON 1], [REF 2]
PLACEHOLDER_PREFIX = {
    "PERSON": "PERSON", "ORGANISATION": "ORG", "NI_NUMBER": "NI NUMBER", "SORT_CODE": "SORT CODE",
    "ACCOUNT_NUMBER": "ACCOUNT", "CREDIT_CARD": "CARD", "UK_POSTCODE": "POSTCODE", "PHYSICAL_ADDRESS": "ADDRESS",
    "LOCATION_COORDS": "LOCATION", "ONLINE_ID": "ONLINE ID",
    "EMAIL": "EMAIL", "PHONE": "PHONE", "PASSPORT": "PASSPORT", "DRIVING_LICENCE": "DRIVING LICENCE", "VEHICLE_REG": "VEHICLE",
    "MATTER_REF": "MATTER", "MONETARY_AMOUNT": "AMOUNT", "DATE_OF_BIRTH": "DATE", "DOCUMENT_DATE": "DATE",
    "COMPANY_REG_NUMBER": "COMPANY REG", "COMPANY_VALUATION": "VALUATION", "BUSINESS_INFO": "BUSINESS INFO",
    "REFERENCE": "REF",
    "HEALTH_DATA": "HEALTH", "BIOMETRIC_GENETIC": "BIOMETRIC", "SPECIAL_CATEGORY": "SPECIAL CATEGORY",
    "CRIMINAL_DATA": "CRIMINAL", "OPINION_ALLEGATION": "OPINION", "INDIRECT_IDENTIFIER": "INDIRECT ID",
    "PERSONAL_ATTRIBUTE": "ATTRIBUTE", "CUSTOM": "CUSTOM",
}
# Only placeholders this system issues are treated as already masked; "[JOHN SMITH]" is not a placeholder.
PLACEHOLDER_REGEX = re.compile(r"\[(?:" + "|".join(sorted(set(PLACEHOLDER_PREFIX.values()), key=len, reverse=True)) + r") \d+\]")

EMOTIONAL_STATE_RE = re.compile(
    r"\b(?:emotional(?:ly)?|distressed|mental\s+(?:health|illness|impairment|breakdown|crisis|state|condition|disorder)|"
    r"psych(?:ological|iatric)|stress(?:ed)?|anxi(?:ety|ous)|"
    r"depress(?:ed|ion)|burn[\s-]?out|unstable|fragile|tearful|agitated|overwhelmed|panic)\b",
    re.IGNORECASE,
)

SPECIAL_CATEGORY_TYPES = {"HEALTH_DATA", "BIOMETRIC_GENETIC", "SPECIAL_CATEGORY"}
CRIMINAL_OFFENCE_TYPES = {"CRIMINAL_DATA"}
CORPORATE_BUSINESS_TYPES = {"ORGANISATION", "COMPANY_REG_NUMBER", "COMPANY_VALUATION", "BUSINESS_INFO"}

_PERSONAL_AMOUNT_RE = re.compile(r"\b(?:" + "|".join(PERSONAL_AMOUNT_CUES) + r")\b", re.IGNORECASE)
_CORPORATE_AMOUNT_RE = re.compile(r"\b(?:" + "|".join(CORPORATE_AMOUNT_CUES) + r")\b", re.IGNORECASE)
_SOLE_TRADER_CONTEXT_RE = re.compile(r"\b(?:sole\s+trader|self[\s-]employed|proprietor|trading\s+as|t/a)\b", re.IGNORECASE)
_CORPORATE_ORG_SUFFIX_RE = re.compile(
    r"\b(?:LLP|Ltd\.?|Limited|PLC|plc|LLC|Inc\.?|Corp\.?|Corporation|Holdings|Group|Bank|Council|University|College|Hospital|Trust|Foundation|Association|Agency|Chambers|Solicitors|Partners)\b"
)
_NAMED_TRADE_ORG_RE = re.compile(
    r"^[A-Z][a-z]+\s+[A-Z][a-z]+\s+(?:Plumbing|Electrical|Builders?|Building|Roofing|Carpentry|Decorating|Landscaping|Cleaning|Catering|Transport|Haulage|Services|Consultancy|Consulting|Repairs|Maintenance|Design|Photography)\b"
)


def classify_gdpr_category(entity_type: str, text: str = "", context: str = "") -> str:
    """
    Map a detected entity type (and its text / surrounding context) to the UK GDPR / corporate tier:
      - SPECIAL_CATEGORY: Art 9 data (health, biometric/genetic, race/religion/union/etc., emotional/mental state)
      - CRIMINAL_OFFENCE: Art 10 / DPA 2018 criminal convictions & offences
      - CORPORATE_BUSINESS: Company entities, registrations, valuations, and corporate info (not personal data)
      - ORDINARY_PERSONAL: Art 4(1) direct & indirect personal identifiers and non-health opinions
    """
    t = (entity_type or "").upper()
    if t in SPECIAL_CATEGORY_TYPES:
        return "SPECIAL_CATEGORY"
    if t in CRIMINAL_OFFENCE_TYPES:
        return "CRIMINAL_OFFENCE"
    if t == "OPINION_ALLEGATION" and text and EMOTIONAL_STATE_RE.search(text):
        return "SPECIAL_CATEGORY"
    if t == "MONETARY_AMOUNT":
        haystack = f"{context} {text}".strip()
        if haystack and not _PERSONAL_AMOUNT_RE.search(haystack) and _CORPORATE_AMOUNT_RE.search(haystack):
            return "CORPORATE_BUSINESS"
        return "ORDINARY_PERSONAL"
    if t == "ORGANISATION":
        if text and _CORPORATE_ORG_SUFFIX_RE.search(text):
            return "CORPORATE_BUSINESS"
        if context and _SOLE_TRADER_CONTEXT_RE.search(context):
            return "ORDINARY_PERSONAL"
        if text and _NAMED_TRADE_ORG_RE.match(text):
            return "ORDINARY_PERSONAL"
        return "CORPORATE_BUSINESS"
    if t in CORPORATE_BUSINESS_TYPES:
        return "CORPORATE_BUSINESS"
    if t == "CUSTOM" or t.startswith("CUSTOM:"):
        return "CUSTOM"
    return "ORDINARY_PERSONAL"

_NAME = NAME_TOKEN
_NAME_SEQ = rf"{_NAME}(?:[ \t]+(?:{PARTICLE_RE}[ \t]+)*{_NAME}){{0,2}}"

# Honorific + name: "Mrs Patel", "Dr Anne-Marie O'Neill", "Ms Ní Bhriain", "Mr van der Berg"
# Guard "Master" against contract/business phrases ("Master Services Agreement", "Master Key", etc.)
PERSON_TITLES_REGEX = re.compile(
    rf"\b(?:Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?|Prof\.?|Lord|Lady|Sir|Dame|Justice|Judge|Baroness|Hon\.?|Master(?![ \t]+(?:Services?|Agreement|Contract|Subscription|Framework|Template|Key|Plan|File|List|Record|Copy|Data|Database|Degree|Thesis|Card|Account|Licen[cs]e|Policy|Schedule|Order|Document|Deed|Lease|Trust|Fund|Class|Series|Edition|Build|Branch|Node|Server|Password|Token)\b))[ \t]+(?:{PARTICLE_RE}[ \t]+)*{_NAME_SEQ}(?!\w)"
)

# A deceased person: "the late Margaret Anne Foster", "Deceased: John Smith", "John Smith (deceased)".
# Under UK GDPR Art 4(1) / DPA 2018 s.3(2), information about people who have died is NOT personal data.
DECEASED_PERSON_REGEX = re.compile(
    rf"(?i:\b(?:the\s+late|estate\s+of\s+(?:the\s+)?late|deceased\s*[:\-–])[ \t]+)({_NAME_SEQ})(?!\w)"
    rf"|({_NAME_SEQ})[ \t]*(?:\(\s*(?i:deceased)\s*\)|,[ \t]*(?i:deceased)\b)"
)

# Given name + particle surname spaCy misses: "Siobhan Ní Bhriain", "Pieter van der Berg"
PARTICLE_NAME_REGEX = re.compile(rf"\b{_NAME}[ \t]+(?:{PARTICLE_RE}[ \t]+)+{_NAME}(?!\w)")

# Surname-first court/hearing lists: "SMITH, John", "PATEL, Meena Kumari". Surname must be in capitals.
SURNAME_FIRST_REGEX = re.compile(rf"\b([A-ZÀ-Þ]{{2,}}(?:[-'’][A-ZÀ-Þ]{{2,}})?),[ \t]+({_NAME}(?:[ \t]+{_NAME})?)(?!\w)")

# Company & organisation names ending in a legal/organisational suffix
COMPANY_REGEX = re.compile(
    r"\b(?!(?:(?:UK|Client|Employee|Applicant|Claimant|Respondent|Personal)\s+)?National\s+Insurance)(?:(?:[A-Z][A-Za-z0-9'.-]+|&|\([A-Z][A-Za-z0-9 '&.-]*\))[ \t]+){1,5}(?:LLP|Ltd\.?|LTD|Limited|LIMITED|PLC|plc|LLC|Inc\.?|Corp\.?|Corporation|Holdings|Partners|Chambers|Solicitors|Law\s+Firm|Assurance|Insurance|Group|School|Primary\s+School|Secondary\s+School|Academy|College|University|Hospital|Clinic|Care\s+Home|Council|Association|Agency|Trust|Foundation|Centre|Center|Factory|Systems)\b"
)

# Major UK banks (public institutions; masked because they reveal where a client banks)
BANK_REGEX = re.compile(
    r"\b(?:" + "|".join(UK_BANK_PATTERNS) + r")\b",
    re.IGNORECASE
)

# ---------------------------------------------------------------------------------------------
# Public legal references. These are never confidential, and masking them destroys the analysis
# ("Directive [ORG 142][ORG 7]"). Spans matching here are excluded from NER-based detection.
# Structured PII (NI, emails, reference numbers...) is never excluded.
# ---------------------------------------------------------------------------------------------
_DASH = r"[\-‐‑–]"
PUBLIC_LEGAL_REFERENCE_REGEX = re.compile(
    r"\b(?:Council\s+|Commission\s+)?(?:Directive|Regulation|Decision|Framework\s+Decision)\s+(?:\((?:EU|EC|EEC|Euratom)\)\s+)?(?:No\.?\s+)?\d{1,4}/\d{1,4}(?:/(?:EU|EC|EEC|Euratom|JHA))?\b"
    r"|\b(?:ECLI:)?[A-Z]{2}:[A-Z]{1,5}:\d{4}:\d+\b"                                   # ECLI:EU:C:2018:551, EU:C:2018:335
    rf"|\b(?:Case\s+)?[CTF]{_DASH}\d{{1,4}}/\d{{2}}(?:\s*P)?\b"                         # C-25/17, C‑426/16, T-1/99
    r"|\[\d{4}\]\s+(?:UKSC|UKPC|UKHL|EWCA\s+(?:Civ|Crim)|EWHC|EWFC|EWCOP|UKUT|UKFTT|UKEAT|EAT|CSIH|CSOH|NICA|NIQB)\s+\d+(?:\s*\([A-Za-z]+\))?"
    r"|\[\d{4}\]\s+\d{0,2}\s*(?:AC|QB|KB|Ch|Fam|WLR|All\s+ER|ICR|IRLR|BCLC|Cr\s+App\s+R|Bus\s+LR|Lloyd['’]s\s+Rep)\s+\d+"
    r"|\bLloyd['’]s\s+Rep\s+\d+"
    r"|\bOJ\s+\d{4}\s+[LC]\s+\d+"
    r"|\b(?:[A-Z][a-z]+\s+){1,6}(?:Act|Order|Rules|Regulations)\s+\d{4}\b"
    r"|\bArticles?\s+\d+[a-z]?(?:\(\d+\))?(?:\([a-z]\))?"
    # Court titles: "IN THE COUNTY COURT AT MANCHESTER", "Family Court sitting at Leeds"
    r"|(?i:\b(?:county|crown|high|family|magistrates['’]?|supreme|civil\s+justice)\s+(?:court|centre)(?:\s+of\s+justice)?(?:\s+(?:at|in|of|sitting\s+at))?)\s+[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?"
)

# Supranational and parliamentary institutions; never client parties
PUBLIC_INSTITUTION_REGEX = re.compile(
    r"\b(?:(?:the\s+)?(?:European\s+(?:Union|Parliament|Commission|Council|Court\s+of\s+Human\s+Rights|Convention(?:\s+[a-z]+){0,3}\s+(?:on|for)\s+[A-Z][\w\s]+?Rights(?:\s+and\s+Fundamental\s+Freedoms)?))"
    r"|Council\s+of\s+(?:the\s+European\s+Union|Europe)|United\s+Nations|Court\s+of\s+Justice(?:\s+of\s+the\s+European\s+Union)?"
    r"|Charter\s+of\s+Fundamental\s+Rights(?:\s+of\s+the\s+European\s+Union)?|(?:Grand|First|Second|Third|Fourth|Fifth)\s+Chamber"
    r"|EU|UN|EEA|EFTA)\b"
)

# A foreign or unfamiliar body name followed by its English gloss, as judgments write them:
#   "the Korkein hallinto-oikeus (Supreme Administrative Court)"
#   "the Tietosuojavaltuutettu (Data Protection Supervisor, Finland)"
# The gloss must itself be a body name: capitalised words ending in Court/Tribunal, or in an
# authority head noun followed by ", <Country>". A person's role in brackets never qualifies.
GLOSSED_PUBLIC_BODY_REGEX = re.compile(
    r"(?<![A-Za-z])([A-Za-zÀ-ÿ][\w’'\-]*(?:[ \t]+[a-zà-ÿ][\w’'\-]*){0,3})[ \t]*"
    r"\(((?:[A-Z][a-z]+[ \t]+){0,4}(?:Court|Tribunal)(?:,[ \t]*[A-Z][a-z]+)?"
    r"|(?:[A-Z][a-z]+[ \t]+){0,4}(?:Supervisor|Authority|Board|Commissioner|Ombudsman|Ministry|Regulator|Office),[ \t]*[A-Z][a-z]+)\)"
)

# Party names inside a citation of a reported case are public record:
#   "(judgment of 29 May 2018, Liga van ... VZW and Others, C-426/16, ...)"   (CJEU style)
#   "Smith v Jones [2019] EWCA Civ 123"                                       (UK style)
# The UK form takes only the unbroken run of capitalised words around "v", so in
# "My client John Doe relies on Smith v Jones [2019] ..." the client's name is not included.
CITED_CASE_NAME_REGEX = re.compile(
    rf"judgment\s+of\s+\d{{1,2}}\s+[A-Z][a-z]+\s+\d{{4}},\s+([^,;()]{{3,200}}),\s+(?:Case\s+)?[CTF]{_DASH}\d{{1,4}}/\d{{2}}"
    r"|((?:[A-Z][\w’'.&-]*[ \t]+){1,5}v\.?[ \t]+(?:[A-Z][\w’'.&-]*[ \t]+){1,5})\[\d{4}\]"
)

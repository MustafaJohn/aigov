import datetime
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


IBAN_LENGTHS = {
    "AD": 24, "AE": 23, "AL": 28, "AT": 20, "AZ": 28, "BA": 20, "BE": 16, "BG": 22, "BH": 22, "BR": 29,
    "BY": 28, "CH": 21, "CR": 22, "CY": 28, "CZ": 24, "DE": 22, "DK": 18, "DO": 28, "EE": 20, "EG": 29,
    "ES": 24, "FI": 18, "FO": 18, "FR": 27, "GB": 22, "GE": 22, "GI": 23, "GL": 18, "GR": 27, "GT": 28,
    "HR": 21, "HU": 28, "IE": 22, "IL": 23, "IQ": 23, "IS": 26, "IT": 27, "JO": 30, "KW": 30, "KZ": 20,
    "LB": 28, "LC": 32, "LI": 21, "LT": 20, "LU": 20, "LV": 21, "MC": 27, "MD": 24, "ME": 22, "MK": 19,
    "MR": 27, "MT": 31, "MU": 30, "NL": 18, "NO": 15, "PK": 24, "PL": 28, "PS": 29, "PT": 25, "QA": 29,
    "RO": 24, "RS": 22, "SA": 24, "SC": 31, "SE": 24, "SI": 19, "SK": 24, "SM": 27, "ST": 25, "SV": 28,
    "TL": 23, "TN": 24, "TR": 26, "UA": 29, "VA": 22, "VG": 24, "XK": 20,
}

ISO_COUNTRY_CODES = set(IBAN_LENGTHS.keys()) | {
    "AR", "AU", "BD", "BM", "CA", "CL", "CN", "CO", "DZ", "GH", "HK", "ID", "IM",
    "IN", "IR", "JE", "JP", "KE", "KR", "KY", "LK", "MA", "MX", "MY", "NG", "NZ",
    "OM", "PE", "PH", "RU", "SG", "TH", "TW", "TZ", "UG", "US", "UY", "VN", "ZA", "ZW", "GG",
}


_MONTH_MAP = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}

# Verhoeff dihedral D5 tables for Indian Aadhaar checksum validation
_VERHOEFF_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)
_VERHOEFF_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)

# Common non-PII standards/document prefixes that look like [A-Z]{2,5}\d{6,12}
_NON_PII_REF_PREFIXES = (
    "ISO", "RFC", "GDPR", "VER", "REV", "DOC", "SEC", "ART", "STD", "SKU",
    "EXT", "ERR", "FIG", "APP", "SCH", "PAR", "CLA", "EN", "BS", "HTTP",
)


def _count_digits(value: str) -> int:
    return sum(1 for c in value if c.isdigit())


def _is_labelled(value: str, full_match: str = "") -> bool:
    return bool(full_match and full_match.strip().lower() != value.strip().lower())


def nhs_mod11_ok(value: str) -> bool:
    """UK NHS Number Modulus-11 check digit validation."""
    digits = re.sub(r"[\s-]", "", value)
    if not re.fullmatch(r"\d{10}", digits) or len(set(digits)) == 1:
        return False
    total = sum(int(digits[i]) * (10 - i) for i in range(9))
    check = 11 - (total % 11)
    if check == 11:
        check = 0
    if check == 10:
        return False
    return check == int(digits[9])


def verhoeff_ok(value: str) -> bool:
    """Indian Aadhaar Verhoeff checksum validation (12 digits, leading 2-9)."""
    digits = re.sub(r"[\s-]", "", value)
    if not re.fullmatch(r"[2-9]\d{11}", digits):
        return False
    c = 0
    for i, ch in enumerate(reversed(digits)):
        c = _VERHOEFF_D[c][_VERHOEFF_P[i % 8][int(ch)]]
    return c == 0


def _mrz_check_digit(field: str) -> int:
    weights = (7, 3, 1)
    total = 0
    for i, ch in enumerate(field):
        if ch.isdigit():
            val = int(ch)
        elif "A" <= ch <= "Z":
            val = ord(ch) - 55
        else:
            val = 0
        total += val * weights[i % 3]
    return total % 10


def mrz_check_digits_ok(value: str) -> bool:
    """Verify ICAO Doc 9303 check digits for TD3 passport line 2."""
    line = value.strip().upper()
    if len(line) != 44 or line.startswith(("P<", "I<", "A<", "C<", "V<")):
        return False
    if not (line[9].isdigit() and line[19].isdigit() and line[27].isdigit()):
        return False
    doc_ok = _mrz_check_digit(line[0:9]) == int(line[9])
    dob_ok = _mrz_check_digit(line[13:19]) == int(line[19])
    exp_ok = _mrz_check_digit(line[21:27]) == int(line[27])
    return doc_ok and dob_ok and exp_ok


def iban_mod97_ok(value: str) -> bool:
    compact = re.sub(r"[^A-Za-z0-9]", "", value).upper()
    expected = IBAN_LENGTHS.get(compact[:2])
    if not expected or len(compact) != expected:
        return False
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]+", compact):
        return False
    rearranged = compact[4:] + compact[:4]
    remainder = 0
    for ch in rearranged:
        if ch.isdigit():
            remainder = (remainder * 10 + int(ch)) % 97
        elif "A" <= ch <= "Z":
            remainder = (remainder * 100 + (ord(ch) - 55)) % 97
        else:
            return False
    return remainder == 1


def _validate_iban(value: str, full_match: str = "") -> bool:
    compact = re.sub(r"[\s-]", "", value)
    if not (14 <= len(compact) <= 34) or not re.fullmatch(r"[A-Za-z]{2}\d{2}[A-Za-z0-9]+", compact):
        return False
    if _count_digits(compact) < 6:
        return False
    if _is_labelled(value, full_match):
        upper = compact.upper()
        expected = IBAN_LENGTHS.get(upper[:2])
        if expected:
            return len(upper) == expected
        return True
    return compact == compact.upper() and iban_mod97_ok(compact)


def _validate_swift(value: str, full_match: str = "") -> bool:
    compact = re.sub(r"\s+", "", value)
    if len(compact) not in (8, 11) or not re.fullmatch(r"[A-Za-z]{6}[A-Za-z0-9]{2}(?:[A-Za-z0-9]{3})?", compact):
        return False
    upper = compact.upper()
    country = upper[4:6]
    if _is_labelled(value, full_match):
        if compact != upper and not any(c.isdigit() for c in compact):
            return False
        return country in ISO_COUNTRY_CODES or any(c.isdigit() for c in compact[6:])
    if compact != upper or country not in ISO_COUNTRY_CODES:
        return False
    # Unlabelled: require at least one digit in the location/branch code so ordinary ALL-CAPS words like EXEMPLARXXX never match
    return any(c.isdigit() for c in upper[6:8]) or (
        len(upper) == 11 and upper.endswith("XXX") and any(c.isdigit() for c in upper)
    )


def _validate_routing(value: str, full_match: str = "") -> bool:
    if "\n" in value or "\r" in value:
        return False
    compact = re.sub(r"[\s-]", "", value)
    if _is_labelled(value, full_match):
        return 5 <= len(compact) <= 15 and _count_digits(compact) >= 4
    return bool(re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", compact)) and _count_digits(compact) >= 4


def _validate_account(value: str, full_match: str = "") -> bool:
    if re.search(r"ending|[*•x]{4}", value, re.IGNORECASE):
        return _count_digits(value) >= 4 and _is_labelled(value, full_match)
    digits = re.sub(r"[\s-]", "", value)
    if re.fullmatch(r"\d{4}", digits) and _is_labelled(value, full_match):
        return True
    return bool(re.fullmatch(r"\d{6,18}", digits))


def _validate_card(value: str, full_match: str = "") -> bool:
    stripped = value.strip()
    if re.fullmatch(r"(?:\*{4,}|X{4,}|•{4,})[ \t-]?\d{4}", stripped, re.IGNORECASE):
        return _is_labelled(value, full_match)
    if re.fullmatch(r"\d{4}", stripped):
        return _is_labelled(value, full_match)
    return luhn_ok(stripped)


def _validate_min_digits(n: int):
    return lambda value, full_match="": _count_digits(value) >= n


def _validate_reference(value: str, full_match: str = "") -> bool:
    stripped = value.strip()
    if _count_digits(stripped) < 1:
        return False
    if not _is_labelled(value, full_match):
        compact = re.sub(r"[\s-]", "", stripped)
        # Unlabelled NHS number (10 digits): require Modulus-11 check digit
        if re.fullmatch(r"\d{3}[ -]\d{3}[ -]\d{4}", stripped):
            return nhs_mod11_ok(stripped)
        # Unlabelled Aadhaar (12 digits starting 2-9): require Verhoeff checksum
        if re.fullmatch(r"[2-9]\d{3}[ -]\d{4}[ -]\d{4}", stripped):
            return verhoeff_ok(stripped)
        # Unlabelled PAN (5 letters + 4 digits + 1 letter): strict uppercase
        if re.fullmatch(r"[A-Za-z]{5}\d{4}[A-Za-z]", stripped):
            return bool(re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", stripped))
        # Unlabelled prefix + digits: strict uppercase and reject common standards/doc prefixes
        m = re.fullmatch(r"([A-Za-z]{2,5})\d{6,12}[A-Za-z]?", compact)
        if m:
            return stripped == stripped.upper() and m.group(1) not in _NON_PII_REF_PREFIXES
        return True
    return True


def _try_date(y: int, m: int, d: int) -> bool:
    if not (1880 <= y <= 2099 and 1 <= m <= 12 and 1 <= d <= 31):
        return False
    try:
        datetime.date(y, m, d)
        return True
    except ValueError:
        return False


def _expand_year(y: int) -> int:
    if y < 100:
        return 1900 + y if y >= 30 else 2000 + y
    return y


def valid_calendar_date(value: str) -> bool:
    """Validate that a date string represents a real Gregorian calendar date."""
    s = value.strip()
    if re.fullmatch(r"\d{8}", s):
        return _try_date(int(s[:4]), int(s[4:6]), int(s[6:8])) or _try_date(int(s[4:8]), int(s[2:4]), int(s[:2]))
    m = re.fullmatch(r"(\d{4})[ \t]*[-\/.][ \t]*(\d{1,2})[ \t]*[-\/.][ \t]*(\d{1,2})", s)
    if m:
        return _try_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.fullmatch(r"(\d{1,2})[ \t]*[-\/. ][ \t]*(\d{1,2})[ \t]*[-\/. ][ \t]*(\d{2,4})", s)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), _expand_year(int(m.group(3)))
        return _try_date(y, b, a) or _try_date(y, a, b)
    m = re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)?[ \t,\-/]+(?:of[ \t]+)?([A-Za-z]{3})[a-z]*\.?[ \t,\-/]+(\d{2,4})", s, re.IGNORECASE)
    if m:
        mon = _MONTH_MAP.get(m.group(2).lower())
        return bool(mon and _try_date(_expand_year(int(m.group(3))), mon, int(m.group(1))))
    m = re.fullmatch(r"([A-Za-z]{3})[a-z]*\.?[ \t]+(\d{1,2})(?:st|nd|rd|th)?[ \t,]+(\d{2,4})", s, re.IGNORECASE)
    if m:
        mon = _MONTH_MAP.get(m.group(1).lower())
        return bool(mon and _try_date(_expand_year(int(m.group(3))), mon, int(m.group(2))))
    return False


def _validate_dob(value: str, full_match: str = "") -> bool:
    return valid_calendar_date(value)


def strong_structured_confidence(pattern_name: str, value: str, full_match: str = "") -> float:
    """Return 1.0 only when checksum/strict validation holds; lower slightly for shape-only labelled matches."""
    if pattern_name == "IBAN":
        return 1.0 if iban_mod97_ok(value) else 0.92
    if pattern_name == "MRZ":
        return 1.0 if mrz_check_digits_ok(value) else 0.92
    if pattern_name == "SWIFT_BIC":
        return 1.0 if (not _is_labelled(value, full_match) or any(c.isdigit() for c in value)) else 0.92
    if pattern_name == "CREDIT_CARD":
        return 1.0 if luhn_ok(value) else 0.92
    if pattern_name == "ACCOUNT_NUMBER":
        return 0.92 if re.search(r"ending|[*•x]{4}", value, re.IGNORECASE) or len(re.sub(r"\D", "", value)) == 4 else 1.0
    if pattern_name == "ROUTING_CODE":
        return 1.0 if re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", re.sub(r"[\s-]", "", value)) else 0.94
    return 1.0


_DATE_VAL_SRC = (
    r"\d{4}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}"
    r"|\d{1,2}[ \t]*[-\/.][ \t]*\d{1,2}[ \t]*[-\/.][ \t]*\d{2,4}"
    r"|\d{1,2}[ \t]+\d{1,2}[ \t]+\d{4}"
    r"|\d{1,2}(?:st|nd|rd|th)?[ \t]+(?:of[ \t]+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t,/-]+\d{2,4}"
    r"|\d{1,2}[-\/](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\/]\d{2,4}"
    r"|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?[ \t,]+\d{2,4}"
    r"|\d{8}"
)

_BANK_CTX_SRC = (
    r"trust\s+account|bank\s+account|current\s+account|savings\s+account|client\s+account|account|acct|a\/c|iban|"
    r"barclays|hsbc|lloyds|natwest|santander|monzo|starling|halifax|nationwide|revolut|tsb|rbs|coutts|"
    r"metro\s+bank|virgin\s+money|first\s+direct|bank\s+of\s+scotland|bank\s+of\s+ireland|ulster\s+bank|"
    r"co-?operative\s+bank|chase\s+(?:bank|uk)|citibank|standard\s+chartered"
)

_SEP_SRC = r"(?:[ \t]*\([^)\n]{1,40}\))?[ \t]*(?:is[ \t]+)?[:#\-–|=]?[ \t]*"

# UK and International PII regular expression patterns
PATTERNS = {
    "MRZ": {
        "regex": re.compile(
            r"(?:^|\s)(P<[A-Z<]{3}[A-Z0-9<]{25,41}|[IACV][A-Z0-9<][A-Z<]{3}[A-Z0-9<]{20,41}|[A-Z0-9<]{9}\d[A-Z<]{3}\d{6}\d[MF<]\d{6}\d[A-Z0-9<]{10,16})(?=\s|$)",
            re.MULTILINE,
        ),
        "label": "Machine Readable Zone",
    },
    "IBAN": {
        "regex": re.compile(
            r"(?i:\b(?:IBAN(?:\s+(?:no\.?|number|code))?|international\s+bank\s+account(?:\s+(?:no\.?|number))?)"
            + _SEP_SRC + r")([A-Za-z]{2}\d{2}(?:[ \t-]?[A-Za-z0-9]{2,4}){3,8})\b"
            r"|\b([A-Z]{2}\d{2}(?:[ \t]?[A-Z0-9]{4}){2,7}(?:[ \t]?[A-Z0-9]{1,4})?)\b"
        ),
        "label": "IBAN",
        "validate": _validate_iban,
    },
    "SWIFT_BIC": {
        "regex": re.compile(
            r"(?i:\b(?:SWIFT(?:\s*(?:\/|\s*-\s*|\s+or\s+)?\s*BIC)?|BIC(?:\s*(?:\/|\s*-\s*|\s+or\s+)?\s*SWIFT)?|SWIFT\s*code|BIC\s*code|bank\s+identifier\s+code)"
            + _SEP_SRC + r")([A-Za-z]{4}[ \t]?[A-Za-z]{2}[ \t]?[A-Za-z0-9]{2}(?:[ \t]?[A-Za-z0-9]{3})?)\b"
            r"|\b([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b"
        ),
        "label": "SWIFT / BIC Code",
        "validate": _validate_swift,
    },
    "ROUTING_CODE": {
        "regex": re.compile(
            r"(?i:\b(?:IFSC(?:[ \t]+code)?|BSB(?:[ \t]+(?:no\.?|number|code))?|ABA(?:[ \t]+(?:routing|no\.?|number))?|routing[ \t]+(?:no\.?|number|code)|fedwire(?:[ \t]+code)?|transit[ \t]+(?:no\.?|number)|institution[ \t]+(?:no\.?|number)|branch[ \t]+code|micr(?:[ \t]+code)?)"
            + _SEP_SRC + r")([A-Za-z0-9][A-Za-z0-9 \t-]{4,14}[A-Za-z0-9])\b"
            r"|\b([A-Z]{4}0[A-Z0-9]{6})\b"
        ),
        "label": "Bank Routing / IFSC / BSB",
        "validate": _validate_routing,
    },
    "NI_NUMBER": {
        "regex": re.compile(r"\b(?:[A-CEGHJ-PR-TW-Z]{2}|QQ)[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?[A-D]\b", re.IGNORECASE),
        "label": "National Insurance No.",
    },
    "SORT_CODE": {
        # UK Sort Code: require sort-code label or banking/account-number context (avoids dd-mm-yy dates like 12-03-26)
        "regex": re.compile(
            r"(?i:\b(?:sort(?:\s+code)?|s\/c|bank\s+code)(?:\s*\([^)\n]{1,30}\))?\s*[:\-–#|=]?\s*)(\d{2}[-\s]\d{2}[-\s]\d{2}|\d{6})\b"
            r"|(?i:\b(?:" + _BANK_CTX_SRC + r")\b[^.\n]{0,30}?)(\d{2}-\d{2}-\d{2})\b"
            r"|\b(\d{2}-\d{2}-\d{2})(?=(?:[ \t]*[,\/|\-–][ \t]*|[ \t]+(?:acct?|account(?:\s+no\.?)?)?[ \t]*[:#\-|=]?[ \t]*)\d{6,10}(?:[ \t]?\d{4})?\b)"
        ),
        "label": "Sort Code",
    },
    "ACCOUNT_NUMBER": {
        # Require bank/account/roll context, sort-code adjacency, or bank statement transfer row context
        "regex": re.compile(
            r"(?i:\b(?:(?:bank|current|savings?|client|trust|deposit|loan|mortgage|joint|business|card|member|building\s+society)\s+)?(?:acc(?:ount)?(?:\s+(?:no\.?|number|num|id|#))?|acct?\.?|a\/c(?:\s+(?:no\.?|number))?|roll(?:\s+(?:no\.?|number))?|bs\s+roll)"
            r"(?:\s*\([^)\n]{1,35}\))?[ \t]*[:#\-–|=]?[ \t]*(?:ending(?:\s+in)?[ \t]+)?)"
            r"((?:\*{4,}|X{4,}|•{4,})[ \t-]?\d{3,6}|\d{2}(?:[ -]\d{2}){3}|\d{4}[ -]\d{4}(?:[ -]\d{4})?(?:[ -]\d{1,4})?|\d{3}[ -]\d{3}[ -]\d{2,6}|\d{6,18}|(?<=[eE][nN][dD][iI][nN][gG][ \t])\d{4}|(?<=in[ \t])\d{4})\b"
            r"|(?:\b\d{2}-\d{2}-\d{2}(?:[ \t]*[,\/|\-–][ \t]*|[ \t]+))(\d{4}[ -]?\d{4}|\d{8})\b"
            r"|\b(?:BACS|CHAPS|FPS|GIRO|FASTER\s+PAYMENTS?|DIRECT\s+DEBIT|STANDING\s+ORDER|TRANSFER\s+(?:TO|FROM)|TFR\s+(?:TO|FROM))[ \t]+(\d{8})\b"
        ),
        "label": "Bank Account No.",
        "validate": _validate_account,
    },
    "CREDIT_CARD": {
        "regex": re.compile(
            r"\b((?:\d{4}[-\s]?){3}\d{4})\b"
            r"|(?i:\b(?:(?:debit|credit|payment|bank)\s+)?(?:card|visa|mastercard|amex)(?:\s+(?:no\.?|number))?[ \t]*(?:[:#\-–|=][ \t]*|(?:ending(?:\s+in)?)[ \t]+))"
            r"((?:\*{4,}|X{4,}|•{4,})[ \t-]?\d{4}|\d{4})\b"
        ),
        "label": "Card Number",
        "validate": _validate_card,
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
        "regex": re.compile(r"(?i:\b(?:passport|ppt|e-?passport)(?:\s+(?:no\.?|number|num|id))?(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?\s*)([A-Z0-9][A-Z0-9-]{5,12})\b", re.IGNORECASE),
        "label": "Passport Number",
        "validate": _validate_min_digits(4),
    },
    "DRIVING_LICENCE": {
        "regex": re.compile(r"(?i:\b(?:driving\s+licen[cs]e|driver(?:'?s)?\s+licen[cs]e|dl\s+no\.?|driver\s+no\.?|licen[cs]e\s+no\.?)(?:\s+(?:no\.?|number))?(?:\s*\([^)\n]{0,160}\))?\s*[:#\-–|=]?\s*)([A-Z0-9][A-Z0-9\s-]{6,20})\b|\b([A-Z]{5}\d{6}[A-Z0-9]{5})\b", re.IGNORECASE),
        "label": "Driving Licence No.",
        "validate": _validate_min_digits(4),
    },
    # UK GDPR Art 4(1) Direct Identifier: Vehicle registration numbers (labelled or standard UK DVLA format)
    "VEHICLE_REG": {
        "regex": re.compile(
            r"(?i:\b(?:vehicle\s+(?:reg(?:istration)?(?:\s+(?:no\.?|number))?|plate)|number\s+plate|vrn)\s*[:#\-–|=]?\s*)([A-Z0-9][A-Z0-9\s-]{3,9}[A-Z0-9])\b"
            r"|(?i:(?<!company\s)(?<!charity\s)(?<!vat\s)\breg(?:istration)?\s+(?:no\.?|number|plate)\s*[:#\-–|=]?\s*)((?=[A-Z0-9\s-]*[A-Z])[A-Z0-9][A-Z0-9\s-]{3,9}[A-Z0-9])\b"
            r"|\b([A-HJ-PR-Y]{2}\d{2}\s?[A-HJ-PR-Z]{3})\b"
        ),
        "label": "Vehicle Registration",
    },
    "MATTER_REF": {
        # Matter references: uppercase legal prefixes (MAT, REF, CLM, FILE, CAS, CASE, ACT, EMP, COP, OPG, FTT, EAT) or uppercase law firm initials with year/number (e.g. KB/2026/0912)
        # HMCTS claim numbers (KB-2026-000123, CL-2025-000045) and Family Court refs (BV24D12345).
        "regex": re.compile(r"\b(?:(?:MAT|REF|CLM|FILE|CAS|CASE|ACT|EMP|COP|OPG|FTT|EAT)[\/-][A-Za-z0-9\/-]{4,15}|[A-Z]{2,4}[\/-]\d{4}[\/-][A-Za-z0-9\/-]{3,10}|[A-Z]{1,3}\d{0,2}-\d{4}-\d{6}|[A-Z]{2}\d{2}[A-Z]\d{5})\b"),
        "label": "Matter/Case Ref",
    },
    # Corporate / Business identifiers: UK Companies House, VAT, Charity & LEI registration numbers
    "COMPANY_REG_NUMBER": {
        "regex": re.compile(
            r"(?i:\b(?:company\s+(?:reg(?:istration)?\s*(?:no\.?|number)|no\.?|number)|co\.?\s*reg(?:istration)?\s*(?:no\.?|number)|"
            r"registered\s+(?:company\s+)?(?:no\.?|number)|crn|companies\s+house\s*(?:no\.?|number)|"
            r"registered\s+in\s+(?:england(?:\s+and\s+wales)?|scotland|northern\s+ireland|wales)\s*(?:under|with)?\s*(?:company\s+)?(?:no\.?|number)?|"
            r"(?:registered\s+)?charity\s+(?:reg(?:istration)?\s*)?(?:no\.?|number)|vat\s+(?:reg(?:istration)?\s*)?(?:no\.?|number)|lei)(?!\w)"
            r"[ \t]*(?:is[ \t]+)?[:#\-–|=(]?[ \t]*)([A-Z]{0,3}\d{6,10}[A-Z]?|GB\d{9,12}|[0-9A-Z]{20})\b"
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
        # Personal & official reference numbers:
        #   1. Known scheme prefixes (IHS, GWF, BRP, UAN, UTR, DBS, ACRO, ...)
        #   2. Unambiguous compound ID labels or acronyms (colon optional): "Student ID 20240012", "NHS 485 777 3456"
        #   3. Ambiguous single words (National, Title, Entry, Share, Order, Loan, ...): require explicit
        #      ID suffix (no./number/id/code/ref) OR explicit delimiter (:, #, |, =), preventing "National 2024" FPs
        #   4. Unlabelled checksummed/distinctive formats: UK MPAN S-line, NHS (Mod-11), Aadhaar (Verhoeff),
        #      PAYE (123/AB45678), US SSN, India PAN, exhibit marks (MP/1)
        "regex": re.compile(
            r"\b((?:IHS|GWF|BRP|BRC|UAN|UTR|VAF|COS|CAS|LPA|DBS|ACRO)[-\s]?\d{6,12}[A-Z]?)\b"
            r"|(?i:\b(?:"
            r"(?:student|learner|pupil|candidate|enrol+ment|matriculation|ucas(?:\s+personal)?|slc|student\s+loan|"
            r"employee|staff|payroll|works|personnel|participant|donor|pseudonym|"
            r"council\s+tax(?:\s+account)?|account\s+ref|self[\s-]?assessment|p60|p45|"
            r"visa(?:\s+application)?|home\s+office|share|e-?visa|certificate\s+of\s+sponsorship|"
            r"dbs(?:\s+certificate)?|update\s+service|acro|crb|deed\s+poll|"
            r"firearms?(?:\s+certificate)?|shotgun(?:\s+certificate)?|birth\s+cert(?:ificate)?|marriage\s+cert(?:ificate)?|death\s+cert(?:ificate)?|adoption\s+cert(?:ificate)?|"
            r"national\s+id(?:entity)?(?:\s+card)?|identity\s+card|id\s+card|universal\s+credit|housing\s+benefit|"
            r"land\s+registry|power\s+of\s+attorney|meter(?:\s+serial)?|medical\s+record|"
            r"policy|claim|case|booking|customer|client|patient|membership|member|invoice|order|transaction|payment|mortgage|loan|portfolio|shareholder|investor|application|reference|ref|entry|register|title|certificate|permit|national|supply|utility|hospital|electoral|voter|benefit|crime|cad|property|tenancy|landlord|pension|tax|disclosure|licen[cs]e|registration|subject|system|ho|id)"
            r"[ \t]+(?:no\b\.?|number|num|id|code|ref(?:erence)?\b)"
            r"|(?:UAN|GWF|VAF|IHS|COS|CAS|ULN|SLC|BRP(?:\s+card)?|BRC|UTR|PAYE|"
            r"NHS|MRN|CHI|GMC|NMC|PNC|GRO|LPA|OPG|COP|"
            r"MPAN|MPRN|SRN|HIN|ISIN|SSN|TIN|PAN|NID|AADHAAR|UIDAI|SEVIS|I-?94|A-?Number)"
            r"(?:[ \t]*(?:no\b\.?|number|num|id|code|ref(?:erence)?\b))?)"
            r"\.?(?:[ \t]*\([^)\n]{1,40}\))?[ \t]*(?:is[ \t]+)?[:#\-–|=]?[ \t]*)"
            r"((?=[A-Z0-9\-/.\s]*\d)[A-Z0-9]{1,6}(?:[ \t-][A-Z0-9]{2,6}){2,4}"
            r"|(?=[A-Z0-9\-/.\s]*\d)[A-Z0-9][A-Z0-9\-/.]{2,10}[ \t]+\d{4,12}[A-Z]?"
            r"|(?=[A-Z0-9\-/.]*\d)[A-Z0-9][A-Z0-9\-/.]{4,24}[A-Z0-9]"
            r"|\d{3}[ \t.-]?\d{3}[ \t.-]?\d{4}"
            r"|\d{4}[ \t-]?\d{4}[ \t-]?\d{4}"
            r"|\d{5}[ \t-]?\d{5}"
            r"|(?=[A-Z0-9\-/]*\d)[A-Z0-9][A-Z0-9\-/]{1,14})(?![\w-])"
            r"|(?i:\b(?:reference|ref|application|policy|claim|case|booking|customer|client|patient|membership|member|"
            r"student|learner|pupil|candidate|enrol+ment|matriculation|employee|staff|payroll|works|personnel|"
            r"participant|subject|donor|pseudonym|council\s+tax|property|tenancy|landlord|pension|tax|national|"
            r"transaction|order|invoice|payment|mortgage|loan|portfolio|shareholder|investor|visa|home\s+office|ho|"
            r"share|dbs|disclosure|acro|crb|crime|cad|electoral|voter|benefit|title|meter|supply|utility|hospital|"
            r"certificate|registration|licen[cs]e|permit|entry|register|system|id)"
            r"\.?(?:[ \t]*\([^)\n]{1,40}\))?[ \t]*[:#|=][ \t]*)"
            r"((?=[A-Z0-9\-/.\s]*\d)[A-Z0-9]{1,6}(?:[ \t-][A-Z0-9]{2,6}){2,4}"
            r"|(?=[A-Z0-9\-/.\s]*\d)[A-Z0-9][A-Z0-9\-/.]{2,10}[ \t]+\d{4,12}[A-Z]?"
            r"|(?=[A-Z0-9\-/.]*\d)[A-Z0-9][A-Z0-9\-/.]{4,24}[A-Z0-9]"
            r"|\d{3}[ \t.-]?\d{3}[ \t.-]?\d{4}"
            r"|\d{4}[ \t-]?\d{4}[ \t-]?\d{4}"
            r"|\d{5}[ \t-]?\d{5}"
            r"|(?=[A-Z0-9\-/]*\d)[A-Z0-9][A-Z0-9\-/]{1,14})(?![\w-])"
            r"|\b(S[ \t]?\d{2}[ \t]?\d{3}[ \t]?\d{3}[ \t]?\d{2}[ \t]?\d{4}[ \t]?\d{4}[ \t]?\d{3})\b"
            r"|\b(\d{3}/\d{0,1}[A-Z]{1,2}\d{4,6})\b"
            r"|\b(\d{3}[ -]\d{3}[ -]\d{4})\b"
            r"|(?<![A-Z]{2}\d{2}[ \t-])\b(\d{4}(?:[-\s]\d{4}){3})\b"
            r"|\b((?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4})\b"
            r"|\b([2-9]\d{3}[ -]\d{4}[ -]\d{4})(?![ -]?\d)\b"
            r"|\b([A-Z]{5}\d{4}[A-Z])\b"
            r"|\b([A-Z]{2,5}\d{6,12}[A-Z]?)\b"
            r"|\b([A-Z]{2,3}/\d{1,3})\b(?!/)"          # exhibit marks carry the witness's initials: MP/1, JRS/12
        ),
        "label": "Reference Number",
        "validate": _validate_reference,
    },
    "MONETARY_AMOUNT": {
        "regex": re.compile(r"(?:£|\$|€)\s?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|billion|thousand|k|m))?\b", re.IGNORECASE),
        "label": "Financial Amount",
    },
    "DATE_OF_BIRTH": {
        "regex": re.compile(
            r"(?i:\b(?:DOB|D\.O\.B\.?|D\/O\/B|D[ \t]+O[ \t]+B|Date\s+of\s+Birth|Birth\s*date|D\.Birth|Born(?:\s+on)?(?:\s+the)?)"
            r"(?:\s*\([^)\n]{1,35}\))?\s*(?:is\s+)?[:\-–|=]?\s*)"
            r"(" + _DATE_VAL_SRC + r")\b",
            re.IGNORECASE,
        ),
        "label": "Date of Birth",
        "validate": _validate_dob,
    },
    "DOCUMENT_DATE": {
        "regex": re.compile(
            r"(?i:\b(?:date\s+of\s+(?:issue|expiry|expiration|marriage|civil\s+partnership|death|divorce|adoption|registration|decree\s+absolute|final\s+order|execution|grant|commencement)|"
            r"(?:decree\s+absolute|final\s+order|marriage|divorce|death|adoption|registration|execution|commencement|issue(?:d)?|expiry|expiration|statement|effective)\s+date|"
            r"issued\s+on|valid\s+(?:from|until|to|thru)|expires?(?:\s+on)?|"
            r"statement\s+(?:from|to)|date\s+(?:granted|signed|registered|issued))"
            r"(?:\s*\([^)\n]{1,35}\))?\s*(?:is\s+)?[:\-–|=]?\s*)"
            r"(" + _DATE_VAL_SRC + r")\b",
            re.IGNORECASE,
        ),
        "label": "Document Date",
        "validate": _validate_dob,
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
    "ACCOUNT_NUMBER": "ACCOUNT", "IBAN": "IBAN", "SWIFT_BIC": "SWIFT", "ROUTING_CODE": "ROUTING CODE", "MRZ": "MRZ",
    "CREDIT_CARD": "CARD", "UK_POSTCODE": "POSTCODE", "PHYSICAL_ADDRESS": "ADDRESS",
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

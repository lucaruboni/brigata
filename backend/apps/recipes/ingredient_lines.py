"""Riconoscimento deterministico delle righe-ingrediente di un ricettario scritto a mano.

Funzioni pure (nessun database). Esempi riconosciuti, tutti con regole esplicite e prevedibili:

    Gr 250 di zucchero            -> 250 g · zucchero
    250 g zucchero                -> 250 g · zucchero
    Kg. 1 di farina "0"           -> 1 kg · farina 0
    Lt 0,750 di latte             -> 0,75 l · latte
    N° 3 uova intere              -> 3 pz · uova intere
    N°1+1/2 bustina di lievito    -> non quantificata (1 1/2 bustina)
    ½ bustina di lievito (8 gr circa) -> 8 g · lievito
    Un pizzico di sale            -> non quantificata (un pizzico)
    aroma limone q.b.             -> non quantificata (q.b.)
    La scorza di ½ limone         -> limone, non quantificata (scorza ½)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

UNIT_WORDS = {
    "g": ("g", 1),
    "gr": ("g", 1),
    "grammi": ("g", 1),
    "grammo": ("g", 1),
    "kg": ("kg", 1),
    "chili": ("kg", 1),
    "chilo": ("kg", 1),
    "chilogrammi": ("kg", 1),
    "etto": ("g", 100),
    "etti": ("g", 100),
    "l": ("l", 1),
    "lt": ("l", 1),
    "litro": ("l", 1),
    "litri": ("l", 1),
    "ml": ("ml", 1),
    "cl": ("ml", 10),
    "dl": ("ml", 100),
}
# Misure «a occhio»: non si convertono in peso, la riga resta non quantificata con la misura come nota.
MEASURE_WORDS = (
    "pizzico|pizzichi|presa|prese|cucchiaino|cucchiaini|cucchiaio|cucchiai|bicchierino|bicchierini|bicchiere|"
    "bicchieri|mazzo|mazzi|mazzetto|mazzetti|ciuffo|ciuffi|ciuffetto|spicchio|spicchi|noce|noci|goccia|gocce|"
    "foglia|foglie|rametto|rametti|manciata|manciate|pugno|pugni|fetta|fette|bustina|bustine|vasetto|vasetti|"
    "barattolo|barattoli|scatola|scatole|stecca|stecche|tazza|tazze|tazzina|tazzine|rondella|rondelle|bacca|bacche|"
    "baccello|baccelli|tocchetto|tocchetti|costa|coste|dito|cubetto|cubetti|piccola|piccolo|grande"
)
QB = r"(?:q\.?\s?b\.?|quanto\s+basta|a\s+piacere(?:\s+mio)?|a\s+(?:vs\.?|vostro)\s+piacimento|a\s+piacimento|qb)"
_FRACTIONS = {"½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8"}
_NUM = r"(?:\d+(?:\s*\+\s*\d+\s*/\s*\d+)?(?:[.,]\d+)?(?:\s*/\s*\d+)?(?:\s*[½¼¾⅓⅔⅛])?|[½¼¾⅓⅔⅛])"
_UNIT_ALT = "|".join(sorted(UNIT_WORDS, key=len, reverse=True))
_ARTICLE = r"(?:di|d')"

_RE_QB_SUFFIX = re.compile(rf"^(?P<head>.+?)[\s,]+(?P<qb>{QB})\s*[.;]*\s*$", re.IGNORECASE)
_RE_UNIT_FIRST = re.compile(
    rf"^(?P<unit>{_UNIT_ALT})\.?\s*(?P<num>{_NUM})\s*(?:circa|c\.ca|ca\.?)?\s*(?:{_ARTICLE}\s*)?(?P<rest>.*)$",
    re.IGNORECASE,
)
_RE_COUNT_MARK = re.compile(
    rf"^(?:N°|N\.|Nr\.?|N\s|n°|n\.|nr\.?|n\s|N(?=\d)|n(?=\d))\s*(?P<num>{_NUM})\s*(?P<rest>.*)$",
)
_RE_NUM_FIRST = re.compile(
    rf"^(?P<num>{_NUM})\s*(?P<unit>(?:{_UNIT_ALT})\b)?\.?\s*(?:circa|c\.ca|ca\.?)?\s*(?:{_ARTICLE}\s*)?(?P<rest>.*)$",
    re.IGNORECASE,
)
_RE_WORD_QTY = re.compile(
    rf"^(?P<q>(?:un|uno|una|un'|mezzo|mezza|mezzi|due|tre|quattro|cinque|qualche|alcuni|alcune|poco|po')\s*"
    rf"(?:paio\s+)?(?P<measure>(?:{MEASURE_WORDS})\b)?[^,()]*?)\s+{_ARTICLE}\s+(?P<name>.+)$",
    re.IGNORECASE,
)
_RE_PART_OF = re.compile(
    r"^(?:la|il|lo|le)\s+(?P<part>scorza|succo|buccia|scorze)\s+(?:di|d')\s*(?P<q>(?:un|una|mezzo|mezza|½|1/2|\d+)\s+)?(?P<name>.+)$",
    re.IGNORECASE,
)
_RE_PAREN = re.compile(r"\(([^()]*)\)")
_RE_PAREN_WEIGHT = re.compile(rf"^(?P<num>{_NUM})\s*(?P<unit>{_UNIT_ALT})\b\.?\s*(?:circa|c\.ca)?$", re.IGNORECASE)
_MODIFIERS = (
    r"(?:rasi|raso|rasa|colmi|colmo|colma|abbondanti|abbondante|scarsi|scarso|scarsa"
    r"|piccoli|piccolo|piccola|grandi|grande)"
)
_RE_LEADING_MEASURE = re.compile(
    rf"^(?P<measure>(?:{MEASURE_WORDS}))\b(?P<mods>(?:\s+{_MODIFIERS})*)\s*(?:{_ARTICLE}\s+)?(?P<rest>.*)$",
    re.IGNORECASE,
)
_RE_DIGIT_DEGREE = re.compile(r"^\d+\s*°")  # «180° per 30 minuti»: temperatura, non una quantità
_QUOTES = str.maketrans({"“": "", "”": "", '"': "", "«": "", "»": "", "‘": "'", "’": "'"})


@dataclass
class IngredientLine:
    name: str
    quantity: Decimal | None
    unit: str  # g|kg|ml|l|pz (se quantity è None: "g" per convenzione, non usata)
    quantity_note: str = ""  # per le righe non quantificate («q.b.», «un pizzico»)
    note: str = ""  # annotazione libera («morbido», «oppure burro»)
    text: str = ""  # riga originale


def clean_text(text: str) -> str:
    text = text.replace(" ", " ").replace("​", "").replace("\t", " ")
    return re.sub(r"\s+", " ", text).strip()


def parse_number(raw: str) -> Decimal | None:
    """Numeri italiani: 250, 0,750, 1.500, 1/2, ½, 1+1/2, 1 ½, «250/300» (intervallo: il primo valore)."""
    s = clean_text(raw)
    for sign, rep in _FRACTIONS.items():
        s = s.replace(sign, f" {rep}" if re.search(r"\d$", s.split(sign)[0].strip() or "x") else rep)
    s = s.strip()
    try:
        if "+" in s:
            return sum((parse_number(p) or Decimal(0) for p in s.split("+")), Decimal(0))
        if " " in s and "/" in s:  # «1 1/2»
            whole, frac = s.split(" ", 1)
            return Decimal(whole) + (parse_number(frac) or Decimal(0))
        if "/" in s:
            a, b = (x.strip() for x in s.split("/", 1))
            den = Decimal(b)
            if den == 0:
                return None
            if Decimal(a) <= den and den <= 12:  # frazione
                return Decimal(a) / den
            return Decimal(a.replace(",", ".")) if "," in a else Decimal(a)  # intervallo «250/300»: primo valore
        if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):  # 1.500 = millecinquecento
            return Decimal(s.replace(".", ""))
        return Decimal(s.replace(",", "."))
    except (InvalidOperation, ValueError):
        return None


def _is_range(raw: str) -> bool:
    m = re.fullmatch(r"\s*(\d+)\s*/\s*(\d+)\s*", raw or "")
    return m is not None and not (int(m.group(1)) <= int(m.group(2)) <= 12)


def _display_number(raw: str) -> str:
    text = clean_text(raw).replace(" ", "")
    return re.sub(r"(\d)\+(\d)", r"\1 e \2", text)


def _name(raw: str) -> str:
    name = clean_text(raw.translate(_QUOTES)).strip(" ,;:.-–—")
    name = re.sub(r"^(?:di|d')\s*", "", name, flags=re.IGNORECASE)
    name = re.sub(r"\s+(?:di|e|o)$", "", name, flags=re.IGNORECASE)  # riga spezzata: «chicchi di»
    if name:
        name = name[0].upper() + name[1:]
    return name


def _split_parens(rest: str) -> tuple[str, list[str]]:
    inner = [m.group(1).strip() for m in _RE_PAREN.finditer(rest)]
    return clean_text(_RE_PAREN.sub(" ", rest)), inner


def _finish(
    name_raw: str,
    quantity: Decimal | None,
    unit: str,
    text: str,
    *,
    quantity_note: str = "",
    parens: list[str] | None = None,
    range_note: str = "",
    qb: str = "",
) -> IngredientLine | None:
    name = _name(name_raw)
    if not name or len(name) > 200:
        return None
    note_parts: list[str] = []
    for item in parens or []:
        weight = _RE_PAREN_WEIGHT.match(item)
        if weight and quantity is None and quantity_note:
            value = parse_number(weight.group("num"))
            base_unit, factor = UNIT_WORDS[weight.group("unit").lower()]
            if value is not None:
                quantity, unit, quantity_note = value * factor, base_unit, ""
                continue
        if item:
            note_parts.append(item)
    if range_note:
        note_parts.append(range_note)
    if quantity is None and not quantity_note:
        quantity_note = qb or "q.b."
    if quantity is not None and qb:
        note_parts.append(qb)
    return IngredientLine(
        name=name,
        quantity=quantity,
        unit=unit,
        quantity_note=quantity_note[:60],
        note="; ".join(note_parts)[:200],
        text=text,
    )


def _qty_from_rest(
    num_raw: str, unit_key: str | None, rest: str, text: str, qb: str, *, count_marker: bool
) -> IngredientLine | None:
    value = parse_number(num_raw)
    if value is None:
        return None
    name_raw, parens = _split_parens(rest)
    range_note = f"{_display_number(num_raw)}" if _is_range(num_raw) else ""
    if unit_key is not None:
        unit, factor = UNIT_WORDS[unit_key.lower()]
        return _finish(name_raw, value * factor, unit, text, parens=parens, range_note=range_note, qb=qb)
    # niente unità: pezzi, oppure una misura a occhio («1 bustina», «2 cucchiai»)
    measure = _RE_LEADING_MEASURE.match(name_raw)
    if measure:
        label = f"{_display_number(num_raw)} {measure.group('measure').lower()}{measure.group('mods').lower()}"
        return _finish(measure.group("rest"), None, "g", text, quantity_note=label, parens=parens, qb=qb)
    if not name_raw:
        return None
    return _finish(name_raw, value, "pz", text, parens=parens, range_note=range_note, qb=qb)


def parse_ingredient_line(text: str) -> IngredientLine | None:
    """Riga-ingrediente riconosciuta oppure None (riga non riconosciuta: finisce in «Da sistemare»)."""
    line = clean_text(text)
    if not line or len(line) > 220 or _RE_DIGIT_DEGREE.match(line):
        return None
    qb = ""
    m = _RE_QB_SUFFIX.match(line)
    head = line
    if m:
        head, qb = m.group("head"), re.sub(r"\s+", " ", m.group("qb").lower()).replace("quanto basta", "q.b.")
        qb = "q.b." if qb in {"qb", "q. b.", "q.b"} or qb.startswith("q") else qb
    probe = head

    m = _RE_UNIT_FIRST.match(probe)
    if m and m.group("rest"):
        return _qty_from_rest(m.group("num"), m.group("unit"), m.group("rest"), line, qb, count_marker=False)
    m = _RE_COUNT_MARK.match(probe)
    if m and m.group("rest"):
        rest = re.sub(rf"^{_ARTICLE}\s+", "", m.group("rest"), flags=re.IGNORECASE)
        # «N° 2 gr 40 …» non esiste; «N° 1 + 1/2 bustina»: il + è già nel numero
        return _qty_from_rest(m.group("num"), None, rest, line, qb, count_marker=True)
    m = _RE_NUM_FIRST.match(probe)
    if m and m.group("rest"):
        return _qty_from_rest(m.group("num"), m.group("unit"), m.group("rest"), line, qb, count_marker=False)

    m = _RE_PART_OF.match(probe)
    if m:
        part = m.group("part").lower().replace("scorze", "scorza")
        q = (m.group("q") or "").strip()
        label = f"{part} ({q.replace('un ', 'un').strip()})" if q and q.lower() not in {"un", "una"} else part
        name_raw, parens = _split_parens(m.group("name"))
        name_raw = re.sub(
            r"\s+(?:grattugiat\w+|biologic\w+|non trattat\w+|spremut\w+)$", "", name_raw, flags=re.IGNORECASE
        )
        return _finish(name_raw, None, "g", line, quantity_note=label, parens=parens, qb=qb)
    m = _RE_WORD_QTY.match(probe)
    if m:
        label = clean_text(m.group("q")).lower()
        name_raw, parens = _split_parens(m.group("name"))
        return _finish(name_raw, None, "g", line, quantity_note=label, parens=parens, qb=qb)
    if qb:  # «Aroma limone q.b.», «sale q.b.»
        name_raw, parens = _split_parens(head)
        return _finish(name_raw, None, "g", line, parens=parens, qb=qb)
    return None


def split_multi(text: str) -> list[str]:
    """Più ingredienti scritti sulla stessa riga («N° 4 uova Gr 250 di zucchero») o separati da virgole dopo q.b."""
    line = clean_text(text)
    # un nuovo ingrediente inizia dove compare una marca di quantità preceduta da uno spazio (non all'inizio)
    starts = [
        m.start()
        for m in re.finditer(r"(?<=\s)(?:(?:Gr|Kg|Lt)\.?\s+\d|N°\s*\d)", line)
        if m.start() > 0 and "(" not in line[: m.start()].split(")")[-1]
    ]
    parts: list[str] = []
    last = 0
    for pos in starts:
        parts.append(line[last:pos].strip())
        last = pos
    parts.append(line[last:].strip())
    out: list[str] = []
    for part in parts:
        cuts = [m.end() for m in re.finditer(rf"\b{QB}\s*,\s*(?=\S)", part, flags=re.IGNORECASE)]
        last = 0
        for cut in cuts:
            out.append(part[last:cut].rstrip(" ,"))
            last = cut
        out.append(part[last:])
    return [p.strip() for p in out if p.strip()]

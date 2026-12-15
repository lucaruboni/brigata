"""Importazione da Word (.docx): estrae ricette da un documento, senza database (funzioni pure).

Due modi, scelti sezione per sezione:

1. **Word esportato da Brigata**: il titolo (Titolo 1) ha il segnalibro ``brigata_r<ID>``; la sezione ha l'elenco
   di metadati, la tabella degli ingredienti e il procedimento nel formato dell'esportazione.
2. **Word libero** (per esempio un ricettario scritto a mano e impaginato con WordArt): una ricetta per sezione;
   il titolo è un Titolo 1, oppure il testo di una casella di testo/WordArt, oppure la prima riga; le righe-ingrediente
   si riconoscono con regole deterministiche (vedi ``ingredient_lines``); i sottotitoli come «Per la frolla:» aprono
   un gruppo proposto come preparazione di base; il resto è il procedimento; la prima immagine è la foto.

Qui non si abbina nulla al database: ``import_service`` collega ingredienti e ricette esistenti.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import IO

from apps.core.text import normalize

from .docx_reader import (
    BodyItem,
    DocBreak,
    DocContent,
    DocParagraph,
    DocTable,
    read_docx,
)
from .html import Block, Run, blocks_to_html
from .ingredient_lines import IngredientLine, clean_text, parse_ingredient_line, parse_number, split_multi

BOOKMARK_RE = re.compile(r"^brigata_r(\d+)$")
MIN_PHOTO_HEIGHT_EMU = 540_000  # 1,5 cm: sotto, di solito è un titolo WordArt o un filetto
MAX_PHOTO_ASPECT = 8.0
MAX_RECIPES = 400
UNIT_CODES = {"g", "kg", "ml", "l", "pz", "dose"}


@dataclass
class ParsedLine:
    text: str
    kind: str  # "ingredient" | "sub_recipe" | "unparsed"
    name: str = ""
    quantity: Decimal | None = None
    unit: str = "g"
    quantity_note: str = ""
    note: str = ""
    basis: str = "netto"
    sub_recipe_key: str | None = None  # chiave della base proposta nello stesso file
    group: str = ""  # titolo del gruppo di origine (informativo)


@dataclass
class ParsedRecipe:
    key: str
    title: str
    lines: list[ParsedLine] = field(default_factory=list)
    procedure_html: str = ""
    portions: Decimal = Decimal("1")
    portions_source: str = "default"  # "text" | "estimated" | "document" | "csv" | "default"
    approximate: bool = True
    is_base: bool = False
    category: str | None = None
    yield_quantity: Decimal | None = None
    yield_unit: str | None = None
    portions_per_tray: int | None = None  # solo CSV: None = non indicato (non modifica la ricetta)
    tray_label: str | None = None
    photo: bytes | None = None
    recipe_id: int | None = None  # id Brigata (segnalibro) per gli aggiornamenti
    proposed_for: str | None = None  # chiave della ricetta da cui nasce una base proposta
    existing_base_name: str = ""  # nome normalizzato di una base esistente da collegare, se coincide
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


@dataclass
class ParsedDocument:
    mode: str  # "brigata" | "libero" | "misto"
    recipes: list[ParsedRecipe]
    skipped_sections: int = 0


# --------------------------------------------------------------------------- sezioni


def _blank(item: BodyItem) -> bool:
    if isinstance(item, DocParagraph):
        return not clean_text(item.text) and not item.images and not item.textboxes
    if isinstance(item, DocTable):
        return not any(clean_text(p.text) for row in item.rows for cell in row for p in cell)
    return True


def split_sections(body: list[BodyItem]) -> list[list[BodyItem]]:
    sections: list[list[BodyItem]] = [[]]
    for item in body:
        if isinstance(item, DocBreak):
            if sections[-1]:
                sections.append([])
            continue
        is_title = isinstance(item, DocParagraph) and item.heading == 1 and clean_text(item.text)
        if is_title and any(not _blank(i) for i in sections[-1]):
            sections.append([])
        sections[-1].append(item)
    return [s for s in sections if any(not _blank(i) for i in s)]


def _paragraphs(section: list[BodyItem]) -> list[DocParagraph]:
    out: list[DocParagraph] = []
    for item in section:
        if isinstance(item, DocParagraph):
            out.append(item)
        elif isinstance(item, DocTable):
            for row in item.rows:
                for cell in row:
                    out.extend(cell)
    return out


# --------------------------------------------------------------------------- blocchi di procedimento


def _blocks(paragraphs: list[DocParagraph]) -> list[Block]:
    blocks: list[Block] = []
    number = 0
    for p in paragraphs:
        runs = [Run(r.text.replace("\t", " "), r.bold, r.italic, r.underline) for r in p.runs]
        text = "".join(r.text for r in runs)
        if not clean_text(text):
            continue
        if p.list_kind:
            number = number + 1 if blocks and blocks[-1].kind == "li" and blocks[-1].ordered else 1
            blocks.append(Block("li", runs, p.list_kind == "number", p.list_level, number))
        elif p.heading >= 2:
            blocks.append(Block("h3", [Run(clean_text(text), True)]))
        else:
            blocks.append(Block("p", runs))
    return blocks


def _plain_block(text: str, kind: str = "p") -> Block:
    return Block(kind, [Run(text)])


# --------------------------------------------------------------------------- riconoscimento delle righe

_RE_PAGE_NUMBER = re.compile(r"^\d{1,4}$")
_RE_NOTE = re.compile(r"^note\b[\s:._\-–—]*$", re.IGNORECASE)
_RE_SUBTITLE = re.compile(r"^(?P<title>[^:.;]{2,60}):\s*(?P<after>\([^)]*\))?\s*$")
_RE_SECTION_LABEL = re.compile(
    r"^(?P<label>ingredienti|procedimento|preparazione|esecuzione|metodo)\b.*:?\s*$", re.IGNORECASE
)
_PORTION_STOP = (
    "cm|mm|gr|g|kg|ml|lt|l|minuti|minuto|ore|ora|giorni|giorno|gradi|secondi|volte|centimetri|metri|litri|grammi|%|°"
)
_RE_PORTIONS = re.compile(
    r"(?:^|\b)(?:dose\s+)?per\s+(?:circa\s+)?(?P<chunk>[^.:;]*)",
    re.IGNORECASE,
)
_RE_COUNT_NOUN = re.compile(
    rf"(?P<n>\d+)(?:\s*[/-]\s*\d+)?\s+(?!(?:{_PORTION_STOP})\b)(?P<noun>[a-zàèéìòù]{{3,}})", re.IGNORECASE
)
_BASE_PREFIX = re.compile(r"^(?:per\s+(?:la|il|lo|le|i|gli|l')\s*|per\s+)", re.IGNORECASE)
_PASTA_WORDS = {"frolla", "sfoglia", "brisée", "brisee", "choux", "sablée", "sablee"}


def portions_from(text: str) -> int | None:
    """Porzioni indicate nel testo («Per 4 persone», «dose per 1 crostata da 24 cm o 8 crostatine» -> 8)."""
    line = clean_text(text.replace("“", "").replace("”", "").replace('"', ""))
    if len(line) > 110:
        return None
    m = _RE_PORTIONS.search(line)
    if not m:
        return None
    if not (
        re.match(r"^\W*(?:dose\s+)?per\b", line, re.IGNORECASE) or re.search(r"\bdose\s+per\b", line, re.IGNORECASE)
    ):
        return None
    counts = [int(c.group("n")) for c in _RE_COUNT_NOUN.finditer(m.group("chunk"))]
    counts = [c for c in counts if 0 < c <= 1000]
    return max(counts) if counts else None


def _base_name(title: str) -> str:
    name = clean_text(_BASE_PREFIX.sub("", clean_text(title).rstrip(":")))
    if not name:
        return "Preparazione"
    name = name[0].upper() + name[1:]
    if name.split()[0].lower() in _PASTA_WORDS:
        name = f"Pasta {name[0].lower()}{name[1:]}"
    return name


def _is_subtitle(text: str) -> str | None:
    m = _RE_SUBTITLE.match(text)
    if not m:
        return None
    title = m.group("title").strip()
    if len(title.split()) > 8 or parse_ingredient_line(text) is not None:
        return None
    return title


_SECTION_WORDS = {"ingredienti", "procedimento", "preparazione", "esecuzione", "metodo"}
_RE_BARE_SUBTITLE = re.compile(r"^per\s+(?:la|il|lo|l'|l’|i|gli|le|un|una)\b", re.IGNORECASE)


def _bare_subtitle(text: str, following: list[tuple[str, DocParagraph]]) -> str | None:
    """«Per la frolla» senza «:»: sottotitolo solo se corto, inizia con «Per …» e la riga dopo è un ingrediente."""
    if len(text) > 40 or len(text.split()) > 6 or text[-1:] in ".;!?" or not _RE_BARE_SUBTITLE.match(text):
        return None
    if parse_ingredient_line(text) is not None:
        return None
    nxt = next((t for t, _p in following if t), "")
    if not nxt or not any(parse_ingredient_line(part) for part in split_multi(nxt)):
        return None
    return text.strip(" :")


def _bare_ingredient(text: str) -> IngredientLine | None:
    """Riga corta senza quantità nell'elenco («vaniglia», «cedro candito»): ingrediente «q.b.»."""
    words = text.split()
    if (
        1 <= len(words) <= 3
        and len(text) <= 32
        and not re.search(r"[\d.:;!?]", text)
        and not re.match(r"^(?:e|o|ed|poi|quindi|infine|intere|intero|fresca|fresco)\b", text, re.IGNORECASE)
    ):
        name = text.strip(" ,;")
        return IngredientLine(name[0].upper() + name[1:], None, "g", "q.b.", text=text)
    return None


@dataclass
class _Group:
    title: str
    lines: list[ParsedLine] = field(default_factory=list)


def _title_from(paragraphs: list[DocParagraph]) -> tuple[str, DocParagraph | None]:
    for p in paragraphs:
        if p.heading == 1 and clean_text(p.text):
            return clean_text(p.text), p
    for p in paragraphs:
        for box in p.textboxes:
            text = clean_text(box.replace("“", "").replace("”", "").replace('"', ""))
            if text and not _RE_PAGE_NUMBER.match(text) and len(text) <= 120:
                return (text.capitalize() if text.isupper() and len(text) > 3 else text), None
    return "", None


def _photo(paragraphs: list[DocParagraph], content: DocContent) -> bytes | None:
    for p in paragraphs:
        for img in p.images:
            if img.height_emu is not None and img.height_emu < MIN_PHOTO_HEIGHT_EMU:
                continue
            if img.height_emu and img.width_emu and img.width_emu / img.height_emu > MAX_PHOTO_ASPECT:
                continue
            data = content.get_image(img.rel_id)
            if data:
                return data
    return None


def _from_ingredient(parsed: IngredientLine, group: str = "") -> ParsedLine:
    return ParsedLine(
        text=parsed.text,
        kind="ingredient",
        name=parsed.name,
        quantity=parsed.quantity,
        unit=parsed.unit,
        quantity_note=parsed.quantity_note,
        note=parsed.note,
        group=group,
    )


def _total_grams(lines: list[ParsedLine]) -> Decimal:
    total = Decimal(0)
    factors = {"g": 1, "kg": 1000, "ml": 1, "l": 1000}
    for ln in lines:
        if ln.kind == "ingredient" and ln.quantity is not None and ln.unit in factors:
            total += ln.quantity * factors[ln.unit]
    return total


def parse_free_section(section: list[BodyItem], content: DocContent, key: str, index: int) -> list[ParsedRecipe]:
    """Una sezione di Word libero -> la ricetta e le eventuali basi proposte (liste vuote se non è una ricetta)."""
    paragraphs = _paragraphs(section)
    title, title_par = _title_from(paragraphs)
    photo = _photo(paragraphs, content)

    # Righe di testo: ogni paragrafo può contenere più righe (a capo morbidi).
    entries: list[tuple[str, DocParagraph]] = []
    for p in paragraphs:
        if p is title_par:
            continue
        for raw in p.text.replace("\r", "\n").split("\n"):
            entries.append((clean_text(raw), p))

    groups: list[_Group] = [_Group("")]
    proc_paragraphs: list[tuple[str, DocParagraph | None]] = []  # (testo, paragrafo) per il procedimento
    unparsed: list[str] = []
    portions: int | None = None
    zone = "pre"  # pre -> ing -> proc
    seen_ingredient = False
    ended = False
    first_text_title_candidate: tuple[str, DocParagraph] | None = None

    i = 0
    while i < len(entries):
        text, par = entries[i]
        i += 1
        if ended or not text:
            continue
        if _RE_PAGE_NUMBER.match(text):
            continue
        if _RE_NOTE.match(text):
            ended = True  # «Note ______» chiude la pagina
            continue
        found = portions_from(text)
        if found is not None and parse_ingredient_line(text) is None:
            if portions is None:
                portions = found
            if not _is_subtitle(text) or zone == "proc":
                if zone == "proc":
                    proc_paragraphs.append((text, par))
                continue
            continue
        label = _RE_SECTION_LABEL.match(text)
        if label and text.strip(" :").lower() in _SECTION_WORDS:
            if text.strip(" :").lower() != "ingredienti":
                zone = "proc"
            continue
        if label and len(text) < 40 and _is_subtitle(text) is not None or (label and text.endswith(":")):
            word = label.group("label").lower() if label else ""
            if word in {"procedimento", "preparazione", "esecuzione", "metodo"}:
                zone = "proc"
            continue
        subtitle = _is_subtitle(text)
        if subtitle is None and (not seen_ingredient or zone == "ing"):
            # Sottotitolo senza i due punti («Per la frolla», «Per il ripieno») seguito da righe ingrediente.
            subtitle = _bare_subtitle(text, entries[i:])
        if subtitle is not None and zone != "proc":
            if not groups[-1].lines and not groups[-1].title:
                groups[-1].title = subtitle
            else:
                groups.append(_Group(subtitle))
            zone = "ing"
            continue
        if subtitle is not None and zone == "proc":
            nxt = next((t for t, _p in entries[i:] if t), "")
            if nxt and any(parse_ingredient_line(part) for part in split_multi(nxt)):
                groups.append(_Group(subtitle))
                zone = "ing"
            else:
                proc_paragraphs.append((subtitle, None))  # sottotitolo del procedimento
            continue

        in_ingredient_zone = zone in {"pre", "ing"} or (
            zone == "proc" and not seen_ingredient and re.match(r"^(?:Gr|Kg|Lt|N°)\b", text)
        )
        if in_ingredient_zone and len(text) <= 220:
            parts = split_multi(text)
            parsed_parts = [(part, parse_ingredient_line(part)) for part in parts]
            if any(pl is not None for _p, pl in parsed_parts):
                for part, pl in parsed_parts:
                    if pl is not None:
                        groups[-1].lines.append(_from_ingredient(pl, groups[-1].title))
                    elif part:
                        unparsed.append(part)
                        groups[-1].lines.append(ParsedLine(part, "unparsed", group=groups[-1].title))
                seen_ingredient = True
                zone = "ing"
                continue
            if zone == "ing" or (zone == "pre" and seen_ingredient):
                bare = _bare_ingredient(text)
                if bare is not None:
                    groups[-1].lines.append(_from_ingredient(bare, groups[-1].title))
                    continue
            if zone == "pre" and not title and first_text_title_candidate is None and len(text.split()) <= 10:
                first_text_title_candidate = (text, par)
                continue
        zone = "proc"
        proc_paragraphs.append((text, par))

    if first_text_title_candidate and not title:
        title = first_text_title_candidate[0]
    elif first_text_title_candidate:
        proc_paragraphs.insert(0, first_text_title_candidate)

    total_lines = sum(1 for g in groups for ln in g.lines if ln.kind == "ingredient")
    if total_lines == 0:
        return []
    if not title:
        title = f"Ricetta senza titolo {index}"

    # Procedimento: i paragrafi con formattazione originale; le righe non riconosciute in «Da sistemare».
    blocks: list[Block] = []
    pars_for_blocks: list[DocParagraph] = []
    for text, proc_par in proc_paragraphs:
        if proc_par is None:
            blocks.extend(_blocks(pars_for_blocks))
            pars_for_blocks = []
            blocks.append(_plain_block(text, "h3"))
        else:
            pars_for_blocks.append(proc_par)
    blocks.extend(_blocks(_unique_pars(pars_for_blocks, proc_paragraphs)))
    if unparsed:
        blocks.append(_plain_block("Da sistemare", "h3"))
        blocks.extend(_plain_block(u) for u in unparsed)
    procedure_html = blocks_to_html(blocks)

    main = ParsedRecipe(key=key, title=title, procedure_html=procedure_html, photo=photo)
    proposed: list[ParsedRecipe] = []
    named_groups = [g for g in groups if g.title]
    keep_as_bases = len(named_groups) >= 2 or (
        len(named_groups) == 1 and bool(groups[0].lines) and groups[0].title == ""
    )
    # un solo gruppo e nessuna riga fuori da esso: è solo l'etichetta dell'elenco, non una base
    if len(groups) == 1 or not keep_as_bases:
        for g in groups:
            main.lines.extend(g.lines)
    else:
        for n, g in enumerate(groups, start=1):
            if not g.title:
                main.lines.extend(g.lines)
                continue
            base_name = _base_name(g.title)
            base = ParsedRecipe(
                key=f"{key}.b{n}",
                title=f"{base_name} ({title})",
                lines=g.lines,
                portions_source="base",
                is_base=True,
                proposed_for=key,
                existing_base_name=base_name,
            )
            proposed.append(base)
            main.lines.append(
                ParsedLine(
                    f"{g.title}:",
                    "sub_recipe",
                    name=base_name,
                    quantity=Decimal(1),
                    unit="dose",
                    sub_recipe_key=base.key,
                )
            )

    if portions is not None:
        main.portions, main.portions_source, main.approximate = Decimal(portions), "text", False
    else:
        grams = sum((_total_grams(r.lines) for r in [main, *proposed]), Decimal(0))
        main.portions = max(Decimal(1), (grams / Decimal(100)).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        main.portions_source, main.approximate = "estimated", True
    return [main, *proposed]


def _unique_pars(pars: list[DocParagraph], entries: list[tuple[str, DocParagraph | None]]) -> list[DocParagraph]:
    """Un paragrafo con più righe (a capo morbidi) compare più volte in ``entries``: lo si usa una sola volta."""
    seen: set[int] = set()
    out: list[DocParagraph] = []
    for p in pars:
        if id(p) not in seen:
            seen.add(id(p))
            out.append(p)
    return out


# --------------------------------------------------------------------------- Word esportato da Brigata

_RE_QTY_CELL = re.compile(r"^(?P<num>[\d.,/ ½¼¾]+)\s*(?P<unit>kg|g|ml|l|pz|dosi|dose)\.?$", re.IGNORECASE)
_RE_SEE = re.compile(r"^(?P<name>.*?)\s*→\s*vedi\s*«(?P<target>.+)»\s*$")
_RE_META_PORTIONS = re.compile(r"^porzioni\s*:\s*(?P<n>[\d.,]+)(?P<approx>.*)$", re.IGNORECASE)
_RE_META_YIELD = re.compile(r"^resa della dose\s*:\s*(?P<q>[\d.,]+)\s*(?P<u>kg|g|ml|l|pz)\s*$", re.IGNORECASE)
_RE_META_CATEGORY = re.compile(r"^categoria\s*:\s*(?P<c>.+)$", re.IGNORECASE)


def section_bookmark_id(section: list[BodyItem]) -> int | None:
    for p in _paragraphs(section):
        if p.heading == 1:
            for name in p.bookmarks:
                m = BOOKMARK_RE.match(name)
                if m:
                    return int(m.group(1))
    return None


def parse_brigata_section(
    section: list[BodyItem], recipe_id: int, key: str, categories: dict[str, str]
) -> ParsedRecipe:
    paragraphs_and_tables = [i for i in section if isinstance(i, (DocParagraph, DocTable))]
    title = ""
    recipe = ParsedRecipe(key=key, title="", recipe_id=recipe_id, portions_source="document", approximate=False)
    mode = "meta"
    proc: list[DocParagraph] = []
    for item in paragraphs_and_tables:
        if isinstance(item, DocTable):
            if mode == "ingredients":
                recipe.lines.extend(_brigata_rows(item))
            continue
        text = clean_text(item.text)
        if item.heading == 1 and not title:
            title = text
            continue
        if item.heading == 2:
            low = text.lower()
            mode = (
                "ingredients"
                if low.startswith("ingredienti")
                else "procedure"
                if low.startswith("procedimento")
                else mode
            )
            continue
        if mode == "meta":
            if (m := _RE_META_PORTIONS.match(text)) is not None:
                n = parse_number(m.group("n"))
                if n:
                    recipe.portions = n
                recipe.approximate = "indicative" in m.group("approx").lower()
            elif (m := _RE_META_YIELD.match(text)) is not None:
                recipe.yield_quantity, recipe.yield_unit = parse_number(m.group("q")), m.group("u").lower()
            elif (m := _RE_META_CATEGORY.match(text)) is not None:
                recipe.category = categories.get(normalize(m.group("c")))
            elif normalize(text) == "preparazione di base":
                recipe.is_base = True
        elif mode == "procedure":
            if re.match(r"^usata in\s*:", text, re.IGNORECASE):
                mode = "end"
            else:
                proc.append(item)
    recipe.title = title
    recipe.procedure_html = blocks_to_html(_blocks(proc))
    return recipe


def _brigata_rows(table: DocTable) -> list[ParsedLine]:
    out: list[ParsedLine] = []
    for r, row in enumerate(table.rows):
        cells = [clean_text(" ".join(p.text for p in cell)) for cell in row]
        while len(cells) < 3:
            cells.append("")
        qty, name, note = cells[0], cells[1], cells[2]
        if r == 0 and normalize(qty) in {"quantita", "q ta"}:
            continue
        if not name:
            continue
        basis = "netto"
        if re.search(r"\[lordo\]\s*$", name):
            basis, name = "lordo", re.sub(r"\s*\[lordo\]\s*$", "", name)
        line = ParsedLine(text=" ".join(c for c in cells if c), kind="ingredient", note=note, basis=basis)
        see = _RE_SEE.match(name)
        if see:
            line.kind, line.name = "sub_recipe", clean_text(see.group("target"))
        else:
            line.name = name
        m = _RE_QTY_CELL.match(qty)
        if m and parse_number(m.group("num")) is not None:
            line.quantity, line.unit = parse_number(m.group("num")), m.group("unit").lower().replace("dosi", "dose")
        else:
            line.quantity, line.quantity_note = None, qty or "q.b."
            line.unit = "dose" if line.kind == "sub_recipe" else "g"
        out.append(line)
    return out


# --------------------------------------------------------------------------- documento intero


def parse_docx(data: bytes | IO[bytes], categories: dict[str, str] | None = None) -> ParsedDocument:
    """Estrae le ricette da un .docx (byte o file). Solleva ``DocxError`` se il file non è valido o supera i limiti."""
    content = read_docx(data)
    try:
        return _parse_content(content, categories)
    finally:
        content.close()


def _parse_content(content: DocContent, categories: dict[str, str] | None) -> ParsedDocument:
    categories = categories or {}
    sections = split_sections(content.body)
    recipes: list[ParsedRecipe] = []
    skipped = 0
    modes: set[str] = set()
    for n, section in enumerate(sections, start=1):
        rid = section_bookmark_id(section)
        if rid is not None:
            modes.add("brigata")
            recipes.append(parse_brigata_section(section, rid, f"r{n}", categories))
            continue
        parsed = parse_free_section(section, content, f"r{n}", n)
        if parsed:
            modes.add("libero")
            recipes.extend(parsed)
        else:
            skipped += 1
    if len([r for r in recipes if r.proposed_for is None]) > MAX_RECIPES:
        raise ValueError(f"Troppe ricette nel file (massimo {MAX_RECIPES}).")
    mode = "misto" if len(modes) > 1 else (next(iter(modes)) if modes else "libero")
    return ParsedDocument(mode, recipes, skipped)

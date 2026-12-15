"""Lettura di un file .docx senza eseguire nulla: ZIP + XML (defusedxml), con limiti contro le «zip bomb».

python-docx non legge le caselle di testo (``w:txbxContent``), che nei ricettari impaginati contengono i titoli
(WordArt): per questo l'XML del documento si legge direttamente. Il risultato è una lista piatta di elementi
(paragrafi, tabelle, interruzioni di pagina/sezione) con tutto ciò che serve all'importazione.
Nessuna macro viene mai eseguita: si leggono solo i testi, le immagini e gli stili.
"""

from __future__ import annotations

import io
import posixpath
import re
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import IO, Any
from xml.etree.ElementTree import Element

from defusedxml import ElementTree as SafeET
from defusedxml.common import DefusedXmlException

MAX_TOTAL_UNCOMPRESSED = 300 * 1024 * 1024
MAX_ENTRIES = 2000
MAX_XML_PART = 60 * 1024 * 1024
MAX_IMAGE_PART = 30 * 1024 * 1024
# Somma massima delle immagini lette davvero (le intestazioni ZIP possono dichiarare meno del reale).
MAX_IMAGES_TOTAL = 120 * 1024 * 1024
# Limiti sulla struttura XML. Il tempo e la memoria dipendono dal NUMERO di elementi, non dai byte: un
# document.xml di 12 MB di «<w:p/>» (18 KB zippati) occupava oltre 1 GB. Un ricettario reale di 400 ricette ha
# poche centinaia di migliaia di elementi.
MAX_ELEMENTS = 1_000_000
MAX_PARAGRAPHS = 200_000
MAX_XML_DEPTH = 100

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
V = "urn:schemas-microsoft-com:vml"
MC = "http://schemas.openxmlformats.org/markup-compatibility/2006"
REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"

_WRAPPERS = {"hyperlink", "smartTag", "ins", "sdt", "sdtContent", "fldSimple", "customXml", "moveTo", "bdo", "dir"}
_ORDERED_FORMATS = {"decimal", "decimalZero", "lowerLetter", "upperLetter", "lowerRoman", "upperRoman", "ordinal"}


class DocxError(Exception):
    """File non leggibile o non sicuro; il messaggio è mostrabile all'utente."""


def _q(ns: str, tag: str) -> str:
    return f"{{{ns}}}{tag}"


def _local(el: Element) -> str:
    tag = el.tag
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


@dataclass
class DocRun:
    text: str
    bold: bool = False
    italic: bool = False
    underline: bool = False


@dataclass
class DocImage:
    rel_id: str
    width_emu: int | None = None
    height_emu: int | None = None


@dataclass
class DocParagraph:
    runs: list[DocRun] = field(default_factory=list)
    style: str = ""  # nome dello stile, minuscolo
    heading: int = 0  # 1 = Titolo 1 / Title; 2... = sottotitoli
    list_kind: str | None = None  # "bullet" | "number"
    list_level: int = 0
    bookmarks: list[str] = field(default_factory=list)
    images: list[DocImage] = field(default_factory=list)
    textboxes: list[str] = field(default_factory=list)  # testi nelle caselle di testo / WordArt
    page_break_before: bool = False
    section_break_after: bool = False

    @property
    def text(self) -> str:
        return "".join(r.text for r in self.runs)


@dataclass
class DocTable:
    rows: list[list[list[DocParagraph]]]  # righe -> celle -> paragrafi


@dataclass
class DocBreak:
    kind: str  # "page" | "section"


BodyItem = DocParagraph | DocTable | DocBreak


@dataclass
class DocContent:
    body: list[BodyItem]
    get_image: Callable[[str], bytes | None]
    media_count: int = 0
    # Le immagini si leggono dallo ZIP solo quando servono (una per ricetta), non tutte insieme: chiudere a fine uso.
    close: Callable[[], None] = lambda: None


def _check_zip(zf: zipfile.ZipFile) -> None:
    infos = zf.infolist()
    if len(infos) > MAX_ENTRIES:
        raise DocxError(f"Il file Word contiene troppe parti ({len(infos)}, massimo {MAX_ENTRIES}).")
    total = 0
    for info in infos:
        name = info.filename
        if name.startswith(("/", "\\")) or ".." in name.split("/") or "\\" in name or re.match(r"^[A-Za-z]:", name):
            raise DocxError("Il file Word contiene percorsi non ammessi.")
        total += info.file_size
    if total > MAX_TOTAL_UNCOMPRESSED:
        raise DocxError("Il file Word, una volta decompresso, è troppo grande (massimo 300 MB).")


def _read_part(zf: zipfile.ZipFile, name: str, limit: int) -> bytes | None:
    try:
        info = zf.getinfo(name)
    except KeyError:
        return None
    if info.file_size > limit:
        raise DocxError(f"La parte «{name}» del file Word è troppo grande.")
    with zf.open(info) as fh:
        data = fh.read(limit + 1)  # lettura limitata anche se l'intestazione dichiara meno del reale
    if len(data) > limit:
        raise DocxError(f"La parte «{name}» del file Word è troppo grande.")
    return data


def _parse_xml(data: bytes, label: str) -> Element:
    """Legge l'XML con defusedxml (niente DTD né entità) e con limiti di elementi e di profondità."""
    count = depth = 0
    root: Element | None = None
    try:
        for event, el in SafeET.iterparse(io.BytesIO(data), events=("start", "end"), forbid_dtd=True):
            if event == "start":
                count += 1
                depth += 1
                if root is None:
                    root = el
                if count > MAX_ELEMENTS or depth > MAX_XML_DEPTH:
                    raise DocxError(f"Il file Word è troppo complesso ({label}: troppi elementi o troppo annidati).")
            else:
                depth -= 1
    except (SafeET.ParseError, DefusedXmlException, ValueError) as exc:
        raise DocxError(f"Il file Word non è valido ({label} illeggibile).") from exc
    if root is None:
        raise DocxError(f"Il file Word non è valido ({label} illeggibile).")
    return root


def _styles(zf: zipfile.ZipFile) -> dict[str, str]:
    data = _read_part(zf, "word/styles.xml", MAX_XML_PART)
    if data is None:
        return {}
    out: dict[str, str] = {}
    for style in _parse_xml(data, "stili").iter(_q(W, "style")):
        style_id = style.get(_q(W, "styleId"))
        name = style.find(_q(W, "name"))
        if style_id and name is not None:
            out[style_id] = (name.get(_q(W, "val")) or "").lower()
    return out


def _numbering(zf: zipfile.ZipFile) -> dict[tuple[str, int], str]:
    """(numId, livello) -> "bullet" | "number"."""
    data = _read_part(zf, "word/numbering.xml", MAX_XML_PART)
    if data is None:
        return {}
    root = _parse_xml(data, "numerazione")
    abstract: dict[str, dict[int, str]] = {}
    for an in root.findall(_q(W, "abstractNum")):
        levels: dict[int, str] = {}
        for lvl in an.findall(_q(W, "lvl")):
            fmt = lvl.find(_q(W, "numFmt"))
            fmt_val = fmt.get(_q(W, "val")) if fmt is not None else "bullet"
            levels[int(lvl.get(_q(W, "ilvl"), "0"))] = "number" if fmt_val in _ORDERED_FORMATS else "bullet"
        abstract[an.get(_q(W, "abstractNumId"), "")] = levels
    out: dict[tuple[str, int], str] = {}
    for num in root.findall(_q(W, "num")):
        ref = num.find(_q(W, "abstractNumId"))
        levels = abstract.get(ref.get(_q(W, "val"), "") if ref is not None else "", {})
        for level, kind in levels.items():
            out[(num.get(_q(W, "numId"), ""), level)] = kind
    return out


def _relationships(zf: zipfile.ZipFile) -> dict[str, str]:
    data = _read_part(zf, "word/_rels/document.xml.rels", MAX_XML_PART)
    if data is None:
        return {}
    out: dict[str, str] = {}
    for rel in _parse_xml(data, "relazioni").findall(_q(REL_NS, "Relationship")):
        if rel.get("TargetMode") == "External":
            continue
        rid, target = rel.get("Id"), rel.get("Target")
        if rid and target:
            out[rid] = (
                target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("word", target))
            )
    return out


def _on(el: Element | None) -> bool:
    """Proprietà booleana di formattazione (w:b, w:i): presente e non «0/false/none»."""
    if el is None:
        return False
    return el.get(_q(W, "val"), "true").lower() not in {"0", "false", "none", "off"}


class _Reader:
    def __init__(self, styles: dict[str, str], numbering: dict[tuple[str, int], str]) -> None:
        self.styles = styles
        self.numbering = numbering
        self.paragraphs = 0

    # -- paragrafi ---------------------------------------------------------------------------------------------
    def paragraph(self, p: Element) -> list[BodyItem]:
        """Un paragrafo, spezzato dove contiene interruzioni di pagina (si restituiscono più elementi)."""
        self.paragraphs += 1
        if self.paragraphs > MAX_PARAGRAPHS:
            raise DocxError("Il file Word è troppo complesso (troppi paragrafi).")
        out: list[BodyItem] = []
        cur = self._new_paragraph(p)
        if cur.page_break_before:
            out.append(DocBreak("page"))
            cur.page_break_before = False
        state: dict[str, Any] = {"cur": cur, "out": out}
        self._walk(p, state)
        last: DocParagraph = state["cur"]
        out.append(last)
        if last.section_break_after:
            out.append(DocBreak("section"))
        return out

    def _new_paragraph(self, p: Element) -> DocParagraph:
        para = DocParagraph()
        ppr = p.find(_q(W, "pPr"))
        if ppr is None:
            return para
        pstyle = ppr.find(_q(W, "pStyle"))
        style_id = pstyle.get(_q(W, "val"), "") if pstyle is not None else ""
        name = self.styles.get(style_id, style_id.lower())
        para.style = name
        if re.match(r"^(heading|titolo)\s*1$", name) or name in {"title", "titolo"}:
            para.heading = 1
        else:
            m = re.match(r"^(?:heading|titolo)\s*(\d)$", name)
            if m:
                para.heading = int(m.group(1))
        num = ppr.find(_q(W, "numPr"))
        if num is not None:
            num_id = num.find(_q(W, "numId"))
            ilvl = num.find(_q(W, "ilvl"))
            level = int(ilvl.get(_q(W, "val"), "0")) if ilvl is not None else 0
            nid = num_id.get(_q(W, "val"), "") if num_id is not None else ""
            if nid and nid != "0":
                para.list_kind = self.numbering.get((nid, level), "bullet")
                para.list_level = level
        if para.list_kind is None:
            if re.search(r"bullet|puntat", name):
                para.list_kind = "bullet"
            elif re.search(r"number|numerat", name):
                para.list_kind = "number"
        para.page_break_before = ppr.find(_q(W, "pageBreakBefore")) is not None
        para.section_break_after = ppr.find(_q(W, "sectPr")) is not None
        return para

    def _walk(self, el: Element, state: dict[str, Any]) -> None:
        for child in el:
            tag = _local(child)
            if tag == "r":
                self._run(child, state)
            elif tag in _WRAPPERS:
                self._walk(child, state)
            elif tag == "bookmarkStart":
                name = child.get(_q(W, "name"))
                if name:
                    state["cur"].bookmarks.append(name)
            elif tag == "AlternateContent":
                self._alternate(child, state)
            # w:del, w:pPr, w:proofErr, ... : ignorati

    def _alternate(self, el: Element, state: dict[str, Any]) -> None:
        # Choice e Fallback contengono lo stesso contenuto: si legge solo Choice (altrimenti i testi raddoppiano).
        for child in el:
            if _local(child) == "Choice":
                self._walk(child, state)
                for sub in child:
                    if _local(sub) in {"drawing", "pict"}:
                        self._graphic(sub, state["cur"])
                return

    def _run(self, r: Element, state: dict[str, Any]) -> None:
        rpr = r.find(_q(W, "rPr"))
        bold = italic = underline = False
        if rpr is not None:
            bold, italic = _on(rpr.find(_q(W, "b"))), _on(rpr.find(_q(W, "i")))
            underline = _on(rpr.find(_q(W, "u")))
        buf: list[str] = []

        def flush() -> None:
            if buf:
                state["cur"].runs.append(DocRun("".join(buf), bold, italic, underline))
                buf.clear()

        for child in r:
            tag = _local(child)
            if tag == "t":
                buf.append(child.text or "")
            elif tag == "tab":
                buf.append("\t")
            elif tag == "noBreakHyphen":
                buf.append("-")
            elif tag in {"br", "cr"}:
                if tag == "br" and child.get(_q(W, "type")) == "page":
                    flush()
                    old: DocParagraph = state["cur"]
                    state["out"].append(old)
                    state["out"].append(DocBreak("page"))
                    new = DocParagraph(
                        style=old.style, heading=old.heading, list_kind=old.list_kind, list_level=old.list_level
                    )
                    state["cur"] = new
                elif child.get(_q(W, "type")) != "column":
                    buf.append("\n")
            elif tag in {"drawing", "pict", "object"}:
                self._graphic(child, state["cur"])
            elif tag == "AlternateContent":
                flush()
                self._alternate(child, state)
        flush()

    # -- immagini, caselle di testo, WordArt -------------------------------------------------------------------
    def _graphic(self, el: Element, para: DocParagraph) -> None:
        def textbox_text(tx: Element) -> str:
            parts = []
            for p in tx.iter(_q(W, "p")):
                parts.append("".join(t.text or "" for t in p.iter(_q(W, "t"))))
            return re.sub(r"\s+", " ", " ".join(parts)).strip()

        def visit(node: Element) -> None:
            for child in node:
                tag = _local(child)
                if tag == "txbxContent":
                    text = textbox_text(child)
                    if text:
                        para.textboxes.append(text)
                    continue  # le immagini nelle caselle non sono la foto della ricetta
                if tag == "Fallback":
                    continue
                if tag == "textpath":  # WordArt classico (VML)
                    text = (child.get("string") or "").strip()
                    if text:
                        para.textboxes.append(text)
                elif tag == "blip":
                    rid = child.get(_q(R, "embed"))
                    if rid:
                        para.images.append(DocImage(rid, *_extent(el)))
                elif tag == "imagedata":
                    rid = child.get(_q(R, "id"))
                    if rid:
                        para.images.append(DocImage(rid))
                visit(child)

        visit(el)

    # -- tabelle -----------------------------------------------------------------------------------------------
    def table(self, tbl: Element) -> DocTable:
        rows: list[list[list[DocParagraph]]] = []
        for tr in tbl.findall(_q(W, "tr")):
            cells: list[list[DocParagraph]] = []
            for tc in tr.findall(_q(W, "tc")):
                paras: list[DocParagraph] = []
                for p in tc.findall(_q(W, "p")):
                    paras.extend(item for item in self.paragraph(p) if isinstance(item, DocParagraph))
                cells.append(paras)
            rows.append(cells)
        return DocTable(rows)

    def body(self, body: Element) -> list[BodyItem]:
        out: list[BodyItem] = []
        for child in body:
            tag = _local(child)
            if tag == "p":
                out.extend(self.paragraph(child))
            elif tag == "tbl":
                out.append(self.table(child))
            elif tag in {"sdt", "sdtContent", "customXml"}:
                inner = child.find(_q(W, "sdtContent")) if tag == "sdt" else None
                out.extend(self.body(inner if inner is not None else child))
        return out


def _extent(el: Element) -> tuple[int | None, int | None]:
    ext = el.find(f".//{_q(WP, 'extent')}")
    if ext is None:
        return None, None
    try:
        return int(ext.get("cx", "")), int(ext.get("cy", ""))
    except ValueError:
        return None, None


def read_docx(data: bytes | IO[bytes]) -> DocContent:
    """Legge un .docx, da byte o da un file (anche temporaneo su disco: non va caricato tutto in memoria).

    Solleva DocxError per file non validi o oltre i limiti di sicurezza. Il file resta aperto per leggere le immagini
    su richiesta: chiamare ``DocContent.close()`` a fine uso.
    """
    try:
        zf = zipfile.ZipFile(io.BytesIO(data) if isinstance(data, bytes | bytearray) else data)
    except zipfile.BadZipFile as exc:
        raise DocxError("Il file non è un documento Word (.docx) valido.") from exc
    try:
        return _read_open_docx(zf)
    except BaseException:
        zf.close()
        raise


def _read_open_docx(zf: zipfile.ZipFile) -> DocContent:
    _check_zip(zf)
    raw = _read_part(zf, "word/document.xml", MAX_XML_PART)
    if raw is None:
        raise DocxError("Il file non è un documento Word (.docx) valido: manca il testo del documento.")
    root = _parse_xml(raw, "testo")
    del raw
    body_el = root.find(_q(W, "body"))
    if body_el is None:
        raise DocxError("Il documento Word è vuoto.")
    reader = _Reader(_styles(zf), _numbering(zf))
    body = reader.body(body_el)
    del root, body_el
    rels = _relationships(zf)
    media = [n for n in zf.namelist() if n.startswith("word/media/")]
    images: dict[str, bytes | None] = {}
    images_read = [0]

    def get_image(rel_id: str) -> bytes | None:
        if rel_id in images:
            return images[rel_id]
        target = rels.get(rel_id)
        payload: bytes | None = None
        if target and images_read[0] < MAX_IMAGES_TOTAL:
            try:
                payload = _read_part(zf, target, MAX_IMAGE_PART)
            except (DocxError, ValueError):  # ValueError: ZIP già chiuso
                payload = None
            if payload is not None:
                images_read[0] += len(payload)
                if images_read[0] > MAX_IMAGES_TOTAL:
                    payload = None
        images[rel_id] = payload
        return payload

    return DocContent(body, get_image, len(media), zf.close)


def _paragraphs(body: list[BodyItem]) -> list[DocParagraph]:
    out: list[DocParagraph] = []
    for item in body:
        if isinstance(item, DocParagraph):
            out.append(item)
        elif isinstance(item, DocTable):
            for row in item.rows:
                for cell in row:
                    out.extend(cell)
    return out

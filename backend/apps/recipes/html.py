"""Procedimento delle ricette: HTML ristretto, sanificazione e conversioni.

Tag ammessi: p, br, strong, em, u, ul, ol, li, h3 (nessun attributo). Il server sanifica SEMPRE con nh3:
ciò che non è ammesso viene rimosso, non rifiutato. Lo stesso HTML sanificato è l'unica rappresentazione
salvata; PDF e Word lo ricavano da qui (``parse_blocks``).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from html import escape
from html.parser import HTMLParser

import nh3

ALLOWED_TAGS = {"p", "br", "strong", "em", "u", "ul", "ol", "li", "h3"}
_ALIASES = {"b": "strong", "i": "em", "h1": "h3", "h2": "h3", "h4": "h3", "h5": "h3", "h6": "h3", "div": "p"}
_SPACES = re.compile(r"\s+")
# Caratteri di controllo non ammessi in XML 1.0 (né nei testi di Word): fanno fallire l'esportazione in .docx.
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def xml_safe(text: str) -> str:
    """Toglie i caratteri di controllo (tranne tab, a capo) che XML/Word non accettano."""
    return _CONTROL.sub("", text or "")


def _canonical_tags(html: str) -> str:
    """Normalizza gli alias più comuni (b, i, h1-h6, div) nei tag ammessi, prima della sanificazione."""
    return re.sub(
        r"<(/?)(b|i|h[1-6]|div)(\s[^>]*)?>",
        lambda m: f"<{m.group(1)}{_ALIASES.get(m.group(2).lower(), m.group(2).lower())}>",
        html,
        flags=re.IGNORECASE,
    )


def sanitize(html: str) -> str:
    """HTML ristretto e sicuro. Idempotente."""
    cleaned = nh3.clean(
        _canonical_tags(xml_safe(html or "")),
        tags=ALLOWED_TAGS,
        attributes={},
        strip_comments=True,
        link_rel=None,
    )
    return cleaned.strip()


def text_to_html(text: str) -> str:
    """Testo semplice -> HTML: escape, un <p> per paragrafo (righe vuote), <br> per gli a capo semplici."""
    paragraphs = [p.strip() for p in (text or "").replace("\r\n", "\n").split("\n\n")]
    return "".join("<p>" + escape(p, quote=False).replace("\n", "<br>") + "</p>" for p in paragraphs if p)


def looks_like_html(text: str) -> bool:
    return bool(re.search(r"</?(p|br|strong|em|u|ul|ol|li|h3|b|i)\b", text or "", flags=re.IGNORECASE))


def normalize_procedure(value: str) -> str:
    """Accetta HTML o testo semplice e restituisce sempre HTML sanificato."""
    value = value or ""
    return sanitize(value if looks_like_html(value) else text_to_html(value))


# --------------------------------------------------------------------------- blocchi per PDF, Word, confronti


@dataclass
class Run:
    text: str
    bold: bool = False
    italic: bool = False
    underline: bool = False


@dataclass
class Block:
    kind: str  # "p" | "h3" | "li"
    runs: list[Run] = field(default_factory=list)
    ordered: bool = False  # solo per "li"
    level: int = 0  # solo per "li": 0 = primo livello
    number: int = 0  # solo per "li" ordinati: posizione nella lista (da 1)

    @property
    def text(self) -> str:
        return "".join(r.text for r in self.runs)


class _BlockParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[Block] = []
        self.current: Block | None = None
        self.bold = self.italic = self.underline = 0
        self.lists: list[list[int]] = []  # per ogni lista aperta: [ordinata (0/1), contatore]

    def _open(self, kind: str) -> None:
        self.flush()
        block = Block(kind)
        if kind == "li":
            if self.lists:
                self.lists[-1][1] += 1
                block.ordered = bool(self.lists[-1][0])
                block.number = self.lists[-1][1]
            block.level = max(0, len(self.lists) - 1)
        self.current = block

    def flush(self) -> None:
        block, self.current = self.current, None
        if block is None:
            return
        if block.runs:
            block.runs[0].text = block.runs[0].text.lstrip()
            block.runs[-1].text = block.runs[-1].text.rstrip()
        if block.text.strip():
            self.blocks.append(block)

    def _add(self, text: str) -> None:
        if self.current is None:
            if not text.strip():
                return
            self._open("p")  # testo fuori da un blocco: paragrafo implicito
        assert self.current is not None
        self.current.runs.append(Run(text, self.bold > 0, self.italic > 0, self.underline > 0))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in ("p", "h3", "li"):
            self._open(tag)
        elif tag in ("ul", "ol"):
            self.flush()
            self.lists.append([1 if tag == "ol" else 0, 0])
        elif tag == "br":
            self._add("\n")
        elif tag == "strong":
            self.bold += 1
        elif tag == "em":
            self.italic += 1
        elif tag == "u":
            self.underline += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in ("p", "h3", "li"):
            self.flush()
        elif tag in ("ul", "ol"):
            self.flush()
            if self.lists:
                self.lists.pop()
        elif tag == "strong":
            self.bold = max(0, self.bold - 1)
        elif tag == "em":
            self.italic = max(0, self.italic - 1)
        elif tag == "u":
            self.underline = max(0, self.underline - 1)

    def handle_data(self, data: str) -> None:
        self._add(_SPACES.sub(" ", data))


def parse_blocks(html: str) -> list[Block]:
    """Blocchi (paragrafi, sottotitoli, voci di elenco) con stile dei tratti, dall'HTML sanificato."""
    parser = _BlockParser()
    parser.feed(sanitize(html))
    parser.close()
    parser.flush()
    return parser.blocks


def plain_text(html: str) -> str:
    """Testo del procedimento senza formattazione (per confronti e anteprime)."""
    return "\n".join(b.text.strip() for b in parse_blocks(html))


def blocks_to_html(blocks: list[Block]) -> str:
    """Operazione inversa di ``parse_blocks`` (usata dall'importazione da Word)."""
    out: list[str] = []
    open_list: str | None = None
    for block in blocks:
        inner = "".join(_run_html(r) for r in block.runs)
        if block.kind == "li":
            tag = "ol" if block.ordered else "ul"
            if open_list != tag:
                if open_list:
                    out.append(f"</{open_list}>")
                out.append(f"<{tag}>")
                open_list = tag
            out.append(f"<li>{inner}</li>")
            continue
        if open_list:
            out.append(f"</{open_list}>")
            open_list = None
        out.append(f"<{block.kind}>{inner}</{block.kind}>")
    if open_list:
        out.append(f"</{open_list}>")
    return sanitize("".join(out))


def _run_html(run: Run) -> str:
    text = escape(run.text, quote=False).replace("\n", "<br>")
    if not text.strip():
        return text
    if run.underline:
        text = f"<u>{text}</u>"
    if run.italic:
        text = f"<em>{text}</em>"
    if run.bold:
        text = f"<strong>{text}</strong>"
    return text

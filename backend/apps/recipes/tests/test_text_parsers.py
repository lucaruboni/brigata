"""Funzioni pure: righe-ingrediente in stile ricettario privato e procedimento HTML. Esempi inventati."""

from decimal import Decimal

import pytest

from apps.recipes.html import blocks_to_html, normalize_procedure, parse_blocks, plain_text, sanitize, text_to_html
from apps.recipes.ingredient_lines import parse_ingredient_line, parse_number, split_multi

D = Decimal


@pytest.mark.parametrize(
    ("text", "name", "quantity", "unit", "note"),
    [
        ("Gr 250 di zucchero", "zucchero", "250", "g", ""),
        ("Gr. 250 zucchero", "zucchero", "250", "g", ""),
        ("250 g zucchero", "zucchero", "250", "g", ""),
        ("Kg. 1 di farina", "farina", "1", "kg", ""),
        ("Lt 0,750 di latte", "latte", "0.75", "l", ""),
        ("Ml 200 di panna", "panna", "200", "ml", ""),
        ("N° 3 uova intere", "uova intere", "3", "pz", ""),
        ("n. 2 mele", "mele", "2", "pz", ""),
        ("½ bustina di lievito (8 gr circa)", "lievito", "8", "g", ""),
        ("Gr 1.500 di patate", "patate", "1500", "g", ""),
        ("Gr 250/300 di farina", "farina", "250", "g", ""),
    ],
)
def test_quantified_lines(text, name, quantity, unit, note):
    line = parse_ingredient_line(text)
    assert line is not None
    assert (line.name.lower(), line.quantity, line.unit) == (name, D(quantity), unit)


@pytest.mark.parametrize(
    ("text", "name", "note"),
    [
        ("Un pizzico di sale", "sale", "un pizzico"),
        ("Sale q.b.", "sale", "q.b."),
        ("aroma limone q.b.", "aroma limone", "q.b."),
        ("La scorza di ½ limone", "limone", "scorza"),
        ("N°1+1/2 bustina di lievito", "lievito", "bustina"),
    ],
)
def test_unquantified_lines_keep_the_wording_in_the_note(text, name, note):
    line = parse_ingredient_line(text)
    assert line is not None and line.quantity is None
    assert line.name.lower() == name and note in line.quantity_note.lower()


@pytest.mark.parametrize(
    "text", ["", "   ", "Montare le uova con lo zucchero fino a ottenere un composto chiaro.", "Cuocere a 180 gradi."]
)
def test_prose_is_not_an_ingredient(text):
    assert parse_ingredient_line(text) is None


@pytest.mark.parametrize(
    ("raw", "value"),
    [
        ("250", "250"),
        ("0,750", "0.75"),
        ("1.500", "1500"),
        ("1/2", "0.5"),
        ("½", "0.5"),
        ("1+1/2", "1.5"),
        ("1 ½", "1.5"),
    ],
)
def test_italian_numbers(raw, value):
    assert parse_number(raw) == D(value)
    assert parse_number("abc") is None


def test_split_multi_separates_glued_lines():
    parts = split_multi("Gr 250 di farina Gr 100 di burro")
    assert [p.strip() for p in parts] == ["Gr 250 di farina", "Gr 100 di burro"]
    assert split_multi("Gr 250 di farina") == ["Gr 250 di farina"]


# ---------------------------------------------------------------- HTML del procedimento


def test_sanitize_keeps_only_allowed_tags_and_drops_attributes():
    dirty = (
        '<p style="color:red" onclick="x()">Ciao <b>a</b> <i>b</i> <u>c</u></p>'
        '<script>alert(1)</script><img src="x" onerror="y"><a href="http://x">link</a>'
        "<h1>T</h1><ul><li>uno</li></ul><div>d</div>"
    )
    clean = sanitize(dirty)
    assert "script" not in clean and "onclick" not in clean and "style" not in clean and "<img" not in clean
    assert "href" not in clean and "<a" not in clean
    assert "<strong>a</strong>" in clean and "<em>b</em>" in clean and "<u>c</u>" in clean
    assert "<h3>T</h3>" in clean and "<li>uno</li>" in clean and "<h1>" not in clean


def test_text_to_html_and_normalize():
    assert text_to_html("Uno\n\nDue & tre") == "<p>Uno</p><p>Due &amp; tre</p>"
    assert normalize_procedure("Solo testo") == "<p>Solo testo</p>"  # testo semplice -> paragrafi
    assert normalize_procedure("<p>Già html</p>") == "<p>Già html</p>"
    assert normalize_procedure("") == ""


def test_blocks_roundtrip_preserves_structure():
    html = "<h3>Cottura</h3><p>Testo <strong>forte</strong></p><ol><li>Uno</li><li>Due</li></ol><ul><li>x</li></ul>"
    blocks = parse_blocks(html)
    assert [b.kind for b in blocks][:2] == ["h3", "p"]
    assert blocks_to_html(blocks) == html
    assert plain_text(html).split() == ["Cottura", "Testo", "forte", "Uno", "Due", "x"]

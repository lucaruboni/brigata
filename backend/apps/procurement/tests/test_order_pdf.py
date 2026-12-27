import base64
import contextlib
import re
import zlib
from datetime import date
from decimal import Decimal

import pytest

from apps.core.tests import factories as f
from apps.procurement.exports import line_quantity
from apps.procurement.models import OrderLine, OrderStatus

pytestmark = pytest.mark.django_db


def url(world, path, sid=None):
    return f"/api/s/{sid or world.a.pk}/{path}"


def pdf_text(content: bytes) -> str:
    """Testo grezzo delle pagine: decomprime i flussi del PDF (senza librerie esterne)."""
    out = []
    for raw in re.findall(rb"stream\r?\n(.*?)\s*endstream", content, re.S):
        data = raw.strip()
        if data.endswith(b"~>"):  # ReportLab: ASCII85 sopra Flate
            data = base64.a85decode(data[:-2], ignorechars=b" \t\n\r")
        with contextlib.suppress(zlib.error):
            data = zlib.decompress(data)
        # Le stringhe PDF hanno parentesi e backslash con escape, e i caratteri oltre ASCII in ottale.
        text = data.decode("latin-1", "ignore").replace(") Tj (", "")
        text = re.sub(r"\\([0-7]{3})", lambda m: chr(int(m.group(1), 8)), text)
        out.append(re.sub(r"\\([()\\])", r"\1", text))
    return "\n".join(out)


def make_world_order(world, supplier_name="Ortofrutta Rossi", delivery=date(2027, 1, 4), status=OrderStatus.CONFERMATO):
    supplier = f.make_supplier(world.a, supplier_name, phone="055 123456")
    panna = f.make_ingredient(world.a, f"Panna {supplier_name}")
    product = f.make_product(
        world.a, supplier, panna, name="Panna fresca 35%", pack_size="5", pack_unit="l", code="PF5"
    )
    order = f.make_order(world.a, supplier, delivery, status=status, notes="Consegna dal retro")
    f.make_order_line(order, product, packs="3", notes="Ben fredda")
    f.make_order_line(order, None, packs="2", description="Guanti monouso", purchase_unit_label="scatole")
    return order


def test_order_pdf_is_a_supplier_table_without_prices(world):
    order = make_world_order(world)
    r = world.c_chef.get(url(world, f"orders/{order.pk}/pdf/"))
    assert r.status_code == 200
    assert r["Content-Type"] == "application/pdf"
    assert r["Content-Disposition"] == 'inline; filename="ordine-ortofrutta-rossi-2027-01-04.pdf"'
    body = r.content
    assert body.startswith(b"%PDF-")
    text = pdf_text(body)
    for expected in (
        "Ortofrutta Rossi",
        "055 123456",
        world.a.name,
        "luned\xec 04/01/2027",
        "Panna fresca 35%",
        "PF5",
        "3 \xd7 confezione",
        "da 5 l \xb7 totale 15 l",
        "Ben fredda",
        "Guanti monouso",
        "2 \xd7 scatole",
        "Consegna dal retro",
    ):
        assert expected in text, expected
    # Il fornitore non vede i nostri prezzi.
    assert "3,20" not in text and "€" not in text and "\x80" not in text
    assert "BOZZA" not in text


def test_draft_pdf_is_marked_as_draft(world):
    order = make_world_order(world, status=OrderStatus.BOZZA)
    r = world.c_op.get(url(world, f"orders/{order.pk}/pdf/"))
    assert r.status_code == 200
    assert "BOZZA" in pdf_text(r.content)


def test_pdf_is_deterministic_for_same_data(world, monkeypatch):
    order = make_world_order(world)
    monkeypatch.setattr("apps.procurement.pdf.timezone.localtime", lambda: __import__("datetime").datetime(2027, 1, 1))
    first = world.c_chef.get(url(world, f"orders/{order.pk}/pdf/")).content
    second = world.c_chef.get(url(world, f"orders/{order.pk}/pdf/")).content
    assert first == second


def test_many_orders_pdf_one_page_per_supplier_and_excludes_cancelled(world):
    a = make_world_order(world, "Ortofrutta Rossi", date(2027, 1, 4))
    b = make_world_order(world, "Latticini Bianchi", date(2027, 1, 5))
    cancelled = make_world_order(world, "Pescheria Verdi", date(2027, 1, 4), status=OrderStatus.ANNULLATO)
    r = world.c_chef.get(url(world, "orders/pdf/?date_from=2027-01-01&date_to=2027-01-31"))
    assert r.status_code == 200
    assert r["Content-Disposition"] == 'inline; filename="ordini-2027-01-04-2027-01-05.pdf"'
    text = pdf_text(r.content)
    assert "Ortofrutta Rossi" in text and "Latticini Bianchi" in text
    assert "Pescheria Verdi" not in text
    assert text.count("Pagina ") == 2  # una pagina per ordine
    only = world.c_chef.get(url(world, f"orders/pdf/?ids={b.pk}"))
    assert "Latticini Bianchi" in pdf_text(only.content) and "Ortofrutta Rossi" not in pdf_text(only.content)
    explicit = world.c_chef.get(url(world, f"orders/pdf/?ids={cancelled.pk}&status=annullato"))
    assert explicit.status_code == 200 and "Pescheria Verdi" in pdf_text(explicit.content)
    # Ordine dei fogli: per data di consegna, poi fornitore.
    assert text.index("Ortofrutta Rossi") < text.index("Latticini Bianchi")
    assert a.delivery_date < b.delivery_date


def test_pdf_isolation_and_bad_input(world):
    order = make_world_order(world)
    # Altra struttura: l'ordine non esiste per chi non è membro.
    assert world.c_admin_b.get(url(world, f"orders/{order.pk}/pdf/")).status_code == 404
    other = world.c_admin_b.get(url(world, f"orders/pdf/?ids={order.pk}", sid=world.b.pk))
    assert other.status_code == 404
    for bad in ("abc", "1,²", ",".join(["1"] * 51)):
        assert world.c_chef.get(url(world, f"orders/pdf/?ids={bad}")).status_code == 400
    assert world.c_chef.get(url(world, "orders/pdf/?date_from=2030-01-01")).status_code == 404
    assert world.c_chef.get(url(world, "orders/pdf/?date_from=nope")).status_code == 400


def test_pdf_escapes_markup_in_user_text(world):
    supplier = f.make_supplier(world.a, "Fornitore <b>& Figli</b>")
    order = f.make_order(world.a, supplier)
    f.make_order_line(order, None, packs="1", description="Riga <font size=40>enorme</font>")
    r = world.c_chef.get(url(world, f"orders/{order.pk}/pdf/"))
    assert r.status_code == 200
    text = pdf_text(r.content)
    assert "Fornitore <b>& Figli</b>" in text
    assert "<font size=40>enorme</font>" in text


def test_pdf_accepts_explicit_pdf_accept_header(world):
    order = make_world_order(world)
    r = world.c_chef.get(url(world, f"orders/{order.pk}/pdf/"), HTTP_ACCEPT="application/pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF-")
    many = world.c_chef.get(url(world, f"orders/pdf/?ids={order.pk}"), HTTP_ACCEPT="application/pdf")
    assert many.status_code == 200 and many.content.startswith(b"%PDF-")
    # Gli errori restano leggibili come JSON anche se il client chiede il PDF.
    missing = world.c_chef.get(url(world, "orders/pdf/?date_from=2030-01-01"), HTTP_ACCEPT="application/pdf")
    assert missing.status_code in (404, 406)


@pytest.mark.parametrize(
    ("label", "size", "unit", "expected"),
    [
        ("kg", "1", "kg", ("13 kg", "")),
        ("Kg", "1.0000", "kg", ("13 kg", "")),
        ("litro", "1", "l", ("13 l", "")),
        ("cassa", "5", "kg", ("13 × cassa", "da 5 kg")),
        ("bustina da 70 g", "70", "g", ("13 × bustina da 70 g", "")),
        ("latta 2,5kg", "2.5", "kg", ("13 × latta 2,5kg", "")),
        ("cartone 12,5 kg", "2.5", "kg", ("13 × cartone 12,5 kg", "da 2,5 kg")),
        ("vaschetta", "1", "pz", ("13 × vaschetta", "")),
        ("", "1", "kg", ("13", "da 1 kg")),
    ],
)
def test_quantita_senza_ripetizioni(label, size, unit, expected):
    line = OrderLine(packs=Decimal(13), purchase_unit_label=label, pack_size=Decimal(size), pack_unit=unit)
    assert line_quantity(line) == expected

"""Regressioni dell'audit di sicurezza: ogni test dimostra una vulnerabilità trovata (e poi corretta).

Dati fittizi. I tempi sono limitati con un allarme: se una correzione regredisce il test fallisce invece di bloccarsi.
"""

from __future__ import annotations

import contextlib
import io
import signal
import time
import zipfile
from collections.abc import Iterator
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.core.tests import factories as f
from apps.procurement.engine import expansion
from apps.procurement.engine.expansion import RecipeLineIn, SubRecipeIn, expand_recipe
from apps.recipes import docx_reader
from apps.recipes.docx_reader import DocxError, read_docx

pytestmark = pytest.mark.django_db


@contextlib.contextmanager
def time_limit(seconds: int) -> Iterator[None]:
    def handler(signum, frame):  # type: ignore[no-untyped-def]
        raise TimeoutError(f"oltre {seconds} s: complessità non limitata")

    old = signal.signal(signal.SIGALRM, handler)
    signal.alarm(seconds)
    try:
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, old)


# ---- S-01 importazione: grafo esponenziale


def _ladder_csv(n: int) -> bytes:
    rows = ["ricetta;porzioni;base;riga;quantita;unita"]
    for i in range(n):
        rows.append(f"R{i:03d};1;si;Farina 00;100;g")
        rows.extend(f"R{i:03d};;;R{j:03d};1;dose" for j in (i + 1, i + 2) if j < n)
    return "\n".join(rows).encode()


def test_import_csv_with_ladder_graph_is_not_exponential(world):
    """R_i usa R_i+1 e R_i+2: i cammini crescono come Fibonacci (con 40 ricette erano ~10^8 passi)."""
    with time_limit(20):
        started = time.monotonic()
        r = world.c_chef.post(
            f"/api/s/{world.a.pk}/recipes/import-csv/?dry_run=1",
            {"file": SimpleUploadedFile("a.csv", _ladder_csv(60))},
            format="multipart",
        )
        elapsed = time.monotonic() - started
    assert r.status_code == 200, r.data
    assert elapsed < 10
    # oltre 5 livelli di basi: gli errori restano segnalati
    assert any("livelli" in e["message"] for e in r.data["errors"])


# ---- S-02 sotto-ricette: espansione esplosiva


def test_subrecipe_expansion_is_capped(monkeypatch):
    """5 livelli, K righe per livello: K^4 righe espanse (K=12 -> 20.736; K=150 -> 5*10^8)."""
    k = 14
    library = {}
    for level in (5, 4, 3, 2):
        below = (
            [RecipeLineIn(1, Decimal("1"), "g")]
            if level == 5
            else [RecipeLineIn(None, Decimal("1"), "dose", sub_recipe_id=level + 1) for _ in range(k)]
        )
        library[level] = SubRecipeIn(recipe_id=level, name=f"B{level}", lines=below)
    top = [RecipeLineIn(None, Decimal("1"), "dose", sub_recipe_id=2) for _ in range(k)]
    with time_limit(20):
        out = expand_recipe(1, "Piatto", top, library)
    assert len(out.lines) <= expansion.MAX_EXPANDED_LINES
    assert any(n.code == "subrecipe_invalid" and "troppe righe" in n.message.lower() for n in out.notices)


# ---- S-03 .docx: amplificazione di memoria

NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def _docx(body: str) -> bytes:
    xml = f'<?xml version="1.0" encoding="UTF-8"?><w:document {NS}><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


def test_docx_element_count_is_limited(monkeypatch):
    """Pochi KB zippati di <w:p/> diventavano GB di oggetti (0,5 KB per paragrafo)."""
    monkeypatch.setattr(docx_reader, "MAX_ELEMENTS", 500)
    with pytest.raises(DocxError, match="troppo complesso|troppi elementi"):
        read_docx(_docx("<w:p/>" * 1000))
    assert read_docx(_docx("<w:p/>" * 100)).body  # sotto il limite: normale


def test_docx_deep_nesting_is_rejected_not_500():
    """Annidamento profondo: prima RecursionError (HTTP 500)."""
    deep = "<w:p>" + "<w:hyperlink>" * 3000 + "<w:r><w:t>x</w:t></w:r>" + "</w:hyperlink>" * 3000 + "</w:p>"
    with pytest.raises(DocxError):
        read_docx(_docx(deep))


def test_docx_deep_nesting_via_api_is_400(world):
    deep = "<w:p><w:r><w:drawing>" + "<a:x xmlns:a='urn:a'>" * 5000 + "</a:x>" * 5000 + "</w:drawing></w:r></w:p>"
    r = world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/import-docx/?dry_run=1",
        {"file": SimpleUploadedFile("a.docx", _docx(deep))},
        format="multipart",
    )
    assert r.status_code == 400


# ---- S-04 caratteri di controllo -> Word 500


def test_control_characters_do_not_break_ricettario_export(world):
    ing = f.make_ingredient(world.a, "Farina")
    r = world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/",
        {
            "name": "Torta\x07 di prova",
            "category": "dessert",
            "procedure": "<p>Passo\x01 uno\x08 e\x1f due</p>",
            "lines": [{"ingredient": ing.pk, "quantity": "100", "unit": "g", "note": "nota\x0b"}],
        },
        format="json",
    )
    assert r.status_code == 201, r.data
    procedure = r.data["current_version"]["procedure"]
    assert not any(ord(c) < 32 and c not in "\t\n\r" for c in procedure)
    for fmt in ("pdf", "docx"):
        out = world.c_chef.get(f"/api/s/{world.a.pk}/recipes/ricettario/?formato={fmt}")
        assert out.status_code == 200, (fmt, out.status_code)


# ---- S-05 5xx su input anomalo


def test_deeply_nested_json_is_400(world):
    for body in (b"[" * 100000, b'{"a":' * 50000 + b"1" + b"}" * 50000):
        r = world.c_chef.post(f"/api/s/{world.a.pk}/recipes/", data=body, content_type="application/json")
        assert r.status_code == 400, r.status_code


def test_nul_in_catalog_code_and_query_is_400(world):
    r = world.c_chef.post(f"/api/s/{world.a.pk}/ingredients/from-catalog/", {"code": "a\x00b"}, format="json")
    assert r.status_code == 400
    for path, param in (("orders", "status"), ("events", "entity_type"), ("recipes", "category")):
        r = world.c_chef.get(f"/api/s/{world.a.pk}/{path}/", {param: "a\x00b"})
        assert r.status_code < 500, (path, r.status_code)


# ---- S-06 /admin/login/ senza limite di frequenza


def test_admin_login_is_rate_limited(client, settings):
    """Il throttle DRF copre solo /api/: la pagina di login dell'admin Django ammetteva tentativi illimitati."""
    from django.core.cache import cache

    cache.clear()
    settings.REST_FRAMEWORK = {
        **settings.REST_FRAMEWORK,
        "DEFAULT_THROTTLE_RATES": {"auth": "5/min", "members": "30/min"},
    }
    codes = [
        client.post(f"/{settings.ADMIN_URL}login/", {"username": "x@example.test", "password": f"p{i}"}).status_code
        for i in range(9)
    ]
    assert 429 in codes and codes.index(429) <= 6, codes
    # le richieste GET (pagina del modulo) non sono limitate
    assert client.get(f"/{settings.ADMIN_URL}login/").status_code in (200, 302)


# ---- S-07 endpoint costosi senza limite di frequenza


def test_heavy_endpoints_are_throttled(world, monkeypatch):
    from rest_framework.throttling import ScopedRateThrottle

    rates = {**ScopedRateThrottle.THROTTLE_RATES, "heavy": "3/min"}
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", rates)
    base = f"/api/s/{world.a.pk}/recipes"
    codes = [world.c_chef.get(f"{base}/ricettario/?formato=pdf").status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3] == 429, codes
    cache_clear()
    codes = [
        world.c_chef.post(
            f"{base}/import-csv/?dry_run=1", {"file": SimpleUploadedFile("a.csv", b"ricetta;riga")}, format="multipart"
        ).status_code
        for _ in range(5)
    ]
    assert 429 in codes, codes
    # la normale navigazione (elenco, miniature) non è limitata
    assert all(world.c_chef.get(f"{base}/").status_code == 200 for _ in range(10))


def cache_clear() -> None:
    from django.core.cache import cache

    cache.clear()


# ---- S-08 X-Forwarded-For aggira i limiti di frequenza


def test_throttle_ignores_spoofed_forwarded_for_without_trusted_proxy(api, monkeypatch):
    """Con NUM_PROXIES non impostato DRF usava l'intestazione X-Forwarded-For come identità del client."""
    from rest_framework.throttling import ScopedRateThrottle

    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"auth": "3/min"})
    api.get("/api/auth/csrf/")
    codes = [
        api.post(
            "/api/auth/login/",
            {"email": "x@example.test", "password": "sbagliata-1234"},
            format="json",
            HTTP_X_FORWARDED_FOR=f"10.0.0.{i}",
        ).status_code
        for i in range(6)
    ]
    assert codes[3] == 429, codes


# ---- S-09 token di reset nei log di accesso


def test_password_reset_link_keeps_token_out_of_the_query_string(api):
    """Il token nella query string finiva nei log di accesso (gunicorn, Caddy): ora sta nel frammento (#)."""
    from django.core import mail

    f.make_user("fragment@example.com")
    assert api.post("/api/auth/password-reset/", {"email": "fragment@example.com"}, format="json").status_code == 204
    body = mail.outbox[-1].body
    assert "/reimposta-password#uid=" in body and "&token=" in body
    assert "reimposta-password?" not in body


# ---- S-10 logout su dispositivo condiviso


def test_logout_asks_browser_to_clear_cached_data(world):
    """Le foto sono servite con Cache-Control privato (24 h): dopo l'uscita il browser deve svuotare la cache."""
    world.c_admin.force_authenticate(user=world.admin_a)
    r = world.c_admin.post("/api/auth/logout/")
    assert r.status_code == 204
    assert r["Clear-Site-Data"] == '"cache"'


# ---- O-01 esportazione del ricettario: foto ridotta generata una volta e conservata accanto alla foto


def _photo_recipe(world, name="Torta con foto"):
    from PIL import Image

    from apps.recipes import photos

    recipe = f.make_recipe(world.a, name, [(f.make_ingredient(world.a, f"Farina {name}"), "100", "g")])
    buf = io.BytesIO()
    Image.new("RGB", (2400, 1800), (200, 90, 40)).save(buf, "JPEG")
    photos.set_photo(recipe, buf.getvalue())
    return recipe


def _media_names(settings) -> list[str]:
    from pathlib import Path

    return sorted(p.name for p in Path(settings.MEDIA_ROOT).rglob("*") if p.is_file())


def test_ricettario_export_photo_is_reduced_once_and_cached(world, settings, monkeypatch):
    from PIL import Image

    from apps.recipes import photos, ricettario

    recipe = _photo_recipe(world)
    first = ricettario.collect(world.a)[0].photo
    assert first is not None
    assert max(Image.open(io.BytesIO(first)).size) <= 800  # ridotta per la stampa
    assert any(n.endswith("-print.jpg") for n in _media_names(settings))  # conservata su disco

    def boom(*args, **kwargs):
        raise AssertionError("la foto ridotta andava riletta dalla copia su disco, non rielaborata")

    monkeypatch.setattr(photos, "process_photo", boom)
    assert ricettario.collect(world.a)[0].photo == first
    assert recipe.photo  # la foto originale non è toccata


def test_ricettario_export_photo_cache_follows_photo_lifecycle(world, settings):
    from apps.recipes import photos, ricettario

    recipe = _photo_recipe(world)
    ricettario.collect(world.a)
    before = [n for n in _media_names(settings) if n.endswith("-print.jpg")]
    assert len(before) == 1
    # nuova foto: la copia vecchia sparisce, la nuova si crea al primo export
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (1000, 700), (10, 90, 200)).save(buf, "JPEG")
    photos.set_photo(recipe, buf.getvalue())
    ricettario.collect(world.a)
    after = [n for n in _media_names(settings) if n.endswith("-print.jpg")]
    assert len(after) == 1 and after != before
    # rimozione della foto e della ricetta: nessun file residuo
    photos.clear_photo(recipe)
    assert _media_names(settings) == []
    recipe2 = _photo_recipe(world, "Altra")
    ricettario.collect(world.a)
    assert any(n.endswith("-print.jpg") for n in _media_names(settings))
    recipe2.delete()
    assert _media_names(settings) == []


def test_ricettario_export_photo_cache_is_regenerated_when_photo_changes_after_it(world, monkeypatch):
    from datetime import timedelta

    from django.utils import timezone

    from apps.recipes import photos, ricettario
    from apps.recipes.models import Recipe

    recipe = _photo_recipe(world)
    ricettario.collect(world.a)
    Recipe.objects.filter(pk=recipe.pk).update(photo_updated_at=timezone.now() + timedelta(hours=1))
    calls: list[int] = []
    real = photos.process_photo
    monkeypatch.setattr(photos, "process_photo", lambda *a, **k: calls.append(1) or real(*a, **k))
    ricettario.collect(world.a)
    assert calls, "copia più vecchia della foto: va rigenerata"


def test_photo_upload_creates_export_copy_so_export_never_resizes(world, settings, monkeypatch):
    """S-18: la copia ridotta nasce al caricamento: la prima esportazione non ridimensiona nulla."""
    from apps.recipes import photos, ricettario

    _photo_recipe(world)
    assert any(n.endswith("-print.jpg") for n in _media_names(settings))

    def boom(*args, **kwargs):
        raise AssertionError("la prima esportazione non deve ridimensionare")

    monkeypatch.setattr(photos, "process_photo", boom)
    assert ricettario.collect(world.a)[0].photo is not None


def test_copy_photo_carries_the_export_copy(world, settings):
    from apps.recipes import photos

    src = _photo_recipe(world, "Origine")
    dst = f.make_recipe(world.a, "Destinazione", [(f.make_ingredient(world.a, "Sale d"), "1", "g")])
    photos.copy_photo(src, dst)
    dst.refresh_from_db()
    assert photos.export_name(str(dst.photo.name)).rsplit("/", 1)[-1] in _media_names(settings)


def test_export_resizes_at_most_budget_photos_per_request(world, settings, monkeypatch):
    """S-18: foto senza copia ridotta (anteriori): oltre il tetto la foto è omessa, non ridimensionata."""
    from pathlib import Path

    from apps.recipes import photos, ricettario

    for i in range(5):
        _photo_recipe(world, f"Ricetta {i}")
    for p in Path(settings.MEDIA_ROOT).rglob("*-print.jpg"):
        p.unlink()
    monkeypatch.setattr(ricettario, "MAX_PHOTO_RESIZES", 2)
    calls: list[int] = []
    real = photos.process_photo
    monkeypatch.setattr(photos, "process_photo", lambda *a, **k: calls.append(1) or real(*a, **k))
    docs = ricettario.collect(world.a)
    assert len(calls) == 2
    assert sum(1 for d in docs if d.photo) == 2  # le altre 3 sono omesse (l'originale da 1600 px non si incorpora)
    assert len([n for n in _media_names(settings) if n.endswith("-print.jpg")]) == 2
    # chi legge il documento sa che mancano: avviso al posto della foto, in PDF e in Word
    assert [d.photo_omitted for d in docs].count(True) == 3
    assert not any(d.photo_omitted for d in docs if d.photo)
    import io
    import zipfile

    from reportlab.platypus import Paragraph

    def pdf_notes(rec: ricettario.DocRecipe) -> int:
        flow = ricettario._recipe_flowables(rec, {}, 400)
        return sum(1 for f in flow if isinstance(f, Paragraph) and "Foto non inclusa" in f.getPlainText())

    assert sum(pdf_notes(d) for d in docs) == 3
    assert ricettario.build_pdf("Prova", docs).startswith(b"%PDF")
    with zipfile.ZipFile(io.BytesIO(ricettario.build_docx("Prova", docs))) as z:
        assert z.read("word/document.xml").decode().count("Foto non inclusa") == 3
    # la seconda esportazione usa le copie appena create e ne crea altre: le foto arrivano
    assert sum(1 for d in ricettario.collect(world.a) if d.photo) == 4


def test_make_photo_copies_command_creates_missing_copies(world, settings):
    from io import StringIO
    from pathlib import Path

    from django.core.management import call_command

    _photo_recipe(world)
    for p in Path(settings.MEDIA_ROOT).rglob("*-print.jpg"):
        p.unlink()
    for p in Path(settings.MEDIA_ROOT).rglob("*-thumb.jpg"):
        p.unlink()
    out = StringIO()
    call_command("make_photo_copies", stdout=out)
    assert "copie create: 2" in out.getvalue()
    names = _media_names(settings)
    assert any(n.endswith("-print.jpg") for n in names) and any(n.endswith("-thumb.jpg") for n in names)
    out = StringIO()
    call_command("make_photo_copies", stdout=out)
    assert "copie create: 0" in out.getvalue()


def test_pdf_photo_pixels_are_released_after_drawing():
    """ReportLab tiene i pixel decodificati (~1,4 MB a foto) fino alla fine: con 1000 ricette erano 2 GB di RSS."""
    from PIL import Image
    from reportlab.pdfgen import canvas

    from apps.recipes import ricettario

    buf = io.BytesIO()
    Image.new("RGB", (800, 600), (30, 120, 60)).save(buf, "JPEG")
    img = ricettario._fit_image(buf.getvalue(), 300, 200)
    pdf = io.BytesIO()
    c = canvas.Canvas(pdf)
    img.wrap(300, 200)
    img.drawOn(c, 10, 10)
    c.save()
    reader = img.__dict__["_img"]
    assert reader._data is None
    with pytest.raises(ValueError):  # immagine PIL chiusa: i pixel non restano in memoria
        reader._image.load()
    assert b"/DCTDecode" in pdf.getvalue()  # nel PDF è finito il JPEG, non i pixel


# ---- O-03 la registrazione non rivela se un'email esiste (modalità con conferma via email)


@pytest.fixture
def email_registration(settings):
    settings.BRIGATA_REGISTRATION_EMAIL_CONFIRMATION = True
    settings.BRIGATA_PUBLIC_URL = "https://brigata.example.org"


def _register_request(api, email, **extra):
    return api.post("/api/auth/register/", {"email": email, "full_name": "Anna Prova", **extra}, format="json")


def _token_from(message) -> str:
    import re

    m = re.search(r"/completa-registrazione#token=([^\s&]+)", message.body)
    assert m, message.body
    return m.group(1)


def test_registration_response_is_identical_for_new_and_existing_email(api, email_registration):
    from django.contrib.auth.models import User
    from django.core import mail

    f.make_user("esistente@example.com")
    users_before = User.objects.count()
    new = _register_request(api, "nuovo@example.com", password=f.PASSWORD)
    old = _register_request(api, "  Esistente@Example.com ")
    assert (new.status_code, new.data) == (old.status_code, old.data) == (202, new.data)
    assert User.objects.count() == users_before  # nessun account finché non si conferma l'email
    assert api.get("/api/auth/me/").status_code in (401, 403)  # nessuna sessione in nessuno dei due casi
    assert [m.to for m in mail.outbox] == [["nuovo@example.com"], ["esistente@example.com"]]
    assert "/completa-registrazione#token=" in mail.outbox[0].body
    assert "/completa-registrazione" not in mail.outbox[1].body  # l'account c'è già: nessun link di registrazione
    assert "password" in mail.outbox[1].body.lower()


def test_registration_confirm_creates_account_with_chosen_password_once(api, email_registration):
    from django.contrib.auth.models import User
    from django.core import mail

    _register_request(api, "Nuovo.Utente@example.com")
    token = _token_from(mail.outbox[-1])
    weak = api.post("/api/auth/register/confirm/", {"token": token, "password": "12345678"}, format="json")
    assert weak.status_code == 400 and "password" in weak.data
    ok = api.post("/api/auth/register/confirm/", {"token": token, "password": f.PASSWORD}, format="json")
    assert ok.status_code == 201, ok.data
    assert ok.data["user"]["email"] == "nuovo.utente@example.com" and ok.data["user"]["full_name"] == "Anna Prova"
    assert api.get("/api/auth/me/").status_code == 200  # sessione aperta
    assert User.objects.get(username="nuovo.utente@example.com").check_password(f.PASSWORD)
    again = api.post("/api/auth/register/confirm/", {"token": token, "password": f.PASSWORD}, format="json")
    assert again.status_code == 400  # il link vale una volta sola (l'account ora esiste)


@pytest.mark.parametrize("mutate", ["tampered", "expired", "garbage"])
def test_registration_confirm_rejects_bad_tokens(api, email_registration, mutate, monkeypatch):
    import time

    from django.core import mail
    from django.core import signing as dj_signing

    _register_request(api, "scaduto@example.com")
    token = _token_from(mail.outbox[-1])
    if mutate == "tampered":
        token = token[:-3] + ("AAA" if not token.endswith("AAA") else "BBB")
    elif mutate == "garbage":
        token = "x" * 40
    else:
        real = time.time()
        monkeypatch.setattr(dj_signing.time, "time", lambda: real + 3 * 24 * 3600)
    r = api.post("/api/auth/register/confirm/", {"token": token, "password": f.PASSWORD}, format="json")
    assert r.status_code == 400
    assert api.get("/api/auth/me/").status_code in (401, 403)


def test_registration_without_email_confirmation_is_unchanged_and_config_says_so(api, settings):
    settings.BRIGATA_REGISTRATION_EMAIL_CONFIRMATION = False
    assert api.get("/api/auth/config/").data == {"registration_email_confirmation": False}
    r = api.post("/api/auth/register/", {"email": "diretto@example.com", "password": f.PASSWORD}, format="json")
    assert r.status_code == 201
    settings.BRIGATA_REGISTRATION_EMAIL_CONFIRMATION = True
    assert api.get("/api/auth/config/").data == {"registration_email_confirmation": True}


# ---- O-10 Word grandi: il file non si carica in memoria e le immagini si leggono solo se servono


def _docx_with_three_pictures() -> bytes:
    from docx import Document

    from apps.recipes.tests.docx_fixtures import add_picture

    d = Document()
    d.add_paragraph("TORTA DI PROVA")
    d.add_paragraph("Dose per 8 persone")
    for line in ["Gr 250 di farina", "Gr 150 di zucchero", "N° 3 uova intere"]:
        d.add_paragraph(line)
    d.add_paragraph("Mescolare e cuocere a 180 gradi.")
    for _ in range(3):
        add_picture(d)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def test_docx_import_reads_only_the_images_it_uses_and_accepts_a_file(monkeypatch, tmp_path):
    from apps.recipes import docx_import

    media_reads: list[str] = []
    real = docx_reader._read_part

    def spy(zf, name, limit):  # type: ignore[no-untyped-def]
        if name.startswith("word/media/"):
            media_reads.append(name)
        return real(zf, name, limit)

    monkeypatch.setattr(docx_reader, "_read_part", spy)
    data = _docx_with_three_pictures()
    path = tmp_path / "grande.docx"
    path.write_bytes(data)
    with path.open("rb") as fh:  # file su disco, come l'upload temporaneo di Django: nessun .read() completo
        parsed = docx_import.parse_docx(fh, {})
    assert parsed.recipes and parsed.recipes[0].photo
    assert len(media_reads) == 1, media_reads  # prima: tutte e 3 le immagini venivano lette e tenute in memoria
    assert docx_import.parse_docx(data, {}).recipes[0].photo == parsed.recipes[0].photo  # i byte restano supportati


def test_docx_total_image_budget_is_bounded():
    assert docx_reader.MAX_IMAGES_TOTAL <= 128 * 1024 * 1024  # era 300 MB tenuti in memoria insieme


# ---- O-06 pagina di stampa dell'ordine: nessuno script inline (la CSP di Caddy ha script-src 'self')


def test_order_print_page_has_no_inline_script_handlers(world):
    import re

    from django.contrib.staticfiles import finders

    order = f.make_order(world.a, f.make_supplier(world.a, "Latteria Esempio"))
    html = world.c_op.get(f"/api/s/{world.a.pk}/orders/{order.pk}/print/").content.decode()
    assert not re.search(r"\son\w+\s*=", html), "attributo di evento inline: bloccato da script-src 'self'"
    assert not re.search(r"<script(?![^>]*\ssrc=)", html), "script inline"
    assert 'src="/static/procurement/print.js"' in html
    assert finders.find("procurement/print.js")  # il file esiste e finisce in collectstatic


# ---- S-19 aggiunta di membri per email: enumerazione degli account


def test_adding_members_by_email_has_a_strict_throttle_and_logs_misses(world, monkeypatch, caplog):
    """L'aggiunta rivela se un'email ha un account: limite «members_add» e registro senza l'email."""
    import logging

    from rest_framework.throttling import ScopedRateThrottle

    monkeypatch.setattr(
        ScopedRateThrottle, "THROTTLE_RATES", {**ScopedRateThrottle.THROTTLE_RATES, "members_add": "3/hour"}
    )
    cache_clear()
    base = f"/api/s/{world.a.pk}/members/"
    with caplog.at_level(logging.WARNING, logger="apps.core.serializers"):
        codes = [
            world.c_admin.post(
                base, {"email": f"nessuno{i}@example.test", "role": "operatore"}, format="json"
            ).status_code
            for i in range(5)
        ]
    assert codes == [400, 400, 400, 429, 429], codes
    assert "email senza account" in caplog.text and "nessuno0@example.test" not in caplog.text
    assert world.c_admin.get(base).status_code == 200  # le letture usano un altro limite
    cache_clear()


def test_registration_has_its_own_per_ip_throttle(monkeypatch):
    """S-20: senza SMTP la registrazione rivela se l'email esiste: limite per indirizzo IP più stretto di «auth»."""
    from rest_framework.test import APIClient
    from rest_framework.throttling import ScopedRateThrottle

    monkeypatch.setattr(
        ScopedRateThrottle, "THROTTLE_RATES", {**ScopedRateThrottle.THROTTLE_RATES, "register": "3/hour"}
    )
    cache_clear()
    codes = [
        APIClient()
        .post(
            "/api/auth/register/", {"email": f"n{i}@example.test", "password": "Una-password-lunga-1!"}, format="json"
        )
        .status_code
        for i in range(5)
    ]
    assert codes == [201, 201, 201, 429, 429], codes
    cache_clear()

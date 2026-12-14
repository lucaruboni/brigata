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

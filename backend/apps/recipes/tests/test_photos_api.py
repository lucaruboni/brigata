"""Foto delle ricette: caricamento, miniatura, rimozione, permessi e isolamento. Immagini generate nei test."""

import io
from pathlib import Path

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from apps.core.tests import factories as f
from apps.recipes.models import Recipe

pytestmark = pytest.mark.django_db


def make_image(fmt="JPEG", size=(2400, 1200), mode="RGB", exif=False):
    colors = {"RGB": (200, 80, 40), "RGBA": (200, 80, 40, 128), "P": 3, "I": 7}
    img = Image.new(mode, size, colors[mode])
    buf = io.BytesIO()
    kwargs = {}
    if exif and fmt == "JPEG":
        info = Image.Exif()
        info[0x010F] = "FotocameraFittizia"  # Make
        info[0x8825] = {1: "N", 2: (45.0, 0.0, 0.0)}  # GPS
        kwargs["exif"] = info
    img.save(buf, format=fmt, **kwargs)
    return buf.getvalue()


def upload(client, recipe_id, sid, data, name="foto.jpg", ctype="image/jpeg"):
    return client.put(
        f"/api/s/{sid}/recipes/{recipe_id}/photo/",
        {"file": SimpleUploadedFile(name, data, content_type=ctype)},
        format="multipart",
    )


@pytest.fixture
def recipe(world):
    return f.make_recipe(world.a, "Torta di prova", [(f.make_ingredient(world.a, "Farina"), "100", "g")])


def media_files(settings):
    root = Path(settings.MEDIA_ROOT)
    return sorted(p.name for p in root.rglob("*") if p.is_file())


def test_upload_resizes_strips_exif_and_serves_full_and_thumb(world, recipe, settings):
    r = upload(world.c_chef, recipe.pk, world.a.pk, make_image(exif=True))
    assert r.status_code == 200, r.data
    assert r.data["photo_url"].startswith(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/?v=")
    full = world.c_op.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/")  # sola lettura: anche operatore
    assert full.status_code == 200 and full["Content-Type"] == "image/jpeg"
    img = Image.open(io.BytesIO(full.content))
    assert img.format == "JPEG" and max(img.size) == 1600 and img.size == (1600, 800)
    assert not img.getexif() and "exif" not in img.info  # metadati rimossi
    thumb = world.c_op.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/?size=thumb")
    assert thumb.status_code == 200
    timg = Image.open(io.BytesIO(thumb.content))
    assert max(timg.size) == 320 and len(thumb.content) < len(full.content)
    assert len(media_files(settings)) == 3  # grande + miniatura + copia ridotta


@pytest.mark.parametrize(
    ("fmt", "mode", "ctype"),
    [("PNG", "RGBA", "image/png"), ("WEBP", "RGB", "image/webp"), ("PNG", "RGB", "image/png")],
)
def test_other_formats_are_converted_to_jpeg(world, recipe, fmt, mode, ctype):
    r = upload(world.c_chef, recipe.pk, world.a.pk, make_image(fmt, (500, 400), mode), "x." + fmt.lower(), ctype)
    assert r.status_code == 200, r.data
    img = Image.open(io.BytesIO(world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/").content))
    assert img.format == "JPEG" and img.size == (500, 400)  # niente ingrandimento


def test_small_image_is_not_upscaled_and_thumb_is_not_larger(world, recipe):
    upload(world.c_chef, recipe.pk, world.a.pk, make_image(size=(200, 100)))
    thumb = world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/?size=thumb")
    assert Image.open(io.BytesIO(thumb.content)).size == (200, 100)


def test_replace_and_delete_remove_both_files(world, recipe, settings):
    upload(world.c_chef, recipe.pk, world.a.pk, make_image())
    first = media_files(settings)
    assert len(first) == 3
    upload(world.c_chef, recipe.pk, world.a.pk, make_image(size=(900, 900)))
    second = media_files(settings)
    assert len(second) == 3 and not set(first) & set(second)  # i vecchi file sono spariti
    r = world.c_chef.delete(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/")
    assert r.status_code == 204
    assert media_files(settings) == []
    assert world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/").status_code == 404
    assert world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/").data["photo_url"] is None


def test_deleting_the_recipe_removes_the_files(world, settings):
    r = world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/",
        {"name": "Da cancellare", "reference_portions": "1", "lines": []},
        format="json",
    )
    upload(world.c_chef, r.data["id"], world.a.pk, make_image())
    assert len(media_files(settings)) == 3
    assert world.c_chef.delete(f"/api/s/{world.a.pk}/recipes/{r.data['id']}/").status_code == 204
    assert media_files(settings) == []


def test_thumb_is_created_on_demand_when_missing(world, recipe, settings):
    upload(world.c_chef, recipe.pk, world.a.pk, make_image())
    thumb_file = next(p for p in Path(settings.MEDIA_ROOT).rglob("*-thumb.jpg"))
    thumb_file.unlink()
    r = world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/?size=thumb")
    assert r.status_code == 200 and max(Image.open(io.BytesIO(r.content)).size) == 320
    assert thumb_file.exists()  # ricreata e conservata


def test_rejects_invalid_input(world, recipe, settings):
    url = f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/"
    assert world.c_chef.put(url, {}, format="multipart").status_code == 400  # nessun file
    bad = upload(world.c_chef, recipe.pk, world.a.pk, b"non e' una immagine", "x.jpg")
    assert bad.status_code == 400 and "file" in bad.data
    gif = upload(world.c_chef, recipe.pk, world.a.pk, make_image("GIF", (50, 50), "P"), "x.gif", "image/gif")
    assert gif.status_code == 400
    tiff = upload(world.c_chef, recipe.pk, world.a.pk, make_image("TIFF", (5, 5), "I"), "x.tif", "image/tiff")
    assert tiff.status_code == 400  # il decodificatore TIFF non viene usato (formati ammessi soltanto)
    big = upload(world.c_chef, recipe.pk, world.a.pk, b"\xff\xd8" + b"0" * (10 * 1024 * 1024 + 1))
    assert big.status_code == 400 and "10 MB" in str(big.data)
    assert world.c_chef.get(url + "?size=huge").status_code == 400
    assert media_files(settings) == []


def test_pixel_bomb_is_rejected(world, recipe, settings):
    settings.BRIGATA_MAX_IMAGE_PIXELS = 10_000
    r = upload(world.c_chef, recipe.pk, world.a.pk, make_image("PNG", (300, 300)), "b.png", "image/png")
    assert r.status_code == 400
    assert media_files(settings) == []


def test_permissions_and_isolation(world, recipe):
    sid, rid = world.a.pk, recipe.pk
    assert upload(world.c_op, rid, sid, make_image()).status_code == 403
    assert upload(world.c_chef, rid, sid, make_image()).status_code == 200
    assert world.c_op.delete(f"/api/s/{sid}/recipes/{rid}/photo/").status_code == 403
    # un utente di un'altra struttura non vede nemmeno che esiste
    url = f"/api/s/{sid}/recipes/{rid}/photo/"
    assert world.c_admin_b.get(url).status_code == 404
    assert world.c_admin_b.get(url + "?size=thumb").status_code == 404
    assert upload(world.c_admin_b, rid, sid, make_image()).status_code == 404
    assert world.c_admin_b.delete(url).status_code == 404
    # nemmeno usando la propria struttura con l'id di una ricetta altrui
    assert world.c_admin_b.get(f"/api/s/{world.b.pk}/recipes/{rid}/photo/").status_code == 404
    assert world.c_chef.get(f"/api/s/{sid}/recipes/{rid}/photo/").status_code == 200


def test_media_files_are_not_publicly_served(world, recipe, client):
    upload(world.c_chef, recipe.pk, world.a.pk, make_image())
    stored = Recipe.objects.get(pk=recipe.pk).photo.name
    r = client.get("/media/" + stored)  # l'app risponde con la pagina dell'interfaccia, mai con il file
    assert not r["Content-Type"].startswith("image/")
    assert client.get(f"/api/s/{world.a.pk}/recipes/{recipe.pk}/photo/").status_code in (401, 403)

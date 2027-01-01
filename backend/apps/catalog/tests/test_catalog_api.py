import io

import pytest

from apps.catalog.models import CatalogEntry, Ingredient, Product, Supplier
from apps.core.tests import factories as f
from apps.core.text import normalize

pytestmark = pytest.mark.django_db


def url(world, path):
    return f"/api/s/{world.a.pk}/{path}"


# --- categorie e fornitori ---------------------------------------------------


def test_supplier_crud_and_contract_shape(world):
    cat = world.a.supplier_categories.first()
    r = world.c_chef.post(
        url(world, "suppliers/"),
        {
            "name": "Ortofrutta Esempio",
            "categories": [cat.pk],
            "delivery_weekdays": [4, 0, 0],
            "order_lead_days": 2,
            "order_cutoff_time": "11:30",
            "min_order_amount": "50.00",
        },
        format="json",
    )
    assert r.status_code == 201
    assert r.data["delivery_weekdays"] == [0, 4]
    assert r.data["order_cutoff_time"] == "11:30"
    assert r.data["min_order_amount"] == "50.00"
    assert r.data["categories"] == [cat.pk]
    assert r.data["row_version"] == 1
    sid = r.data["id"]
    upd = world.c_chef.patch(url(world, f"suppliers/{sid}/"), {"phone": "123", "row_version": 1}, format="json")
    assert upd.status_code == 200 and upd.data["row_version"] == 2
    stale = world.c_chef.patch(url(world, f"suppliers/{sid}/"), {"phone": "999", "row_version": 1}, format="json")
    assert stale.status_code == 409
    assert world.c_chef.get(url(world, f"suppliers/{sid}/")).data["phone"] == "123"
    assert world.c_chef.delete(url(world, f"suppliers/{sid}/")).status_code == 204


def test_supplier_validation(world):
    bad_day = world.c_chef.post(url(world, "suppliers/"), {"name": "X", "delivery_weekdays": [7]}, format="json")
    assert bad_day.status_code == 400
    bad_time = world.c_chef.post(url(world, "suppliers/"), {"name": "X", "order_cutoff_time": "25:00"}, format="json")
    assert bad_time.status_code == 400
    no_name = world.c_chef.post(url(world, "suppliers/"), {"name": " "}, format="json")
    assert no_name.status_code == 400


def test_supplier_with_products_or_orders_cannot_be_deleted(world):
    supplier = f.make_supplier(world.a)
    ing = f.make_ingredient(world.a)
    f.make_product(world.a, supplier, ing)
    r = world.c_admin.delete(url(world, f"suppliers/{supplier.pk}/"))
    assert r.status_code == 400
    assert "disattiv" in r.data["detail"].lower()
    assert Supplier.objects.filter(pk=supplier.pk).exists()

    other = f.make_supplier(world.a, "Con ordine")
    f.make_order(world.a, other)
    assert world.c_admin.delete(url(world, f"suppliers/{other.pk}/")).status_code == 400
    # Si può disattivare.
    assert (
        world.c_admin.patch(url(world, f"suppliers/{other.pk}/"), {"active": False}, format="json").status_code == 200
    )


def test_operator_cannot_create_suppliers_but_can_read(world):
    assert world.c_op.get(url(world, "suppliers/")).status_code == 200
    assert world.c_op.post(url(world, "suppliers/"), {"name": "Nuovo"}, format="json").status_code == 403
    assert world.c_op.post(url(world, "supplier-categories/"), {"name": "Nuova"}, format="json").status_code == 403
    assert world.c_op.post(url(world, "ingredients/"), {"name": "Nuovo"}, format="json").status_code == 403


def test_category_unique_name(world):
    assert world.c_chef.post(url(world, "supplier-categories/"), {"name": "carne"}, format="json").status_code == 400
    ok = world.c_chef.post(url(world, "supplier-categories/"), {"name": "Gelati", "sort": 20}, format="json")
    assert ok.status_code == 201


# --- ingredienti ---------------------------------------------------------------


def test_ingredient_create_reports_possible_duplicates(world):
    f.make_ingredient(world.a, "Pomodoro")
    r = world.c_chef.post(url(world, "ingredients/"), {"name": "Pomodori"}, format="json")
    assert r.status_code == 201
    assert [d["name"] for d in r.data["possible_duplicates"]] == ["Pomodoro"]
    assert r.data["possible_duplicates"][0]["reason"]
    unrelated = world.c_chef.post(url(world, "ingredients/"), {"name": "Zucchero"}, format="json")
    assert unrelated.data["possible_duplicates"] == []


def test_ingredient_identical_normalized_name_rejected(world):
    f.make_ingredient(world.a, "Crème fraîche")
    r = world.c_chef.post(url(world, "ingredients/"), {"name": "  CREME   fraiche "}, format="json")
    assert r.status_code == 400
    assert "name" in r.data


def test_duplicates_endpoint(world):
    f.make_ingredient(world.a, "Pomodori ciliegino")
    f.make_ingredient(world.a, "Olio extravergine", synonyms=["olio evo"])
    r = world.c_op.get(url(world, "ingredients/duplicates/?name=Pomodoro ciliegino"))
    assert r.status_code == 200
    assert [d["name"] for d in r.data] == ["Pomodori ciliegino"]
    syn = world.c_op.get(url(world, "ingredients/duplicates/?name=Olio EVO"))
    assert [d["name"] for d in syn.data] == ["Olio extravergine"]
    assert world.c_op.get(url(world, "ingredients/duplicates/?name=")).data == []


def test_ingredient_search_ignores_case_accents_and_uses_synonyms(world):
    f.make_ingredient(world.a, "Crème fraîche")
    f.make_ingredient(world.a, "Panna da cucina", synonyms=["Crema di latte", "Panna fresca"])
    f.make_ingredient(world.a, "Farina 00")
    names = lambda q: [i["name"] for i in world.c_op.get(url(world, f"ingredients/?q={q}")).data]  # noqa: E731
    assert names("CREME") == ["Crème fraîche"]
    assert names("fraiche") == ["Crème fraîche"]
    assert names("crema di") == ["Panna da cucina"]  # sinonimo
    assert names("panna") == ["Panna da cucina"]
    assert names("PANNA FRESCA") == ["Panna da cucina"]
    assert names("zzz") == []
    assert len(names("")) == 3


def test_ingredient_search_ranks_prefix_first(world):
    f.make_ingredient(world.a, "Succo di limone")
    f.make_ingredient(world.a, "Limone")
    f.make_ingredient(world.a, "Limoni verdi")
    r = world.c_op.get(url(world, "ingredients/?q=limon")).data
    assert [i["name"] for i in r][:2] == ["Limone", "Limoni verdi"]


def test_preferred_product_must_belong_to_ingredient(world):
    supplier = f.make_supplier(world.a)
    panna = f.make_ingredient(world.a, "Panna")
    burro = f.make_ingredient(world.a, "Burro")
    p_panna = f.make_product(world.a, supplier, panna, "Panna 1 l")
    p_burro = f.make_product(world.a, supplier, burro, "Burro 250 g", pack_unit="g", pack_size="250")
    bad = world.c_chef.patch(url(world, f"ingredients/{panna.pk}/"), {"preferred_product": p_burro.pk}, format="json")
    assert bad.status_code == 400
    ok = world.c_chef.patch(url(world, f"ingredients/{panna.pk}/"), {"preferred_product": p_panna.pk}, format="json")
    assert ok.status_code == 200 and ok.data["preferred_product"] == p_panna.pk
    created = world.c_chef.post(
        url(world, "ingredients/"), {"name": "Nuovo", "preferred_product": p_panna.pk}, format="json"
    )
    assert created.status_code == 400


def test_ingredient_detail_contains_products_and_has_supplier(world):
    supplier = f.make_supplier(world.a)
    panna = f.make_ingredient(world.a, "Panna")
    f.make_ingredient(world.a, "Sale")
    f.make_product(world.a, supplier, panna)
    data = {i["name"]: i for i in world.c_op.get(url(world, "ingredients/")).data}
    assert data["Panna"]["has_supplier"] is True
    assert data["Panna"]["products"][0]["supplier_name"] == "Fornitore Uno"
    assert data["Sale"]["has_supplier"] is False and data["Sale"]["products"] == []


def test_ingredient_in_use_cannot_be_deleted(world):
    supplier = f.make_supplier(world.a)
    panna = f.make_ingredient(world.a, "Panna")
    f.make_product(world.a, supplier, panna)
    r = world.c_admin.delete(url(world, f"ingredients/{panna.pk}/"))
    assert r.status_code == 400
    assert Ingredient.objects.filter(pk=panna.pk).exists()
    free = f.make_ingredient(world.a, "Libero")
    assert world.c_admin.delete(url(world, f"ingredients/{free.pk}/")).status_code == 204


def test_ingredient_from_catalog(world):
    CatalogEntry.objects.create(
        code="ING-001",
        name="Panna da cucina",
        normalized_name="panna da cucina",
        category="Latticini e uova",
        synonyms=["panna fresca"],
        normalized_terms="panna da cucina|panna fresca",
        default_unit="ml",
    )
    r = world.c_chef.post(url(world, "ingredients/from-catalog/"), {"code": "ING-001"}, format="json")
    assert r.status_code == 201
    assert r.data["name"] == "Panna da cucina"
    assert r.data["synonyms"] == ["panna fresca"]
    assert r.data["catalog_code"] == "ING-001"
    assert r.data["category"] == world.a.supplier_categories.get(name="Latticini e uova").pk
    again = world.c_chef.post(url(world, "ingredients/from-catalog/"), {"code": "ING-001"}, format="json")
    assert again.status_code == 400
    missing = world.c_chef.post(url(world, "ingredients/from-catalog/"), {"code": "NOPE"}, format="json")
    assert missing.status_code == 400
    # Il catalogo non viene modificato dall'uso.
    assert CatalogEntry.objects.count() == 1


# --- prodotti ------------------------------------------------------------------


PRODUCT = {"pack_size": "1", "pack_unit": "l", "price": "3.20", "price_basis": "unita"}


def test_first_active_product_becomes_preferred(world):
    supplier = f.make_supplier(world.a)
    panna = f.make_ingredient(world.a, "Panna")
    first = world.c_chef.post(
        url(world, "products/"),
        {"supplier": supplier.pk, "ingredient": panna.pk, "name": "Panna A", **PRODUCT},
        format="json",
    )
    assert first.status_code == 201
    panna.refresh_from_db()
    assert panna.preferred_product_id == first.data["id"]
    second = world.c_chef.post(
        url(world, "products/"),
        {"supplier": supplier.pk, "ingredient": panna.pk, "name": "Panna B", **PRODUCT},
        format="json",
    )
    panna.refresh_from_db()
    assert panna.preferred_product_id == first.data["id"]  # il preferito non cambia
    assert second.data["display_name"] == "Panna B (1 l)"
    assert second.data["supplier_name"] == "Fornitore Uno"
    assert second.data["ingredient_name"] == "Panna"


def test_inactive_first_product_does_not_become_preferred(world):
    supplier = f.make_supplier(world.a)
    panna = f.make_ingredient(world.a, "Panna")
    world.c_chef.post(
        url(world, "products/"),
        {"supplier": supplier.pk, "ingredient": panna.pk, "name": "Vecchia", "active": False, **PRODUCT},
        format="json",
    )
    panna.refresh_from_db()
    assert panna.preferred_product_id is None


def test_product_filters_and_validation(world):
    s1, s2 = f.make_supplier(world.a, "S1"), f.make_supplier(world.a, "S2")
    i1, i2 = f.make_ingredient(world.a, "Panna"), f.make_ingredient(world.a, "Burro")
    f.make_product(world.a, s1, i1, "Panna Alpina", code="PA1")
    f.make_product(world.a, s2, i2, "Burro Delizia", code="BU9")
    ids = lambda qs: [p["name"] for p in world.c_op.get(url(world, f"products/?{qs}")).data]  # noqa: E731
    assert ids(f"supplier={s1.pk}") == ["Panna Alpina"]
    assert ids(f"ingredient={i2.pk}") == ["Burro Delizia"]
    assert ids("q=ALPINA") == ["Panna Alpina"]
    assert ids("q=bu9") == ["Burro Delizia"]
    assert ids("q=panna") == ["Panna Alpina"]
    neg = world.c_chef.post(
        url(world, "products/"), {"supplier": s1.pk, "name": "X", **{**PRODUCT, "price": "-1"}}, format="json"
    )
    assert neg.status_code == 400
    usable = world.c_chef.post(
        url(world, "products/"), {"supplier": s1.pk, "name": "X", **PRODUCT, "usable_pack_size": "2"}, format="json"
    )
    assert usable.status_code == 400
    # Un prodotto senza ingrediente (materiale di consumo) è ammesso.
    free = world.c_chef.post(
        url(world, "products/"), {"supplier": s1.pk, "name": "Pellicola", **PRODUCT}, format="json"
    )
    assert free.status_code == 201 and free.data["ingredient"] is None


def test_product_used_in_order_cannot_be_deleted(world):
    supplier = f.make_supplier(world.a)
    product = f.make_product(world.a, supplier)
    order = f.make_order(world.a, supplier)
    f.make_order_line(order, product)
    assert world.c_admin.delete(url(world, f"products/{product.pk}/")).status_code == 400
    assert Product.objects.filter(pk=product.pk).exists()


# --- importazione CSV -----------------------------------------------------------


def csv_file(text, name="prodotti.csv"):
    buf = io.BytesIO(text.encode("utf-8"))
    buf.name = name
    return buf


HEADER = (
    "ingrediente;categoria;nome_commerciale;codice;unita_acquisto;contenuto;unita;multiplo;prezzo;base_prezzo;note\n"
)


def test_csv_import_dry_run_then_real(world):
    supplier = f.make_supplier(world.a)
    f.make_ingredient(world.a, "Panna")
    text = HEADER + (
        "Panna;Latticini e uova;Panna fresca 1 l;PN1;brick;1;l;1;3,20;unita;\n"
        "Pomodori;Frutta e verdura;Pomodoro;PM1;cassetta;5;kg;1;1,50;kg;\n"
    )
    data = {"file": csv_file(text), "supplier": supplier.pk}
    dry = world.c_chef.post(url(world, "products/import-csv/?dry_run=1"), data, format="multipart")
    assert dry.status_code == 200
    assert dry.data["dry_run"] is True
    assert dry.data["created"] == 2 and dry.data["ingredients_created"] == 1 and dry.data["errors"] == []
    assert dry.data["rows"][1]["ingredient_new"] is True
    assert Product.objects.filter(structure=world.a).count() == 0
    assert Ingredient.objects.filter(structure=world.a).count() == 1

    data = {"file": csv_file(text), "supplier": supplier.pk}
    real = world.c_chef.post(url(world, "products/import-csv/"), data, format="multipart")
    assert real.status_code == 200
    assert real.data["created"] == 2
    prods = {p.name: p for p in Product.objects.filter(structure=world.a)}
    assert str(prods["Panna fresca 1 l"].price) == "3.2000"
    assert prods["Pomodoro"].price_basis == "kg"
    pomodori = Ingredient.objects.get(structure=world.a, name="Pomodori")
    assert pomodori.category.name == "Frutta e verdura"
    assert pomodori.preferred_product == prods["Pomodoro"]


def test_csv_import_reports_row_errors_and_skips_them(world):
    supplier = f.make_supplier(world.a)
    text = HEADER + (
        "Sale;;Sale fino;S1;kg;1;kg;1;0,60;unita;\n"  # ok
        ";;;;;1;kg;1;;unita;\n"  # niente ingrediente né nome
        "Farina;;Farina;F1;sacco;abc;kg;1;;unita;\n"  # contenuto non numerico
        "Olio;;Olio;O1;latta;5;litri;1;-3;unita;\n"  # prezzo negativo
        "Riso;;Riso;R1;sacco;5;xx;1;;unita;\n"  # unità sconosciuta
        "Zucchero;;Zucchero;Z1;kg;1;kg;1;1,10;mille;\n"  # base prezzo errata
        "Sale;;Sale fino;S1;kg;1;kg;1;0,60;unita;\n"  # duplicato nel file (stesso codice)
    )
    r = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": csv_file(text), "supplier": supplier.pk}, format="multipart"
    )
    assert r.status_code == 200
    assert r.data["created"] == 1
    assert [e["row"] for e in r.data["errors"]] == [3, 4, 5, 6, 7, 8]
    assert all(e["message"] for e in r.data["errors"])
    assert Product.objects.filter(structure=world.a).count() == 1
    # I prodotti già presenti non vengono duplicati in una seconda importazione.
    again = world.c_chef.post(
        url(world, "products/import-csv/"),
        {"file": csv_file(HEADER + "Sale;;Sale fino;S1;kg;1;kg;1;0,60;unita;\n"), "supplier": supplier.pk},
        format="multipart",
    )
    assert again.data["created"] == 0 and len(again.data["errors"]) == 1


def test_csv_import_comma_separator_and_bom(world):
    supplier = f.make_supplier(world.a)
    text = "﻿ingrediente,nome_commerciale,unita_acquisto,contenuto,unita,prezzo\nSale,Sale fino,kg,1,kg,0.60\n"
    r = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": csv_file(text), "supplier": supplier.pk}, format="multipart"
    )
    assert r.status_code == 200 and r.data["created"] == 1


def test_csv_import_file_level_errors(world):
    supplier = f.make_supplier(world.a)
    other = f.make_supplier(world.b, "Altro")
    no_file = world.c_chef.post(url(world, "products/import-csv/"), {"supplier": supplier.pk}, format="multipart")
    assert no_file.status_code == 400
    bad_columns = world.c_chef.post(
        url(world, "products/import-csv/"),
        {"file": csv_file("a;b\n1;2\n"), "supplier": supplier.pk},
        format="multipart",
    )
    assert bad_columns.status_code == 400
    latin = io.BytesIO(HEADER.encode() + "Caffè;;;;;1;kg;1;;unita;\n".encode("latin-1"))
    latin.name = "x.csv"
    not_utf8 = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": latin, "supplier": supplier.pk}, format="multipart"
    )
    assert not_utf8.status_code == 400
    foreign = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": csv_file(HEADER), "supplier": other.pk}, format="multipart"
    )
    assert foreign.status_code == 400 and "supplier" in foreign.data
    assert (
        world.c_op.post(
            url(world, "products/import-csv/"), {"file": csv_file(HEADER), "supplier": supplier.pk}, format="multipart"
        ).status_code
        == 403
    )


# --- catalogo comune ----------------------------------------------------------------


@pytest.fixture
def catalog(db):
    entries = [
        ("C1", "Pomodoro", "Frutta e verdura", ["pomodori", "pomodoro tondo"]),
        ("C2", "Pomodori pelati", "Dispensa e prodotti secchi", ["pelati"]),
        ("C3", "Salsa di pomodoro", "Dispensa e prodotti secchi", []),
        ("C4", "Crème fraîche", "Latticini e uova", ["panna acida"]),
        ("C5", "Peperone", "Frutta e verdura", []),
    ]
    for code, name, cat, syn in entries:
        CatalogEntry.objects.create(
            code=code,
            name=name,
            normalized_name=normalize(name),
            category=cat,
            synonyms=syn,
            normalized_terms="|".join([normalize(name), *[normalize(s) for s in syn]]),
            default_unit="g",
        )


def test_global_catalog_search(world, catalog, api):
    assert api.get("/api/catalog/?q=pomod").status_code == 403
    r = world.c_op.get("/api/catalog/?q=POMOD")
    assert r.status_code == 200
    assert [e["code"] for e in r.data][:2] == ["C1", "C2"]  # corrispondenze esatte/prefisso prima
    assert r.data[-1]["code"] == "C3"
    assert set(r.data[0]) == {"code", "name", "category", "synonyms", "default_unit"}
    assert [e["code"] for e in world.c_op.get("/api/catalog/?q=creme").data] == ["C4"]
    assert [e["code"] for e in world.c_op.get("/api/catalog/?q=Panna acida").data] == ["C4"]
    assert world.c_op.get("/api/catalog/?q=zzzz").data == []


def test_global_catalog_max_20_and_read_only(world, db):
    for i in range(30):
        CatalogEntry.objects.create(
            code=f"X{i}", name=f"Mela {i}", normalized_name=f"mela {i}", category="Frutta", normalized_terms=f"mela {i}"
        )
    assert len(world.c_op.get("/api/catalog/?q=mela").data) == 20
    assert world.c_admin.post("/api/catalog/", {"code": "Z"}, format="json").status_code == 405
    assert world.c_admin.delete("/api/catalog/").status_code == 405

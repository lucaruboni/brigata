"""Gli esempi di docs/guida-csv.md devono restare accettati dall'importazione (la guida non deve invecchiare)."""

import re
from pathlib import Path

import pytest

from apps.catalog.csv_import import import_products
from apps.core.tests import factories as f
from apps.recipes.csv_import import parse_csv

pytestmark = pytest.mark.django_db
GUIDE = Path(__file__).resolve().parents[4] / "docs" / "guida-csv.md"


def examples() -> list[str]:
    return re.findall(r"```csv\n(.*?)```", GUIDE.read_text(encoding="utf-8"), re.S)


def test_the_guide_has_one_products_and_one_recipes_example():
    assert len(examples()) == 2


def test_products_example_is_accepted():
    structure = f.make_structure()
    result = import_products(structure, None, examples()[0].encode("utf-8"), dry_run=True)
    assert result.errors == []
    assert len(result.rows) == 5
    assert result.suppliers_created == 3


def test_recipes_example_is_accepted_with_base_and_unquantified_line():
    recipes = parse_csv(examples()[1].encode("utf-8"))
    by_title = {r.title: r for r in recipes}
    assert set(by_title) == {"Pasta frolla", "Crostata alla confettura"}
    assert all(not r.errors for r in recipes), [r.errors for r in recipes]
    frolla, crostata = by_title["Pasta frolla"], by_title["Crostata alla confettura"]
    assert frolla.is_base and frolla.yield_quantity == 1000
    assert crostata.portions == 8
    assert [ln.kind for ln in crostata.lines] == ["sub_recipe", "ingredient"]
    assert any(ln.quantity is None and ln.quantity_note == "q.b." for ln in frolla.lines)

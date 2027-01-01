import os

os.environ.setdefault("BRIGATA_TESTING", "1")

from types import SimpleNamespace  # noqa: E402

import pytest  # noqa: E402
from django.core.cache import cache  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.core.models import Role  # noqa: E402
from apps.core.tests import factories as f  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_cache():
    """I contatori di throttling vivono nella cache: li azzera tra un test e l'altro."""
    cache.clear()
    yield
    cache.clear()


@pytest.fixture(autouse=True)
def _fast_test_settings(settings):
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    # Hash veloce: negli test le password non devono costare 100 ms ciascuna.
    settings.PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]


@pytest.fixture(autouse=True)
def _media_root(settings, tmp_path):
    """Le foto delle ricette finiscono in una cartella temporanea, mai in quella di sviluppo."""
    settings.MEDIA_ROOT = tmp_path / "media"


@pytest.fixture
def api():
    """Client anonimo."""
    return APIClient()


def client_for(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def make_client():
    return client_for


@pytest.fixture
def world(db):
    """Due strutture indipendenti, con un utente per ruolo nella A e un admin nella B.

    La struttura B contiene un esemplare di ogni risorsa, per verificare l'isolamento.
    """
    admin_a = f.make_user("admin.a@example.com")
    chef_a = f.make_user("chef.a@example.com")
    op_a = f.make_user("op.a@example.com")
    admin_b = f.make_user("admin.b@example.com")
    a = f.make_structure(admin_a, "Hotel A")
    b = f.make_structure(admin_b, "Hotel B")
    f.add_member(a, chef_a, Role.CHEF)
    f.add_member(a, op_a, Role.OPERATORE)
    return SimpleNamespace(
        a=a,
        b=b,
        admin_a=admin_a,
        chef_a=chef_a,
        op_a=op_a,
        admin_b=admin_b,
        c_admin=client_for(admin_a),
        c_chef=client_for(chef_a),
        c_op=client_for(op_a),
        c_admin_b=client_for(admin_b),
    )


@pytest.fixture
def world_b(world):
    """Dati di esempio nella struttura B (usati per i test di isolamento)."""
    from datetime import date

    b = world.b
    category = f.make_category(b, "Categoria B")
    supplier = f.make_supplier(b, "Fornitore B")
    ingredient = f.make_ingredient(b, "Ingrediente B")
    product = f.make_product(b, supplier, ingredient, "Prodotto B")
    recipe = f.make_recipe(b, "Ricetta B", [(ingredient, "100", "g")])
    cycle = f.make_cycle(b)
    cycle_dish = f.add_cycle_dish(cycle, recipe)
    service = f.make_service(b, date(2027, 1, 4), recipe=recipe)
    stock = f.make_stock_count(b, ingredient)
    order = f.make_order(b, supplier)
    line = f.make_order_line(order, product)
    return SimpleNamespace(
        category=category,
        supplier=supplier,
        ingredient=ingredient,
        product=product,
        recipe=recipe,
        cycle=cycle,
        cycle_dish=cycle_dish,
        service=service,
        service_dish=service.dishes.first(),
        stock=stock,
        order=order,
        line=line,
    )

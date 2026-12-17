"""Fixture dei test di accettazione: solo API pubbliche, nessuna factory."""

from __future__ import annotations

import pytest

from .helpers import Kitchen, new_kitchen


def pytest_collection_modifyitems(items):
    """Ogni test di questa cartella è un test di accettazione."""
    for item in items:
        if "tests_acceptance" in str(item.fspath):
            item.add_marker(pytest.mark.acceptance)


@pytest.fixture
def kitchen(db) -> Kitchen:
    return new_kitchen("Hotel Bella Vista")


@pytest.fixture
def supplier(kitchen):
    """Fornitore senza giorni di consegna e anticipo 0 (una sola consegna alla data del primo servizio)."""
    return kitchen.supplier("Fornitore Generale")

"""Instradamento principale: API sotto /api/, admin, salute, schema, frontend (SPA)."""

import re

from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path

from apps.core.auth_views import PersonalRicettarioView
from apps.core.health import ProtectedSchemaView, healthz, spa_index

# Dati di una struttura: /api/s/<sid>/...
structure_patterns = [
    path("plan/", include("apps.procurement.plan_urls")),
    path("", include("apps.core.urls")),
    path("", include("apps.catalog.urls")),
    path("", include("apps.recipes.urls")),
    path("", include("apps.menus.urls")),
    path("", include("apps.procurement.urls")),
]

urlpatterns = [
    path(settings.ADMIN_URL, admin.site.urls),
    path("healthz", healthz, name="healthz"),
    path("api/schema/", ProtectedSchemaView.as_view(), name="schema"),
    path("api/auth/", include("apps.core.auth_urls")),
    path("api/me/ricettario-personale/", PersonalRicettarioView.as_view(), name="me-ricettario-personale"),
    path("api/structures/", include("apps.core.structure_urls")),
    path("api/catalog/", include("apps.catalog.global_urls")),
    path("api/s/<int:sid>/", include(structure_patterns)),
    # Qualsiasi altro percorso (non API/admin/static/healthz) è del router lato client.
    re_path(
        rf"^(?!api/|{re.escape(settings.ADMIN_URL)}|static/|healthz)(?P<path>.*)$",
        spa_index,
        name="spa",
    ),
]

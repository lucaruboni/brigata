"""URL del piano, montati sotto /api/s/<sid>/plan/."""

from django.urls import path

from .plan_views import (
    BuffetSheetPdfView,
    BuffetSheetView,
    GenerateOrdersView,
    MenuDelGiornoView,
    PlanPdfView,
    PlanView,
)
from .shopping_views import PlanPreviewView, ShoppingListPdfView, ShoppingListTextView, ShoppingListView

urlpatterns = [
    path("", PlanView.as_view(), name="plan"),
    path("pdf/", PlanPdfView.as_view(), name="plan-pdf"),
    path("buffet-sheet/", BuffetSheetView.as_view(), name="plan-buffet-sheet"),
    path("buffet-sheet/pdf/", BuffetSheetPdfView.as_view(), name="plan-buffet-sheet-pdf"),
    path("menu-del-giorno/", MenuDelGiornoView.as_view(), name="plan-menu-del-giorno"),
    path("shopping-list/", ShoppingListView.as_view(), name="plan-shopping-list"),
    path("shopping-list/text/", ShoppingListTextView.as_view(), name="plan-shopping-list-text"),
    path("shopping-list/pdf/", ShoppingListPdfView.as_view(), name="plan-shopping-list-pdf"),
    path("preview/", PlanPreviewView.as_view(), name="plan-preview"),
    path("generate-orders/", GenerateOrdersView.as_view(), name="plan-generate-orders"),
]

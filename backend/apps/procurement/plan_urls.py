"""URL del piano, montati sotto /api/s/<sid>/plan/."""

from django.urls import path

from .plan_views import BuffetSheetPdfView, BuffetSheetView, GenerateOrdersView, PlanPdfView, PlanView

urlpatterns = [
    path("", PlanView.as_view(), name="plan"),
    path("pdf/", PlanPdfView.as_view(), name="plan-pdf"),
    path("buffet-sheet/", BuffetSheetView.as_view(), name="plan-buffet-sheet"),
    path("buffet-sheet/pdf/", BuffetSheetPdfView.as_view(), name="plan-buffet-sheet-pdf"),
    path("generate-orders/", GenerateOrdersView.as_view(), name="plan-generate-orders"),
]

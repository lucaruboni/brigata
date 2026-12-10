"""URL del piano, montati sotto /api/s/<sid>/plan/."""

from django.urls import path

from .plan_views import GenerateOrdersView, PlanView

urlpatterns = [
    path("", PlanView.as_view(), name="plan"),
    path("generate-orders/", GenerateOrdersView.as_view(), name="plan-generate-orders"),
]

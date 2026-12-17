"""Rotte di struttura (settings, onboarding, membri, eventi, export), sotto /api/s/<sid>/."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import EventViewSet, ExportView, MembershipViewSet, OnboardingView, SettingsView

router = SimpleRouter()
router.register("members", MembershipViewSet, basename="member")
router.register("events", EventViewSet, basename="event")

urlpatterns = [
    path("settings/", SettingsView.as_view(), name="structure-settings"),
    path("onboarding/", OnboardingView.as_view(), name="structure-onboarding"),
    path("export/", ExportView.as_view(), name="structure-export"),
    *router.urls,
]

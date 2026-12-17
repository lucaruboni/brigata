from django.urls import path

from .views import GlobalCatalogView

urlpatterns = [path("", GlobalCatalogView.as_view(), name="global-catalog")]

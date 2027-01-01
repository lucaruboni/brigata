from django.urls import path
from rest_framework.routers import SimpleRouter

from .copy_views import CopyFromView
from .views import RecipeViewSet

router = SimpleRouter()
router.register("recipes", RecipeViewSet, basename="recipe")

urlpatterns = [path("copy-from/", CopyFromView.as_view(), name="copy-from"), *router.urls]

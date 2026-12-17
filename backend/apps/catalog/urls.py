from rest_framework.routers import SimpleRouter

from .views import IngredientViewSet, ProductViewSet, SupplierCategoryViewSet, SupplierViewSet

router = SimpleRouter()
router.register("supplier-categories", SupplierCategoryViewSet, basename="supplier-category")
router.register("suppliers", SupplierViewSet, basename="supplier")
router.register("ingredients", IngredientViewSet, basename="ingredient")
router.register("products", ProductViewSet, basename="product")

urlpatterns = router.urls

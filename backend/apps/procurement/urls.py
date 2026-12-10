from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import OrderLineViewSet, OrderViewSet, StockCountViewSet

router = SimpleRouter()
router.register("stock-counts", StockCountViewSet, basename="stock-count")
router.register("orders", OrderViewSet, basename="order")
router.register(r"orders/(?P<order_id>\d+)/lines", OrderLineViewSet, basename="order-line")

urlpatterns = [
    # Contratto: GET orders/{id}/export.csv (senza barra finale).
    path("orders/<int:pk>/export.csv", OrderViewSet.as_view({"get": "export_csv"}), name="order-export-csv"),
    *router.urls,
]

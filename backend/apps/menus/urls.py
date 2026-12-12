from rest_framework.routers import SimpleRouter

from .views import CycleDishViewSet, CycleViewSet, ServiceDishViewSet, ServiceViewSet

router = SimpleRouter()
router.register("cycles", CycleViewSet, basename="cycle")
router.register(r"cycles/(?P<cycle_id>\d+)/dishes", CycleDishViewSet, basename="cycle-dish")
router.register("services", ServiceViewSet, basename="service")
router.register(r"services/(?P<service_id>\d+)/dishes", ServiceDishViewSet, basename="service-dish")

urlpatterns = router.urls

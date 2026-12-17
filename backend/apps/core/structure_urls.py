from django.urls import path

from .views import DemoStructureView, StructureListCreateView

urlpatterns = [
    path("", StructureListCreateView.as_view(), name="structures"),
    path("demo/", DemoStructureView.as_view(), name="structure-demo"),
]

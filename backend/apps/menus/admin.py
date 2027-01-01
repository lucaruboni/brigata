from django.contrib import admin

from .models import CycleCourse, CycleDish, MenuCycle, Service, ServiceCourse, ServiceDish


@admin.register(MenuCycle)
class MenuCycleAdmin(admin.ModelAdmin):
    list_display = ("name", "structure", "kind", "length_days", "active")


@admin.register(Service)
class ServiceAdmin(admin.ModelAdmin):
    list_display = ("date", "service_type", "structure", "covers", "is_exception")
    list_filter = ("service_type", "is_exception")


admin.site.register(CycleDish)
admin.site.register(CycleCourse)
admin.site.register(ServiceCourse)
admin.site.register(ServiceDish)

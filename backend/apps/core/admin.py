from django.contrib import admin

from .models import ChangeEvent, IdempotencyRecord, Membership, Structure


@admin.register(Structure)
class StructureAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "timezone", "is_demo", "created_at")
    list_filter = ("is_demo",)
    search_fields = ("name",)


@admin.register(Membership)
class MembershipAdmin(admin.ModelAdmin):
    list_display = ("user", "structure", "role")
    list_filter = ("role",)


@admin.register(ChangeEvent)
class ChangeEventAdmin(admin.ModelAdmin):
    list_display = ("created_at", "structure", "user", "action", "entity_type", "summary")
    list_filter = ("action", "entity_type")
    readonly_fields = [f.name for f in ChangeEvent._meta.fields]


admin.site.register(IdempotencyRecord)

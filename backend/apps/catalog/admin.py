from django.contrib import admin

from .models import CatalogEntry, Ingredient, Product, Supplier, SupplierCategory


@admin.register(Supplier)
class SupplierAdmin(admin.ModelAdmin):
    list_display = ("name", "structure", "active")
    search_fields = ("name",)


@admin.register(Ingredient)
class IngredientAdmin(admin.ModelAdmin):
    list_display = ("name", "structure", "active")
    search_fields = ("name",)


@admin.register(Product)
class ProductAdmin(admin.ModelAdmin):
    list_display = ("__str__", "supplier", "structure", "price", "active")
    search_fields = ("name", "code")


@admin.register(CatalogEntry)
class CatalogEntryAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "category")
    search_fields = ("name", "code")


admin.site.register(SupplierCategory)

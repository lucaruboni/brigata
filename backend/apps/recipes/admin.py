from django.contrib import admin

from .models import Recipe, RecipeLine, RecipeVersion


class RecipeLineInline(admin.TabularInline):
    model = RecipeLine
    extra = 0


@admin.register(RecipeVersion)
class RecipeVersionAdmin(admin.ModelAdmin):
    list_display = ("recipe", "number", "created_at")
    inlines = [RecipeLineInline]


@admin.register(Recipe)
class RecipeAdmin(admin.ModelAdmin):
    list_display = ("name", "structure", "category", "active")
    search_fields = ("name",)

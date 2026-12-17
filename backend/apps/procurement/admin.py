from django.contrib import admin

from .models import Order, OrderLine, Receipt, ReceiptLine, StockCount


class OrderLineInline(admin.TabularInline):
    model = OrderLine
    extra = 0


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    list_display = ("id", "supplier", "structure", "status", "delivery_date")
    list_filter = ("status",)
    inlines = [OrderLineInline]


@admin.register(StockCount)
class StockCountAdmin(admin.ModelAdmin):
    list_display = ("ingredient", "structure", "quantity", "unit", "counted_at")


admin.site.register(Receipt)
admin.site.register(ReceiptLine)

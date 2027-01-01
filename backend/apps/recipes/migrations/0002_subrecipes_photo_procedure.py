"""Ricettario: sotto-ricette, righe non quantificate, resa della dose, procedimento in HTML, foto."""

import django.core.validators
import django.db.models.deletion
from decimal import Decimal
from django.db import migrations, models

import apps.recipes.models


def notes_to_html(apps, schema_editor):
    """prep_notes (testo semplice) -> procedure (HTML ristretto): escape e un <p> per paragrafo."""
    from html import escape

    RecipeVersion = apps.get_model("recipes", "RecipeVersion")
    for version in RecipeVersion.objects.exclude(prep_notes="").iterator():
        paragraphs = [p.strip() for p in version.prep_notes.replace("\r\n", "\n").split("\n\n")]
        html = "".join("<p>" + escape(p, quote=False).replace("\n", "<br>") + "</p>" for p in paragraphs if p)
        version.procedure = html
        version.save(update_fields=["procedure"])


def html_to_notes(apps, schema_editor):
    import re
    from html import unescape

    RecipeVersion = apps.get_model("recipes", "RecipeVersion")
    for version in RecipeVersion.objects.exclude(procedure="").iterator():
        text = re.sub(r"<br\s*/?>", "\n", version.procedure)
        text = re.sub(r"</(p|li|h3)>", "\n\n", text)
        version.prep_notes = unescape(re.sub(r"<[^>]+>", "", text)).strip()
        version.save(update_fields=["prep_notes"])


class Migration(migrations.Migration):
    dependencies = [
        ("catalog", "0001_initial"),
        ("recipes", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="recipe",
            name="is_base",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="recipe",
            name="photo",
            field=models.FileField(blank=True, null=True, upload_to=apps.recipes.models.photo_upload_to),
        ),
        migrations.AddField(
            model_name="recipe",
            name="photo_updated_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="recipeversion",
            name="yield_quantity",
            field=models.DecimalField(
                blank=True,
                decimal_places=4,
                max_digits=12,
                null=True,
                validators=[django.core.validators.MinValueValidator(Decimal("0.0001"))],
                verbose_name="resa della dose",
            ),
        ),
        migrations.AddField(
            model_name="recipeversion",
            name="yield_unit",
            field=models.CharField(
                blank=True,
                choices=[("g", "g"), ("kg", "kg"), ("ml", "ml"), ("l", "l"), ("pz", "pz")],
                max_length=4,
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="recipeversion",
            name="procedure",
            field=models.TextField(blank=True),
        ),
        migrations.RunPython(notes_to_html, html_to_notes),
        migrations.RemoveField(model_name="recipeversion", name="prep_notes"),
        migrations.AddField(
            model_name="recipeline",
            name="sub_recipe",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="used_in_lines",
                to="recipes.recipe",
            ),
        ),
        migrations.AddField(
            model_name="recipeline",
            name="quantity_note",
            field=models.CharField(blank=True, max_length=60),
        ),
        migrations.AlterField(
            model_name="recipeline",
            name="ingredient",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="recipe_lines",
                to="catalog.ingredient",
            ),
        ),
        migrations.AlterField(
            model_name="recipeline",
            name="quantity",
            field=models.DecimalField(
                blank=True,
                decimal_places=4,
                max_digits=12,
                null=True,
                validators=[django.core.validators.MinValueValidator(Decimal("0"))],
            ),
        ),
        migrations.AlterField(
            model_name="recipeline",
            name="unit",
            field=models.CharField(
                choices=[("g", "g"), ("kg", "kg"), ("ml", "ml"), ("l", "l"), ("pz", "pz"), ("dose", "dose")],
                max_length=4,
            ),
        ),
        migrations.AddConstraint(
            model_name="recipeline",
            constraint=models.CheckConstraint(
                condition=models.Q(("ingredient__isnull", False), ("sub_recipe__isnull", True))
                | models.Q(("ingredient__isnull", True), ("sub_recipe__isnull", False)),
                name="recipeline_ingredient_xor_subrecipe",
            ),
        ),
        migrations.AddConstraint(
            model_name="recipeline",
            constraint=models.CheckConstraint(
                condition=models.Q(("quantity__isnull", False)) | ~models.Q(("quantity_note", "")),
                name="recipeline_null_quantity_needs_note",
            ),
        ),
        migrations.AddConstraint(
            model_name="recipeline",
            constraint=models.CheckConstraint(
                condition=~models.Q(("unit", "dose")) | models.Q(("sub_recipe__isnull", False)),
                name="recipeline_dose_only_for_subrecipe",
            ),
        ),
    ]

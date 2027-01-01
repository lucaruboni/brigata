"""Ambiente dimostrativo: struttura separata con dati ESCLUSIVAMENTE fittizi.

Nessun nome di azienda, fornitore, prodotto o prezzo reale: tutto è inventato a scopo illustrativo.
I prezzi e le quantità sono indicativi. Usato da POST /api/structures/demo/ e dal comando `seed_demo`.
"""

from __future__ import annotations

from datetime import time, timedelta
from decimal import Decimal
from typing import Any

from django.contrib.auth.models import User
from django.db import transaction
from django.utils import timezone

from apps.catalog.models import Ingredient, Product, Supplier, SupplierCategory
from apps.menus.models import CycleCourse, CycleDish, MenuCycle, Service, ServiceCourse, ServiceDish
from apps.menus.services import apply_cycle
from apps.procurement.models import StockCount
from apps.recipes.models import Recipe
from apps.recipes.services import create_version

from .api import today_in
from .models import ChangeEvent, Structure
from .services import create_structure

D = Decimal

# (chiave, nome, categoria, giorni consegna, anticipo, orario limite, ordine minimo)
SUPPLIERS: list[tuple[str, str, str, list[int], int, time | None, str | None]] = [
    ("orto", "Ortofrutta Esempio Srl", "Frutta e verdura", [0, 2, 4], 1, time(15, 0), None),
    ("carne", "Macelleria Esempio Snc", "Carne", [1, 4], 2, time(12, 0), "150.00"),
    ("latte", "Latteria Esempio", "Latticini e uova", [0, 3], 1, time(14, 0), None),
    ("pesce", "Pescheria Esempio", "Pesce", [1, 3, 5], 1, time(11, 0), "100.00"),
    ("secco", "Dispensa Esempio Distribuzione", "Dispensa e prodotti secchi", [2], 2, None, "80.00"),
]

# (ingrediente, categoria, fornitore, nome prodotto, contenuto, unità, etichetta, prezzo|None, base prezzo, extra)
# Le quantità e i prezzi sono inventati e indicativi.
CATALOG: list[tuple[str, str, str, str, str, str, str, str | None, str, dict[str, Any]]] = [
    (
        "Pomodori ciliegino",
        "Frutta e verdura",
        "orto",
        "Pomodoro ciliegino",
        "5",
        "kg",
        "cassetta",
        "14.50",
        "unita",
        {"yield": "95"},
    ),
    ("Zucchine", "Frutta e verdura", "orto", "Zucchine", "5", "kg", "cassetta", "9.00", "unita", {"yield": "90"}),
    (
        "Patate",
        "Frutta e verdura",
        "orto",
        "Patate a pasta gialla",
        "10",
        "kg",
        "sacco",
        "8.50",
        "unita",
        {"yield": "80"},
    ),
    ("Cipolle", "Frutta e verdura", "orto", "Cipolle dorate", "5", "kg", "rete", "5.00", "unita", {"yield": "90"}),
    ("Carote", "Frutta e verdura", "orto", "Carote", "5", "kg", "sacco", "4.80", "unita", {"yield": "85"}),
    ("Insalata mista", "Frutta e verdura", "orto", "Insalata mista lavata", "1", "kg", "busta", "6.50", "unita", {}),
    ("Limoni", "Frutta e verdura", "orto", "Limoni", "5", "kg", "cassetta", "1.90", "kg", {}),
    ("Prezzemolo", "Frutta e verdura", "orto", "Prezzemolo", "100", "g", "mazzo", "0.90", "unita", {}),
    ("Mele", "Frutta e verdura", "orto", "Mele golden", "10", "kg", "cassetta", "1.40", "kg", {"yield": "85"}),
    ("Filetto di manzo", "Carne", "carne", "Filetto di manzo", "1", "kg", "kg", "38.00", "kg", {"yield": "85"}),
    ("Petto di pollo", "Carne", "carne", "Petto di pollo", "2", "kg", "vaschetta", "8.20", "kg", {}),
    ("Panna da cucina", "Latticini e uova", "latte", "Panna fresca", "1", "l", "brick", "3.20", "unita", {}),
    ("Burro", "Latticini e uova", "latte", "Burro", "250", "g", "panetto", "1.90", "unita", {}),
    ("Grana grattugiato", "Latticini e uova", "latte", "Grana grattugiato", "1", "kg", "busta", "11.50", "unita", {}),
    ("Uova", "Latticini e uova", "latte", "Uova fresche", "30", "pz", "cartone", "6.30", "unita", {"gpp": "60"}),
    (
        "Latte intero",
        "Latticini e uova",
        "latte",
        "Latte intero",
        "1",
        "l",
        "brick",
        "1.30",
        "unita",
        {"density": "1.03", "multiple": "6"},
    ),
    ("Filetti di merluzzo", "Pesce", "pesce", "Filetti di merluzzo", "1", "kg", "kg", "12.90", "kg", {}),
    ("Gamberi sgusciati", "Pesce", "pesce", "Gamberi sgusciati", "1", "kg", "kg", None, "kg", {}),
    (
        "Spaghetti",
        "Dispensa e prodotti secchi",
        "secco",
        "Spaghetti di semola",
        "5",
        "kg",
        "scatola",
        "7.50",
        "unita",
        {},
    ),
    ("Riso Carnaroli", "Dispensa e prodotti secchi", "secco", "Riso Carnaroli", "5", "kg", "sacco", None, "unita", {}),
    (
        "Olio extravergine",
        "Dispensa e prodotti secchi",
        "secco",
        "Olio extravergine di oliva",
        "5",
        "l",
        "latta",
        "32.00",
        "unita",
        {"density": "0.916"},
    ),
    (
        "Pepe verde in salamoia",
        "Dispensa e prodotti secchi",
        "secco",
        "Pepe verde in salamoia",
        "500",
        "g",
        "barattolo",
        "7.80",
        "unita",
        {"usable": "300"},
    ),
    (
        "Senape di Digione",
        "Dispensa e prodotti secchi",
        "secco",
        "Senape di Digione",
        "700",
        "g",
        "vasetto",
        "4.90",
        "unita",
        {},
    ),
    (
        "Sale fino",
        "Dispensa e prodotti secchi",
        "secco",
        "Sale fino",
        "1",
        "kg",
        "confezione",
        "0.60",
        "unita",
        {"multiple": "10"},
    ),
    ("Farina 00", "Dispensa e prodotti secchi", "secco", "Farina 00", "5", "kg", "sacco", "4.50", "unita", {}),
    (
        "Zucchero",
        "Dispensa e prodotti secchi",
        "secco",
        "Zucchero semolato",
        "1",
        "kg",
        "confezione",
        "1.10",
        "unita",
        {"multiple": "5"},
    ),
]
# Ingrediente senza prodotto: mostra l'avviso "nessun fornitore".
INGREDIENT_WITHOUT_PRODUCT = ("Vino bianco da cucina", "Dispensa e prodotti secchi")
# Articolo non legato alle ricette (materiale di consumo), ordinabile a mano.
CONSUMABLE = ("secco", "Pellicola alimentare 300 m", "1", "pz", "rotolo", "12.50")

# Ricette: nome, portata, porzioni di riferimento, [(ingrediente, quantità, unità)]
RECIPES: list[tuple[str, str, str, list[tuple[str, str, str]]]] = [
    (
        "Spaghetti al pomodoro",
        "primo",
        "10",
        [
            ("Spaghetti", "800", "g"),
            ("Pomodori ciliegino", "1500", "g"),
            ("Cipolle", "100", "g"),
            ("Olio extravergine", "80", "ml"),
            ("Sale fino", "20", "g"),
            ("Prezzemolo", "20", "g"),
        ],
    ),
    (
        "Risotto alle zucchine",
        "primo",
        "10",
        [
            ("Riso Carnaroli", "800", "g"),
            ("Zucchine", "1200", "g"),
            ("Cipolle", "100", "g"),
            ("Burro", "100", "g"),
            ("Grana grattugiato", "150", "g"),
            ("Vino bianco da cucina", "200", "ml"),
            ("Olio extravergine", "40", "ml"),
        ],
    ),
    (
        "Spaghetti ai gamberi",
        "primo",
        "10",
        [
            ("Spaghetti", "800", "g"),
            ("Gamberi sgusciati", "1000", "g"),
            ("Pomodori ciliegino", "500", "g"),
            ("Olio extravergine", "60", "ml"),
            ("Prezzemolo", "20", "g"),
        ],
    ),
    (
        "Filetto al pepe verde",
        "secondo",
        "1",
        [
            ("Filetto di manzo", "100", "g"),
            ("Pepe verde in salamoia", "10", "g"),
            ("Panna da cucina", "50", "ml"),
            ("Senape di Digione", "10", "g"),
        ],
    ),
    (
        "Petto di pollo al limone",
        "secondo",
        "10",
        [
            ("Petto di pollo", "1500", "g"),
            ("Limoni", "300", "g"),
            ("Burro", "60", "g"),
            ("Farina 00", "100", "g"),
            ("Prezzemolo", "10", "g"),
            ("Olio extravergine", "50", "ml"),
        ],
    ),
    (
        "Merluzzo al forno con patate",
        "secondo",
        "10",
        [
            ("Filetti di merluzzo", "1500", "g"),
            ("Patate", "2000", "g"),
            ("Olio extravergine", "80", "ml"),
            ("Prezzemolo", "20", "g"),
            ("Limoni", "150", "g"),
        ],
    ),
    (
        "Insalata mista di stagione",
        "contorno",
        "10",
        [
            ("Insalata mista", "1000", "g"),
            ("Carote", "400", "g"),
            ("Pomodori ciliegino", "500", "g"),
            ("Olio extravergine", "60", "ml"),
            ("Limoni", "100", "g"),
        ],
    ),
    (
        "Patate arrosto",
        "contorno",
        "10",
        [("Patate", "3000", "g"), ("Olio extravergine", "80", "ml"), ("Sale fino", "20", "g")],
    ),
    (
        "Torta di mele",
        "dessert",
        "10",
        [
            ("Mele", "1500", "g"),
            ("Farina 00", "400", "g"),
            ("Zucchero", "300", "g"),
            ("Uova", "4", "pz"),
            ("Burro", "200", "g"),
            ("Latte intero", "200", "ml"),
        ],
    ),
]

# Colazione a buffet (esempio fittizio): ricette in più, solo per il buffet.
BUFFET_RECIPES: list[tuple[str, str, str, list[tuple[str, str, str]]]] = [
    (
        "Frittata di zucchine",
        "altro",
        "10",
        [
            ("Uova", "12", "pz"),
            ("Zucchine", "800", "g"),
            ("Grana grattugiato", "100", "g"),
            ("Olio extravergine", "40", "ml"),
            ("Sale fino", "10", "g"),
        ],
    ),
    (
        "Pancake al latte",
        "altro",
        "10",
        [
            ("Farina 00", "300", "g"),
            ("Latte intero", "500", "ml"),
            ("Uova", "3", "pz"),
            ("Burro", "50", "g"),
            ("Zucchero", "30", "g"),
        ],
    ),
    (
        "Mele al forno",
        "dessert",
        "10",
        [("Mele", "2000", "g"), ("Zucchero", "100", "g"), ("Burro", "80", "g"), ("Limoni", "100", "g")],
    ),
]
# Teglie (porzioni per teglia, nome della teglia) delle ricette del buffet.
BUFFET_TRAYS = {
    "Frittata di zucchine": (10, "teglia"),
    "Torta di mele": (12, "teglia"),
    "Pancake al latte": (20, "vassoio"),
}
# (ricetta, portata, quota %, banco, minimo in esposizione)
BUFFET_DISHES: list[tuple[str, str, str, str, int | None]] = [
    ("Frittata di zucchine", "altro", "30", "Banco caldo", 20),
    ("Pancake al latte", "altro", "50", "Banco caldo", None),
    ("Torta di mele", "dessert", "60", "Banco dolci", None),
    ("Mele al forno", "dessert", "40", "Banco dolci", None),
]
BUFFET_DESSERT_GRAMS = D("90")

PRIMI = ["Spaghetti al pomodoro", "Risotto alle zucchine", "Spaghetti ai gamberi"]
SECONDI = ["Filetto al pepe verde", "Petto di pollo al limone", "Merluzzo al forno con patate"]
CONTORNI = ["Insalata mista di stagione", "Patate arrosto"]
DESSERT = "Torta di mele"

# Giacenze di esempio (ingrediente, quantità, unità)
STOCK = [
    ("Panna da cucina", "2", "l"),
    ("Olio extravergine", "3", "l"),
    ("Riso Carnaroli", "2", "kg"),
    ("Farina 00", "4", "kg"),
    ("Spaghetti", "6", "kg"),
    ("Pepe verde in salamoia", "200", "g"),
    ("Sale fino", "2", "kg"),
    ("Zucchero", "1.5", "kg"),
]


def _build_catalog(structure: Structure) -> tuple[dict[str, Supplier], dict[str, Ingredient]]:
    categories = {c.name: c for c in SupplierCategory.objects.filter(structure=structure)}
    suppliers: dict[str, Supplier] = {}
    for key, name, category, days, lead, cutoff, minimum in SUPPLIERS:
        supplier = Supplier.objects.create(
            structure=structure,
            name=name,
            contact_name="Referente di esempio",
            phone="000 0000000",
            email=f"ordini@{key}.esempio.invalid",
            notes="Fornitore fittizio per l'ambiente dimostrativo.",
            delivery_weekdays=days,
            order_lead_days=lead,
            order_cutoff_time=cutoff,
            min_order_amount=D(minimum) if minimum else None,
        )
        supplier.categories.add(categories[category])
        suppliers[key] = supplier
    secco_cat = categories["Materiali di consumo e igiene"]
    suppliers["secco"].categories.add(secco_cat)

    ingredients: dict[str, Ingredient] = {}
    for name, category, supplier_key, product_name, size, unit, label, price, basis, extra in CATALOG:
        ingredient = Ingredient.objects.create(
            structure=structure,
            name=name,
            category=categories[category],
            default_yield_percent=D(extra.get("yield", "100")),
            grams_per_piece=D(extra["gpp"]) if "gpp" in extra else None,
            density_g_per_ml=D(extra["density"]) if "density" in extra else None,
        )
        product = Product.objects.create(
            structure=structure,
            supplier=suppliers[supplier_key],
            ingredient=ingredient,
            name=product_name,
            purchase_unit_label=label,
            pack_size=D(size),
            pack_unit=unit,
            usable_pack_size=D(extra["usable"]) if "usable" in extra else None,
            order_multiple=D(extra.get("multiple", "1")),
            price=D(price) if price else None,
            price_basis=basis,
            price_date=timezone.now().date() if price else None,
        )
        ingredient.preferred_product = product
        ingredient.save(update_fields=["preferred_product"])
        ingredients[name] = ingredient
    name, category = INGREDIENT_WITHOUT_PRODUCT
    ingredients[name] = Ingredient.objects.create(structure=structure, name=name, category=categories[category])

    supplier_key, name, size, unit, label, price = CONSUMABLE
    Product.objects.create(
        structure=structure,
        supplier=suppliers[supplier_key],
        ingredient=None,
        name=name,
        purchase_unit_label=label,
        pack_size=D(size),
        pack_unit=unit,
        price=D(price),
    )
    return suppliers, ingredients


def _build_recipes(user: User, structure: Structure, ingredients: dict[str, Ingredient]) -> dict[str, Recipe]:
    recipes: dict[str, Recipe] = {}
    for name, course, portions, lines in [*RECIPES, *BUFFET_RECIPES]:
        per_tray, tray_label = BUFFET_TRAYS.get(name, (None, ""))
        recipe = Recipe.objects.create(
            structure=structure, name=name, category=course, portions_per_tray=per_tray, tray_label=tray_label
        )
        create_version(
            recipe,
            {
                "reference_portions": D(portions),
                "quantities_approximate": True,
                "procedure": "<p>Ricetta di esempio: quantità indicative.</p>",
                "lines": [
                    {"ingredient": ingredients[ing], "quantity": D(qty), "unit": unit, "basis": "netto"}
                    for ing, qty, unit in lines
                ],
            },
            user,
        )
        recipes[name] = recipe
    return recipes


def _build_cycle(structure: Structure, recipes: dict[str, Recipe], start: Any) -> MenuCycle:
    cycle = MenuCycle.objects.create(
        structure=structure,
        name="Menu a rotazione di 8 giorni",
        kind="8",
        length_days=8,
        start_date=start,
        notes="Ciclo di esempio: modificalo o creane uno tuo.",
    )
    dishes: list[CycleDish] = []
    courses: list[CycleCourse] = []
    for day in range(8):
        for slot, service_type in enumerate(("pranzo", "cena")):
            for course, pool, shares in (("primo", PRIMI, ("50", "50")), ("secondo", SECONDI, ("60", "40"))):
                for position in range(2):
                    dishes.append(
                        CycleDish(
                            cycle=cycle,
                            day_index=day + 1,
                            service_type=service_type,
                            course=course,
                            recipe=recipes[pool[(day + slot + position) % len(pool)]],
                            serving="alternativa",
                            share_percent=D(shares[position]),
                            sort=position,
                        )
                    )
            dishes.append(
                CycleDish(
                    cycle=cycle,
                    day_index=day + 1,
                    service_type=service_type,
                    course="contorno",
                    recipe=recipes[CONTORNI[(day + slot) % len(CONTORNI)]],
                    serving="tutti",
                )
            )
            if service_type == "cena" and day % 2 == 0:
                dishes.append(
                    CycleDish(
                        cycle=cycle,
                        day_index=day + 1,
                        service_type="cena",
                        course="dessert",
                        recipe=recipes[DESSERT],
                        serving="tutti",
                    )
                )
                courses.append(
                    CycleCourse(
                        cycle=cycle,
                        day_index=day + 1,
                        service_type="cena",
                        course="dessert",
                        participation_percent=D("60"),
                    )
                )
    CycleDish.objects.bulk_create(dishes)
    CycleCourse.objects.bulk_create(courses)
    return cycle


def _build_buffet_service(structure: Structure, recipes: dict[str, Recipe], day: Any) -> Service:
    """Colazione a buffet (modalità «solo buffet»): quote, minimo in esposizione, banchi e grammi a testa."""
    service = Service.objects.create(
        structure=structure,
        date=day,
        service_type="colazione",
        covers=45,
        planning_mode="solo_buffet",
        notes="Colazione a buffet di esempio (dati fittizi).",
    )
    ServiceDish.objects.bulk_create(
        [
            ServiceDish(
                service=service,
                course=course,
                recipe=recipes[name],
                recipe_version=recipes[name].current_version,  # type: ignore[arg-type]
                serving="buffet",
                share_percent=D(share),
                min_portions=minimum,
                station=station,
                sort=position,
            )
            for position, (name, course, share, station, minimum) in enumerate(BUFFET_DISHES)
        ]
    )
    ServiceCourse.objects.bulk_create(
        [
            ServiceCourse(service=service, course="altro"),
            ServiceCourse(service=service, course="dessert", grams_per_head=BUFFET_DESSERT_GRAMS),
        ]
    )
    return service


@transaction.atomic
def create_demo_structure(user: User) -> Structure:
    """Crea una struttura dimostrativa (is_demo=True) di cui `user` è amministratore."""
    structure = create_structure(
        user,
        name="Hotel Esempio (ambiente dimostrativo)",
        timezone="Europe/Rome",
        services=["colazione", "pranzo", "cena"],
        usual_covers={"colazione": 45, "pranzo": 40, "cena": 60},
        default_margin_percent=D("5"),
        default_planning_mode="misto",
        buffet_min_display=True,
        buffet_trays=True,
        buffet_grams_per_head=True,
        covers_known_when="La mattina stessa",
        guests_choose_in_advance="parzialmente",
        quantities_confirmed_when="Il giorno prima",
        is_demo=True,
        onboarding={
            "path": "rapido",
            "current_step": 6,
            "completed_steps": [1, 2, 3, 4, 5, 6],
            "data": {},
            "completed": True,
        },
    )
    today = today_in(structure)
    start = today + timedelta(days=1)  # i prossimi 8 giorni: da domani
    _suppliers, ingredients = _build_catalog(structure)
    recipes = _build_recipes(user, structure, ingredients)
    cycle = _build_cycle(structure, recipes, start)
    apply_cycle(cycle, start, start + timedelta(days=7), service_types=["pranzo", "cena"], overwrite="skip")

    _build_buffet_service(structure, recipes, start)

    # Coperti e conferme di esempio sui primi giorni.
    for offset, (lunch, dinner) in enumerate([(38, 55), (42, 62), (35, 58)]):
        for service_type, covers in (("pranzo", lunch), ("cena", dinner)):
            Service.objects.filter(
                structure=structure, date=start + timedelta(days=offset), service_type=service_type
            ).update(covers=covers, covers_confirmed=offset == 0)
    first_dinner = Service.objects.filter(structure=structure, date=start, service_type="cena").first()
    if first_dinner is not None:
        # Esempio di scelta anticipata: alcune quantità già confermate (servizio modificato = eccezione).
        for dish in first_dinner.dishes.filter(course="secondo").order_by("sort"):
            dish.confirmed_portions = 15 if dish.sort == 0 else 10
            dish.save(update_fields=["confirmed_portions"])
        first_dinner.is_exception = True
        first_dinner.planning_mode = "misto"
        first_dinner.save(update_fields=["is_exception", "planning_mode"])

    now = timezone.now()
    StockCount.objects.bulk_create(
        [
            StockCount(
                structure=structure,
                ingredient=ingredients[name],
                quantity=D(qty),
                unit=unit,
                counted_at=now - timedelta(hours=2),
                note="Conteggio di esempio",
                created_by=user,
            )
            for name, qty, unit in STOCK
        ]
    )
    ChangeEvent.objects.create(
        structure=structure,
        user=user,
        action="create",
        entity_type="demo",
        entity_id=str(structure.pk),
        summary="Ambiente dimostrativo creato con dati fittizi",
    )
    return structure

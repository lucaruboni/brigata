"""Applicazione dei cicli ai giorni reali e duplicazione di servizi."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from django.db import transaction
from django.db.models import F

from apps.core.models import ServiceType, Structure
from apps.procurement.models import Order, OrderStatus

from .models import CycleCourse, CycleDish, MenuCycle, Service, ServiceCourse, ServiceDish

MAX_APPLY_DAYS = 366
NON_DRAFT_ACTIVE = (
    OrderStatus.CONFERMATO,
    OrderStatus.INVIATO,
    OrderStatus.RICEVUTO_PARZIALE,
    OrderStatus.RICEVUTO,
)


@dataclass
class ApplyResult:
    created: int = 0
    replaced: int = 0
    skipped: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {"created": self.created, "replaced": self.replaced, "skipped": self.skipped}


def daterange(start: date, end: date) -> list[date]:
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def touch_service(service: Service) -> None:
    """Segna la modifica di un servizio: row_version +1 e, se generato da ciclo, eccezione locale."""
    updates: dict[str, Any] = {"row_version": F("row_version") + 1}
    if service.cycle_id:
        updates["is_exception"] = True
    Service.objects.filter(pk=service.pk).update(**updates)
    service.refresh_from_db(fields=["row_version", "is_exception"])


def has_active_orders_for(structure: Structure, day: date) -> bool:
    """Esiste un ordine non in bozza (né annullato) il cui periodo coperto include il giorno."""
    return Order.objects.filter(
        structure=structure, status__in=NON_DRAFT_ACTIVE, covers_from__lte=day, covers_to__gte=day
    ).exists()


def _build_service_content(service: Service, dishes: list[CycleDish], courses: list[CycleCourse]) -> None:
    ServiceDish.objects.bulk_create(
        [
            ServiceDish(
                service=service,
                course=d.course,
                recipe=d.recipe,
                recipe_version=d.recipe.current_version,  # type: ignore[arg-type]
                serving=d.serving,
                share_percent=d.share_percent,
                min_portions=d.min_portions,
                station=d.station,
                sort=d.sort,
            )
            for d in dishes
        ]
    )
    ServiceCourse.objects.bulk_create(
        [
            ServiceCourse(
                service=service,
                course=c.course,
                participation_percent=c.participation_percent,
                grams_per_head=c.grams_per_head,
            )
            for c in courses
        ]
    )


def _fill_service(
    service: Service, cycle: MenuCycle, day_index: int, dishes: list[CycleDish], courses: list[CycleCourse]
) -> None:
    """Riempie un servizio esistente con i piatti del giorno del ciclo (le portate solo se il ciclo ne ha)."""
    if courses:
        service.courses.all().delete()
    Service.objects.filter(pk=service.pk).update(
        cycle=cycle, cycle_day=day_index, is_exception=False, row_version=F("row_version") + 1
    )
    _build_service_content(service, dishes, courses)


def apply_cycle(
    cycle: MenuCycle,
    date_from: date,
    date_to: date,
    *,
    service_types: list[str] | None = None,
    overwrite: str = "skip",
) -> ApplyResult:
    """Crea i servizi dell'intervallo a partire dal ciclo.

    Dopo l'applicazione le date sono indipendenti dal ciclo. `overwrite`:
    - "skip": i servizi già esistenti non vengono toccati;
    - "replace_unmodified": rigenera solo i servizi generati da un ciclo, non modificati
      (is_exception=false) e non coperti da ordini non in bozza.
    """
    structure = cycle.structure
    wanted = service_types or [value for value, _ in ServiceType.choices]
    dishes_by_slot: dict[tuple[int, str], list[CycleDish]] = defaultdict(list)
    for dish in cycle.dishes.select_related("recipe", "recipe__current_version").order_by("course", "sort", "id"):
        dishes_by_slot[(dish.day_index, dish.service_type)].append(dish)
    courses_by_slot: dict[tuple[int, str], list[CycleCourse]] = defaultdict(list)
    for course in cycle.courses.all():
        courses_by_slot[(course.day_index, course.service_type)].append(course)
    existing = {
        (s.date, s.service_type): s
        for s in Service.objects.filter(structure=structure, date__gte=date_from, date__lte=date_to)
    }
    result = ApplyResult()

    with transaction.atomic():
        for day in daterange(date_from, date_to):
            day_index = cycle.day_index_for(day)
            for service_type in wanted:
                dishes = [d for d in dishes_by_slot.get((day_index, service_type), []) if d.recipe.current_version_id]
                if not dishes:
                    continue
                courses = courses_by_slot.get((day_index, service_type), [])
                current = existing.get((day, service_type))
                if current is not None and not current.dishes.exists():
                    # Servizio senza nessun piatto (creato a mano, o svuotato): lo si riempie qualunque sia
                    # `overwrite`, conservando coperti, note, modalità e margine.
                    _fill_service(current, cycle, day_index, dishes, courses)
                    result.replaced += 1
                    continue
                if current is None:
                    covers = (structure.usual_covers or {}).get(service_type)
                    service = Service.objects.create(
                        structure=structure,
                        date=day,
                        service_type=service_type,
                        covers=covers,
                        planning_mode=structure.default_planning_mode,
                        cycle=cycle,
                        cycle_day=day_index,
                    )
                    _build_service_content(service, dishes, courses)
                    result.created += 1
                    continue
                reason = _skip_reason(structure, current, overwrite)
                if reason:
                    result.skipped.append({"date": day.isoformat(), "service_type": service_type, "reason": reason})
                    continue
                current.courses.all().delete()
                current.dishes.all().delete()
                _fill_service(current, cycle, day_index, dishes, courses)
                result.replaced += 1
    return result


def _skip_reason(structure: Structure, service: Service, overwrite: str) -> str:
    if overwrite != "replace_unmodified":
        return "Servizio già presente: non sovrascritto."
    if service.cycle_id is None:
        return "Servizio creato a mano: non sovrascritto."
    if service.is_exception:
        return "Servizio modificato rispetto al ciclo (eccezione): non sovrascritto."
    if has_active_orders_for(structure, service.date):
        return "Esistono ordini confermati/inviati collegati a questa data: non sovrascritto."
    return ""


def copy_service(
    source: Service,
    to_date: date,
    service_type: str | None = None,
    *,
    structure: Structure | None = None,
    into: Service | None = None,
) -> Service:
    """Copia piatti, portate e modalità in una nuova data. Non copia confermati né coperti.

    Con `into` (servizio già esistente e senza piatti) lo si riempie: coperti, note, modalità e margine
    restano quelli del servizio di destinazione.
    """
    structure = structure or source.structure
    target_type = service_type or source.service_type
    if into is not None:
        service = into
        if source.courses.exists():
            service.courses.all().delete()
        touch_service(service)
    else:
        service = Service.objects.create(
            structure=structure,
            date=to_date,
            service_type=target_type,
            covers=(structure.usual_covers or {}).get(target_type),
            planning_mode=source.planning_mode,
            margin_percent=source.margin_percent,
            notes=source.notes,
        )
    ServiceDish.objects.bulk_create(
        [
            ServiceDish(
                service=service,
                course=d.course,
                recipe=d.recipe,
                recipe_version=d.recipe_version,
                serving=d.serving,
                share_percent=d.share_percent,
                min_portions=d.min_portions,
                station=d.station,
                notes=d.notes,
                sort=d.sort,
            )
            for d in source.dishes.all()
        ]
    )
    ServiceCourse.objects.bulk_create(
        [
            ServiceCourse(
                service=service,
                course=c.course,
                participation_percent=c.participation_percent,
                grams_per_head=c.grams_per_head,
            )
            for c in source.courses.all()
        ]
    )
    return service

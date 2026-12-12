"""Calcolo delle porzioni per servizio (modalità confermata, stima, mista).

Funzioni pure: nessun accesso al database. Regole in docs/calcolo-fabbisogni.md §1.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal

HUNDRED = Decimal("100")
ALTERNATIVA = "alternativa"
TUTTI = "tutti"
CONFERMATO = "confermato"
STIMA = "stima"
MISTO = "misto"


@dataclass(frozen=True)
class Notice:
    code: str
    message: str

    def as_dict(self) -> dict[str, str]:
        return {"code": self.code, "message": self.message}


@dataclass(frozen=True)
class DishIn:
    dish_id: int
    course: str
    serving: str
    share_percent: Decimal | None = None
    confirmed_portions: int | None = None
    label: str = ""


@dataclass(frozen=True)
class ServiceIn:
    service_id: int
    covers: int | None
    mode: str
    margin_percent: Decimal = Decimal("0")
    covers_confirmed: bool = False
    participation: Mapping[str, Decimal] = field(default_factory=dict)
    dishes: Sequence[DishIn] = ()


@dataclass
class DishPortions:
    dish_id: int
    course: str
    serving: str
    confirmed: int
    estimated: int
    base: int
    planned: int
    status: str  # confermato | stimato | misto | mancante
    warnings: list[Notice] = field(default_factory=list)


@dataclass
class ServicePortions:
    service_id: int
    margin_percent: Decimal
    participants: dict[str, int | None]
    dishes: list[DishPortions]
    warnings: list[Notice] = field(default_factory=list)

    def by_dish(self) -> dict[int, DishPortions]:
        return {d.dish_id: d for d in self.dishes}


def round_half_up(value: Decimal) -> int:
    return int(value.to_integral_value(rounding=ROUND_HALF_UP))


def apply_margin(portions: int, margin_percent: Decimal) -> int:
    """Porzioni pianificate: arrotondate per eccesso alla porzione intera."""
    if portions <= 0:
        return 0
    planned = Decimal(portions) * (HUNDRED + margin_percent) / HUNDRED
    return int(planned.to_integral_value(rounding=ROUND_CEILING))


def largest_remainder(total: int, shares: Sequence[Decimal]) -> list[int]:
    """Ripartisce `total` unità secondo `shares` (che sommano a 100) mantenendo il totale.

    Metodo dei resti maggiori; a parità di resto vince l'ordine di elenco.
    """
    if total <= 0 or not shares:
        return [0 for _ in shares]
    quotas = [Decimal(total) * s / HUNDRED for s in shares]
    floors = [int(q.to_integral_value(rounding=ROUND_FLOOR)) for q in quotas]
    missing = total - sum(floors)
    order = sorted(range(len(shares)), key=lambda i: (-(quotas[i] - floors[i]), i))
    for i in order[: max(missing, 0)]:
        floors[i] += 1
    return floors


def _distribute(remaining: int, dishes: Sequence[DishIn], warnings: list[Notice], course: str) -> list[int]:
    shares: list[Decimal] = []
    single = len(dishes) == 1
    for d in dishes:
        if d.share_percent is None:
            if single:
                shares.append(HUNDRED)
                continue
            warnings.append(
                Notice(
                    "share_missing",
                    f"Portata {course}: percentuale mancante per «{d.label or d.dish_id}» (conteggiata come 0%).",
                )
            )
            shares.append(Decimal("0"))
        else:
            shares.append(Decimal(d.share_percent))
    total_share = sum(shares, Decimal("0"))
    if total_share == HUNDRED:
        return largest_remainder(remaining, shares)
    warnings.append(
        Notice(
            "shares_inconsistent",
            f"Portata {course}: le percentuali delle alternative sommano a "
            f"{total_share.normalize():f}% invece di 100%.",
        )
    )
    return [round_half_up(Decimal(remaining) * s / HUNDRED) for s in shares]


def compute_service_portions(service: ServiceIn) -> ServicePortions:
    margin = Decimal(service.margin_percent or 0)
    warnings: list[Notice] = []
    results: dict[int, DishPortions] = {}
    participants_by_course: dict[str, int | None] = {}

    groups: OrderedDict[str, list[DishIn]] = OrderedDict()
    for dish in service.dishes:
        groups.setdefault(dish.course, []).append(dish)

    covers_missing_flagged = False
    for course, dishes in groups.items():
        participation = Decimal(service.participation.get(course, HUNDRED))
        participants: int | None = None
        if service.covers is not None:
            participants = round_half_up(Decimal(service.covers) * participation / HUNDRED)
        participants_by_course[course] = participants

        def flag_covers_missing() -> None:
            nonlocal covers_missing_flagged
            if not covers_missing_flagged:
                warnings.append(
                    Notice("covers_missing", "Coperti non indicati: le porzioni stimate non sono calcolabili.")
                )
                covers_missing_flagged = True

        # Piatti serviti a tutti i partecipanti della portata.
        for d in (d for d in dishes if d.serving == TUTTI):
            if d.confirmed_portions is not None:
                base, status = d.confirmed_portions, CONFERMATO
                results[d.dish_id] = DishPortions(d.dish_id, course, TUTTI, base, 0, base, 0, status)
            elif participants is None:
                flag_covers_missing()
                results[d.dish_id] = DishPortions(d.dish_id, course, TUTTI, 0, 0, 0, 0, "mancante")
            else:
                status = CONFERMATO if service.covers_confirmed else "stimato"
                conf = participants if service.covers_confirmed else 0
                est = 0 if service.covers_confirmed else participants
                results[d.dish_id] = DishPortions(d.dish_id, course, TUTTI, conf, est, participants, 0, status)

        alternatives = [d for d in dishes if d.serving != TUTTI]
        if not alternatives:
            continue
        dish_warnings: dict[int, list[Notice]] = {d.dish_id: [] for d in alternatives}

        if service.mode == CONFERMATO:
            for d in alternatives:
                if d.confirmed_portions is None:
                    dish_warnings[d.dish_id].append(
                        Notice("dish_missing_confirmed", f"Quantità confermata mancante per «{d.label or d.dish_id}».")
                    )
                    results[d.dish_id] = DishPortions(d.dish_id, course, ALTERNATIVA, 0, 0, 0, 0, "mancante")
                else:
                    c = d.confirmed_portions
                    results[d.dish_id] = DishPortions(d.dish_id, course, ALTERNATIVA, c, 0, c, 0, CONFERMATO)
            confirmed_sum = sum(d.confirmed_portions or 0 for d in alternatives)
            if participants is not None and confirmed_sum > participants:
                warnings.append(
                    Notice(
                        "confirmed_exceed_covers",
                        f"Portata {course}: confermate {confirmed_sum} porzioni su {participants} partecipanti.",
                    )
                )
        else:
            confirmed = (
                [d.confirmed_portions or 0 for d in alternatives] if service.mode == MISTO else [0] * len(alternatives)
            )
            confirmed_sum = sum(confirmed)
            if participants is None:
                flag_covers_missing()
                estimated = [0] * len(alternatives)
            else:
                remaining = participants - confirmed_sum
                if remaining < 0:
                    warnings.append(
                        Notice(
                            "confirmed_exceed_covers",
                            f"Portata {course}: confermate {confirmed_sum} porzioni su {participants} partecipanti.",
                        )
                    )
                    remaining = 0
                estimated = _distribute(remaining, alternatives, warnings, course)
            for d, c, e in zip(alternatives, confirmed, estimated, strict=True):
                has_conf = service.mode == MISTO and d.confirmed_portions is not None
                if participants is None and not has_conf:
                    status = "mancante"
                elif has_conf and e > 0:
                    status = "misto"
                elif has_conf:
                    status = CONFERMATO
                else:
                    status = "stimato"
                results[d.dish_id] = DishPortions(d.dish_id, course, ALTERNATIVA, c, e, c + e, 0, status)

        for d in alternatives:
            results[d.dish_id].warnings.extend(dish_warnings.get(d.dish_id, []))

    ordered: list[DishPortions] = []
    for dish in service.dishes:
        r = results[dish.dish_id]
        r.planned = apply_margin(r.base, margin)
        ordered.append(r)
    return ServicePortions(service.service_id, margin, participants_by_course, ordered, warnings)

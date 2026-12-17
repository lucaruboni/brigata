"""Calcolo delle porzioni per servizio (modalità confermata, stima, mista).

Funzioni pure: nessun accesso al database. Regole in docs/calcolo-fabbisogni.md §1 e §1-bis (buffet).
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal

HUNDRED = Decimal("100")
ALTERNATIVA = "alternativa"
TUTTI = "tutti"
BUFFET = "buffet"
CONFERMATO = "confermato"
STIMA = "stima"
MISTO = "misto"
SOLO_BUFFET = "solo_buffet"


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
    # Opzioni buffet (§1-bis): minimo in esposizione e peso di una porzione in g (se calcolabile).
    min_portions: int | None = None
    portion_weight_g: Decimal | None = None


@dataclass(frozen=True)
class ServiceIn:
    service_id: int
    covers: int | None
    mode: str
    margin_percent: Decimal = Decimal("0")
    covers_confirmed: bool = False
    participation: Mapping[str, Decimal] = field(default_factory=dict)
    dishes: Sequence[DishIn] = ()
    # Buffet «grammi a testa»: grammi per partecipante di ogni portata (solo se l'opzione è attiva).
    grams_per_head: Mapping[str, Decimal] = field(default_factory=dict)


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
    # Formula (solo piatti a buffet), es. «Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42».
    explanation: str = ""


@dataclass
class ServicePortions:
    service_id: int
    margin_percent: Decimal
    participants: dict[str, int | None]
    dishes: list[DishPortions]
    warnings: list[Notice] = field(default_factory=list)

    def by_dish(self) -> dict[int, DishPortions]:
        return {d.dish_id: d for d in self.dishes}


def fmt_number(value: Decimal, places: int = 2) -> str:
    """Numero all'italiana (virgola decimale), senza zeri inutili: 33,33 · 50 · 26,67."""
    q = Decimal(1).scaleb(-places)
    return f"{value.quantize(q, rounding=ROUND_HALF_UP).normalize():f}".replace(".", ",")


def ceil_exact(value: Decimal) -> int:
    """Per eccesso, ma ignorando i resti di divisioni periodiche (oltre il sesto decimale)."""
    return int(value.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP).to_integral_value(rounding=ROUND_CEILING))


def _grams_shares(buffet: Sequence[DishIn], course: str, warnings: list[Notice]) -> dict[int, Decimal]:
    """Peso di ogni piatto a buffet sul totale dei grammi della portata (somma 1, o meno se le quote sono < 100).

    Le quote mancanti si dividono in parti uguali la parte restante; se le quote superano il 100% sono
    normalizzate (avviso `buffet_shares_over_100`) e i piatti senza quota non ricevono nulla.
    """
    given = [Decimal(d.share_percent) for d in buffet if d.share_percent is not None]
    missing = [d for d in buffet if d.share_percent is None]
    total_given = sum(given, Decimal("0"))
    if total_given > HUNDRED:
        warnings.append(
            Notice(
                "buffet_shares_over_100",
                f"Portata {course}: le quote a buffet sommano a {fmt_number(total_given)}%: con i grammi a testa "
                "sono riportate a 100% in proporzione.",
            )
        )
        return {d.dish_id: Decimal(d.share_percent or 0) / total_given for d in buffet}
    each = (HUNDRED - total_given) / len(missing) if missing else Decimal("0")
    return {d.dish_id: (each if d.share_percent is None else Decimal(d.share_percent)) / HUNDRED for d in buffet}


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
    if not single and all(d.share_percent is None for d in dishes):
        # Nessuna percentuale indicata nella portata: parti uguali (resti maggiori), avviso solo informativo.
        each = HUNDRED / len(dishes)
        warnings.append(
            Notice(
                "share_default",
                f"Portata {course}: percentuali non indicate: {len(dishes)} alternative in parti uguali "
                f"({fmt_number(each)}% ciascuna).",
            )
        )
        return largest_remainder(remaining, [each] * len(dishes))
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

    solo_buffet = service.mode == SOLO_BUFFET
    groups: OrderedDict[str, list[DishIn]] = OrderedDict()
    for dish in service.dishes:
        if solo_buffet:
            # Solo buffet: ogni piatto è a buffet, qualunque sia `serving`; le quantità confermate non si usano.
            dish = replace(dish, serving=BUFFET, confirmed_portions=None)
        groups.setdefault(dish.course, []).append(dish)

    covers_missing_flagged = False
    buffet_text: dict[int, str] = {}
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

        # Piatti a buffet (§1-bis): sempre stimati, quote indipendenti, mai ripartiti fra alternative.
        buffet = [d for d in dishes if d.serving == BUFFET]
        grams = service.grams_per_head.get(course)
        use_grams = bool(buffet) and grams is not None and grams > 0 and participants is not None
        weights = _grams_shares(buffet, course, warnings) if use_grams else {}
        by_quota: list[DishIn] = []
        for d in buffet:
            if d.confirmed_portions is not None:
                c = d.confirmed_portions
                results[d.dish_id] = DishPortions(d.dish_id, course, BUFFET, c, 0, c, 0, CONFERMATO)
                buffet_text[d.dish_id] = f"{c} porzioni indicate"
            elif participants is None:
                flag_covers_missing()
                results[d.dish_id] = DishPortions(d.dish_id, course, BUFFET, 0, 0, 0, 0, "mancante")
            elif use_grams and d.portion_weight_g is not None and d.portion_weight_g > 0:
                assert grams is not None
                w = weights[d.dish_id]
                total_g = Decimal(participants) * grams * w
                exact = total_g / d.portion_weight_g
                base = ceil_exact(exact)
                results[d.dish_id] = DishPortions(d.dish_id, course, BUFFET, 0, base, base, 0, "stimato")
                text = (
                    f"{participants} partecipanti × {fmt_number(grams)} g × {fmt_number(w * HUNDRED)}% = "
                    f"{fmt_number(total_g)} g ÷ {fmt_number(d.portion_weight_g)} g a porzione = "
                )
                buffet_text[d.dish_id] = text + (
                    f"{base} porzioni" if exact == base else f"{fmt_number(exact)} → {base} porzioni"
                )
            else:
                if use_grams:
                    warnings.append(
                        Notice(
                            "buffet_portion_weight_missing",
                            f"Portata {course}: peso della porzione non calcolabile per «{d.label or d.dish_id}» "
                            "(servono righe in g/kg nella ricetta): si usa la quota.",
                        )
                    )
                by_quota.append(d)

        default_share = HUNDRED / len(buffet) if buffet else HUNDRED
        no_share = [d for d in by_quota if d.share_percent is None]
        if no_share:
            names = ", ".join(f"«{d.label or d.dish_id}»" for d in no_share)
            warnings.append(
                Notice(
                    "buffet_share_default",
                    f"Portata {course}: quota buffet non indicata per {names}: ripartita in parti uguali "
                    f"({fmt_number(default_share)}% dei partecipanti a testa).",
                )
            )
        for d in by_quota:
            assert participants is not None
            if d.share_percent is None:
                # Quota = 100/n: P × quota / 100 = P / n, calcolato in modo esatto (niente periodici).
                exact = Decimal(participants) / len(buffet)
                quota = default_share
            else:
                quota = Decimal(d.share_percent)
                exact = Decimal(participants) * quota / HUNDRED
            base = ceil_exact(exact)
            results[d.dish_id] = DishPortions(d.dish_id, course, BUFFET, 0, base, base, 0, "stimato")
            product = f"{participants} partecipanti × {fmt_number(quota)}% = "
            buffet_text[d.dish_id] = product + (
                f"{base} porzioni" if exact == base else f"{fmt_number(exact)} → {base} porzioni"
            )

        alternatives = [d for d in dishes if d.serving not in (TUTTI, BUFFET)]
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
        if dish.dish_id in buffet_text:
            r.explanation = f"Buffet: {buffet_text[dish.dish_id]}"
            if margin > 0 and r.base > 0:
                r.explanation += f", + margine {fmt_number(margin)}% = {r.planned}"
            if dish.min_portions and r.status != "mancante" and r.planned < dish.min_portions:
                r.planned = dish.min_portions
                r.explanation += f", minimo in esposizione {dish.min_portions} → {r.planned}"
        ordered.append(r)
    return ServicePortions(service.service_id, margin, participants_by_course, ordered, warnings)

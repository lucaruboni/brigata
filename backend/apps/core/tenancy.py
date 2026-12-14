"""Isolamento dei dati tra strutture e autorizzazioni per ruolo.

Ogni endpoint dei dati di una struttura vive sotto /api/s/<sid>/... e:
- verifica che l'utente sia membro della struttura <sid> (altrimenti 404, per non rivelare l'esistenza);
- filtra SEMPRE il queryset per struttura;
- imposta la struttura lato server alla creazione (mai dal client);
- valida che ogni riferimento (FK) nel payload appartenga alla stessa struttura;
- applica il controllo di concorrenza ottimistico tramite row_version.
"""

from __future__ import annotations

from typing import Any, ClassVar

from django.db import models, transaction
from django.db.models import F
from django.http import Http404
from rest_framework import permissions, serializers, viewsets
from rest_framework.request import Request

from .exceptions import ConflictError
from .models import ChangeEvent, Membership, Role, Structure, StructureKind

READ_ROLES = frozenset({Role.ADMIN, Role.CHEF, Role.OPERATORE})
MANAGE_ROLES = frozenset({Role.ADMIN, Role.CHEF})
ADMIN_ROLES = frozenset({Role.ADMIN})


def get_membership(request: Request, structure_id: Any) -> Membership:
    """Restituisce l'appartenenza o solleva 404 (stessa risposta per 'inesistente' e 'non tuo')."""
    if not request.user or not request.user.is_authenticated:
        raise Http404
    try:
        sid = int(structure_id)
    except (TypeError, ValueError) as exc:
        raise Http404 from exc
    membership = Membership.objects.select_related("structure").filter(user=request.user, structure_id=sid).first()
    if membership is None:
        raise Http404
    return membership


class StructureRolePermission(permissions.BasePermission):
    """Lettura: tutti i membri. Scrittura: i ruoli in view.write_roles (default admin+chef).

    Ricettario personale (``Structure.kind = personale``): vale una lista di **ammessi**. Una vista è raggiungibile
    in un ricettario personale solo se dichiara ``personal_allowed = True`` (ricette, ingredienti, menu ciclici,
    impostazioni, membri, eventi, esportazione, copia); le singole azioni escluse stanno in
    ``personal_blocked_actions``. Tutto il resto (fornitori, prodotti, servizi, piano, ordini, ricezioni,
    conteggi, onboarding) risponde 404 come una risorsa inesistente. Una vista nuova è quindi chiusa per
    impostazione predefinita nel ricettario personale.
    """

    message = "Il tuo ruolo non consente questa operazione."

    def has_permission(self, request: Request, view: Any) -> bool:
        membership = get_membership(request, view.kwargs.get("sid"))
        request.membership = membership  # type: ignore[attr-defined]
        request.structure = membership.structure  # type: ignore[attr-defined]
        if membership.structure.kind == StructureKind.PERSONALE and not personal_view_allowed(view):
            raise Http404
        if request.method in permissions.SAFE_METHODS:
            return membership.role in READ_ROLES
        action = getattr(view, "action", None)
        action_roles = getattr(view, "action_roles", {}) or {}
        allowed = action_roles.get(action, getattr(view, "write_roles", MANAGE_ROLES))
        return membership.role in allowed


def personal_view_allowed(view: Any) -> bool:
    if not getattr(view, "personal_allowed", False):
        return False
    return getattr(view, "action", None) not in getattr(view, "personal_blocked_actions", ())


class ScopedRelatedField(serializers.PrimaryKeyRelatedField):
    """FK limitata agli oggetti della struttura corrente.

    Un id di un'altra struttura produce lo stesso errore di un id inesistente.
    `structure_path` è il percorso del campo struttura sul modello collegato.
    """

    def __init__(self, model: type[models.Model], structure_path: str = "structure", **kwargs: Any) -> None:
        self.model = model
        self.structure_path = structure_path
        kwargs.setdefault("queryset", model._default_manager.all())
        super().__init__(**kwargs)

    def get_queryset(self) -> models.QuerySet[Any]:
        structure = self.context["request"].structure
        return self.model._default_manager.filter(**{self.structure_path: structure})


class StructureScopedViewSet(viewsets.ModelViewSet):
    """Base per tutti i dati di una struttura."""

    permission_classes = [
        permissions.IsAuthenticated,
        StructureRolePermission,
    ]
    write_roles: ClassVar[frozenset[str]] = MANAGE_ROLES
    action_roles: ClassVar[dict[str, frozenset[str]]] = {}
    # Percorso del campo struttura sul modello (es. "service__structure" per modelli figli).
    structure_path: ClassVar[str] = "structure"
    audit_entity: ClassVar[str] = ""
    # Ricettario personale: vedi StructureRolePermission.
    personal_allowed: ClassVar[bool] = False
    personal_blocked_actions: ClassVar[tuple[str, ...]] = ()

    @property
    def structure(self) -> Structure:
        return self.request.structure  # type: ignore[attr-defined,no-any-return]

    def get_queryset(self) -> models.QuerySet[Any]:
        qs = super().get_queryset()
        return qs.filter(**{self.structure_path: self.structure})

    def perform_create(self, serializer: serializers.BaseSerializer[Any]) -> None:
        extra = {"structure": self.structure} if self.structure_path == "structure" else {}
        instance = serializer.save(**extra)
        self.audit("create", instance)

    def perform_update(self, serializer: serializers.BaseSerializer[Any]) -> None:
        with transaction.atomic():
            instance = serializer.instance
            assert instance is not None
            # Blocca la riga e rilegge l'istanza DOPO il blocco: due modifiche concorrenti a campi diversi
            # non si sovrascrivono con valori vecchi, e il controllo row_version è atomico.
            type(instance)._default_manager.select_for_update().filter(pk=instance.pk).first()
            instance.refresh_from_db()
            check_row_version(instance, self.request.data)
            obj = serializer.save()
            bump_row_version(obj)
        self.audit("update", obj)

    def perform_destroy(self, instance: models.Model) -> None:
        self.audit("delete", instance)
        instance.delete()

    def audit(self, action: str, instance: models.Model, summary: str = "", data: dict[str, Any] | None = None) -> None:
        if not self.audit_entity:
            return
        record_event(self.request, self.structure, action, self.audit_entity, instance, summary, data)


def check_row_version(instance: Any, data: Any) -> None:
    """Se il client invia row_version, deve coincidere con quella corrente (altrimenti 409)."""
    if not hasattr(instance, "row_version") or not hasattr(data, "get"):
        return
    sent = data.get("row_version")
    if sent is None or sent == "":
        return
    current = type(instance)._default_manager.filter(pk=instance.pk).values_list("row_version", flat=True).first()
    try:
        sent_int = int(sent)
    except (TypeError, ValueError) as exc:
        raise ConflictError("row_version non valida.") from exc
    if current != sent_int:
        raise ConflictError()


def bump_row_version(instance: Any) -> None:
    if hasattr(instance, "row_version"):
        type(instance)._default_manager.filter(pk=instance.pk).update(row_version=F("row_version") + 1)
        instance.refresh_from_db(fields=["row_version"])


def record_event(
    request: Request | None,
    structure: Structure,
    action: str,
    entity_type: str,
    instance: models.Model | None,
    summary: str = "",
    data: dict[str, Any] | None = None,
) -> None:
    user = getattr(request, "user", None) if request is not None else None
    ChangeEvent.objects.create(
        structure=structure,
        user=user if user is not None and user.is_authenticated else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(instance.pk) if instance is not None and instance.pk else "",
        summary=(summary or f"{action} {entity_type} {instance}")[:300],
        data=data or {},
    )

"""Autenticazione e account: registrazione, accesso, recupero password."""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth import password_validation as pv
from django.contrib.auth.models import User
from django.contrib.auth.tokens import default_token_generator
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.utils.decorators import method_decorator
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import permissions, serializers, status
from rest_framework.authentication import SessionAuthentication
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Role
from .serializers import StructureListSerializer
from .services import get_or_create_personal_structure

GENERIC_LOGIN_ERROR = "Email o password non corrette."


class CsrfSessionAuthentication(SessionAuthentication):
    """Come SessionAuthentication, ma impone il controllo CSRF anche alle richieste anonime
    (login, registrazione, recupero password): evita il login CSRF."""

    def authenticate(self, request: Request) -> Any:
        user = getattr(request._request, "user", None)
        self.enforce_csrf(request)
        if not user or not user.is_active:
            return None
        return (user, None)


class CsrfSessionAuthenticationScheme(OpenApiAuthenticationExtension):
    target_class = "apps.core.auth_views.CsrfSessionAuthentication"
    name = "cookieAuthCsrf"

    def get_security_definition(self, auto_schema: Any) -> dict[str, Any]:
        return {"type": "apiKey", "in": "cookie", "name": "sessionid"}


def user_payload(user: User) -> dict[str, Any]:
    from .models import Membership

    memberships = Membership.objects.filter(user=user).select_related("structure").order_by("structure__name", "id")
    personal = next((m.structure for m in memberships if m.structure.personal_owner_id == user.pk), None)
    return {
        "id": user.pk,
        "email": user.email,
        "full_name": user.first_name,
        "memberships": [
            {
                "structure": {
                    "id": m.structure_id,
                    "name": m.structure.name,
                    "is_demo": m.structure.is_demo,
                    "kind": m.structure.kind,
                },
                "role": m.role,
            }
            for m in memberships
        ],
        "personal_structure": {"id": personal.pk, "name": personal.name} if personal is not None else None,
    }


def validate_new_password(password: str, user: User | None = None) -> None:
    try:
        pv.validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise serializers.ValidationError(list(exc.messages)) from exc


class AuthBase(APIView):
    authentication_classes = [CsrfSessionAuthentication]
    permission_classes = [permissions.AllowAny]
    throttle_scope = "auth"


@extend_schema(responses={204: OpenApiResponse(description="Cookie CSRF impostato")})
class CsrfView(APIView):
    permission_classes = [permissions.AllowAny]

    @method_decorator(ensure_csrf_cookie)
    def get(self, request: Request) -> Response:
        return Response(status=status.HTTP_204_NO_CONTENT)


class RegisterSerializer(serializers.Serializer[Any]):
    email = serializers.EmailField(max_length=150)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=128)
    full_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")

    def validate_email(self, value: str) -> str:
        value = value.strip().lower()
        if User.objects.filter(username__iexact=value).exists() or User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("Esiste già un account con questa email.")
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        candidate = User(username=attrs["email"], email=attrs["email"], first_name=attrs.get("full_name", ""))
        try:
            validate_new_password(attrs["password"], candidate)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"password": exc.detail}) from exc
        return attrs


REGISTRATION_SALT = "brigata.register"


def trial_login_user() -> User | None:
    """L'account dell'accesso di prova (BRIGATA_TRIAL_LOGIN_EMAIL), se configurato, attivo e senza privilegi
    di amministrazione del sito: un account staff o superutente non si apre mai senza password."""
    email = settings.BRIGATA_TRIAL_LOGIN_EMAIL
    if not email:
        return None
    user = User.objects.filter(username__iexact=email, is_active=True).first()
    if user is None or user.is_staff or user.is_superuser:
        return None
    return user


@extend_schema(
    responses={
        200: inline_serializer(
            "AuthConfig",
            {"registration_email_confirmation": serializers.BooleanField(), "trial_login": serializers.BooleanField()},
        )
    }
)
class AuthConfigView(APIView):
    """Pubblico: dice alla pagina di registrazione se la password si sceglie dopo la conferma dell'email
    e alla pagina di accesso se c'è il bottone dell'accesso di prova."""

    permission_classes = [permissions.AllowAny]

    def get(self, request: Request) -> Response:
        return Response(
            {
                "registration_email_confirmation": bool(settings.BRIGATA_REGISTRATION_EMAIL_CONFIRMATION),
                "trial_login": trial_login_user() is not None,
            }
        )


class RegisterRequestSerializer(serializers.Serializer[Any]):
    """Registrazione con conferma via email: nessuna password finché l'indirizzo non è confermato."""

    email = serializers.EmailField(max_length=150)
    full_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")


def _send_registration_mail(email: str, full_name: str) -> None:
    exists = User.objects.filter(username__iexact=email).exists() or User.objects.filter(email__iexact=email).exists()
    base = settings.BRIGATA_PUBLIC_URL.rstrip("/")
    if exists:
        subject = "Brigata: hai già un account"
        message = (
            "Qualcuno ha provato a creare un account Brigata con questo indirizzo, ma ne esiste già uno.\n\n"
            f"Se sei stato tu, accedi da {base}/accedi oppure, se non ricordi la password, "
            f"reimpostala da {base}/password-dimenticata.\n\nSe non sei stato tu, ignora questa email."
        )
    else:
        token = signing.dumps({"email": email, "full_name": full_name}, salt=REGISTRATION_SALT)
        # Nel frammento (#) il token non arriva al server: niente log di accesso, né Referer.
        link = f"{base}/completa-registrazione#token={token}"
        subject = "Brigata: conferma la registrazione"
        message = (
            "Hai chiesto di creare un account Brigata con questo indirizzo.\n\n"
            f"Apri questo link per confermare l'email e scegliere la password:\n{link}\n\n"
            "Il link è valido 24 ore e si usa una volta sola. Se non hai fatto tu la richiesta, ignora questa email."
        )
    send_mail(
        subject=subject,
        message=message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[email],
        fail_silently=True,
    )


@extend_schema(
    request=RegisterSerializer,
    responses={
        201: inline_serializer("AuthUserResponse", {"user": serializers.DictField()}),
        202: inline_serializer("RegistrationRequested", {"detail": serializers.CharField()}),
    },
)
class RegisterView(AuthBase):
    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        self.throttle_scope = "register" if request.method == "POST" else "auth"
        super().initial(request, *args, **kwargs)

    def post(self, request: Request) -> Response:
        if settings.BRIGATA_REGISTRATION_EMAIL_CONFIRMATION:
            return self._request_by_email(request)
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            user = User.objects.create_user(
                username=data["email"],
                email=data["email"],
                password=data["password"],
                first_name=data.get("full_name", "").strip(),
            )
        login(request._request, user)
        return Response({"user": user_payload(user)}, status=status.HTTP_201_CREATED)

    def _request_by_email(self, request: Request) -> Response:
        serializer = RegisterRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        _send_registration_mail(email, serializer.validated_data["full_name"].strip())
        # Stessa risposta in ogni caso: non rivela se l'email è già registrata.
        return Response(
            {
                "detail": (
                    "Se l'indirizzo è valido ti abbiamo inviato un'email: apri il link per completare la registrazione."
                )
            },
            status=status.HTTP_202_ACCEPTED,
        )


class RegisterConfirmSerializer(serializers.Serializer[Any]):
    token = serializers.CharField(max_length=1000)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=128)


@extend_schema(
    request=RegisterConfirmSerializer,
    responses={201: inline_serializer("AuthUserConfirmResponse", {"user": serializers.DictField()})},
)
class RegisterConfirmView(AuthBase):
    def post(self, request: Request) -> Response:
        serializer = RegisterConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        invalid = Response(
            {"detail": "Il link non è valido o è scaduto. Ripeti la registrazione."}, status=status.HTTP_400_BAD_REQUEST
        )
        try:
            payload = signing.loads(
                serializer.validated_data["token"],
                salt=REGISTRATION_SALT,
                max_age=settings.REGISTRATION_LINK_MAX_AGE,
            )
            email = str(payload["email"]).strip().lower()
            full_name = str(payload.get("full_name", ""))
        except (signing.BadSignature, KeyError, TypeError, AttributeError):
            return invalid
        if User.objects.filter(username__iexact=email).exists() or User.objects.filter(email__iexact=email).exists():
            return invalid  # il link vale una volta sola
        password = serializer.validated_data["password"]
        try:
            validate_new_password(password, User(username=email, email=email, first_name=full_name))
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"password": exc.detail}) from exc
        try:
            with transaction.atomic():
                user = User.objects.create_user(username=email, email=email, password=password, first_name=full_name)
        except IntegrityError:  # due conferme insieme dello stesso link
            return invalid
        login(request._request, user)
        return Response({"user": user_payload(user)}, status=status.HTTP_201_CREATED)


class LoginSerializer(serializers.Serializer[Any]):
    email = serializers.CharField(max_length=150)
    password = serializers.CharField(trim_whitespace=False, max_length=128)


@extend_schema(
    request=LoginSerializer,
    responses={200: inline_serializer("AuthUserLoginResponse", {"user": serializers.DictField()})},
)
class LoginView(AuthBase):
    def post(self, request: Request) -> Response:
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = authenticate(
            request._request,
            username=serializer.validated_data["email"].strip().lower(),
            password=serializer.validated_data["password"],
        )
        if user is None:
            return Response({"detail": GENERIC_LOGIN_ERROR}, status=status.HTTP_400_BAD_REQUEST)
        login(request._request, user)
        return Response({"user": user_payload(user)})


@extend_schema(
    request=None,
    responses={
        200: inline_serializer("TrialLoginResponse", {"user": serializers.DictField()}),
        404: OpenApiResponse(description="Accesso di prova non configurato"),
    },
)
class TrialLoginView(AuthBase):
    """Entra con l'account di prova configurato sul server (BRIGATA_TRIAL_LOGIN_EMAIL), senza password."""

    def post(self, request: Request) -> Response:
        user = trial_login_user()
        if user is None:
            return Response({"detail": "Accesso di prova non disponibile."}, status=status.HTTP_404_NOT_FOUND)
        login(request._request, user, backend="django.contrib.auth.backends.ModelBackend")
        return Response({"user": user_payload(user)})


@extend_schema(request=None, responses={204: None})
class LogoutView(AuthBase):
    def post(self, request: Request) -> Response:
        logout(request._request)
        response = Response(status=status.HTTP_204_NO_CONTENT)
        # Su un tablet condiviso: svuota la cache HTTP del sito (foto delle ricette), solo su HTTPS.
        response["Clear-Site-Data"] = '"cache"'
        return response


@extend_schema(
    responses=inline_serializer(
        "Me",
        {
            "id": serializers.IntegerField(),
            "email": serializers.EmailField(),
            "full_name": serializers.CharField(),
            "memberships": serializers.ListField(child=serializers.DictField()),
        },
    )
)
class MeView(APIView):
    def get(self, request: Request) -> Response:
        return Response(user_payload(request.user))  # type: ignore[arg-type]


@extend_schema(request=None, responses={200: StructureListSerializer, 201: StructureListSerializer})
class PersonalRicettarioView(APIView):
    """Crea il ricettario personale dello chef (idempotente: se esiste, lo restituisce con 200)."""

    def post(self, request: Request) -> Response:
        structure, created = get_or_create_personal_structure(request.user)  # type: ignore[arg-type]
        data = StructureListSerializer(structure, context={"roles": {structure.pk: Role.ADMIN}}).data
        return Response(data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class PasswordResetSerializer(serializers.Serializer[Any]):
    email = serializers.EmailField(max_length=150)


@extend_schema(request=PasswordResetSerializer, responses={204: None})
class PasswordResetView(AuthBase):
    def post(self, request: Request) -> Response:
        serializer = PasswordResetSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        user = User.objects.filter(username__iexact=email, is_active=True).first()
        if user is not None and user.has_usable_password():
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = default_token_generator.make_token(user)
            base = settings.BRIGATA_PUBLIC_URL.rstrip("/")
            # Nel frammento (#) il token non arriva al server: niente log di accesso, né Referer.
            link = f"{base}/reimposta-password#uid={uid}&token={token}"
            send_mail(
                subject="Brigata: reimposta la password",
                message=(
                    "Hai chiesto di reimpostare la password di Brigata.\n\n"
                    f"Apri questo link per sceglierne una nuova:\n{link}\n\n"
                    "Il link è valido per un tempo limitato. Se non hai fatto tu la richiesta, ignora questa email."
                ),
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[user.email],
                fail_silently=True,
            )
        # Stessa risposta in ogni caso: non rivela se l'email è registrata.
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetConfirmSerializer(serializers.Serializer[Any]):
    uid = serializers.CharField(max_length=40)
    token = serializers.CharField(max_length=100)
    new_password = serializers.CharField(trim_whitespace=False, max_length=128)


@extend_schema(request=PasswordResetConfirmSerializer, responses={204: None})
class PasswordResetConfirmView(AuthBase):
    def post(self, request: Request) -> Response:
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        invalid = Response(
            {"detail": "Il link non è valido o è scaduto. Richiedine uno nuovo."}, status=status.HTTP_400_BAD_REQUEST
        )
        try:
            user = User.objects.get(pk=force_str(urlsafe_base64_decode(data["uid"])), is_active=True)
        except (User.DoesNotExist, ValueError, TypeError, OverflowError):
            return invalid
        if not default_token_generator.check_token(user, data["token"]):
            return invalid
        try:
            validate_new_password(data["new_password"], user)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"new_password": exc.detail}) from exc
        user.set_password(data["new_password"])
        user.save(update_fields=["password"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordChangeSerializer(serializers.Serializer[Any]):
    old_password = serializers.CharField(trim_whitespace=False, max_length=128)
    new_password = serializers.CharField(trim_whitespace=False, max_length=128)


@extend_schema(request=PasswordChangeSerializer, responses={204: None})
class PasswordChangeView(APIView):
    throttle_scope = "auth"

    def post(self, request: Request) -> Response:
        serializer = PasswordChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user: User = request.user  # type: ignore[assignment]
        if not user.check_password(serializer.validated_data["old_password"]):
            raise serializers.ValidationError({"old_password": ["La password attuale non è corretta."]})
        try:
            validate_new_password(serializer.validated_data["new_password"], user)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"new_password": exc.detail}) from exc
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        update_session_auth_hash(request._request, user)
        return Response(status=status.HTTP_204_NO_CONTENT)

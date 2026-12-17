"""Impostazioni Django per Brigata.

Tutta la configurazione sensibile arriva da variabili d'ambiente (vedi .env.example).
Nessun segreto è salvato nel codice.
"""

from __future__ import annotations

import os
from pathlib import Path

import dj_database_url

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BASE_DIR.parent


def env_bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


DEBUG = env_bool("DJANGO_DEBUG", False)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if DEBUG or os.environ.get("BRIGATA_TESTING") == "1":
        SECRET_KEY = "solo-sviluppo-locale-non-usare-in-produzione"  # noqa: S105
    else:
        raise RuntimeError("DJANGO_SECRET_KEY non impostata: obbligatoria fuori dalla modalità sviluppo.")
elif not DEBUG and os.environ.get("BRIGATA_TESTING") != "1" and (len(SECRET_KEY) < 50 or "cambia" in SECRET_KEY):
    raise RuntimeError(
        "DJANGO_SECRET_KEY troppo corta o ancora quella d'esempio: generane una casuale di almeno 50 caratteri."
    )

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:8000,http://localhost:5173")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "apps.core",
    "apps.catalog",
    "apps.recipes",
    "apps.menus",
    "apps.procurement",
]

MIDDLEWARE = [
    "apps.core.health.HealthzMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "apps.core.admin_throttle.AdminLoginThrottleMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "brigata.urls"

# Il build del frontend (frontend/dist) viene servito da Django/WhiteNoise in produzione.
FRONTEND_DIST = Path(os.environ.get("BRIGATA_FRONTEND_DIST", REPO_ROOT / "frontend" / "dist"))

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "brigata.wsgi.application"

DATABASES = {
    "default": dj_database_url.config(
        default=os.environ.get("DATABASE_URL", "postgres://brigata:brigata@localhost:5432/brigata"),
        conn_max_age=60,
    )
}
# Permette esecuzioni parallele dei test su database di test distinti.
if os.environ.get("BRIGATA_TEST_DB_NAME"):
    DATABASES["default"]["TEST"] = {"NAME": os.environ["BRIGATA_TEST_DB_NAME"]}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "it"
TIME_ZONE = "Europe/Rome"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [p for p in [FRONTEND_DIST] if p.exists()]
WHITENOISE_ROOT = FRONTEND_DIST if FRONTEND_DIST.exists() else None
WHITENOISE_MIMETYPES = {".webmanifest": "application/manifest+json"}
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}

# Foto delle ricette: file in MEDIA_ROOT (volume dedicato in produzione, da includere nei backup).
# Non c'è MEDIA_URL né un percorso /media/ pubblico: le foto si leggono solo dall'API, per i membri.
MEDIA_ROOT = Path(os.environ.get("BRIGATA_MEDIA_ROOT", BASE_DIR / "media"))
# Limite di pixel decodificati da Pillow (protezione da immagini «bomba»); 40 Mpx coprono le foto dei telefoni.
BRIGATA_MAX_IMAGE_PIXELS = int(os.environ.get("BRIGATA_MAX_IMAGE_PIXELS", "40000000"))

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- Sicurezza -------------------------------------------------------------
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
# Il frontend legge il cookie CSRF per inviarlo nell'header X-CSRFToken.
CSRF_COOKIE_HTTPONLY = False
SESSION_COOKIE_AGE = 60 * 60 * 24 * 14
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "same-origin"

if env_bool("DJANGO_SECURE", not DEBUG):
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_SSL_REDIRECT = env_bool("DJANGO_SSL_REDIRECT", True)
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = int(os.environ.get("DJANGO_HSTS_SECONDS", "3600"))
    # Sottodomini e preload dipendono dal dominio di chi installa (la preload list è difficile da revocare):
    # disattivati di default, attivabili da ambiente. Per questo i relativi avvisi sono silenziati.
    SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool("DJANGO_HSTS_INCLUDE_SUBDOMAINS", False)
    SECURE_HSTS_PRELOAD = env_bool("DJANGO_HSTS_PRELOAD", False)
    SILENCED_SYSTEM_CHECKS = ["security.W005", "security.W021"]
    SECURE_SSL_REDIRECT_EXEMPT = [r"^healthz$"]
    SECURE_REDIRECT_EXEMPT = [r"^healthz$"]

# --- Cache ----------------------------------------------------------------
# I limiti di frequenza (throttle) usano la cache: in produzione deve essere condivisa tra i worker
# gunicorn, quindi si usa una tabella del database (creata da `createcachetable` all'avvio).
if DEBUG or os.environ.get("BRIGATA_TESTING") == "1":
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "brigata_cache"}}

# --- Amministrazione Django ---------------------------------------------------
# Percorso dell'admin configurabile per ridurre il rumore dei tentativi automatici.
ADMIN_URL = os.environ.get("DJANGO_ADMIN_URL", "admin/").strip("/") + "/"

# --- Email (recupero account) ---------------------------------------------
EMAIL_BACKEND = os.environ.get("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "Brigata <no-reply@localhost>")
EMAIL_FILE_PATH = os.environ.get("DJANGO_EMAIL_FILE_PATH", "")  # solo per il backend «filebased» (prove locali)
# Registrazione con conferma via email: la risposta non rivela se l'indirizzo ha già un account e la password si sceglie
# aprendo il link ricevuto. Di default si attiva da sola se è configurato un server SMTP (EMAIL_HOST); senza posta
# la registrazione resta immediata (e dice se l'email esiste già).
BRIGATA_REGISTRATION_EMAIL_CONFIRMATION = env_bool("BRIGATA_REGISTRATION_EMAIL_CONFIRMATION", bool(EMAIL_HOST))
REGISTRATION_LINK_MAX_AGE = 24 * 60 * 60
BRIGATA_PUBLIC_URL = os.environ.get("BRIGATA_PUBLIC_URL", "http://localhost:8000")
# Accesso di prova (solo istanze private, es. dentro una VPN): se impostato, la pagina di accesso mostra un bottone
# che entra con questo account senza password. Vuoto = disattivato. Mai su un'istanza pubblica.
BRIGATA_TRIAL_LOGIN_EMAIL = os.environ.get("BRIGATA_TRIAL_LOGIN_EMAIL", "").strip().lower()
# I link di recupero password scadono dopo un'ora.
PASSWORD_RESET_TIMEOUT = 60 * 60

# --- API -------------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "auth": os.environ.get("BRIGATA_AUTH_THROTTLE", "20/min"),
        "members": os.environ.get("BRIGATA_MEMBERS_THROTTLE", "30/min"),
        # aggiunta di un membro per email (rivela se l'email ha un account): molto più stretto di «members»
        "members_add": os.environ.get("BRIGATA_MEMBERS_ADD_THROTTLE", "20/hour"),
        # Importazioni (Word/CSV) ed esportazioni del ricettario: operazioni costose in CPU e memoria.
        # registrazione: senza SMTP la risposta rivela se l'email esiste; il limite per IP rallenta l'enumerazione
        "register": os.environ.get("BRIGATA_REGISTER_THROTTLE", "30/hour"),
        "heavy": os.environ.get("BRIGATA_HEAVY_THROTTLE", "20/min"),
    },
    # Numero di proxy fidati davanti all'app (1 con Caddy): serve a ricavare l'IP reale per i limiti di frequenza.
    # Senza proxy il valore è 0 e si usa REMOTE_ADDR. Attenzione: con None DRF si fiderebbe di X-Forwarded-For
    # (inviato dal client) e i limiti sarebbero aggirabili cambiando intestazione a ogni richiesta.
    "NUM_PROXIES": int(os.environ.get("BRIGATA_NUM_PROXIES") or 0),
    "COERCE_DECIMAL_TO_STRING": True,
    "EXCEPTION_HANDLER": "apps.core.exceptions.api_exception_handler",
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Brigata API",
    "DESCRIPTION": "API per pianificazione menu e ordini delle cucine d'albergo.",
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "ENUM_NAME_OVERRIDES": {
        "ServiceTypeEnum": "apps.core.models.ServiceType",
        "CourseEnum": "apps.core.models.Course",
        "UnitEnum": "apps.core.units.Unit",
        "RecipeLineUnitEnum": "apps.recipes.models.LINE_UNIT_CHOICES",
        "PlanningModeEnum": "apps.core.models.PlanningMode",
        "StructureKindEnum": "apps.core.models.StructureKind",
        "CycleKindEnum": "apps.menus.models.CycleKind",
    },
}

# --- Log: niente dati sensibili, formato compatto ---------------------------
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "%(asctime)s %(levelname)s %(name)s %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": os.environ.get("DJANGO_LOG_LEVEL", "INFO")},
    "loggers": {
        # Evita di loggare corpi delle richieste o parametri SQL in produzione.
        "django.db.backends": {"level": "WARNING"},
    },
}

from pathlib import Path
from hashlib import sha256
import os
from django.core.exceptions import ImproperlyConfigured

ROOT = Path(__file__).resolve().parents[2]
CLOUD = os.getenv("CASHMERE_CLOUD") == "1"
if CLOUD:
    def required(name):
        value = os.getenv(name)
        if not value or not value.strip():
            raise ImproperlyConfigured(f"Missing {name}")
        return value

    PASSWORD = required("PGPASSWORD")
    SECRET_KEY = required("DJANGO_SECRET_KEY")
    WX_APPID = required("WX_APPID")
    ALLOWED_HOSTS = [h.strip() for h in required("DJANGO_ALLOWED_HOSTS").split(",") if h.strip()]
    if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS or len(SECRET_KEY) < 50:
        raise ImproperlyConfigured("Set explicit service hosts and a random key of at least 50 characters")
else:
    PASSWORD = (ROOT / ".local/pg.pass").read_text().strip()
    SECRET_KEY = sha256(("demo:" + PASSWORD).encode()).hexdigest()
    ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
INSTALLED_APPS = ["rest_framework", "trace"]
ROOT_URLCONF = "core.cloud_urls" if CLOUD else "core.urls"
TIME_ZONE = "Asia/Shanghai"
USE_TZ = True
MIDDLEWARE = ["django.middleware.common.CommonMiddleware"]
DATABASES = {"default": {
    "ENGINE": "django.db.backends.postgresql", "NAME": "cashmere_demo",
    "USER": "linen", "PASSWORD": PASSWORD, "HOST": "127.0.0.1", "PORT": 55476,
    "CONN_HEALTH_CHECKS": True, "CONN_MAX_AGE": 0,
    "OPTIONS": {"pool": {"min_size": 0, "max_size": 8, "timeout": 3}, "connect_timeout": 3,
                "options": "-c search_path=public,cashmere -c statement_timeout=8000"},
}}
if CLOUD:
    MIDDLEWARE.insert(0, "django.middleware.security.SecurityMiddleware")
    DATA_UPLOAD_MAX_MEMORY_SIZE = 16384
    DATABASES["default"].update(
        NAME=required("PGDATABASE"), USER=required("PGUSER"),
        HOST=required("PGHOST"), PORT=int(os.getenv("PGPORT", "5432")))
    sslmode = os.getenv("PGSSLMODE", "require")
    if sslmode not in ("require", "verify-ca", "verify-full") and not (
            sslmode == "disable" and DATABASES["default"]["HOST"] in ("127.0.0.1", "localhost")):
        raise ImproperlyConfigured("Remote PostgreSQL requires TLS")
    DATABASES["default"]["OPTIONS"]["sslmode"] = sslmode
REST_FRAMEWORK = {
    "UNAUTHENTICATED_USER": None, "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
}

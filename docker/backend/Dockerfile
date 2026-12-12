# 3K Kampüs LMS — Django backend (dev + prod targets)
# Build context: repository root

FROM python:3.12-slim-bookworm AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

# postgresql-client — pg_dump/pg_restore sürümü DB container ile uyumlu olmalı (PG 17)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    gnupg \
    && install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
       | gpg --dearmor -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
       > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    postgresql-client-17 \
    libjpeg62-turbo-dev \
    zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt \
    && python -m playwright install chromium \
    && python -m playwright install-deps chromium

# ─── Development: runserver + bind-mounted source ───────────────────────────
FROM base AS dev

COPY docker/backend/entrypoint.dev.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

WORKDIR /app/backend

EXPOSE 8000
ENTRYPOINT ["/entrypoint.sh"]

# ─── Production: gunicorn + baked source ────────────────────────────────────
FROM base AS prod

COPY backend /app/backend
COPY docker/backend/entrypoint.prod.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

WORKDIR /app/backend

EXPOSE 8000
ENTRYPOINT ["/entrypoint.sh"]
# gthread: SSE (/api/communication/events/stream/) bağlantısı worker'ı değil thread'i
# tutar; sync worker'da birkaç açık sekme tüm worker'ları kilitleyip 503 üretiyordu.
CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", \
     "--worker-class", "gthread", "--workers", "3", "--threads", "8", "--timeout", "120"]


# ─── Production communication scheduler ────────────────────────────────────
FROM prod AS communication-cron

RUN apt-get update && apt-get install -y --no-install-recommends cron util-linux \
    && rm -rf /var/lib/apt/lists/*

COPY deploy/cron/lms-iletisim /etc/cron.d/lms-iletisim
COPY docker/backend/entrypoint.communication-cron.sh /entrypoint.communication-cron.sh
RUN sed -i \
    -e 's|LMS_ROOT=/var/www/lms|LMS_ROOT=/app|' \
    -e 's|"$LMS_ROOT/venv/bin/python"|/usr/local/bin/python|g' \
    -e 's| lms | root |g' /etc/cron.d/lms-iletisim \
    && chmod 0644 /etc/cron.d/lms-iletisim

# Otomatik yedek: aynı şablon, Docker yollarıyla. Kilit dizini backend ile paylaşılan
# lock_prod hacmidir; panelden başlatılan yedek ile cron birbirini dışlar.
COPY deploy/cron/lms-yedekleme /etc/cron.d/lms-yedekleme
RUN sed -i \
    -e 's|/var/www/lms/venv/bin/python|/usr/local/bin/python|g' \
    -e 's|/var/www/lms|/app|g' \
    -e 's| lms | root |g' \
    -e '/^PATH=/a LMS_LOCK_DIR=/var/lock/lms\nLMS_BACKUP_LOCK=/var/lock/lms/lms-backup.lock' \
    /etc/cron.d/lms-yedekleme \
    && chmod 0644 /etc/cron.d/lms-yedekleme \
    && mkdir -p /var/lock/lms

ENTRYPOINT ["/bin/bash", "/entrypoint.communication-cron.sh"]
CMD ["cron", "-f"]

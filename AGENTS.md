# AGENTS.md

## Cursor Cloud specific instructions

This repo is a multi-tenant LMS ("3K Kampüs LMS"): a **Django 5.2 + PostgreSQL** backend
and a **Next.js 14 (App Router)** frontend.

### Which backend is the real one
There are two Django entrypoints in the tree. Only one is current:
- **Use `backend/` with `config.settings`** (run via `backend/manage.py`). This is the full,
  frontend-integrated backend (URLs in `backend/config/urls.py`: `/auth/`, `/api/coaching/`,
  `/api/ogrenci-kayit/`, `kurum-yonetimi/api/`, etc.). `config.settings` defaults to
  `config.settings.development` via `DJANGO_ENV` (`development`/`demo`/`test`/`production`).
- The root `manage.py` + `core/settings.py` is **legacy** and does not load as-is; ignore it.

### Which database is live (do not mix)
- **Docker açıkken (port 8000 = Docker):** canlı veri `localhost:5433` (compose `lms-dev`, user `lms`).
  Host `backend/manage.py migrate` bu porta yönlenir. Tercih: `./scripts/docker-manage.sh migrate`.
  Homebrew `localhost:5432` / `lms_db` **kullanılmıyor** — oraya migrate etme.
  Native Homebrew için `LMS_USE_HOST_DB=1`. `DJANGO_ENV=test` host test DB'sinde kalır.
- **Native (Docker kapalı):** PostgreSQL önce ayağa kalkmalı (`sudo pg_ctlcluster 16 main start`).
  DB: `lms_db`, user `taner` (şifresiz), `localhost:5432`. Testler: `test_lms_db`.
- **Demo database** (separate from live data): `DJANGO_ENV=demo`, default DB `lms_demo_db`.
  Setup: `cd backend && DJANGO_ENV=demo python manage.py setup_demo_database --seed --create-admin`
  Run: `DJANGO_ENV=demo python manage.py runserver 0.0.0.0:8000` or `./scripts/run-demo.sh`.
  Demo seed/purge API is blocked unless `DEMO_DATABASE_ALLOWED=True` (demo env only).
  See [docs/deployment/demo-database.md](docs/deployment/demo-database.md).
- **Production deploy:** `./backend/scripts/deploy-production.sh` — git pull, migrate, collectstatic, frontend build, service restart. See [docs/deployment/production-deploy.md](docs/deployment/production-deploy.md).
- **Backend** (port 8000), from `backend/`:
  `python manage.py migrate` then `python manage.py runserver 0.0.0.0:8000`
- **Frontend** (port 3000), from `frontend/`: `npm run dev`
  The frontend proxies API calls same-origin via `app/api/[...path]/route.ts` to `http://localhost:8000`.

### Docker (optional — native workflow unchanged)
- Dev: `cp .env.docker.example .env.docker` then `./scripts/docker-dev.sh` (see [docs/deployment/docker.md](docs/deployment/docker.md))
- Manage.py in the running stack: `./scripts/docker-manage.sh migrate` (or `shell`, `showmigrations`, …)
- Prod: `cp .env.production.docker.example .env.production.docker` then `./scripts/docker-prod-deploy.sh`
- Compose files: `docker-compose.dev.yml`, `docker-compose.prod.yml` — ports 5433/3000/8000 (dev); prod HTTP default 8080
- Docker volume ≠ Homebrew `lms_db`. systemd/Hetzner (`deploy-production.sh`) is unaffected until you switch.

### Non-obvious gotchas
- **Browser login over http:** `development.py` uses `SESSION_COOKIE_SAMESITE='Lax'` and
  `CSRF_COOKIE_SAMESITE='Lax'` so cookies work on plain `http://localhost`. Do not set
  `SameSite=None` without `Secure=True` — Chrome rejects those cookies and breaks login/session.
- **Running Django tests:** `apps` under `backend/` is a namespace package (no `__init__.py`).
  Test settings therefore use `config.test_runner.LmsTestRunner`, which pins unittest's discovery
  root to `backend/` so modules keep their real `apps.*` names. Without it, discovery imports the
  same models twice (`apps.coaching.…` and `coaching.…`) and Django raises "Conflicting models".
  Both label styles work: `DJANGO_ENV=test python manage.py test apps/finans` and
  `... test apps.finans.tests.test_financial_account`. Whole suite:
  `DJANGO_ENV=test python manage.py test $(ls -d apps/*/)` (`apps` alone is not importable).
  Do NOT add `backend/apps/__init__.py` — it changes import resolution.
  Every `tests/` directory **must** contain an `__init__.py`; Python 3.11+ discovery silently
  skips namespace-package test dirs, so missing files mean whole modules never run.
- **Gunicorn worker class:** İletişim modülü SSE kullanır
  (`/api/communication/events/stream/`). Sync worker'da açık her stream bir worker'ı süresi
  boyunca tutar; 3 worker ile birkaç açık sekme `WORKER TIMEOUT` + tüm isteklere 503 üretir.
  Canlıda `--worker-class gthread --threads 8` şart (bkz. docs/deployment/production-deploy.md).
  Worker başına eşzamanlı stream `COMMUNICATION_SSE_MAX_STREAMS` (varsayılan 4) ile sınırlı;
  sınır dolunca istemci `fallback` olayı alıp yoklamaya geçer.
- **`apps.rapor` stub:** `config/settings/base.py` lists `apps.rapor` in `INSTALLED_APPS`, but the
  module does not ship in the repo (reporting actually lives in `apps.finans`). A minimal empty app
  package exists at `backend/apps/rapor/` so the backend can boot; leave it in place.
- **Missing dependency:** `python-dateutil` is imported (e.g. `apps.takvim`) but was absent from
  the original `requirements.txt`; it is now listed there and in the startup update script.
- **PDF raporları (Playwright):** Gelir/Gider, Cari ve Gün Sonu PDF dışa aktarma Chromium
  gerektirir (`playwright` pip paketi yeterli değil; tarayıcı binary ayrı indirilir).
  İlk kurulum veya playwright güncellemesinden sonra `backend/` venv ile:
  `python -m playwright install chromium` ve Linux'ta `python -m playwright install-deps chromium`
  (root/sudo gerekebilir). `deploy-production.sh` ve `docker/backend/Dockerfile` bunu otomatik dener.
  Hata: `Executable doesn't exist at .../ms-playwright/chromium_headless_shell-*` → yukarıdaki komutları çalıştırın.

### Lint / test / build commands
- Backend tests: `cd backend && DJANGO_ENV=test python manage.py test apps/finans` (202 tests);
  `apps/personel` (161+ tests); tüm suite: `cd backend && DJANGO_ENV=test python manage.py test $(ls -d apps/*/)`.
- Frontend lint: `cd frontend && npm run lint` (note: a pre-existing config error about an
  undefined `@typescript-eslint/no-var-requires` rule causes a non-zero exit; this is not an env issue).
- Frontend build: `cd frontend && npm run build`; dev: `npm run dev`.

### Hello-world sanity check (no browser needed)
Create an institution through the running backend and confirm it persists:
`curl -X POST localhost:8000/kurum-yonetimi/api/kurum/ -H 'Content-Type: application/json' -d '{"ad":"Demo","kod":"DEMO"}'`
then `curl localhost:8000/api/legacy/index/` should report an increased `total_kurumlar`.

### Resmi tatiller (Takvim)

Google “Türkiye'deki Tatiller” senkronu günde bir çalışır (kurum bazında 24s cache). Genel Takvim açılınca `POST /takvim/api/resmi-tatiller/ensure/` tetiklenir; ayrıca cron:

```bash
# günde bir, örn. 02:00
cd backend && DJANGO_ENV=production python manage.py sync_resmi_tatiller --all
```

Docker: `docker compose exec backend python manage.py sync_resmi_tatiller --all`

Ayar UI: `/admin/takvim/resmi-tatiller` (özel ders Tatil/Devam kararları burada).

### Personel Sözleşmeleri cron

| Command | Purpose | Suggested cron |
|---------|---------|----------------|
| `python manage.py expire_personel_contracts --dry-run` | Bitiş tarihi geçmiş `AKTIF` sözleşmeleri listeler (`--apply` ile `SURESI_DOLMU` durumuna geçirir) | Daily 00:15 (`--apply` öncesi operatör onayı) |
| `python manage.py audit_payroll_integrity` | Sözleşme-bordro-avans bütünlük denetimi (varsayılan dry-run) | Haftalık / gerektikçe |

### WhatsApp / İletişim cron (Faz 4–5)

Background workers are management commands by default; optional Celery + Redis when `CELERY_BROKER_URL` is set.

| Command | Purpose | Suggested cron |
|---------|---------|----------------|
| `python manage.py process_communication_queue` | Sends queued WhatsApp/SMS outbound messages | Every 1 min |
| `python manage.py check_conversation_sla` | Marks unanswered coach threads as NEEDS_SUPPORT (default 30 min) | Every 1 min |
| `python manage.py send_payment_reminders --send` | Manuel taksit hatırlatması. Bayrak yoksa göndermez. Ekrandan tekli/toplu gönderim esastır | Zamanlanmaz |
| `python manage.py send_gun_sonu_reports` | Saat gelen gün sonu raporlarını (özet / detay / ikisi) yetkililere gönderir (`--dry-run`, `--date`) | Every 5 min |
| `python manage.py send_birthday_wishes` | Doğum günü olan öğrencilere IMAGE Meta/şablon + havuz görseli gönderir (`--dry-run`, `--date`, `--kurum-id`) | Daily 00:01 |
| `python manage.py archive_campaign_deliveries --days 180 --purge-archive-days 730` | Bitmiş kampanyaların teslimat satırlarını arşivler (MessageStatusEvent silinir, Message korunur), eski arşivi siler (`--dry-run`, `--delete-messages`) | Weekly 03:45 |
| `python manage.py purge_communication_logs --days 90` | CommunicationLog + RawWebhookEvent temizliği (`--keep-failed`, `--dry-run`) | Daily 03:30 |
| `python manage.py backfill_conversation_names` | Sohbetlerde görünen kişi adını `contact_name` alanına yazar (istek başına canlı eşleme yapılmasın diye) — `--kurum-id`, `--dry-run` | Tek seferlik / gerektikçe |

Run from `backend/` with appropriate `DJANGO_ENV`. Module hooks (görüşme, ödev, sınav, devamsızlık) enqueue only; delivery requires `process_communication_queue` (cron) or Celery worker.

**Celery (optional):** Set `CELERY_BROKER_URL` + `CELERY_RESULT_BACKEND` (Redis). Start `celery -A config worker -l info`. Campaign confirm and manual payment reminders dispatch `communication.process_outbound_queue` async. Without Redis/Celery, cron fallback above is sufficient.

**Production setup:** See [docs/deployment/server-setup-plan.md](docs/deployment/server-setup-plan.md) — ilk sunucu kurulum planı; [docs/deployment/production-deploy.md](docs/deployment/production-deploy.md) — güncelleme deploy script'i.

**Local dev (incoming messages):** See [docs/deployment/whatsapp-local-dev.md](docs/deployment/whatsapp-local-dev.md) — ngrok tunnel to `backend:8000`, Meta webhook callback.

### Zorunlu Ortak UI Bileşenleri (Admin Portal — tekrar sorma, doğrudan kullan)

Admin Portal'da (`frontend/app/coach/**` ve `frontend/components/coach/**` **hariç**) yeni sayfa, form veya modal geliştirirken/düzenlerken her zaman aşağıdaki ortak bileşenleri kullan:

| İhtiyaç | Zorunlu Bileşen / Yardımcı | Kullanma |
|---|---|---|
| Tarih seçici (`GG.AA.YYYY` + otomatik nokta + yıl/ay seçici) | `AppDatePicker` (`@/components/ui/AppDatePicker` veya `@/components/ui`) | Ham `<input type="date">`, `react-datepicker`, ham AntD `DatePicker` |
| Açılır seçim listesi | `AuraSelect` (`@/app/ogrenciler/[id]/components/AuraSelect`) | Ham `<select>` (Aura formlarda) |
| Benzersiz TC / Telefon çakışma kontrolü | `useKimlikLookup` + `KisiBulunduModal` (`@/components/kimlik/KisiBulunduModal`) + `validateTcKimlik` / `resolveConflictResetField` (`@/lib/kimlik-form-utils`) | Özel mükerrer uyarı modalı veya ham `fetch` |
| Kaydedilmemiş değişiklik uyarısı | `useUnsavedChangesGuard` + `UnsavedChangesModal` | `window.confirm` |
| Telefon formatlama (`0XXX XXX XX XX`) | `formatPhone` / `normalizeTrPhoneDigits` (`@/lib/phone-format`) | Elle `(5XX)...` veya `+90` parçalama |
| İsim & adres Türkçe büyük/küçük harf | `formatNameInputTr` / `formatAddressInputTr` / `toTitleCaseTr` (`@/lib/text-format`) | Kopyala-yapıştır `titleCase` fonksiyonları |

Tüm ortak bileşenler **Açık & Koyu tema** (`html[data-admin-theme="dark"]`) ve **`320px → 2560px` responsive** kurallarına uymalıdır.


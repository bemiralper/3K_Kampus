# GitHub Akışı (Docker Test → GitHub → Canlı)

Bu belge lokal Docker testinden GitHub'a gönderime ve canlı sunucuya aktarıma kadar olan standart akışı özetler.

---

## 1. Lokal Docker Üzerinde Test

1. Docker Desktop'ı başlatın ve geliştirme yığınını ayağa kaldırın:
   ```bash
   ./scripts/docker-dev.sh
   ```
   - Uygulama: http://localhost:3000
   - Backend: http://localhost:8000
   - PostgreSQL: `localhost:5433`
2. Container içinde migration / test çalıştırma:
   ```bash
   ./scripts/docker-manage.sh migrate

   # Backend testleri (container içindeki DB ile)
   docker compose -f docker-compose.dev.yml exec backend env \
     DJANGO_ENV=test TEST_DB_NAME=lms_db TEST_DB_HOST=db TEST_DB_USER=lms TEST_DB_PASSWORD=lms \
     python manage.py test --noinput apps/finans
   ```
   > Not: `backend/config/settings/test.py` `TEST_DB_HOST`, `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_PORT` ve `TEST_DB_NAME` değişkenlerini okur; native Mac ortamında varsayılan (`taner` / `localhost:5432`) aynen korunur.

---

## 2. GitHub'a Gönderme

- Repo remote: `git@github.com:bemiralper/3K_Kampus.git` (SSH kimliği aktif: `bemiralper`).
- Terminalde `gh` CLI kullanacaksanız ve token süresi dolmuşsa bir kez yenileyin:
  ```bash
  gh auth login -h github.com
  ```
- Önerilen dal akışı:
  ```bash
  git checkout main
  git pull origin main
  git checkout -b feat/degisiklik-adi
  # ... değişiklik ve testler ...
  git status   # geçici dosya / kopya dosya olmadığını kontrol edin
  git add <dosyalar>
  git commit -m "feat(...): kısa açıklama"
  git push -u origin feat/degisiklik-adi
  ```
- GitHub'da PR açıldığında (`.github/pull_request_template.md` otomatik gelir) ve `main` dalına push yapıldığında `.github/workflows/ci.yml` otomatik çalışır:
  - **Backend**: PostgreSQL 17 üzerinde `manage.py check`, bekleyen migration uyarısı (`makemigrations --check --dry-run`) ve tam Django test paketi
  - **Frontend**: `npx tsc --noEmit` ve `npm run build`
  - **Docker**: `docker-compose.dev.yml` ve `docker-compose.prod.yml` yapılandırma doğrulaması

### Önerilen GitHub Repo Ayarları (`Settings → Branches`)
`main` dalı için branch protection kuralı eklemeniz önerilir:
- **Require a pull request before merging** (opsiyonel; tek kişi çalışırken kapatılabilir)
- **Require status checks to pass before merging**:
  - `Backend (Django Check & Tests)`
  - `Frontend (TypeScript & Next.js Build)`
  - `Docker Compose Validation`

---

## 3. Canlıya Aktarım (Production)

Canlı sunucu kurulumu için iki yol da hazırdır:

### Yöntem A — Sunucudan doğrudan (mevcut yöntem)
```bash
ssh <kullanici>@<sunucu>
cd /var/www/lms
export LMS_BACKEND_SERVICE=lms-backend
export LMS_FRONTEND_SERVICE=lms-frontend
./backend/scripts/deploy-production.sh
```
Detaylar: [production-deploy.md](./production-deploy.md)

### Yöntem B — GitHub Actions üzerinden tek tıkla deploy
[`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml) dosyası eklidir (**Actions → Deploy to Production → Run workflow**).

Aktifleştirmek için GitHub repo'da **Settings → Secrets and variables → Actions** altına şunları ekleyin:

**Secrets (Zorunlu):**
- `PROD_HOST`: Canlı sunucu IP veya alan adı
- `PROD_USER`: SSH kullanıcı adı (ör. `root` veya `lms`)
- `PROD_SSH_KEY`: Sunucuya bağlanan private SSH anahtarı

**Secrets (Opsiyonel):**
- `PROD_PORT`: SSH portu (varsayılan `22`)
- `PROD_KNOWN_HOSTS`: Sunucu SSH host key satırı (`ssh-keyscan` çıktısı)

**Variables (Opsiyonel):**
- `LMS_APP_ROOT`: Sunucudaki proje kökü (varsayılan `/var/www/lms`)
- `LMS_BACKEND_SERVICE`: Backend systemd unit adı (varsayılan `lms-backend`)
- `LMS_FRONTEND_SERVICE`: Frontend systemd unit adı (varsayılan `lms-frontend`)

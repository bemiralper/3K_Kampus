# 01 — Eklenti, MCP ve Araç Envanteri

**Hedef:** Akademik/Planlama (`docs/audits/akademik-planlama/`)  
**Tarih:** 28 Aralık 2026  
**Mod:** MOD 2 (Denetim → Başlangıç Raporu → Düzeltme → Doğrulama)

## 1. Erişilebilir Araç Durum Matrisi

| Araç / Eklenti | Kurulu | Etkin | Bağlı | Yetkili | Denetimde Kullanıldı | Gerçek Çağrı / Hedef / Kanıt / Kısıt |
|---|---|---|---|---|---|---|
| **Docker CLI (`docker ps`, `exec`, `logs`)** | Evet | Evet | Evet | Evet (sandbox dışı) | Evet | `lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1` doğrulandı; `makemigrations academic --check`, `showmigrations`, izole test DB (`test_lms_planlama_audit`), salt okunur şema/constraint/TZ sorguları, backend & frontend log incelemesi yapıldı. |
| **PostgreSQL (`lms_db` metadata + `test_lms_planlama_audit`)** | Evet | Evet | Evet | Evet | Evet | Salt okunur `information_schema` / `pg_indexes` / `pg_stat_user_tables` / `table_constraints` ve `current_setting('timezone')` okundu. Canlı öğrenci/veli/öğretmen verisi okunmadı veya değiştirilmedi. |
| **Django Test Runner (`LmsTestRunner`)** | Evet | Evet | Evet | Evet | Evet | `DJANGO_ENV=test TEST_DB_NAME=test_lms_planlama_audit python manage.py test apps/academic --keepdb` çalıştırıldı: **160 test (157 geçti, 3 başarısız)**. |
| **TypeScript (`npx tsc --noEmit`)** | Evet | Evet | Evet | Evet | Evet | `frontend/` içinde çalıştırıldı: **0 hata (`TSC_OK`)**. |
| **Git (`git log`, `git status`, `git diff`)** | Evet | Evet | Evet | Evet | Evet | `HEAD 40e38cde`; başlangıçtaki **254** çalışma ağacı değişikliği kaydedildi ve korundu. |
| **Built-in Browser Subagent (`f8acf4f6-...`)** | Evet | Evet | Evet | Evet | Devam ediyor | `http://localhost:3000/akademik-planlama/...` üzerinde salt okunur fonksiyonel, konsol/ağ, 320→2560px responsive, koyu tema ve erişilebilirlik taraması yürütülüyor. |
| **Dosya / Arama Araçları (`read_file`, `grep`, `find`)** | Evet | Evet | Evet | Evet | Evet | `program_grid.py`, `manual_placement_service.py`, `teacher_availability_service.py`, `schedule_version.py`, `schedule_template.py`, `weekly_cycle.py`, `scheduler.py`, `schedule_export.py`, `class_lesson_plan.py`, `permissions.py`, `sube_context.py`, `teacher_write_scope.py`, `shared/sube_access.py`, `akademik-routes.ts`, `akademikTabPages.tsx`, `ProgramKurulumuClient.tsx`, `StepZamanYapisi.tsx` incelendi. (`rg` sandbox'ta engelli; `grep` ile devam edildi.) |
| **`gdrive` (OAuth)** | Evet | Evet | Evet (`tnralper@gmail.com`) | Evet | Hayır (kapsam dışı) | Yerel denetim raporu Google Drive yüklemesi gerektirmiyor; gizlilik/kısıt gereği dış servise kod/ekran görüntüsü yüklenmedi. |
| **`stitch` (API key / `StitchMCP`)** | Evet | Evet | Evet | Evet | Hayır (kapsam dışı) | MOD 2 kapsamında yeniden tasarım yapılmayacağı için kullanılmadı. |
| **`coderabbit` eklentisi / MCP** | Evet | Evet | **Hayır** (giriş bekleniyor) | Hayır | Hayır | `list_plugin_accounts` çıktısına göre oturum açılmamış; yeni bağlantı/izin açılmadı. |
| **`chrome-devtools` / `playwright` MCP** | Evet (lazy) | Evet | — | — | Hayır (eşdeğer kullanıldı) | Yerleşik kimlik doğrulamalı `browser` subagent aktif oturumla eşdeğer UI/ağ/konsol/responsive taramasını yürütüyor. |
| **`sentry_sentry` MCP** | Evet (lazy) | Evet | — | — | Hayır (yerel kapsam) | Bu denetim yerel Docker geliştirme ortamına ve izole test DB'ye odaklandı. |
| **`mobbin_mobbin` / `context7_context7` / `google-developer-knowledge`** | Evet (lazy) | Evet | — | — | Hayır (kapsam dışı) | Tasarım referansı veya harici doküman araması MOD 2 hata denetimi için gerekli görülmedi. |

## 2. Güvenlik ve İzolasyon Doğrulaması
- **Backend ortamı (`lms-dev-backend-1`):** `DJANGO_ENV=development`, `DB_HOST=db`, `DB_PORT=5432`, `DB_NAME=lms_db`, `DJANGO=4.2.9`, `CELERY_SET=False`, `REDIS_SET=False`, `STORAGE=local`. (Sırlar yazdırılmadı.)
- **Test DB izolasyonu:** Tüm backend testleri `DJANGO_ENV=test` ve ayrı `TEST_DB_NAME=test_lms_planlama_audit` veritabanında çalıştırıldı; `config/settings/test.py` üretim `DB_*` değişkenlerini okumaz.
- **Kişisel veri:** Canlı öğrenci, veli veya öğretmen kaydı okunmadı; tüm testler sentetik kayıtlarla çalıştırıldı.
- **Dış yan etkiler:** `EMAIL_BACKEND=locmem`, WhatsApp test/stub adaptörü; canlıya dağıtım veya gerçek mesaj gönderimi yapılmadı.

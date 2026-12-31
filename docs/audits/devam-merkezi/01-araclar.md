# 01 — Eklenti, MCP ve Araç Envanteri (`devam-merkezi`)

Tarih: `2026-12-30` · Mod: `MOD 2` · Kapsam: **Devam Takibi / Devam Merkezi**.

## 1. Kurulu, Bağlı, Yetkili ve Çalıştırılan Araçlar

| Araç / Eklenti / MCP | Kurulu | Etkin | Bağlı | Yetkili | Kullanıldı | Somut Çağrı / Hedef / Kanıt / Kısıt |
| --- | --- | --- | --- | --- | --- | --- |
| Terminal (`run_command`, zsh) | Evet | Evet | Evet | Evet | Evet | `git status`, `find`, `grep`, `npx tsc --noEmit`, `npx eslint`, `curl` unauth probe |
| Docker CLI (`lms-dev-*`) | Evet | Evet | Evet | Evet (sandbox dışı) | Evet | `docker ps`, `docker exec lms-dev-backend-1` testler/migration/EXPLAIN, `docker exec lms-dev-db-1 psql` salt okunur şema/bütünlük |
| Django Test Runner (izole PG 17) | Evet | Evet | Evet | Evet | Evet | `DJANGO_ENV=test TEST_DB_NAME=test_lms_devam_merkezi_audit python manage.py test --keepdb ...` → **101/101 OK** (`3.67s`) |
| Playwright CLI (`frontend/node_modules/playwright`) | Evet | Evet | Evet | Evet | Evet | `e2e/attendance-center.spec.ts` (**14/16 PASS, 2 FAIL**) + `scratch/audit_ui_sweep.mjs` (Chromium 320–2560px + `390×844` + açık/koyu tema + ARIA) |
| `chrome-devtools` MCP | Evet | Evet | Evet | Evet | Evet | `list_pages`, `navigate_page` (`http://localhost:3000/admin/yoklama`), `list_console_messages`, `list_network_requests`, `take_snapshot` |
| `playwright` MCP | Evet | Evet | Evet | Evet | Evet | `browser_run_code_unsafe` (`390×844` `/admin/yoklama` yönlendirme testi; istemci yönlendirmesi nedeniyle `Execution context was destroyed` kaydedildi) |
| `sentry_sentry` MCP | Evet | Evet | Evet | Evet (`tnralper@gmail.com`) | Evet | `whoami`, `find_organizations` (`3k-kampus`), `find_projects` (3 proje), `search_issues` (`attendance`, `yoklama`, `devam`, `attendance-followup`) — salt okunur; açık çözümlenmemiş runtime hatası yok |
| `context7_context7` MCP | Evet | Evet | Evet | Evet | Evet | `resolve-library-id` + `query-docs` (`/django/django` 5.2 `atomic`/`select_for_update`/`on_commit`, `/vercel/next.js` 14.2.35 `replaceState`/`useSearchParams`) |
| `google-developer-knowledge_knowledge` MCP | Evet | Evet | Evet | Evet | Evet | `search_documents` (`WCAG 2.2 AA target size minimum 24x24 focus appearance role radio aria-checked`) |
| `coderabbit_coderabbit` MCP | Evet | Evet | Hayır | Hayır (oturum açılmamış) | Hayır | `list_plugin_accounts` çıktısı oturum açılmadığını bildirdi; talimat gereği yeni giriş/izin istenmedi |
| `stitch_StitchMCP` MCP | Evet | Evet | Evet (`api_key`) | Evet | Hayır | Talimat gereği onaysız yeniden tasarım yapılmadı; özel kod/ekran görüntüsü yüklenmedi |
| `mobbin_mobbin` MCP | Evet | Evet | Görünür | Bilinmiyor | Hayır | Mevcut modülde tasarım karşılaştırması veya yeniden tasarım onayı yok; özel ekran/kod yüklenmedi |
| `gdrive` CLI plugin | Evet | Evet | Evet (`oauth2`) | Evet | Hayır | Denetim raporları yerel `docs/audits/devam-merkezi/` dizininde tutuldu; dışarı dosya yükleme yapılmadı |
| `rg` (ripgrep) | Kurulu | Kısıtlı | — | Sandbox engeli | Hayır | Sandbox içinde `operation not permitted`; eşdeğer `grep`/`find` ile devam edildi |
| `sonarqube` eklenti/CLI | Skill görünür | — | Doğrulanmadı | — | Hayır | Oturumda bağlı SonarQube MCP/sunucu yok |

## 2. Skill Kullanımı

- Okunan beceriler: `chrome-devtools/SKILL.md`, `a11y-debugging/SKILL.md`.
- Paralel alt ajanlar (`research`, salt okunur):
  1. `Academic Attendance Backend Auditor` (`750866e9-0f96-4596-9ab8-942e50e7f5d4`)
  2. `Coaching Attendance Backend Auditor` (`023544e8-a10c-4795-b5fd-3d80b64f857b`)
  3. `Attendance Frontend Auditor` (`0a9e0e4b-02f0-4987-b549-397f17c48417`)

## 3. Görünürlük ve Ortam Sınırları

- Gerçek fiziksel iOS/Android cihazlar, gerçek Safari, Firefox ve Edge tarayıcıları bu oturumda yok (sadece Playwright Chromium motoru).
- Gerçek tarayıcı zoom (`%67`–`%400`) ile CSS viewport küçültme birbirinden ayrılmıştır.
- `lms_db` canlı/geliştirme verisi içerdiği için (`28.091` kütüphane, `4.434` sınıf yoklama kaydı) hiçbir yazma veya gerçek öğrenci/veli/öğretmen PII okuması yapılmadı; tüm testler izole `test_test_lms_devam_merkezi_audit` veritabanında ve sentetik API mock'larıyla çalıştırıldı.
- Docker ortamında `redis`, `celery-worker` ve `backup-scheduler` servisleri kapalı (`docker ps` → yalnızca `lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1`).
- Dış WhatsApp/SMS sağlayıcısına hiçbir gerçek gönderim yapılmadı (`COMMUNICATION_ALLOW_STUB_SEND` yalnızca `test.py` içinde `True`).

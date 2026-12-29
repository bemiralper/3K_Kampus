# 01 — Araçlar, Eklentiler ve MCP Kullanım Envanteri

| Araç / MCP / CLI | Kurulu | Etkin / Bağlı | Yetkili | Denetimde Kullanım | Hedef & Sonuç / Kanıt | Kısıt |
|---|---|---|---|---|---|---|
| `run_command` (git, grep, python3, tsc, eslint) | Evet | Evet | Evet | **Çalıştırıldı** | Git HEAD `40e38cde`, dosya envanteri, `npx tsc --noEmit` (0 hata), `npx eslint` 6 sayfa (0 hata) | Sandbox `~/.docker/config.json` kısıtlı → Docker komutları `BypassSandbox: true` ile çalıştırıldı |
| Docker Compose (`lms-dev`) + Django shell / test | Evet | Evet | Evet | **Çalıştırıldı** | `backend`/`db`/`frontend` Up 20h, `showmigrations olcme_degerlendirme` (`0055` `[X]`), `makemigrations --check` temiz, 4/4 baseline test OK, 18 GET endpoint sorgu/süre/bayt ölçümü | Canlı dev DB'de yazma yapılmadı; yalnız izole `DJANGO_ENV=test` kullanıldı |
| PostgreSQL (`information_schema`, `pg_indexes`, `SHOW timezone`) | Evet | Evet | Evet | **Çalıştırıldı** | `PostgreSQL 17.10`, `PG_TIMEZONE=UTC`, tablo satır sayıları (PII'siz), indeksler ve incoming FK'lar (`mobile_identity` `PROTECT` dahil) | `EXPLAIN ANALYZE` yalnız sentetik/salt-okunur sorgularda anlamlı |
| **Sentry MCP** (`sentry_sentry`: `whoami`, `find_projects`, `search_issues`, `get_sentry_resource`) | Evet | Evet | Evet | **Çalıştırıldı** | `tnralper@gmail.com` doğrulandı. `3K-KAMPUS-BACKEND-2` (`puan-ayarlari/` N+1, 2026-12-25) ve `3K-KAMPUS-FRONTEND-7` (`daire-dizisi` `sayfa/?no=1` 3.51 MB PNG, 16 olay) tespit edildi; `BACKEND-2` canlı kaynakta (`scoring_settings.py`) sonradan giderildiği için `q=11` ile çapraz doğrulandı | `search_issues` serbest metin `OR` desteklemiyor; ayrı sorgular çalıştırıldı |
| **Browser Subagent** (Playwright Chromium) | Evet | Evet | Evet | **Çalıştırıldı** | 7 rota (`kazanimlar`, `ayarlar`, `oturum-gruplari`, `salonlar`, `optik-formlar` redirect, `daire-dizisi`, `optik-okuma`), `1440×900` Açık/Koyu, `1024×768`, `768×1024`, `390×844` (iPhone 13), `320×740`, konsol/HTTP/DOM a11y denetimi | `fonts.googleapis.com` engelli (uygulama hatası değil). Ekran görüntüleri sandbox nedeniyle ana ajan tarafından doğrudan okunamadı; kanıt alt ajan ölçüm/DOM raporuna dayanır |
| Alt ajan `research` (2 paralel ajan) | Evet | Evet | Evet | **Çalıştırıldı** | Backend Auditor (`2c4ceb96-...`: 52 rota, 3 P0, 8 P1, 12 P2) ve Frontend Auditor (`e999ee71-...`: 26 dosya, 4 P0, 12 P1, 12 P2) | Salt-okunur |
| `coderabbit_coderabbit` MCP | Evet | Bağlı değil | **Hayır** | Kullanılmadı | `list_plugin_accounts`: eklenti giriş bekliyor | Kimlik doğrulama yok |
| `chrome-devtools` MCP | Evet | Lazy | — | Kullanılmadı | Canlı tarayıcı QA'sı Browser Subagent ile eksiksiz yürütüldü (iki araç aynı anda gereksiz tarayıcı çatışması yaratır) | İkincil araç |
| `playwright` MCP | Evet | Lazy | — | Kullanılmadı | Yerleşik Browser Subagent kullanıldı | İkincil araç |
| `context7_context7` MCP | Evet | Lazy | — | Kullanılmadı | Django 4.2.9 / Next.js 14.2.5 kaynak koddan doğrulandı; sürüm-özgül belirsiz API sorusu oluşmadı | Gerekmedi |
| `google-developer-knowledge_knowledge` MCP | Evet | Lazy | — | Kullanılmadı | Kapsam Google Cloud/Gemini/Android dokümantasyonu değil | Kapsam dışı |
| `mobbin_mobbin` MCP | Evet | Lazy | — | Kullanılmadı | MOD 2 kapsamında yeniden tasarım yapılmıyor | Kapsam dışı |
| `stitch_StitchMCP` MCP | Evet | Bağlı | Evet | Kullanılmadı | Talimat gereği Stitch ile onaysız yeniden tasarım yasak | Kapsam dışı (MOD 2) |
| `gdrive` plugin CLI | Evet | Bağlı | Evet | Kullanılmadı | Tanımlar modülü Google Drive kullanmıyor (`DersNotu` başka modül) | Kapsam dışı |
| Fiziksel cihaz / çoklu tarayıcı (Safari, Firefox, Edge, iPhone, iPad, Android) | Hayır | — | — | **Engellendi** | Yalnız Chromium Playwright emülasyonu mevcut | Ortam sınırı |

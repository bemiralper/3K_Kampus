# 01 — Eklenti, MCP ve Araç Envanteri

**Hedef:** Özel Dersler (`backend/apps/ozel_ders/`, `frontend/components/akademik/ozel-ders-yonetimi/`)  
**Tarih:** 28 Aralık 2026  
**Mod:** MOD 2

## 1. Erişilebilir Araç Durum Matrisi

| Araç / Eklenti | Kurulu | Etkin | Bağlı | Yetkili | Kullanıldı | Somut Kullanım / Kanıt / Kısıt |
|---|---|---|---|---|---|---|
| **Stitch (`stitch` CLI + `StitchMCP`)** | Evet | Evet | Evet (`api_key`) | Evet | Evet | `stitch status --flow=design --json`, `stitch find projects --json`, referans `DESIGN.md`/`table.html`/`card.html` çekildi (`11123837860799500771`); yeni Özel Dersler Canvas projesi oluşturuluyor. |
| **Sentry MCP (`sentry_sentry`)** | Evet | Evet | Evet (`de.sentry.io`) | Evet | Evet | `find_organizations` (`3k-kampus`), `find_projects` (`3k-kampus-backend`, `3k-kampus-frontend`), `search_issues` ve `get_issue_details`: **`3K-KAMPUS-BACKEND-8` (294 olay)**, **`3K-KAMPUS-BACKEND-9` (59 olay)**, **`3K-KAMPUS-BACKEND-2M` (3 olay)** ve **`3K-KAMPUS-FRONTEND-N` / `FRONTEND-5`** doğrulandı. |
| **Docker CLI + Django Test Runner** | Evet | Evet | Evet (sandbox dışı) | Evet | Evet | `lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1` ayakta. `makemigrations ozel_ders --check --dry-run` temiz; `0001`–`0009` uygulandı; `test_lms_planlama_audit` DB üzerinde **126/126** birim/entegrasyon testi geçti. |
| **PostgreSQL Metadata** | Evet | Evet | Evet | Evet | Evet | `pg_stat_user_tables` ve `pg_indexes` (`ozel_ders_*`) salt okunur incelendi; canlı öğrenci/veli/öğretmen verisi değiştirilmedi. |
| **Chrome DevTools MCP (`chrome-devtools`)** | Evet | Evet | Evet | Evet | Kısmi | `list_pages` doğrulandı (`6: about:blank`); kimlik doğrulamalı canlı UI denetimi yerleşik `browser` alt ajanı (`f8acf4f6`) üzerinden yürütüldü. |
| **Built-in Browser Subagent (`f8acf4f6`)** | Evet | Evet | Evet | Evet | Evet | `http://localhost:3000` üzerinde 13 genişlik (`320`–`2560 px`), 4 yakınlaştırma ölçeği, klavye `Tab`/`Escape`, kontrast token ölçümü ve konsol/ağ denetimi tamamladı. (`page.evaluate` sandbox kısıtı nedeniyle zoom eşdeğer viewport ile ölçüldü.) |
| **TypeScript (`npx tsc --noEmit`) & CSS check** | Evet | Evet | Evet | Evet | Evet | `frontend/` içinde çalıştırıldı: 0 TS hatası (`TSC_OK`), tüm `.css` dosyalarında süslü parantezler dengeli (`ALL_CSS_OK`). |
| **`mobbin_mobbin` MCP** | Evet | Evet | Kısıtlı | Hayır | Denendi (engelli) | `search_screens` çağrısı `"Mobbin MCP requires a paid plan"` döndürdü; atlatma yapılmadı ve bırakıldı. |
| **`coderabbit` eklentisi / MCP** | Evet | Evet | Hayır | Hayır | Hayır | `list_plugin_accounts`: oturum açılmamış (`not signed in`). |
| **`modern-web-guidance`** | Evet | Evet | — | Hayır (ağ engeli) | Denendi | Sandbox içinde `403` (npm registry erişimi yok); yerleşik Baseline kuralları ve `impeccable` (`craft-floor.md`, `operate.md`) ile ilerlendi. |
| **`gdrive` (OAuth)** | Evet | Evet | Evet | Evet | Hayır | Yerel kod/denetim kapsamı dışında (kod/ekran görüntüsü dışa aktarma yok). |

## 2. Güvenlik ve İzolasyon Kanıtları
- **Sunucu bağlamı:** `ENV=development`, `DB=lms_db`, `TZ=Europe/Istanbul`, `DJANGO=5.2.20`, `CELERY=False`.
- **İzole test DB:** `DJANGO_ENV=test`, `TEST_DB_NAME=test_lms_planlama_audit`.
- **Başlangıç Git durumu:** `HEAD 40e38cde`. Canlı öğrenci/veli verisi yazılmadı; tüm tarayıcı doğrulamaları salt okunur yapıldı.

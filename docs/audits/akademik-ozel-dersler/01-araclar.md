# 01 — Eklenti, MCP ve Araç Envanteri (`akademik-ozel-dersler`)

Bu belge oturumda erişilebilen tüm eklentilerin, MCP sunucularının, becerilerin (skills), tarayıcı araçlarının ve yerel CLI/test altyapısının durumunu ve **somut kullanım kanıtlarını** kaydeder.

## 1. Eklenti ve MCP Sunucu Durumu

| Araç / Eklenti | Durum | Yapılan Gerçek İşlem / Hedef | Çıktı ve Kanıt | Kısıt / Kullanılmama Gerekçesi |
|---|---|---|---|---|
| **Built-in Browser Subagent (`browser`)** | Kurulu, etkin, çalıştırıldı | `http://localhost:3000/akademik-planlama/ozel-ders-yonetimi/ogrenci-programlari` canlı session kontrolü | `authenticated: false`, `0` console error, `0` failed request; ekran görüntüsü `final_step_2.png` (`browser_evidence/07e7d653-...`) | Kimlik doğrulama olmadan landing ekranını doğruladı; korumalı modül etkileşimleri izole Playwright + API mock + Docker Python backend probe ile tamamlandı. |
| **Chrome DevTools MCP (`chrome-devtools`)** | Kurulu, etkin, çalıştırıldı | `list_pages`, `navigate_page` (`http://localhost:3000/?giris=1`), `take_snapshot` | Oturumsuz giriş sayfası doğrulandı | Aynı Chrome hedefine paralel çoklu viewport taraması için yerel Playwright (`playwright` + Chromium) tercih edildi. |
| **Sentry MCP (`sentry_sentry`)** | Kurulu, bağlı, yetkili, çalıştırıldı | `find_organizations`, `find_projects`, `search_issues`, `get_issue_details` (`3k-kampus`) | 28 Aralık öncesi `3K-KAMPUS-BACKEND-8` / `3K-KAMPUS-FRONTEND-17` kayıtları incelendi; `2f869998` sonrası açık özel ders hatası yok | Son gerçek çalışma zamanı kontrolü Docker logları ve Playwright console/network dinleyicileri ile doğrulandı. |
| **Context7 MCP (`context7_context7`)** | Kurulu, etkin, çalıştırıldı | `resolve-library-id` (`Next.js`) -> `/vercel/next.js` | Güncel Next.js 14 App Router dokümantasyonu eşleştirildi | Ek kütüphane sorgusuna gerek kalmadı. |
| **Stitch MCP (`stitch_StitchMCP`)** | Kurulu, bağlı, salt okunur | `project_list`, `canvas_list` (`5037625151029762648`) | Mevcut tasarım tuvali salt okunur incelendi | MOD 2 ve `[ONAYLANAN GELİŞTİRMELER] = Yok` gereği tasarım değişikliği yapılmadı. |
| **Modern Web Guidance (`modern-web-guidance`)** | Kurulu, skill + CLI çalıştırıldı | `accessible modal dialog` araması ve `dialog,accessibility` rehberi (`/var/.../mwg-guide-17864-1798546454401.md`) | `role="dialog"`, `Escape`, focus return ve unlabeled input standartları doğrulandı | `BypassSandbox: true` ile NPX üzerinden çalıştırıldı. |
| **Playwright (`frontend/node_modules/playwright`)** | Kurulu, çalıştırıldı | `e2e/ozel-ders-hakedis.spec.ts`, `e2e/ogrenci-ozel-ders.spec.ts` + özel denetim betikleri (`ui_full_audit.mjs`, `ui_extra_audit.mjs`) | 8/8 E2E geçti; 6 ekran × 33 genişlik (320–2560 + 390×844), 16px adım, 67%–400% zoom, Light/Dark kontrast ve klavye/a11y ölçüldü | Sunucu verisi route-mock ile simüle edildi; gerçek backend DB ve RBAC ise Docker içinden izole Python probe + Django testleri ile ayrıca doğrulandı. |
| **Docker & PostgreSQL (`lms-dev-*`)** | Çalışıyor (`backend-1`, `frontend-1`, `db-1`) | `psql` salt okunur şema/EXPLAIN ANALYZE + `manage.py test --keepdb` (`test_lms_ozel_ders_audit`) + `backend_deep_audit.py` + `backend_extra_audit.py` | 133 Django testi geçti; 9 bütünlük sorgusu `0` ihlal; 8 rol RBAC ve 500 kayıt ölçek verisi ölçüldü | Canlı `lms_db` üzerinde asla yazma yapılmadı; testler izole `test_lms_ozel_ders_audit` veritabanında savepoint rollback ile koştu. |
| **TypeScript & ESLint & Next Build** | Kurulu, çalıştırıldı | `npx tsc --noEmit`, `npm run lint`, `npm run build` | `tsc` exit `0`, `lint` exit `0` (`ozel-ders-yonetimi/` altında `0` uyarı) | İkinci denetimde tümü tekrar koşulacak. |
| **CodeRabbit (`coderabbit` / CLI)** | Kurulu ama kimlik bekliyor | `list_plugin_accounts` kontrol edildi | Sign-in bekliyor | **Kullanılmadı gerekçesi:** Eklenti hesabı bağlı değil; yeni hesap/izin bağlama yasak. |
| **Google Drive (`gdrive`)** | Bağlı | Scope dışı | — | **Kullanılmadı gerekçesi:** Özel Dersler modülü denetim kapsamıyla ilgisi yok. |
| **Mobbin / Google Developer Knowledge / SonarQube** | Görünür / kapsam dışı | — | — | **Kullanılmadı gerekçesi:** Tasarım ilhamı (`mobbin`), Google Cloud CLI (`google-developer-knowledge`) veya harici SonarQube projesi bu yerel MOD 2 denetiminde gerekmedi. |

## 2. Görünürlük Sınırları
- Oturumda `AUTH_COOKIE` / canlı personel parolası girilmediği için `localhost:3000` canlı browser oturumu giriş ekranında kaldı.
- Bu sınır, iki bağımsız kanıt katmanıyla kapatıldı:
  1. Backend: Gerçek Django URL router + middleware + permission + ORM katmanı `test_test_lms_ozel_ders_audit` üzerinde gerçek 8 rol × 7 endpoint ile test edildi (`backend_deep_audit.py`, `backend_extra_audit.py`, 133 unit/integration testi).
  2. Frontend: Gerçek Next.js uygulaması (`http://localhost:3000`) üzerinde API sözleşmesine birebir uyumlu route mock’ları ile tam DOM/CSS/JS/A11y denetimi çalıştırıldı.

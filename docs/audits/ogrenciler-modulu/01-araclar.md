# 01 — Eklenti, MCP ve Araç Envanteri

**Modül:** Öğrenciler (`/ogrenciler/**`, `apps.ogrenci`, `apps.ogrenci_kayit`)  
**Mod:** MOD 2  
**Tarih:** 28.12.2026  

## Erişilebilirlik ve Kullanım Tablosu

| Araç / Eklenti / CLI | Kurulu | Etkin | Bağlı | Yetkili | Çalıştırıldı | Gerçek İşlem / Hedef / Sonuç / Kanıt / Kısıt |
|---|---|---|---|---|---|---|
| `docker` / `docker compose` (`lms-dev`) | Evet | Evet | Evet | Evet (sandbox dışı) | Evet | `db` (`postgres:17.10-alpine`, `:5433`), `backend` (Python 3.12.16 / Django 4.2.9 / DRF 3.14.0, `:8000`), `frontend` (Next.js 14.2.5 / React 18.3.1, `:3000`) servisleri doğrulandı; `logs --tail=80`, `showmigrations`, `manage.py check`, `test` (`test_lms_ogrenci_audit`) çalıştırıldı. Sandbox içinde `/var/run/docker.sock` izni yok; `BypassSandbox: true` ile çalıştırıldı. `workers` (Redis/Celery) ve `backup` profilleri çalışmıyor. |
| `psql` (Docker `db` konteyneri) | Evet | Evet | Evet | Evet | Evet | `lms_db` şeması, index/constraint envanteri, satır sayıları, bütünlük sorguları (`null_sinif=164`, `gb_with_kayit=5/5`, `system_user_role`/`personel` bağlantıları) ve `EXPLAIN ANALYZE` (`1.374 ms`) salt okunur olarak çalıştırıldı. Canlı veride değişiklik yapılmadı. |
| Django Test Runner (`LmsTestRunner`) | Evet | Evet | Evet | Evet | Evet | İzole `test_lms_ogrenci_audit` veritabanında `apps/ogrenci` ve `apps/ogrenci_kayit` başlangıç testleri çalıştırıldı: 183 test, 16.202s, 13 fail / 1 error (tümü `Personel` fixture eksikliğinden kaynaklı `403`). |
| TypeScript (`npx tsc --noEmit`) | Evet | Evet | Evet | Evet | Evet | `frontend/` üzerinde çalıştırıldı; başlangıç çıkış kodu `0` (hata yok). |
| Playwright (`@playwright/test`) | Evet | Evet | Evet | Evet (localhost için sandbox dışı) | Evet | `frontend/e2e/ogrenci-detay-profil.spec.ts` ve `frontend/e2e/deneme-ogrencileri.spec.ts` sahte/mock API'lerle çalıştırıldı (canlı `lms_db` verisine dokunulmadı). `kimlik-modal.spec.ts` oturum çerezi (`E2E_AUTH_COOKIE`) olmadığı için atlandı. |
| `chrome-devtools` MCP | Evet | Evet | Evet | Evet | Evet | `list_pages` (sayfa 5) ve `navigate_page` (`http://localhost:3000/login` -> `/?giris=1` yönlendirmesi) çalıştırıldı. Oturum açık olmadığı için korumalı `/ogrenciler` ekranında canlı kimlikli DevTools/Lighthouse denetimi kimlik bilgisi girilmeden yürütülemedi; responsive/görsel/E2E doğrulama mock'lu Playwright ile tamamlandı. |
| `sentry_sentry` MCP | Evet | Evet | Evet | Evet | Evet | `whoami`, `find_organizations` (`3k-kampus`, `https://de.sentry.io`), `find_projects` (`3k-kampus-backend`, `3k-kampus-frontend`, `3k-kampus-mobile`), `search_issues` (`is:unresolved` 30g + `ogrenci` 90g) çalıştırıldı. Doğrudan `/ogrenciler/` veya `/api/ogrenci-kayit/` hatası yok; yalnızca entegrasyon N+1 `3K-KAMPUS-BACKEND-1J` (`/api/coaching/students/`, 3 olay). |
| `modern-web-guidance` skill/CLI | Evet | Evet | Hayır (sandbox ağ engeli) | Hayır | Denendi (engellendi) | `npx -y modern-web-guidance@latest search ...` komutu npm registry tarafından `403 Forbidden` ile reddedildi. Sandbox kuralı gereği npm indirme için bypass yapılmadı; yerleşik web/a11y standartları ve proje becerileriyle devam edildi. |
| `a11y-debugging` skill | Evet | Evet | Evet | Evet | Evet | `SKILL.md` okundu; ARIA, odak tuzağı/dönüşü, etiket ve klavye kontrolleri kod + Playwright ile denetlendi. |
| `coderabbit` MCP / CLI | Hayır | — | Bağlı değil (sign-in bekliyor) | Hayır | Hayır | `list_plugin_accounts` çıktısında sign-in bekliyor; yerel `coderabbit` ikilisi ve `.coderabbit.*` yok. Kural gereği bağlantı/izin başlatılmadı. |
| `sonar` CLI (`1.15.0`) | Evet | Evet | Hayır | Hayır | Hayır | Depoda `sonar-project.properties` tanımlı değil ve proje bağlantısı yok. Özel kod dış servise yüklenmedi. |
| `gdrive` eklentisi | Evet | Evet | Evet | Evet | Hayır | Öğrenciler modülü kaynak kodu/denetimiyle ilgili Drive belgesi belirtilmediği için kullanılmadı. |
| `stitch` MCP (`StitchMCP`) | Evet | Evet | Evet | Evet | Hayır | Kural gereği Stitch ile onaysız yeniden tasarım yapılmadı; bu modül için karşılaştırma referans projesi belirtilmedi. |
| `mobbin` MCP | Görünür | — | Doğrulanmadı | — | Hayır | Mevcut ekran denetimi kapsam dışı; yeniden tasarım istenmedi. |
| `context7` MCP | Görünür | — | Doğrulanmadı | — | Hayır | Kullanılan sürümler yerel dosyalardan ve çalışan konteynerden (`pip list`, `package.json`) doğrudan doğrulandı. |
| `google-developer-knowledge` MCP | Görünür | — | Doğrulanmadı | — | Hayır | Google Cloud / Firebase dışı Django+Next.js modülü. |
| `playwright` MCP | Görünür | — | Kullanılmadı | — | Hayır | Yerel `@playwright/test` CLI ve `chrome-devtools` MCP zaten aynı işlevi daha tekrarlanabilir test çıktısıyla sağladı. |
| `rg` (ripgrep) | — | — | Sandbox engeli | Hayır | Denendi (engellendi) | Sandbox `operation not permitted: rg` döndürdü; yerine `grep -rn` kullanıldı. |

## Görünürlük Sınırı ve Gizlilik Notu
- Hiçbir sır, `.env` değeri, erişim anahtarı veya gerçek öğrenci/veli/öğretmen kişisel verisi araç çıktılarına, raporlara veya dış servislere yüklenmedi.
- `DJANGO_ENV=development` komutları Sentry kuyruğuna gönderim uyarısı ürettiği için izole backend komutlarında `DJANGO_ENV=test` ve salt okunur `psql` tercih edildi.
- Eklenti kurma, yeni izin açma veya hesap bağlama işlemi yapılmadı.

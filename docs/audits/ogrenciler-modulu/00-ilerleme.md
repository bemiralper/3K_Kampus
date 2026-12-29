# 00 — İlerleme Kaydı

- **Hedef Modül:** Öğrenciler (`/ogrenciler/**`, `backend/apps/ogrenci/`, `backend/apps/ogrenci_kayit/`)
- **Çalışma Modu:** MOD 2 (Denetim → dondurulmuş başlangıç raporu → düzeltmeler → regresyon testleri → yeniden doğrulama)
- **Onaylanan Geliştirmeler:** Yok
- **Ortam:** Docker `lms-dev` (`db` postgres:17.10-alpine `:5433`, `backend` Python 3.12.16 / Django 4.2.9 / DRF 3.14.0 `:8000`, `frontend` Next.js 14.2.5 / React 18.3.1 `:3000`); geçici izole test DB (`test_lms_ogrenci_audit`) doğrulama sonrası temizlendi.
- **Git Sürümü:** `main` @ `40e38cde` (önceden mevcut kullanıcı değişiklikleri korundu)
- **Rapor Dizini:** `docs/audits/ogrenciler-modulu/`

## Aşama Durumu
- [x] Aşama 1 — Güvenli başlangıç, araç/MCP envanteri, modül keşfi (`01-araclar.md`, `02-envanter.md`)
- [x] Aşama 2–12 — Kod, DB, API, yetki, güvenlik, arayüz ve başlangıç test çalıştırmaları (`04–08`)
- [x] Aşama 14 — Başlangıç raporu, bulgular ve puan tablosu donduruldu (`03-baslangic.md`, `09-bulgular.md`)
- [x] Aşama 15 — MOD 2 düzeltmeleri uygulandı (P0/P1 güvenlik, izolasyon, veri bütünlüğü, API sözleşmesi, performans, frontend/a11y/TR/koyu tema)
- [x] Aşama 16 — İkinci denetim: 221/221 backend testi, 9/9 yeni Playwright UI/responsive testi, `npx tsc --noEmit` (`0`), `lms_db` satır sayısı bütünlüğü (`265/265/365/265`) doğrulandı
- [x] Aşama 17 — Final raporlar güncellendi (`08-test-performans.md`, `09-bulgular.md`, `10-degisiklikler.md`, `12-sonuc.md`)

## Kalan Açıklar / Engeller
- Kurum kararı ve yeni şema/özellik gerektiren maddeler: `11-oneriler.md`
- Çapraz modül etkisi nedeniyle bekletilen global kontrol: `F-SEC-02` (`shared/context.py`) ve `F-PERF-03` (`kalem_catalog_id_index`)
- Önceden mevcut eski seçicili E2E dosyaları (`ogrenci-detay-profil.spec.ts`, `deneme-ogrencileri.spec.ts`)
- Kısmi/engellenen testler: canlı kimlikli `chrome-devtools` MCP oturumu, gerçek Safari/Firefox/Edge/mobil cihazlar, %67–%400 gerçek tarayıcı zoom, 10k–100k yük testi, canlı WhatsApp/Celery worker testleri.

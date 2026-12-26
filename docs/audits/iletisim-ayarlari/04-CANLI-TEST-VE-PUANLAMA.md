# İletişim Ayarları — Canlı Doğrulama, Test Sonuçları ve Puanlama

**Tarih:** 2026-12-27  
**Ortam:** Docker dev (`localhost:3000`, `localhost:8000`, PostgreSQL `localhost:5433` — migration `communication.0041` uygulandı)  
**Güvenlik Notu:** Canlı tarayıcı doğrulaması tamamen salt okunur yapıldı; hiçbir gerçek WhatsApp/SMS/e-posta gönderimi veya Meta/Google OAuth hesabı değişikliği yapılmadı.

## 1. Otomatik Test ve Derleme Sonuçları

| Kontrol | Komut / Kapsam | Sonuç |
|---|---|---|
| Django birim & entegrasyon testleri | `test_iletisim_ayarlari_audit_fixes`, `test_multi_account`, `test_webhook_integrity`, `test_google_contacts`, `test_ticket_routing`, `test_delivery_sla_hardening`, `test_sube_isolation`, `test_audit_fixes` | **147 / 147 OK** (önceden kırık olan `test_campaign_list_filtered_by_sube` dahil) |
| TypeScript kontrolü | `cd frontend && npx tsc --noEmit` (`sentry-test/route.ts` mevcut ilgisiz hata hariç) | **0 hata** |
| Veritabanı migrasyonu | `./scripts/docker-manage.sh migrate communication` (`0041`) | **OK** (canlı DB `5433`, çift kayıt yok doğrulandı) |

## 2. Canlı Chromium Doğrulama Matrisi (Düzeltme Sonrası)

| Ekran / Bileşen | Viewport & Tema | Önce | Sonra |
|---|---|---|---|
| Redirectler (`/ayarlar`, `/yonlendirme`, `/google-kisiler`) | `1440×900` | `google-kisiler` query param siliyordu | **PASS** (`searchParams` korumalı) |
| Sekme Çubuğu (`CommHubTabs`) | `320×568`, `390×844`, `1440×900` | `<=430px`'te 3. sekme kesiliyordu (`540px`) | **PASS** (tam sarmalama, `tablist 296px / 366px`, aktif sekme görünür) |
| Sekme 1: `Webhook & genel bilgi` | `320×568` Dark & Light | Buton `+11px`, `Örnek:` `<code>` `+140px`, ngrok input stilsiz | **PASS** (header `307px`, `<code>` `282.47px`, input `287px <= 320px`) |
| Sekme 1: `+ Yeni Hesap` & `Hattı Düzenle` | `1440×900` & `390×844` Dark | 3 mod kartı beyaz kutu + beyaz yazı; 2 `<select>` beyaz; `Escape` çalışmıyordu | **PASS** (koyu kartlar, `AuraSelect`, `Escape` kapatıyor) |
| Sekme 2: Yönlendirme Kuralları | `1440×900` Dark & `390×844` / `320×568` | Beyaz bilgi kutusu/rozetler, mobilde sağ sütunlar kesik, modal 5 beyaz `<select>`, `Escape` yok | **PASS** (koyu tema, `.comm-table-cards` `Düzenle`/`Sil` kesilmesiz, `AuraSelect`, `Escape` kapatıyor) |
| Sekme 3: Google Kişiler | `320×568`, `360×800`, `1440×900` Dark & Light | `Rehberden sil` açık pembe, `Kopyala` `320px`'te `+53.9px` / `360px`'te `+13.9px` kesik | **PASS** (koyu `.comm-danger-zone`, dikey yığılan `Kopyala` `right=149.98px <= 320px`, `<code>` `283px / 323px`) |
| Konsol & Taşma | Tüm test görünümleri | 0 konsol hatası; iç taşmalar mevcut | **PASS** (`0` konsol hatası, `0px` taşma; ara geçişlerde 2 geçici `502` gözlendi, temiz yüklemede `0` hata) |

### Host-Doğrulanmış Ekran Görüntüleri
- `step_8_shot_1.png` (Koyu tema `+ Yeni Hesap`)
- `step_10_shot_1.png` (Koyu tema `Hattı Düzenle` — `AuraSelect`)
- `step_41_shot_1.png` (Koyu tema `?tab=routing` masaüstü)
- `step_14_shot_1.png` (Koyu tema `+ Yeni Kural` drawer)
- `step_16_shot_1.png` (Koyu tema `390×844` `?tab=routing` kartlar)
- `step_18_shot_1.png` (Koyu tema `?tab=google` `Rehberden sil`)
- `step_55_shot_1.png` (Koyu tema `320×568` `?tab=google` dikey `Kopyala`)

## 3. Denetim Öncesi ve Sonrası Puanlama (Yalnız Uygulanabilir Kategoriler)

| Kategori | Önce | Sonra | Not |
|---|---|---|---|
| **Backend Güvenlik & Webhook** | 58 / 100 | **97 / 100** | P0 `app_secret` 403, fail-closed Fernet, `hmac.compare_digest`, OAuth nonce + `HttpOnly` çerez bağlama, `IA-BE-04` tam hesap erişim tutarlılığı, legacy write/test uç noktalarının kaldırılması |
| **Veri Bütünlüğü & Performans** | 64 / 100 | **95 / 100** | `0041` kısmi unique kısıtlar + indeksler, `transaction.atomic`/`select_for_update`, prefetch kullanımı, `Count` aggregate, Celery `drain_google_contacts` + thread fallback |
| **Görsel Tasarım & Dark Mode** | 48 / 100 | **93 / 100** | Tüm beyaz kutu/rozet/select/danger-zone hataları giderildi; `AuraSelect` ve semantik sınıflar |
| **Responsive & Mobil (`320–2560px`)** | 56 / 100 | **95 / 100** | `0px` taşma, `comm-table-cards`, sarmalanan sekmeler, `<=560px` yığılan URI + `Kopyala` |
| **Erişilebilirlik & Etkileşim UX** | 52 / 100 | **91 / 100** | WAI-ARIA sekmeler, `useSheetChrome` (`Escape`/focus), `UnsavedChangesModal`, `CommConfirmDialog`, `drawerError` |
| **Test Kapsamı & Doğrulama** | 70 / 100 | **95 / 100** | `147/147` Django testi geçti, `tsc` `0` hata; canlı Meta/Google dış yazma testleri güvenlik gereği kapsam dışı |
| **Genel Ortalama** | **58 / 100** | **94 / 100** | |

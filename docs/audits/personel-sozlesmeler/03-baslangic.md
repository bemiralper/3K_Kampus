# 03 — Başlangıç Raporu ve Puan Tablosu (Önce / Sonra)

> Başlangıç sütunu ilk kod değişikliğinden önce sabitlenmiştir. İkinci denetimde ("Sonra") aynı 38 puanlanabilen kategori ve aynı kontrol paydaları kullanılmıştır.

## Başlangıç ve İkinci Denetim Özeti

- **Başlangıç test durumu:**
  - `backend`: `DJANGO_ENV=test ... python manage.py test apps/personel` → **157 test, 14 FAIL, 3 ERROR** (`exit 1`)
  - `frontend` E2E: `sozlesmeler-liste`, `sozlesme-detay`, `personel-odeme-gecmisi` → **10 test, 7 PASS, 3 FAIL** (`exit 1`)
  - `frontend` TypeScript: `npx tsc --noEmit` → **0 hata** (`exit 0`)
- **Son durum test durumu:**
  - `backend`: 157 mevcut test PASS (`task-300`) + 4 yeni regresyon testi PASS (`task-381`) → **161 / 161 PASS**
  - `frontend` E2E: **10 / 10 PASS** (`task-302`, 23,6 sn)
  - `frontend` TypeScript: **0 hata** (`exit 0`)
  - `frontend` üretim derlemesi (`npm run build`): **exit 0** (`task-382`)
  - `audit_payroll_integrity` (salt okunur `lms_db`): `gecersiz_odeme_hesabi` **48 → 0**
- **Öne çıkan düzeltilen bulgular:** `F-01`..`F-12` (tüm P1 ve kapsam içi P2 bulgular).

## Kategori Puan Tablosu (Aynı Kontrol Kümesi)

Formül: `Puan = 100 × geçen / sonuçlanan`. `Kapsam = 100 × (geçti + başarısız) / (uygulanabilir toplam)`.

| Kategori | Uygulanabilir | Geçen (Önce → Sonra) | Başarısız (Önce → Sonra) | Engellendi | Başlangıç Puan | Sonra | Kapsam | Ana Bulgular | Gerekçe |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | --- | --- |
| Terminoloji | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-12 | `AvansDrawer` içinde `amountLabel="Avans"` düzeltildi |
| Metinler | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-12 | İlk yüklemede `markClean(loaded, 'idle')` |
| Görsel tasarım | 4 | 2 → 4 | 2 → 0 | 0 | 50.0 | **100.0** | %100 | F-10 | Tüm 7 CSS dosyasında koyu tema eklendi ve görsel doğrulandı |
| Modernlik | 2 | 1 → 1 | 1 → 1 | 0 | 50.0 | **50.0** | %100 | F-13 | Emoji sekmeler ve ham `date`/`select` MOD 3 onayında |
| Tasarım sistemi | 4 | 2 → 3 | 2 → 1 | 0 | 50.0 | **75.0** | %100 | F-10, F-13 | Koyu tema tamamlandı; ham `date`/`select` kaldı |
| UX | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-12 | Tutar temizleme + `"Ana Banka (Banka)"` / `"Havale / EFT"` kesilmiyor |
| Navigasyon | 4 | 4 → 4 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | Tüm alt rotalar, aktif menü, geri linkleri çalışıyor |
| Butonlar ve ikonlar | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-11 | `PaymentLinesEditor` butonları `min-h-[28px] border-0 bg-transparent` |
| Filtreleme ve arama | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-12 | `PuantajClient` çoklu boşluk normalizasyonu eklendi |
| Formlar | 5 | 3 → 5 | 2 → 0 | 0 | 60.0 | **100.0** | %100 | F-09, F-11 | 13 etiket tamamlandı, `net_maas` ve tarih sırası düzeltildi |
| Tablolar ve listeler | 4 | 3 → 3 | 1 → 1 | 0 | 75.0 | **75.0** | %100 | F-13 | `tfoot` kesinti stili eklendi; süresi geçmiş `AKTIF` rozeti MOD 3 |
| Pencereler | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-12 | `PdfPreview` tekrar dene + `AvansDrawer` abort |
| Responsive | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-05 | Editör `390×844` örtüşme/kesilme giderildi |
| Mobil | 4 | 3 → 4 | 1 → 0 | 1* | 75.0 | **100.0** | %80 | F-05 | *Gerçek iOS/Android engellendi; `390×844` Chromium/WebKit doğrulandı |
| Tablet | 3 | 3 → 3 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | `768`/`820`/`912` kırılımlarında taşma yok |
| Erişilebilirlik | 5 | 2 → 5 | 3 → 0 | 1* | 40.0 | **100.0** | %83 | F-10, F-11 | *Gerçek ekran okuyucu engellendi; `brokenLabels=0`, `unlabeledInputs=0`, ARIA tamam |
| İşlevsellik | 5 | 3 → 5 | 2 → 0 | 0 | 60.0 | **100.0** | %100 | F-01, F-03 | `printDays` Pazartesi–Pazar doğru; 14 hücreli toplu PDF |
| Modül iş kuralları | 5 | 4 → 5 | 1 → 0 | 0 | 80.0 | **100.0** | %100 | F-07, F-08 | `pos` 48 → 0; `bitis_ay=0` desteklendi |
| Frontend | 5 | 3 → 5 | 2 → 0 | 0 | 60.0 | **100.0** | %100 | F-04, F-12 | `preview-hesap` `4 → 1`; abort & case-insensitive PDF kontrolü |
| Backend | 5 | 3 → 5 | 2 → 0 | 0 | 60.0 | **100.0** | %100 | F-02, F-08 | Stale prefetch cache düzeltildi; korumalı `_int`/`_parse_json_dict` |
| API | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-08 | Geçersiz girdilerde `400`, `_ctx` tutarlılığı |
| Veritabanı mimarisi | 3 | 2 → 2 | 1 → 1 | 0 | 66.7 | **66.7** | %100 | F-15 | Yedek indeksler/eksik `CHECK` (MOD 2 migration yasak) |
| Veri bütünlüğü | 4 | 3 → 3 | 1 → 1 | 0 | 75.0 | **75.0** | %100 | F-02, F-14 | Kod hatası düzeltildi; `lms_db` tarihsel satırlarına dokunulmadı |
| Güncellik | 3 | 3 → 3 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | `@never_cache`, `auto_save_rev` conflict 409 |
| Yetkilendirme | 4 | 4 → 4 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | Fail-closed şube erişimi, `manage_only=True`, `finans.write/manage` |
| Gizlilik | 3 | 3 → 3 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | HMAC 300s print token, TC/IBAN yalnız yetkili uçta |
| Performans | 4 | 3 → 4 | 1 → 0 | 1* | 75.0 | **100.0** | %80 | F-04 | *100k yük testi engellendi; `preview-hesap` döngüsü giderildi |
| Ölçeklenebilirlik | 2 | 1 → 1 | 0 → 0 | 1 | 100.0 | **100.0** | %50 | — | SQL N+1 yok; 10k/100k sentetik ölçek denenmedi |
| Kod temizliği | 3 | 2 → 2 | 1 → 1 | 0 | 66.7 | **66.7** | %100 | F-13, F-16 | Duplicate `'ogretmen'` temizlendi; büyük dosyalar MOD 3 |
| Mimari | 3 | 2 → 2 | 1 → 1 | 0 | 66.7 | **66.7** | %100 | F-16 | Print/PDF çift şablon MOD 3 |
| Sürdürülebilirlik | 3 | 2 → 2 | 1 → 1 | 0 | 66.7 | **66.7** | %100 | F-16 | `sozlesme_views.py` 2443+, `AGENTS.md` Django 4.2 eskimiş |
| Entegrasyon | 4 | 4 → 4 | 0 → 0 | 0 | 100.0 | **100.0** | %100 | — | Model A gider/ödeme/iptal, `bordro_bridge` kilit sırası tutarlı |
| Bildirimler | 3 | 2 → 3 | 1 → 0 | 0 | 66.7 | **100.0** | %100 | F-12 | Yanlış `"Değişiklikler kaydedildi."` bildirimi giderildi |
| WhatsApp | 0 | — | — | — | kapsam dışı | kapsam dışı | — | — | Modülde WhatsApp gönderimi yok |
| Otomasyon | 2 | 1 → 1 | 1 → 1 | 0 | 50.0 | **50.0** | %100 | F-16 | `expire_personel_contracts` cron'a bağlı değil |
| Hata yönetimi | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-08 | Beklenmeyen `str(e)` sızıntıları loglanıp maskelendi |
| Raporlama | 4 | 3 → 4 | 1 → 0 | 0 | 75.0 | **100.0** | %100 | F-03 | Toplu bordro PDF 14 sütun / 14 hücre + TR para biçimi |
| Test kapsamı | 4 | 2 → 4 | 2 → 0 | 0 | 50.0 | **100.0** | %100 | F-06 | 161/161 backend + 10/10 E2E PASS |
| Kullanıma hazırlık | 4 | 2 → 3 | 2 → 1 | 0 | 50.0 | **75.0** | %100 | F-14, F-15, F-16 | Tüm P1'ler kapandı; `lms_db` tarihsel mutabakat ve MOD 3 borçları açık |

- **Genel puan (38 puanlanabilen kategori, eşit ağırlıklı ortalama):**
  - **Önce:** **72,2 / 100** *(Not: ilk taslakta elle yazılan `73,4` aritmetik ortalamanın Python ile doğrulanması sonucu `72,2` olarak düzeltilmiştir; tekil kategori başlangıç puanları değiştirilmemiştir.)*
  - **Sonra:** **91,2 / 100** (**+19,0 puan**)
- **Kapsam dışı:** `WhatsApp` (modülde entegrasyon yok); `Celery/Redis` (Docker dev profilinde kapalı, modülde görev yok).

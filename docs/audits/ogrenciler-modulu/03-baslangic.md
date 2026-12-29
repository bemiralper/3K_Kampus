# 03 — Başlangıç Raporu ve Dondurulmuş Puan Tablosu (Değişiklik Öncesi)

> **Bu rapor ilk kod değişikliğinden önce dondurulmuştur.**  
> Puan formülü: `Kategori = 100 × geçen / (geçen + başarısız)`  
> Kapsam formülü: `Kapsam = 100 × (geçti + başarısız) / (bekliyor + engellendi + geçti + başarısız)`  
> Ölçülemeyen/engellenen kontroller puan paydasına dahil edilmemiştir. Aynı kök nedenli varyasyonlar tek kontrolde toplanmıştır.

## Önkoşul ve Ortam Özeti
- Canlı geliştirme veritabanı (`lms_db`, 265 öğrenci) salt okunur incelendi; sıfır yazma yapıldı.
- Önceden var olan kullanıcı değişiklikleri (`test_ogrenci_api_permissions.py`, `ProfilFotoUpload.tsx`, `SinavTab.tsx`, `ogrenci-list.css`, `VeliStep.tsx`, `yeni-kayit-aura.css`, vb.) korundu.
- Başlangıç testleri:
  - Backend: 183 test → 13 fail, 1 error (`shared/sube_access.py` sonrası eksik `Personel` test fixture'ları).
  - TypeScript: `0` hata.
  - Playwright E2E: 2 geçti, 11 fail (Aura UI geçişi sonrası eski seçiciler/sekme adları — detay `08-test-performans.md`).

## Kategori Bazlı Başlangıç Puanları

| Kategori | Geçti | Başarısız | Bekliyor / Engellendi | Kapsam % | Önce Puan | Sonra Puan | Ana Bulgu ID'leri / Gerekçe |
|---|---|---|---|---|---|---|---|
| Terminoloji | 3 | 1 | 0 | 100% | 75.0 | — | `F-RULE-01` (günü birlik docstring vs kayıt), `E2E` eski sekme adı uyumsuzluğu |
| Metinler ve Türkçe | 2 | 2 | 0 | 100% | 50.0 | — | `F-FE-08` (`.toUpperCase()` resmi belge/baş harf), `F-BE-09` (Python `.title()`/`.capitalize()`) |
| Görsel Tasarım / Modernlik | 2 | 1 | 1 | 75% | 66.7 | — | `#0061A6`/beyaz açık tema korunuyor; `F-DARK-01` (`OgrenciKocAtama` koyu tema), canlı kimlikli görsel engellendi |
| Tasarım Sistemi | 2 | 2 | 0 | 100% | 50.0 | — | `F-DARK-01` (ham `<select>`: `SinavStep`, `UcretStep`, `OgrenciIzinBelgesiModal`, `OgrenciKocAtama`), `F-DARK-02` |
| UX / Navigasyon | 3 | 2 | 0 | 100% | 60.0 | — | `F-FE-04` (liste state/selection reset), `F-FE-06` (`NotlarTab` silme hatası, `OgrenciDetayClient` tab refetch) |
| Butonlar ve İkonlar | 3 | 1 | 0 | 100% | 75.0 | — | `F-A11Y-02` (`aria-label` eksikleri), `F-FE-06` (`IletisimTab` WhatsApp uygunluk) |
| Filtreleme ve Arama | 3 | 2 | 0 | 100% | 60.0 | — | `F-BE-13` (veli/misafir telefon arama), `F-FE-04` (`hasActiveFilters`, `lastPushedSearchRef`), `F-BE-10` (`q.lower()`) |
| Formlar | 2 | 3 | 0 | 100% | 40.0 | — | `F-FE-03`/`F-BE-02` (deneme ücreti ondalık), `F-BE-09` (`ogrenci_no` max 5), `F-FE-07` (`telefon` doğrulama, `hasWizardUserInput`) |
| Tablolar ve Listeler | 3 | 2 | 0 | 100% | 60.0 | — | `F-FE-01` (Excel önizleme tablosu `—`), `F-FE-04` (`selectedIds` kalıntısı), `F-BE-11` (`GunuBirlikView` sayfalamasız) |
| Pencereler / Modallar | 2 | 2 | 0 | 100% | 50.0 | — | `F-A11Y-01` (`ConfirmModal`), `F-A11Y-02`/`F-A11Y-03` (odak tuzağı/Escape/modal arkası hata) |
| Responsive / Mobil / Tablet | 1 | 0 | 2 | 33.3% | 100.0 | — | `deneme-ogrencileri` 390px/1440px kısmi geçti/seçici hatası; gerçek 320–2560px ve gerçek cihaz testleri engellendi |
| Erişilebilirlik (WCAG 2.2 AA) | 1 | 4 | 1 | 83.3% | 20.0 | — | `F-A11Y-01`, `F-A11Y-02`, `F-A11Y-03`, `F-A11Y-04`; ekran okuyucu doğrulaması engellendi |
| İşlevsellik | 4 | 3 | 0 | 100% | 57.1 | — | `F-FE-01` (Excel sözleşme), `F-BE-04` (`posta_kodu=None` 500), `F-FE-05` (`PortalHesabiTab`), `F-FE-09` |
| Modül İş Kuralları | 3 | 2 | 0 | 100% | 60.0 | — | `F-SEC-04` (çapraz şube `sube_id` ezilmesi), `F-BE-06` (`submit_draft` alan düşmesi), `F-RULE-01` |
| Frontend Mimarisi | 2 | 2 | 0 | 100% | 50.0 | — | `F-FE-04`/`F-FE-06`/`F-FE-07` (`AbortController`/iptal korumaları), `F-FE-10` (PDF font cache) |
| Backend Mimarisi | 3 | 4 | 0 | 100% | 42.9 | — | `F-BE-03` (int/dict 500), `F-BE-05` (`__str__`), `F-BE-07` (veli POST atomic/GET yazma), `F-BE-08` (savepoint) |
| API Sözleşmesi | 2 | 3 | 0 | 100% | 40.0 | — | `F-FE-01` (Excel sözleşme), `F-BE-07` (`kisi_id` eksik), `F-BE-03` (HTTP 500 yerine 400) |
| Veritabanı Mimarisi | 3 | 1 | 0 | 100% | 75.0 | — | 2 gereksiz/çift index onaya alındı; `OgrenciAdres.posta_kodu` NOT NULL / API uyuşmazlığı |
| Veri Bütünlüğü | 3 | 3 | 0 | 100% | 50.0 | — | `F-DATA-01` (`OgrenciNot` yedekleme dışı), `F-BE-01` (`generate_student_number`), `F-BE-12` (deadlock sırası) |
| Güncellik / Cache | 1 | 1 | 0 | 100% | 50.0 | — | `F-PERF-03` (`kalem_catalog_id_index` kurumsuz cache) |
| Yetkilendirme | 2 | 4 | 0 | 100% | 33.3 | — | `F-SEC-01`, `F-SEC-02`, `F-SEC-05`, `F-SEC-06`, `F-FE-02` |
| Gizlilik | 2 | 3 | 0 | 100% | 40.0 | — | `F-SEC-03` (`WizardMetadataView`), `F-SEC-07` (CSV formül), `F-SEC-08` (classify_rows PII sızıntısı) |
| Performans / Ölçeklenebilirlik | 2 | 2 | 2 | 66.7% | 50.0 | — | `EXPLAIN` 1.37ms iyi; `F-PERF-01` (2–4x queryset), `F-PERF-02` (akademik N+1); 10k–100k ölçek engellendi |
| Kod Temizliği / Mimari | 3 | 1 | 0 | 100% | 75.0 | — | Sıfır TODO/console.log; `F-BE-11` (çıplak `except:` satır 699), 125KB CSS |
| Entegrasyon / Bildirim / WhatsApp | 2 | 1 | 2 | 60.0 | 66.7 | — | `F-FE-06` (`IletisimTab` uygunluk); canlı WhatsApp & Celery worker test edilemedi (engellendi) |
| Hata Yönetimi | 2 | 3 | 0 | 100% | 40.0 | — | `F-BE-03`, `F-BE-07` (`str(exc)` sızıntısı), `F-FE-05` (`try/catch` yok) |
| Raporlama / Dışa Aktarma | 2 | 2 | 0 | 100% | 50.0 | — | `F-SEC-07` (CSV enjeksiyon), `F-FE-09` (multi-seviye roster bug) |
| Test Kapsamı | 2 | 2 | 1 | 80.0% | 50.0 | — | 14 stale backend test fixture + 11 stale E2E seçici; `kimlik-modal` çerezsiz atlandı |
| Canlıya Hazırlık | 0 | 1 | 0 | 100% | 0.0 | — | **Hazır Değil:** Açık P0 (`F-SEC-01`, `F-SEC-04`) ve P1 bulgular mevcut |

- **Başlangıç Genel Puan (29 puanlanabilen kategorinin eşit ağırlıklı ortalaması):** **52.9 / 100** (hesap: toplam `1535.0 / 29`).
- **Canlıya Hazırlık Kararı (Başlangıç):** **HAYIR** — P0 (`F-SEC-01`, `F-SEC-04`) ve çoklu P1 bulgu açık.

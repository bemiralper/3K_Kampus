# 04 — Backend ve API Denetimi (`backend/apps/ozel_ders/`)

## 1. Teknoloji Yığını ve Çalışma Ortamı
- **Runtime / Framework:** Python `3.12.16`, Django `5.2.20`, Django REST Framework `3.17.2`
- **Saat Dilimi ve Veritabanı Ayarları:** `TIME_ZONE = 'Europe/Istanbul'`, `USE_TZ = True`, `ATOMIC_REQUESTS = False`, PostgreSQL `17-alpine`, `CELERY = False`, `CACHES = LocMemCache`.
- **Docker Bağımlılıkları:** `lms-dev-backend-1` (`:8000`), `lms-dev-frontend-1` (`:3000`), `lms-dev-db-1` (`:5433 -> 5432`).

## 2. Çağrı Zinciri ve İş Kuralı Sahipliği
1. **HTTP Giriş:** `backend/apps/ozel_ders/urls.py` -> `interfaces/views.py` (`@ozel_ders_api` sarmalayıcısı `mandatory_ozel_ders_context`, `permission_classes`, `@guard_bad_input`).
2. **Bağlam Doğrulama (`interfaces/context.py` + `services/scope_guard.py`):** Kurum ve Şube kimliği zorunlu başlık/kullanıcı kapsamından (`X-Kurum-Id`, `X-Sube-Id`, `Personel.sube`) çözülür; çapraz şube veya çapraz kurum erişiminde `403 Forbidden` döner.
3. **İş Kuralları (`services/`):** Tüm yazma akışları (`program_service`, `slot_service`, `oturum_service`, `hakedis_service`, `ders_tatil_service`, `premium_kota_service`) `@transaction.atomic` blokları içinde domain kontrollerini işletir.

## 3. Doğrulanan Kritik Backend Bulguları ve Testleri

### 3.1 `student_lesson_summary.py` (`OZL2-02`, `OZL2-06`)
- **Ölçülen Hata:** `backend_deep_audit.py` içinde aktif `OgrenciKayit` (`12-A`) kaydına sahip sentetik öğrenci için `calculate_student_private_lesson_summary` yanıtında `sinif_ad = null` döndü. Kök neden: `Ogrenci` modelinde olmayan `sinif`/`aktif_sinif` öznitelikleri aranıyor; `program_service._ogrenci_sinif_map` kullanılmamış.
- **Ölçülen Sorgu Maliyeti (`backend_extra_audit.py`):** 6 programlı öğrenci için `calculate_student_private_lesson_summary` döngü içinde ayrı `resolve_paket_dersleri` çağrıları dahil toplam `31` SQL sorgusu çalıştırdı.

### 3.2 `materialize_service.py` (`OZL2-03`)
- **Ölçülen Sorgu Maliyeti (`backend_deep_audit.py`):** 300 günlük dönemde 41 oturum üreten `materialize_program` çağrısı **`381` SQL sorgusu** çalıştırdı; neden döngü içinde her gün için `is_holiday()` çağrısı yapılması (`conflict_service.blocked_holiday_dates` ile toplu ön-hesaplama yerine).

### 3.3 Transaction, Eşzamanlılık ve Doğrulama Testleri
- **`toplu_set_durum` Kısmi Hata Geri Alma (`backend_deep_audit.py`):** Geçmiş + gelecek tarihli iki oturuma toplu `ISLENDI` gönderildiğinde hata (`Henüz gerçekleşmemiş bir ders için yoklama girilemez.`) fırlatıldı ve ilk oturumun durumu `PLANLANDI` olarak geri alındı (`ROLLED_BACK_TO_PLANLANDI`).
- **Çift Telafi Engeli (`backend_extra_audit.py`):** Aynı `OGRENCI_GELMEDI` oturumu için ikinci kez `create_telafi` çağrıldığında `OzelDersError` (`Yalnızca "Telafi Bekleniyor" durumundaki dersler için telafi oluşturulabilir.`) ile engellendi.
- **Onaylı Hakediş Koruması (`backend_extra_audit.py`):** `hakedis_service.approve_hakedis` sonrası `oturum_service.set_durum` çağrısı `"Bu dersin hakedişi onaylandı..."` hatasıyla reddedildi.
- **Negatif Süre & Bozuk Parametre:** `end_time <= start_time` `BLOCKED (Başlangıç saati bitişten önce olmalı.)`; `GET /api/ozel-ders/hakedis/?yil=abc&ay=12` -> `400 Bad Request`.
- **Saat Dilimi & 29 Şubat (`backend_extra_audit.py`):** `timezone.localdate()` `Europe/Istanbul` (`2026-12-29`) ve `2024-02-29` `00:30–01:20` oturum/telafi akışları sorunsuz işlendi.

# 04 — Backend ve API Derin Denetimi

**Yığın:** Python 3.12.16 · Django 4.2.9 · DRF 3.14.0 · PostgreSQL 17.10 · Cache: `LocMemCache` · Celery/Redis: devre dışı (env tanımlı değil).

## API Grupları ve Çağrı Zinciri Özeti
1. **`/ogrenciler/api/` (`apps/ogrenci/api_urls.py`)**: `ActiveContextMiddleware` → `require_ogrenci_api` / `require_ogrenci_delete_api` / `require_ogrenci_foto_api` → `mandatory_ogrenci_context` / `_ogrenci_sube_gate` → `OgrenciService` / `list_helpers` / `not_service` / `lifecycle` → PostgreSQL.
2. **`/api/ogrenci-kayit/` (`apps/ogrenci_kayit/urls.py`)**: DRF `APIView` / `ViewSet` → `permissions.py` → `get_active_context` (⚠ **güvenlik açığı**) veya `get_mandatory_context` → `services.py` / `gunu_birlik.py` / `deneme_ucret.py` / `giris_belgesi.py` → PostgreSQL.
3. **`/api/kimlik/` (`apps/kimlik/interfaces/views.py`)**: Yalnızca `IsAuthenticated` (`F-SEC-05`).
4. **`/ogrenciler/api/<pk>/portal-account/`**: `apps/student_portal/views.py:staff_student_portal_account_api`.

## Başlıca Backend Bulguları (Değişiklik Öncesi)

### Güvenlik ve Kiracı/Şube İzolasyonu
- **`F-SEC-01` (P0):** `apps/ogrenci_kayit/application/services.py:get_active_context` (`L42-69`) `X-Kurum-ID` ve `X-Sube-ID` başlıklarını `user_can_access_kurum` / `get_allowed_subeler_for_user` kontrolü olmadan okur ve `int(...)` dönüşümünde `ValueError` yakalamaz (500). `TcCheckView`, `VeliTcCheckView`, `WizardNextStudentNumberView` ve tüm `GunuBirlik*View` uçları etkilenir.
- **`F-SEC-02` (P1):** `shared/context.py` (`get_secili_kurum_id`, `get_secili_sube_id`) başlıkları erişim doğrulaması yapmadan okur; `WizardMetadataView`, `KimlikResolveView`, `KimlikConflictReportView` etkilenir.
- **`F-SEC-03` (P1):** `WizardMetadataView` (`apps/ogrenci_kayit/interfaces/views.py:476-508`) `sube_id` yoksa `SinifSeviyesi`, `Alan` ve `Sinif` sorgularını `kurum_id` ile filtrelemez (kurumlar arası sızıntı). Ayrıca `GET` sırasında `ensure_all_system_lookups()` ve `ensure_locations()` ile DB yazımı yapar.
- **`F-SEC-04` (P0):** `DirectRegistrationView` (`apps/ogrenci_kayit/interfaces/views.py:774-777, 857-868`) aktif bir `asil` öğrenci Şube A'dan Şube B'deki bir `gunu_birlik` denemesine eklendiğinde `skip_profile_writes = True` atanmadan önce `ogrenci.sube_id = sube_id` kaydını yazar (öğrenciyi kalıcı olarak Şube B'ye taşır). Ayrıca satır 822'de `Alan.objects.filter(id=...)` kurum/şube/aktiflik filtresi içermez.
- **`F-SEC-05` (P1):** `apps/kimlik/interfaces/views.py` `KimlikResolveView` ve `KimlikConflictReportView` sadece `[IsAuthenticated]` gerektirir (modül yetkisi / şube erişimi yok); `exclude_kisi_id` `int(...)` hatasına açıktır.
- **`F-SEC-06` (P1):** `shared/permissions.py:_user_can_manage_student_photo` (`L292`) `is_staff` veya `bool(role_code)` üzerinden izin verir; kısıtlı rollerin (`meta_wa_reviewer` vb.) profil fotoğrafı yüklemesine/silmesine yol açar.
- **`F-SEC-07` (P2):** `shared/export/csv_export_service.py:_csv_cell` `=`, `+`, `-`, `@`, `\t`, `\r` ile başlayan hücrelerde CSV formül enjeksiyonunu engellemez.
- **`F-SEC-08` (P1):** `gunu_birlik.py:classify_rows` başka şubedeki öğrencinin `ogrenci_id`, `ad`, `soyad` alanlarını şube uyuşmazlığı reddedilmeden önce satıra yazar.

### Doğrulama, Sözleşme ve Hata Yönetimi
- **`F-BE-01` (P1):** `generate_student_number` (`services.py:363-399`) tüm kurumların `DraftEnrollment` ve `OgrenciKayit` kayıtlarını tarar (kurumlar arası çakışma + yarış koşulu + `prefix` ile `max_length=5` taşması).
- **`F-BE-02` (P1):** `parse_deneme_ucreti` (`deneme_ucret.py:42-55`) nokta karakterini koşulsuz sildiği için `"100.5"` → `1005` TL, `"100.50"` → `10050` TL olur. (Türkçe binlik `'1.500'` = `1500` korunmalı, `'100.5'`/`'100.50'` gibi ondalık giriş reddedilmelidir.)
- **`F-BE-03` (P1):** `parse_list_params` (`list_helpers.py:404-424`), `get_current_context` (`ogrenci/views.py:160-165`), `WizardPackageView.get`, `WizardDraftViewSet.partial_update`, `DirectRegistrationView:728`, `GunuBirlikDurumPermission` ve JSON gövdeli `ogrenci`/`veli`/`adres`/`not` uçlarında yakalanmayan `ValueError`/`AttributeError` (HTTP 500) riskleri vardır.
- **`F-BE-04` (P1):** `ogrenci_adresler_api` POST ve `ogrenci_adres_detail_api` PUT (`views.py:1527, 1597`) boş `posta_kodu` değerini `None` olarak yazar; sütun `NOT NULL` olduğundan `IntegrityError` (HTTP 500) fırlatır.
- **`F-BE-05` (P1):** `OgrenciKayit.__str__` (`domain/models.py`) nullable `self.sinif.ad` alanına korumasız erişir (`lms_db`'de 164/265 kayıt `sinif_id IS NULL`).
- **`F-BE-06` (P1):** `submit_draft` (`services.py:702-745`) `enrollment.sinif_seviyesi` ve `enrollment.alan` alanlarını düşürür, `KisiService.link_ogrenci`/`link_veli` çağırmaz, `select_for_update()` ve tenant FK doğrulaması içermez.
- **`F-BE-07` (P1):** `ogrenci_veliler_api` POST transaction dışındadır (`varsayilan=True` temizlenip `KimlikConflictError` oluşursa öğrenci varsayılan velisiz kalır). `PUT` `varsayilan: 'false'` değerini truthy sayar, `kisi` bağlantısını güncellemez, ham `str(exc)` sızdırır. `_veli_api_dict` `kisi_id` döndürmez ve **GET isteğinde `veli.save()` çalıştırır**.
- **`F-BE-08` (P1):** `DirectRegistrationView:992` ve `submit_draft:783` `transaction.atomic()` içinde iç savepoint olmadan `except Exception` kullandığından DB hatası dış PG transaction'ını bozar. Ayrıca `EkHizmet.objects.create(kod=f"DNM_{deneme_paketi.kod}")` çakışma korumasına sahip değil.
- **`F-BE-09` (P2):** `DraftEnrollmentSerializer` `STUDENT_NO_VALIDATOR` 3–10 hane kabul ederken DB sütunu `max_length=5`; `Draft*Serializer` sınıfları Türkçe `İ/I/i/ı` bozan Python `.title()`/`.capitalize()` kullanır.
- **`F-BE-10` (P2):** `not_service.py` `list_merged_notes` satır 298 sözleşme notlarını `q.lower()` ile arar; `create_note`/`update_note`/`soft_delete_note` atomic audit sarmalamasından yoksundur.
- **`F-BE-11` (P2):** `ogrenci/views.py:699` legacy görünümünde çıplak `except:` vardır; `ogrenci_profil_foto_api` eski fotoğrafı `save()` öncesinde siler; `giris_belgesi_filename` Türkçe karakterleri `-` yapar; `GunuBirlikExcelView.post` dosya boyutu/satır sayısı sınırı taşımaz; `GunuBirlikView.get` sayfalamasızdır.
- **`F-BE-12` (P2):** `lifecycle.py` `Seat`/`Locker` `select_for_update()` çağrılarında `.order_by('pk')` yoktur (deadlock riski); günü birlik pasife almada N+1 sorgu vardır.
- **`F-BE-13` (P2):** `apply_smart_search` öğrenci `telefon` alanında rakam dışı temizlik yaparken `veliler__telefon` alanında yapmaz; `list_misafirler._phone_search_q` boşluklu saklanan numaraları normalize etmez.
- **`F-BE-14` (P2):** `OgrenciService._validate` boşluktan ibaret `ad`/`soyad`, tip/uzunluk ve `cinsiyet`/`kayit_turu` enum doğrulaması yapmaz; `veli_telefon.py` string olmayan `row['numara']` girişinde hata verir.
- **`F-DATA-01` (P1):** `apps/ogrenci/backup_resources.py` içinde `ogrenci.OgrenciNot` ve `ogrenci.OgrenciNotAuditLog` tanımlı değildir.
- **`F-PERF-01` (P2):** `ogrenci_list_api` `build_kayit_queryset` fonksiyonunu her istekte 2–4 kez çağırır.
- **`F-PERF-02` (P2):** `ogrenci_akademik_api` kayıt başına N+1 `Sozlesme` ve `OgrenciEkHizmet` sorgusu çalıştırır.
- **`F-PERF-03` (P2):** `build_catalog_id_index()` global `'ogrenci:kalem_catalog_id_index'` önbellek anahtarı kullanır (kurum izolasyonu ve güncelleme geçersizleştirme yok).

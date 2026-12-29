# 05 — Veritabanı Bütünlüğü, İndeksler ve Sorgu Planı

**Canlı Geliştirme DB (Salt Okunur İncelendi):** `postgres:17.10-alpine`, `db:5432` (host `:5433`), `lms_db`, collation `en_US.utf8`, PG `TimeZone=UTC` (uygulama `TIME_ZONE=Europe/Istanbul`, `USE_TZ=True`).  
**Test DB (İzole):** `test_lms_ogrenci_audit`.  
**Migration Durumu:** `ogrenci` `0001–0018`, `ogrenci_kayit` `0001–0005`, `kimlik` `0001–0002` — tümü uygulanmış (toplam `django_migrations=450`). Yeni migration üretilmedi.

## Canlı Veri Satır Sayıları ve Bütünlük Kontrolü (PII Maskeli)

| Tablo / Kontrol | Değer | Yorum |
|---|---|---|
| `kurum` / `sube` / `egitim_yili` / `auth_user` | 1 / 2 / 2 / 20 | `meta.reviewer` dışındaki tüm aktif personel hesaplarının `personel` kaydı bağlı |
| `ogrenci` toplam | 265 | `asil=223`, `deneme_kulubu=37`, `gunu_birlik=5` |
| `ogrenci` boş `tc_kimlik_no` / boş `ad,soyad` | 0 / 0 | Temiz |
| `ogrenci` boş `telefon` | 42 | İsteğe bağlı alan, normal |
| `ogrenci_kayit` toplam | 265 | `okul_no` boş: 0, `sinif_seviyesi_id` NULL: 0 |
| `ogrenci_kayit` `sinif_id IS NULL` | **164** | **Kritik uyumluluk riski:** `OgrenciKayit.__str__` `self.sinif.ad` çağırıp `AttributeError` fırlatıyor (`F-BE-05`) |
| `ogrenci_kayit` `alan_id IS NULL` | 58 | Alan gerektirmeyen seviyeler olabilir; doğrulama belirsizliği not edildi |
| `gunu_birlik` kayıtlarında `OgrenciKayit` varlığı | **5 / 5** | `gunu_birlik.py` docstring'i "yıllık `OgrenciKayit` açılmaz" derken `DirectRegistrationView` hepsine kayıt açıyor (`F-RULE-01`) |
| `ogrenci_veli` toplam / çoklu `varsayilan=true` / geçersiz `veli_turu` | 365 / 0 / 0 | Temiz |
| `ogrenci_adres` toplam / sahipsiz / `posta_kodu IS NULL` | 265 / 0 / 0 | Mevcut veriler temiz; ancak API boş `posta_kodu`'da `None` yazıp NOT NULL hatası üretiyor (`F-BE-04`) |
| `ogrenci_not` / `ogrenci_not_audit_log` | 166 / 183 | **`backup_resources.py` yedekleme kapsamında DEĞİL** (`F-DATA-01`) |
| `ogrenci_egitim_paketi` / `ogrenci_ek_hizmet` | 450 / 666 | Mevcut |
| `kimlik_kisi` / `wizard_draft` | 641 / 0 | Temiz |

## Şema / Kısıt ve İndeks İncelemesi
- **Collation vs Türkçe Arama:** PostgreSQL collation `en_US.utf8` ham `ILIKE` sorgularında Türkçe `İ/I/ı/i` eşleşmesini bozar; ancak `backend/shared/turkish_search.py` `TurkishIContains` lookup'ını global kaydettiği için `test_turkish_search.py` geçmektedir.
- **Yedek (Redundant) İndeksler (MOD 2'de migration açılmadı, `11-oneriler.md`'ye alındı):**
  - `ogrenci_kayit`: `ogrenci_kay_ogrenci_b610e1_idx (ogrenci_id, egitim_yili_id)` indeksi, `unique_ogrenci_per_year UNIQUE (ogrenci_id, egitim_yili_id)` ile birebir aynıdır.
  - `ogrenci_kayit`: `ogrenci_kayit_school_idx (school_id)` ve otomatik FK indeksi `ogrenci_kayit_school_id_b8ee936b (school_id)` çiftlenmiş durumdadır.
- **Constraint Boşlukları:**
  - `OgrenciAdres.posta_kodu` `NOT NULL` (`CharField(max_length=10, blank=True)`), API ise `or None` göndererek `IntegrityError` üretmektedir.
  - `DraftEnrollment.ogrenci_no` DB sütunu `max_length=5` iken `STUDENT_NO_VALIDATOR` 3–10 haneye izin verir (`F-BE-09`).
  - `OgrenciVeli` için öğrenci başına tek `varsayilan=True` kısmi unique kısıtı yok; uygulama katmanı transaction olmadan güncellediği için yarış durumunda çift `varsayilan` veya sıfır `varsayilan` oluşabilir (`F-BE-07`).

## Sorgu Planı ve Maliyet (`EXPLAIN ANALYZE` — Salt Okunur)
```sql
EXPLAIN ANALYZE
SELECT ok.id, o.ad, o.soyad, s.ad
FROM ogrenci_kayit ok
JOIN ogrenci o ON o.id = ok.ogrenci_id
LEFT JOIN sinif s ON s.id = ok.sinif_id
WHERE ok.kurum_id = 2 AND ok.sube_id = 1 AND ok.aktif_mi = true
ORDER BY o.ad, o.soyad LIMIT 25;
```
- **Plan:** `Index Scan using ogrenci_ad_4b99e0_idx` → `Nested Loop` (`ogrenci_kayit_ogrenci_id_597e5009`) → `Memoize` (`sinif_pkey`).
- **Süre:** Planning `2.930 ms`, Execution `1.374 ms` (265 satır ölçeğinde çok hızlı; 10.000+ satırda `kurum_id, sube_id, aktif_mi` filtre seçiciliği için performans ayrıca izlenmelidir).
- **Uygulama Katmanı Sorgu Sorunları:**
  - `ogrenci_list_api`: `build_kayit_queryset` her istekte **iki kez** çağrılır (biri `filter_counts`, biri `paginate_queryset`), sıfır sonuç fallback'inde **4 keze** kadar çıkar. Her çağrıda Python tarafında `reconcile_kayit_ids_with_kalemler` + `Sozlesme` taraması tekrarlanabilir (`F-PERF-01`).
  - `ogrenci_akademik_api`: `for kayit in kayitlar:` döngüsü içinde her kayıt için ayrı `Sozlesme` ve `OgrenciEkHizmet` sorgusu çalıştırır (N+1, `F-PERF-02`).
  - `lifecycle.py`: `Seat` / `Locker` `select_for_update()` sorgularında `.order_by('pk')` yok (deadlock riski) ve günü birlik pasife almada N+1 sınav kontrolü var (`F-BE-12`).

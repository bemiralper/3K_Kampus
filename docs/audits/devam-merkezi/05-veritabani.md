# 05 — Veritabanı, Bütünlük ve Sorgu Maliyeti (`devam-merkezi`)

## 1. Üç Yönlü Şema Karşılaştırması (`models` / `migrations` / PostgreSQL 17 `lms_db`)

- `python manage.py makemigrations --check --dry-run academic coaching kutuphane` → **`No changes detected`** (tüm migration'lar `lms_db` üzerinde `[X]` uygulanmış).
- PostgreSQL sürümü: `PostgreSQL 17.10`, DB TZ: `UTC` (`now() = 2026-12-30 20:52:06+00`).

### Satır Sayıları (`lms_db`, salt okunur)
| Tablo | Satır |
| --- | ---: |
| `academic_attendanceautomationsetting` | 0 |
| `academic_class_attendance_notify_log` | 1.291 |
| `academic_class_period_attendance_record` | 4.434 |
| `academic_class_period_attendance_session` | 1.235 |
| `academic_periodattendancenotificationplan` | 0 |
| `coaching_attendance_coach_digest` | 2.340 |
| `coaching_attendance_threshold` | 1 |
| `kutuphane_ogrenci_izin` | 403 |
| `kutuphane_yoklama_bildirim_ayar` | 1 |
| `kutuphane_yoklama_bildirim_log` | 5.498 |
| `kutuphane_yoklama_kayit` | 28.091 |
| `kutuphane_yoklama_oturum` | 1.019 |

## 2. Veri Bütünlüğü Kontrolleri (`lms_db`, toplu sayım — PII yok)

| Kontrol | Sonuç |
| --- | ---: |
| `class_rec_dup` (`session_id, student_id`) | 0 |
| `class_rec_exit_lt_late` | 0 |
| `class_rec_late_no_time` | 0 |
| `class_rec_present_has_late` | 0 |
| `class_rec_orphan_sess` | 0 |
| `kut_izin_bad_range` | 0 |
| `kut_rec_orphan_sess` | 0 |
| `notify_log_dup_src` | 0 |

## 3. Eksik Kısıtlar ve Tekrarlı İndeksler (MOD 2'de Migration Yasak — Öneri/MOD 3)

### Tekrarlı İndeksler (71 indeks tarandı)
- `academic_class_period_attendance_record`: `..._session_id_fafe7375` indeks, `unique_class_period_attendance_student (session_id, student_id)` indeksinin sol öneki.
- `academic_class_period_attendance_session`: `..._sinif_id_bfe1d733` indeks, `acad_period_att_sinif_date (sinif_id, session_date)` ve `unique_active_class_period_attendance (sinif_id, session_date, period)` indekslerinin sol öneki.
- `coaching_attendance_coach_digest`: `..._coach_id_942bf85a` indeks, `coach_att_digest_day_idx` ve `unique_attendance_coach_digest` indekslerinin sol öneki.
- `kutuphane_yoklama_kayit`: `..._attendance_session_id_0702387b` ve `kutuphane_y_attenda_c127cb_idx (attendance_session_id, ogrenci_id)` indeksleri, `unique_yoklama_kayit_ogrenci (attendance_session_id, ogrenci_id)` ile **birebir/sol-önek tekrar**.
- `kutuphane_yoklama_bildirim_log`: `..._attendance_session_id_d8464241` indeks, `kutuphane_y_attenda_bb6776_idx` ve `unique_yoklama_bildirim_per_veli` sol öneki.

### Eksik DB Kısıtları & İlişki Notları
- `academic_class_period_attendance_record`: `status IN (...)`, `late_time IS NULL` (PRESENT), `exit_time >= late_time` CHECK kısıtı yok.
- `coaching_attendance_threshold`: `absence_alarm >= absence_attention`, `late_alarm >= late_attention`, `1..60` CHECK kısıtı ve `sube_id` alanı yok.
- `kutuphane_yoklama_oturum`: `unique_yoklama_lesson` PostgreSQL'de `ders_no IS NULL` iken mükerrer kayda izin verir.
- `kutuphane_ogrenci_izin`: `bitis_tarihi >= baslangic_tarihi`, `WEEKLY => gun IS NOT NULL`, `PERIOD => periyot_kodu IS NOT NULL` CHECK kısıtları yok; `sube_id` kolonu yok.
- `kutuphane_*` tablolarında `ogrenci_id`, `veli_id`, `kurum_id`, `kaydeden_id`, `olusturan_id`, `sent_by_id` alanları FK yerine ham `IntegerField` (DB düzeyinde referans bütünlüğü yok).
- `academic_periodattendancenotificationplan` ve `academic_attendanceautomationsetting`: `Meta` (`verbose_name`), `created_at`/`updated_at` ve bazı `blank=True` ayarları eksik.

## 4. Başlangıç Sorgu Maliyeti & `EXPLAIN ANALYZE` (İzole `test_test_lms_devam_merkezi_audit`)

| Fonksiyon / Ölçek | SQL Sayısı | İzin SQL | Süre (ms) | Not |
| --- | ---: | ---: | ---: | --- |
| `build_coach_period_attendance_context` (5 sınıf) | 8 | 0 | 26,20 | Toplu sorgu iyi |
| `get_or_build_period_roster` (**10 öğrenci**) | **19** | **10** | 191,21 | **Doğrulanmış N+1 (`9 + N`)** |
| `get_or_build_period_roster` (**40 öğrenci**) | **49** | **40** | 316,63 | **Her öğrenci için ayrı `kutuphane_ogrenci_izin` SQL** |
| `build_coach_period_day_roster` (50 öğrenci) | 4 | 0 | 49,54 | Toplu sorgu iyi |
| `followup_payload_for_students` (50 öğrenci, 1.050 kayıt) | 11 | 0 | 128,35 | Toplu sorgu iyi |
| `build_attendance_analytics` (50 öğrenci, 1.050 kayıt) | 8 | 0 | 288,95 | Toplu sorgu iyi; Python bellek maliyeti `2×span_days` |

```text
Nested Loop (actual time=0.039..0.341 rows=1050 loops=1)
  -> Seq Scan on academic_class_period_attendance_session s (actual rows=106 loops=1)
       Filter: (is_active AND session_date >= '2026-11-30' AND session_date <= '2026-12-30')
  -> Index Scan using academic_class_period_attendance_record_session_id_fafe7375 on academic_class_period_attendance_record r (actual rows=10 loops=106)
Planning Time: 0.285 ms | Execution Time: 0.389 ms
```
*Ölçek sınırı:* `audit_db_perf.py` 1.050 sentetik satırla çalıştı (rollback ile temizlendi). `10.000` / `100.000` satırlık yük ölçümü Docker geliştirme belleği/süresi nedeniyle ayrıca yapılmadı.

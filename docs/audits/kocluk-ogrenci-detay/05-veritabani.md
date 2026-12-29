# 05 — Veritabanı Bütünlüğü ve Sorgu Maliyeti

## 1. Şema, Migration ve Docker DB Durumu

- Yerel Docker PostgreSQL (`lms-dev-db-1`, port `5433`): canlı geliştirme verisinde 265 `ogrenci` ve 15 `coaching_*` tablosu aktif. Hiçbir gerçek veriye dokunulmadı.
- `makemigrations --check --dry-run` sonucu: Kapsam içi uygulamalarda (`coaching`, `study_program`, `assignment_manual`, `student_resources`, `kutuphane`, `student_portal`) bekleyen model/migration farkı **yok**. Yalnız `olcme_degerlendirme` altında Meta sıralama farkı (`0057_alter_optikform_options_...`) gözlendi (kapsam dışı, yeni migration üretilmeyecek).

## 2. Ölçülen Başlangıç Sorgu Sayıları (İzole `test_lms_db` Sentetik Veri Seti)

Veri seti: 1 öğrenci, 25 farklı yayınevli `StudentResourceAssignment`, 10 `ManualAssignment`, 10 `GorusmeKaydi`, 10 `WeeklyProgram`, 8 `Exam` (`YKS_TYT`) + `StudentAnswer`.

| Endpoint | HTTP | Toplam Sorgu | Süre (ms) | Dikkat Çeken Tekrar / N+1 |
|---|---|---:|---:|---|
| `GET /api/coaching/students/<id>/profile/` | 200 | **54** | 802.72 | `8` kez `egitim_yili` sorgusu; profil birleştirme (BFF) normal aralıkta ancak sadeleştirilebilir |
| `GET /api/coaching/manual-assignments/assignments/student_assignments/?student_id=<id>` | 200 | **29** | 37.15 | N+1 yok; stats sorguları ekli |
| `GET /api/student-resources/assignments/student_detail/?student_id=<id>` | 200 | **47** | 33.57 | **25 kez `resource_publisher`** (`N+1` — `KOD-01`, Sentry `3K-KAMPUS-BACKEND-2Z`) |
| `GET /api/coaching/study-program/programs/?student_id=<id>&is_template=false` | 200 | **23** | 55.19 | Prefetch'ler aktif (`days__blocks__lesson`, `badges`) |
| `GET /api/coaching/gorusmeler/?ogrenci_id=<id>&ordering=-gorusme_tarihi` | 200 | **23** | 16.24 | `select_related('ogrenci', 'koc__teacher', 'olusturan')` + `prefetch_related('aksiyonlar')` |
| `GET /api/coaching/olcme-degerlendirme/student-exams/<id>/` | 200 | **270** | 158.47 | **`23` kez `egitim_yili`** + her sınav için döngüde tekil `blocks_for_answers` (`KOD-03`) |

> Not: `probe_backend_queries.py` içinde `portal_thread` ve `kutuphane_overview` Django view fonksiyonları oldukları için DRF `force_authenticate` ile `401` döndü (birim testlerde `Client.force_login` / `APIClient.force_login` kullanılacak; `apps.student_portal` ve `apps.kutuphane` mevcut testleri `200 OK` geçti).

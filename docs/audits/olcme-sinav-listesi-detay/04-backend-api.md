# 04 — Backend & API Denetimi

## 1. Teknoloji Yığını ve Giriş Noktaları
- **Yığın:** Python `3.12.16`, Django `5.2.20`, Django REST Framework `3.17.2`.
- **Ana Yönlendirici:** `backend/apps/coaching/olcme_degerlendirme/urls.py`
  - `ExamViewSet` (`/api/coaching/olcme-degerlendirme/exams/...`)
  - `AnswerKeyViewSet` (`/exams/<pk>/answer-keys/...`)
  - `roster_views.py` (`participants/`, `rooms/`, `seating/`, `audience/`, `roster-export/`, `hatirlatma/`)
  - `result_views.py`, `dual_dat_views.py`, `omr_views.py`
  - `analysis_views.py`, `karne_views.py`, `publish_views.py`, `mapping_template_views.py`

## 2. Doğrulanmış Backend / API Bulguları
1. **Cross-Tenant Şablon Silme (`OLC-01`):** `mapping_template_views.py:66-73` `delete_mapping_template`, `_visible_templates(request)` ile `kurum__isnull=True` global kayıtları silmeye izin verir (`backend_audit2.py`: Kurum 2 kullanıcısı global şablonu sildi -> `204`).
2. **Kilit Koruması Eksiklikleri (`OLC-02`):** `Exam.is_locked=True` yalnızca `ExamUpdateSerializer` içindeki 4 alanda (`wrong_answer_count`, `per_section_penalty`, `score_coefficients`, `exam_type`) denetlenir. `update_status`, `add_section`, `update_section`, `remove_section`, `reorder_sections`, `apply_template`, `ensure_sub_sections`, `set_optional_philosophy`, `link_subjects`, `ExamUpdateSerializer.include_optional_philosophy`, `AnswerKeyViewSet` (`bulk_import`, `update_item`, `bulk_update_items`, `bulk_assign_outcomes`, `destroy`) ve `perform_destroy` kilitli sınava `200`/`204` döndürür (`backend_audit.py` + `backend_audit2.py`).
3. **Transaction & Doğrulama Eksiklikleri (`OLC-03`, `OLC-09`):**
   - `ExamViewSet.copy` (`exam_views.py:1132`) `@transaction.atomic` taşımıyor; `_fill_session_roster` hata fırlattığında yarım kopyalanmış `Exam` DB'ye yazıldı (`leaked: true`).
   - `ExamViewSet.copy` `name: "   "` değerini `201` ile kaydediyor.
   - `ExamViewSet.add_session` / `update_session` `start_time='12:00', end_time='10:00'` değerine `201` döndürüyor (`ExamSessionSerializer` saat sırası doğrulaması yok).
4. **`rematch_unmatched` / `rematch_all_exams` Açıkları (`OLC-06`):** `result_views.py:1495` ve `1630` yalnız `raw_student_id` sütununa bakıp `sa.raw_tc_kimlik` alanını okumuyor (`backend_audit2.py`: `newly_matched: 0`). Ayrıca `rematch_all_exams` yeni eşleşen sınavlar için `refresh_exam_scores(exam)` çağırmıyor.
5. **Çok Sözcüklü Arama (`OLC-08`):** `exam_views.py:139` `qs.filter(name__icontains=search)` tam alt-dize aradığı için `'Deneme Iğdır'` araması `'İzmir Deneme Sınavı Iğdır'` kaydını kaçırıyor (`0` sonuç).
6. **CSV Formül Enjeksiyonu:** `export_session_results` ve `exam_analysis_rankings?format=csv` `=CMD()` saldırısına karşı korumalı (`'=CMD()` üretiyor); ancak frontend `rosterExport.ts:300` korumasız (`OLC-07`).
7. **Sorgu Maliyeti & N+1:**
   - `roster_views.py:1145` (`exam_hatirlatma_send`) döngü içinde satır başına `ExamParticipant.objects...get()` ve `OgrenciVeli.objects...first()` sorguları atıyor (`OLC-16`).
   - Ölçek ölçümleri (`test_test_lms_olcme_audit`): `exam_list` 11 SQL (`8.27ms` → 25 sınav `12.46ms`), `participants` 15 SQL (`5.53ms` → 101 kayıt `12.13ms`), `analysis_students` 24 SQL, `analysis_questions` 19 SQL. Soğuk `analysis_summary` eksik `StudentStoredScore` satırlarını GET içinde doldurduğundan 43 SQL (`35.8ms`), sıcak okumada 18 SQL (`13.34ms`).

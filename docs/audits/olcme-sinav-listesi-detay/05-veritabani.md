# 05 — Veritabanı Denetimi

## 1. Motor, Kolasyon ve Şema Doğrulaması
- **Veritabanı:** PostgreSQL 17 (`lms-dev-db-1`), `server_encoding = UTF8`, `datcollate = en_US.utf8`, `datctype = en_US.utf8`.
- **İzole Test Veritabanı:** `test_test_lms_olcme_audit` (`en_US.utf8`).
- **Canlı `lms_db` Salt Okunur Satır Sayıları:** `olcme_degerlendirme_exam` `64`, `examsession` `63`, `studentanswer` `3.754`, `answerkey` `114`, `examparticipant` `5.308`, `examroom` `83`.

## 2. Migration ve Model Uyumluluğu (`OLC-14` / `ONR-01` & `ONR-02`)
- `0057_alter_optikform_options_alter_optikformalani_options` ve `0058_exam_tr_search_index` (`pg_trgm` uzantısı + `olcme_exam_name_tr_trgm_idx` GIN trigram indeksi) `lms_db` ve test veritabanına uygulandı.
- `makemigrations olcme_degerlendirme --check --dry-run` sonucu: **`No changes detected in app 'olcme_degerlendirme'`** (çıkış kodu `0`, sıfır drift).

## 3. Veri Bütünlüğü Kontrolleri (`lms_db`, Salt Okunur)
- Yetim `StudentAnswer` (`session_id` yok): `0` kayıt.
- Birden çok `is_primary=True` `AnswerKey`: `0` kayıt.
- Aynı oturumda mükerrer `student_id`: `0` kayıt (`unique_session_student` kısmi unique indeksi aktif).
- Kurumu boş aktif `Exam`: `0` kayıt.
- Kısıtlar (`pg_constraint` on `olcme_degerlendirme_exam`): `duration_minutes >= 0`, `puan_yili >= 0`, `wrong_answer_count >= 0`, `linked_tyt_exam_id` UNIQUE.

## 4. Sorgu Planı (`EXPLAIN (ANALYZE, BUFFERS)`)
`SELECT id, name, exam_type, status, exam_date FROM olcme_degerlendirme_exam WHERE is_active = true AND kurum_id = 2 AND sube_id = 1 ORDER BY exam_date DESC NULLS LAST, created_at DESC LIMIT 20;`
- **Plan:** `Limit -> Sort (quicksort Memory: 30kB) -> Seq Scan on olcme_degerlendirme_exam (rows=39, filtered=25)`.
- **Execution Time:** `0.238 ms`, `Buffers: shared hit=8`. Mevcut satır sayısında (`64`) indeks gerekmeden bellek içi sıralama `0.24 ms`'de tamamlanmaktadır (yeni şema/indeks değişikliği önerilmez).

# 08 — Başlangıç ve İkinci Denetim Test & Performans Ölçümleri

## 1. Backend Test Sonuçları (`DJANGO_ENV=test`)

- **Başlangıç:** `160 / 160` geçti (`9.938s`).
- **Nihai Doğrulama (`MOD 2` + `MOD 3` `ONR-01`..`ONR-05` sonrası):**
  - Migration kontrolü: `cd backend && DJANGO_ENV=test venv/bin/python manage.py makemigrations --check --dry-run` -> `No changes detected` (`exit 0`, `0057_alter_optikform_options_alter_optikformalani_options` eklendi).
  - Modül & BFF regresyon paketi: `cd backend && DJANGO_ENV=test venv/bin/python manage.py test --noinput apps.coaching.tests.test_coach_student_api apps.coaching.tests.test_coach_portal_visibility apps.coaching.tests.test_coach_exam_workspace apps.coaching.tests.test_olcme_development_analysis apps.coaching.tests.test_olcme_exam_list apps.coaching.tests.test_parent_exam_report apps.coaching.tests.test_risk_report_notifications apps.coaching.tests.test_attendance_followup apps.coaching.tests.test_homework_access_lifecycle apps.coaching.study_program.tests apps.student_portal.tests.test_portal_endpoints_and_isolation apps.student_resources.tests.test_coach_student_list_scope apps.kutuphane.tests.test_student_resource_filters`
  - Sonuç: **`Ran 197 tests in 11.246s — OK`** (`0` hata, `0` başarısız, `0` atlanan).

## 2. Frontend Statik, Build ve Playwright Sonuçları

- TypeScript (`cd frontend && npx tsc --noEmit`): **0 hata** (`exit code 0`).
- Next.js Production Build (`cd frontend && npm run build`): **Başarılı** (`exit code 0`).
- Tam Playwright + Axe Paketi (`PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test e2e/exam-analytics.spec.ts e2e/exam-analytics-model.spec.ts e2e/student360-v3-regressions.spec.ts --reporter=list`):
  - **`24 / 24` geçti** (`21.5s`, `0` hata, `0` atlanan):
    - `e2e/exam-analytics.spec.ts` (`ONR-01`): **`12 / 12` geçti**
    - `e2e/exam-analytics-model.spec.ts`: **`7 / 7` geçti**
    - `e2e/student360-v3-regressions.spec.ts` (`KOD-*`, `ONR-02`, `ONR-05`): **`5 / 5` geçti** (Koç portal kabuğu + V3 sekmeler + `ParentExamReportStudio` açık/koyu temada `Axe = 0` ihlal, `320..2560px` yatay taşma `0`).

## 3. SQL Sorgu Sayısı ve Süre Önce / Sonra Karşılaştırması (Aynı Sentetik Veri Seti)

| Uç Nokta | Önce Sorgu | Sonra Sorgu | Önce / Sonra Notu |
|---|---:|---:|---|
| `GET /api/coaching/students/<id>/profile/` (`ONR-03`) | **53** (`49` app sorgusu) | **27** (**`23` app sorgusu**) | `test_profile_sql_query_budget_and_parity` (`<= 25`) eklendi ve geçti |
| `GET /api/student-resources/assignments/student_detail/` (25 farklı yayınevli kitap) | **47** (25 `resource_publisher`) | **25** (1 JOIN, **0** tekil `FROM "resource_publisher"`) | N+1 tamamen giderildi (`3K-KAMPUS-BACKEND-2Z`) |
| `GET /api/coaching/olcme-degerlendirme/student-exams/<id>/` (8 sınav) | **270** (23 `egitim_yili`) | **257** (ilk soğuk) / **35** (sıcak önbellek, **47.6 ms**) | Sıcak okumada **%87 sorgu azalımı** (`35` sabit sorgu) |
| `GET /kutuphane/api/ogrenci-kaynaklar/?ogrenci_id=<id>` | Tüm şube (`500` öğrenciye kadar) | **17** sorgu (**13.51 ms**, yalnız 1 öğrenci) | Gereksiz 500 öğrenci aktarımı ve sınır riski kalktı |
| `GET /api/student/coach-threads/<id>/` | — (401 auth uyumu düzeltildi) | **21** sorgu (**14.23 ms**, `200 OK`) | Doğrudan doğrulandı |

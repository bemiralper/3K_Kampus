# 04 — Backend ve API Denetimi

## 1. Çağrı Zinciri ve Giriş Noktaları

Tüm API'ler `CsrfExemptSessionAuthentication` veya Django oturum kimliği (`IsAuthenticated`) + `mandatory_coaching_context` / `mandatory_kutuphane_context` / `student_exam_scope` bağlam denetimlerinden geçer.

- **`GET /api/coaching/students/<id>/profile/` (`CoachStudentProfileView`):**
  1. `release_hidden_coach_assignments([student_id])` ve `is_student_visible_in_coach_portal(student_id)` → görünür olmayan öğrenciye `404`.
  2. `assert_coaching_student_sube_access` + `user_can_access_student`.
  3. `build_coach_student_profile` → kimlik, koç bağlamı, `RiskEngine.analyze_student`, son 5 görüşme, aktif haftalık program, ödev sayaçları, kütüphane + sınıf yoklama birleşimi, sınav hızlı özeti.
- **`POST /api/coaching/students/<id>/risk-report/` (`CoachStudentRiskReportView`):**
  - Zorunlu `reason` doğrulaması, `CoachingEvent(event_type='RISK')` oluşturur, `create_meeting_draft=True` ise aynı öğrenci için acil görüşme taslağı (`GorusmeKaydi`) yaratır ve `CoachingRiskNotificationService().notify_admins_of_risk_report(...)` çağırır. Not: Yönetici bildirim hatası yakalanıp loglanır, event kaydı korunur.
- **`GET /api/student-resources/assignments/student_detail/?student_id=<id>` (`StudentResourceAssignmentViewSet.student_detail`):**
  - `mandatory_student_resources_context` + `user_can_access_student` + şube kontrolü + `heal_mismatched_assignments`.
  - **Bulgu (`KOD-01`):** `assignments_qs` `.select_related('lesson', 'resource_book', 'resource_book__ders', 'resource_book__book_type', 'coach')` içinde `resource_book__publisher` unutulmuş (`ResourceBook.yayinevi` `@property` her satırda `self.publisher.ad` sorgusu üretiyor). `active_lists_qs` prefetch'inde de `items__resource_book__publisher` ve `items__assignment__resource_book__publisher` eksik.
- **`GET /api/coaching/olcme-degerlendirme/student-exams/<id>/` (`student_exam_results`):**
  - **Bulgu (`KOD-03`):** `scoped_answers` `select_related('session__exam', 'student')` içinde `'session__exam__egitim_yili'` yok; her sınav için `blocks_for_answers(exam, [answer], year)` çağrısı döngü içinde çalışıyor ve ilk/eksik durumda `StudentStoredScore` üretimiyle birlikte 8 sınavda toplam **270 SQL sorgusu** (`23` adet `egitim_yili` sorgusu) gözlendi.
- **`GET /kutuphane/api/ogrenci-kaynaklar/` (`api_student_resource_overview`):**
  - **Bulgu (`KOD-02`):** `filtre` ve `search` parametrelerini destekliyor, ancak tek öğrenci kimliği (`ogrenci_id`) filtresi sunmadığı için `StudentIdentityDrawerV3` şubedeki 500 öğrenciye kadar tüm masa/dolap listesini çekiyor.
- **`GET/POST /api/student/coach-threads/<id>/` (`coach_portal_thread_api`):**
  - `assert_record_sube_access` + `user_can_access_student` doğruluyor; `GET` işleminde `read_by_coach_at` güncelleniyor; `POST` `@transaction.atomic` içinde 1–2000 karakter mesaj doğrulaması yapıyor.

## 2. İş Kuralı Sahibi, Transaction, Eş Zamanlılık ve Hata Yönetimi

- `WeeklyProgramViewSet.create`: `(student, week_start, is_template=False)` tekilliği mevcutsa idempotent biçimde `200 OK` döner; ilk oluşturmada `_sync_to_calendar` çağrılır.
- `student_exam_study_action`: `transaction.atomic()` içinde `Ogrenci.objects.select_for_update()` + `ExamStudyAction.objects.select_for_update()` kullanarak eş zamanlı karar yazımlarını serileştirir ve stale `revision` için `409 Conflict` döner.
- `CoachStudentRiskReportView`: `create_meeting_draft=True` iken `CoachingEvent` + `GorusmeKaydi` + `event.save(...)` birleşimi tek bir `transaction.atomic()` bloğu içine alınmamışsa da kritik tutarsızlık riski düşüktür; ancak bildirim hata yönetimi doğru şekilde izole edilmiştir.

# 02 — Kapsam Envanteri ve Uçtan Uca Akış Eşlemesi

**Hedef Modül:** [Koçluk / Öğrenci Detay](https://www.3kkampus.com/coach/ogrenciler) → `/coach/ogrenciler/[id]` (V3 Öğrenci 360)  
**Kapsam Dışı Tutulan İlgisiz Alanlar:** Admin Portal Öğrenci Detay (`/ogrenciler/[id]`) — ortak paylaşılan bileşenler (`ParentExamReportStudio`, `StudentDetailModal`, `GorusmeFormDrawer`, `GorusmeDetailDrawer`) yalnız geriye dönük uyumluluk korunarak incelenmiştir.

---

## 1. Frontend Sayfa, Sekme, Çekmece ve Bileşen Envanteri

| Tür | Öğe / Ekran | Dosya & Sembol | Durum |
|---|---|---|---|
| Giriş Rotası | Öğrenci 360 Sayfası | `frontend/app/coach/ogrenciler/[id]/page.tsx` (`StudentDetailPage`), `Student360Client.tsx` | Aktif |
| Ana Kabuk | Başlık, 4 Sekme, Sağ Bağlam Sütunu | `frontend/components/coach/student360-v3/StudentProfileV3.tsx` (`StudentProfileV3`) | Aktif |
| Sekme 1 | `Özet` (`?tab=ozet` / varsayılan) | `frontend/components/coach/student360-v3/StudentOverviewV3.tsx` | Aktif |
| Sekme 2 | `Ödev & Plan` (`?tab=odevler`, `?tab=program`) | `frontend/components/coach/student360-v3/StudentAcademicV3.tsx` + `StudentProgramPanelV3.tsx` + `StudyProgramEditor` | Aktif |
| Sekme 3 | `Sınavlar` (`?tab=sinavlar`) | `frontend/components/coach/student360-v3/StudentExamsV3.tsx` | Aktif |
| Sekme 4 | `İletişim` (`?tab=iletisim`, `?tab=gorusmeler\|mesajlar\|veli`) | `frontend/components/coach/student360-v3/StudentCommV3.tsx` + `GorusmeMeetingCard.tsx` + `StudentPortalChatPanel.tsx` | Aktif |
| Çekmece 1 | `Kimlik & Kütüphane` (`?tab=bilgi\|kutuphane\|belgeler`) | `frontend/components/coach/student360-v3/StudentIdentityDrawerV3.tsx` | Aktif |
| Çekmece 2 | `Devamsızlık Detayı` | `StudentProfileV3.tsx` (`attendanceOpen` portal `<aside role="dialog">`) | Aktif |
| Çekmece 3 | `Görüşme Ekle / Düzenle` (`?action=gorusme-ekle`) | `frontend/components/coach/GorusmeEkleDrawer.tsx` → `GorusmeFormDrawer.tsx` | Aktif |
| Çekmece 4 | `Görüşme Detayı` (Aksiyon & Hatırlatma) | `frontend/components/coach/GorusmeDetailDrawer.tsx` → `GorusmeDetailDrawer.tsx` | Aktif |
| Çekmece 5 | `Risk Bildir` (`?action=risk`) | `frontend/components/coach/RiskBildirDrawer.tsx` | Aktif |
| Çekmece 6 | `Derin Analiz` & `Çalışma Önerileri` | `StudentExamsV3.tsx` (`deepDrawerView`) → `ExamAnalyticsWorkspace.tsx`, `ExamAnalyticsPanels.tsx`, `StudyRecommendationsPanel.tsx`, `examAnalyticsModel.ts` | Aktif |
| Stüdyo Modalı | `Veli Sınav Raporu Stüdyosu` | `frontend/components/coach/student360/ParentExamReportStudio.tsx` | Aktif |
| Karne Modalı | `Öğrenci Sınav Karnesi` | `frontend/components/olcme/analysis/StudentDetailModal.tsx` | Aktif |
| Ortak Bileşen | Telefon / WhatsApp hızlı erişim | `frontend/components/coach/PhoneContactLinks.tsx` | Aktif |
| Giriş Listesi | Öğrenci Listesi → Öğrenci 360 bağlantıları | `frontend/app/coach/ogrenciler/CoachOgrencilerClient.tsx` | Kapsam Bağı |
| **Ölü Kod (V1/V2)** | Kullanılmayan eski Student360 bileşenleri ve CSS | `BilgiTab.tsx`, `KutuphaneTab.tsx`, `OdevlerTab.tsx`, `ProgramTab.tsx`, `WorkspaceHeader.tsx`, `WorkspaceNav.tsx`, `WorkspaceContextRail.tsx`, `WorkspaceOverview.tsx`, `StudentAchievementsStrip.tsx`, `student360/index.ts`, `ExamCoachWorkspace.module.css`, `student360-redesign.css`, `student360-polish.css` | Hiçbir sayfadan import edilmiyor |

---

## 2. Uçtan Uca Akış → API → Sunucu → Veritabanı Eşlemesi

| Akış ID | Ekran & İşlem | Rol | İstemci Çağrısı | Metot & Rota | Sunucu Giriş Noktası | Okunan/Yazılan Tablolar | Yan Etki |
|---|---|---|---|---|---|---|---|
| `AK-01` | Profil, Özet, Risk, Devamsızlık, Hedef | Koç / Admin | `fetchCoachStudentProfile(id)` | `GET /api/coaching/students/<id>/profile/` | `CoachStudentProfileView` → `build_coach_student_profile` (`coach_student_service.py`) | `ogrenci`, `ogrenci_kayit`, `ogrenci_adres`, `ogrenci_veli`, `coaching_student_assignment`, `coaching_gorusme_kaydi`, `study_weekly_program`, `coaching_manual_assignment`, `olcme_student_answer`, `kutuphane_attendance_record`, `academic_class_period_attendance` | Salt okunur |
| `AK-02` | Risk Bildirimi | Koç / Admin | `reportStudentRisk(id, payload)` | `POST /api/coaching/students/<id>/risk-report/` | `CoachStudentRiskReportView` | `coaching_event` (Y), opsiyonel `coaching_gorusme_kaydi` (Y) | Yönetici/müdür bildirimi (`CoachingRiskNotificationService`) |
| `AK-03` | Öğrenci Ödev Listesi | Koç / Admin | `fetchStudentAssignments(id)` | `GET /api/coaching/manual-assignments/assignments/student_assignments/?student_id=<id>` | `ManualAssignmentViewSet.student_assignments` | `coaching_manual_assignment`, alt ders/görevler | Salt okunur |
| `AK-04` | Taslak Ödev Atama | Koç / Admin | `assignAssignment(id)` | `POST /api/coaching/manual-assignments/assignments/<id>/assign/` | `ManualAssignmentViewSet.assign` | `coaching_manual_assignment` (Y) | Bildirim kuyruğu |
| `AK-05` | Kaynak Havuzu Detay (`OdevVerWizard` / Admin Havuz bağlantısı) | Koç / Admin | `fetchStudentResourceDetail(id)` | `GET /api/student-resources/assignments/student_detail/?student_id=<id>` | `StudentResourceAssignmentViewSet.student_detail` (`student_resources/views.py:798`) | `student_resource_assignment`, `resource_book`, `resource_publisher`, `resource_purchase_list` | Legacy ders onarımı (`heal_mismatched_assignments`) |
| `AK-06` | Haftalık Programlar & Ödev Havuzu | Koç / Admin | `fetchPrograms`, `createProgram`, `fetchHomeworkPool` | `GET/POST /api/coaching/study-program/programs/`, `GET .../blocks/homework_pool/` | `WeeklyProgramViewSet` (`study_program/views.py`) | `study_weekly_program`, `study_program_day`, `study_program_block`, `study_daily_feedback`, `study_badge` | Takvim senkronu (`_sync_to_calendar`) |
| `AK-07` | Sınav Listesi & Trend | Koç / Admin | `studentExamApi.results`, `puanAyarlariApi.get` | `GET /api/coaching/olcme-degerlendirme/student-exams/<id>/`, `.../puan-ayarlari/` | `student_exam_results` (`student_exam_views.py`) | `olcme_student_answer`, `olcme_exam`, `olcme_section_score`, `olcme_student_stored_score` | Eksik stored score varsa ilk kez yazar (`blocks_for_answers`) |
| `AK-08` | Derin Analiz & Öneri Kararları | Koç / Admin | `studentExamApi.development`, `studyAction` | `GET/POST .../student-exams/<id>/development/`, `.../study-action/` | `student_exam_development`, `student_exam_study_action` | `olcme_student_answer`, `olcme_question_outcome`, `olcme_exam_study_action` (Y) | Karar geçmişi (`events` JSON) |
| `AK-09` | Veli Sınav Raporu Stüdyosu | Koç / Admin | `parentReportPreview`, `parentReportPdf`, `parentReportSend` | `POST .../parent-report/{preview,pdf,send}/` | `parent_report_views.py` | `olcme_*`, `ogrenci_veli`, WhatsApp kuyruğu | WhatsApp PDF gönderimi (`send` uç noktasında) |
| `AK-10` | Karne Modalı & PDF | Koç / Admin | `analysisApi.studentDetail`, `karneHtml`, `downloadKarnePdf` | `GET .../analysis/students/<exam>/<answer>/detail/` | `analysis_views.py` | `olcme_*` | Salt okunur / PDF indir |
| `AK-11` | Görüşme CRUD & Aksiyon & Hatırlatma | Koç / Admin | `gorusmeService.*`, `aksiyonService.*`, `hatirlatmaService.*` | `GET/POST/PATCH/DELETE /api/coaching/gorusmeler/...`, `.../aksiyonlar/`, `.../hatirlatmalar/` | `gorusme_views.py` | `coaching_gorusme_kaydi`, `coaching_gorusme_aksiyon`, `coaching_gorusme_hatirlatma` | WhatsApp hatırlatma kuyruğu |
| `AK-12` | WhatsApp Sohbet Geçmişi & Açma | Koç / Admin | `fetchConversations`, `openConversationByPhone` | `GET /api/communication/conversations/?ogrenci_id=<id>` | `apps.communication` | `communication_conversation`, `communication_message` | Sağ sohbet çekmecesi / yönlendirme |
| `AK-13` | Öğrenci Portal İçi Mesajlaşma | Koç / Admin | `fetch/POST /api/student/coach-threads/<id>/` | `GET/POST /api/student/coach-threads/<id>/` | `coach_portal_thread_api` (`student_portal/views.py:937`) | `student_coach_message` (Y) | `read_by_coach_at` güncellenir |
| `AK-14` | Kütüphane Masa & Dolap Bilgisi | Koç / Admin | `fetchStudentResources()` | `GET /kutuphane/api/ogrenci-kaynaklar/` | `api_student_resource_overview` (`kutuphane/views.py:598`) | `kutuphane_seat_assignment`, `kutuphane_locker_assignment`, `ogrenci` | Salt okunur (Ancak tüm şubeyi 500 öğrenciye kadar çeker!) |
| `AK-15` | Profil Fotoğrafı Güncelleme | Koç / Admin | `ProfilFotoUpload` | `POST/DELETE /ogrenciler/api/<id>/foto/` | `apps.ogrenci.interfaces.views` | `ogrenci` | Medya dosyası yükleme/silme |

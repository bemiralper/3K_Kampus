# 02 — Modül Envanteri (`devam-merkezi`)

## 1. Kapsam Doğrulaması

Menülerde modül adı **Devam Takibi** (Admin `adminNavItems.tsx:174`, Koç `coachNavItems.tsx:110`); kullanıcı talebinde **devam merkezi**, eski yönlendirme/bağlantıda **Yoklama Merkezi** (`otomasyon/page.tsx:271`, `/coach/yoklama-merkezi`) ve `AttendanceCenter` olarak geçer.

### Kapsam İçi Rotalar
| Portal | Rota | Dosya | Bileşen / İşlev |
| --- | --- | --- | --- |
| Admin | `/admin/yoklama` | `frontend/app/admin/yoklama/page.tsx` | `AttendanceCenter portal="admin"` (`Sınıflar`, `Günlük liste`, `Kütüphane`) |
| Admin | `/admin/yoklama/takip` | `frontend/app/admin/yoklama/takip/page.tsx` | Re-export → `/admin/coaching/attendance` |
| Admin | `/admin/coaching/attendance` | `frontend/app/admin/coaching/attendance/page.tsx` | `AttendanceAnalyticsPage portal="admin"` |
| Admin | `/admin/yoklama/otomasyon` | `frontend/app/admin/yoklama/otomasyon/page.tsx` | `AttendanceAutomationPage` (yönetici/koç/veli rapor planı) |
| Admin | `/admin/yoklama/oturumlar` | `frontend/app/admin/yoklama/oturumlar/page.tsx` | Yönlendirme → `/admin/yoklama` |
| Koç | `/coach/yoklama` | `frontend/app/coach/yoklama/page.tsx` | `AttendanceCenter portal="coach"` |
| Koç | `/coach/yoklama-takibi` | `frontend/app/coach/yoklama-takibi/page.tsx` | `AttendanceAnalyticsPage portal="coach"` |
| Koç | `/coach/yoklama-merkezi` | `frontend/app/coach/yoklama-merkezi/page.tsx` | Yönlendirme → `/coach/yoklama` |

### Kapsam Dışı (Aynı Adlı Ayrı Modüller)
- `frontend/components/akademik/ogretmen-yoklamalari/` (*Ders Takip & Telafi*)
- `frontend/components/akademik/ogrenci-yoklamalari/` (Akademik ders bazlı yoklama; ayrı ekran)
- `frontend/components/akademik/ozel-ders-yonetimi/YoklamaDurumDrawer.tsx` (*Özel Dersler*)
- `frontend/components/olcme/roster/ExamYoklamaScreen.tsx` (*Ölçme & Sınav*)
- Bağımsız Kütüphane sayfaları (yalnızca `AttendanceCenter` içinden gömülü açılan `LibraryAttendancePanel` + `YoklamaTab` + `izinler/` entegrasyon sınırı denetlendi)
- `mobile/` uygulaması

## 2. Frontend Bileşen Dosyaları (`frontend/components/attendance/**` + `otomasyon`)

- Merkez ekran: `AttendanceCenter.tsx` (433), `attendance-search.ts` (19), `attendance-utils.ts` (89)
- Sınıf yoklama düzenleyici: `ClassAttendanceEditor.tsx` (539), `EditorCardGrid.tsx` (77), `EditorInspector.tsx` (215), `TimeStepper.tsx` (139), `AttendanceNotifySheet.tsx` (525)
- Günlük liste & öğrenci çekmecesi: `DayStatusList.tsx` (828), `StudentDayLog.tsx` (196), `YoklamaStudentDrawer.tsx` (590), `DropdownSelect.tsx` (92)
- Kütüphane sınırı: `LibraryAttendancePanel.tsx` (104), dinamik `components/kutuphane/yoklama/YoklamaTab.tsx` (818)
- İzin modalı & yardımcılar: `devam/DevamIzinModal.tsx` (347), `devam/devamUtils.ts` (213), `devam/devam.module.css` (241 — **ölü dosya, hiçbir yerde import edilmiyor**)
- Devam Analizi: `analytics/AttendanceAnalyticsPage.tsx` (659), `analytics/AnalyticsCharts.tsx` (482), `analytics/StudentTrackingTable.tsx` (420), `analytics/StudentAnalyticsDrawer.tsx` (516), `analytics/utils.ts` (111)
- Otomasyon: `app/admin/yoklama/otomasyon/page.tsx` (635), `otomasyon.module.css` (32), `AttendanceAutomation.module.css` (146)
- Stiller: `Yoklama.module.css` (1935), `analytics/analytics.module.css` (990), `yoklama-student-drawer.css` (596), `devam/DevamIzinModal.module.css` (484), `TimeStepper.module.css` (163), `DropdownSelect.module.css` (147), `StudentDayLog.module.css` (145)
- API istemcileri: `lib/academic-api.ts`, `lib/coaching-api.ts`, `lib/kutuphane-api.ts`

## 3. Uçtan Uca Akış Eşlemesi

| Akış ID | Ekran ve İşlem | Rol | İstemci | Metot ve Rota | Sunucu Giriş Noktası | Kural ve Servis | Tablolar (R/W) | Yan Etki | Kanıt / Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FL-01 | Sınıf yoklama listesi | Admin/Koç | `AttendanceCenter.tsx` | `GET /api/academic/class-period-attendance/coach-context/` | `class_period_attendance_coach_context_api` | `build_coach_period_attendance_context` | R: `egitim_yili`, `term`, `sinif`, `student_class_placement`, `class_period_attendance_*`, `program_grid_cell`, `timeslot` | Yok | `test_class_period_attendance`, `e2e` |
| FL-02 | Sınıf periyot oturumlarını aç/listele | Admin/Koç | `ClassAttendanceEditor.tsx` | `GET/POST /api/academic/class-period-attendance/` | `class_period_attendance_list_api` | `list_period_sessions_for_date`, `ensure_period_session`, `_adopt_misclassified_evening_session` | R/W (POST): `class_period_attendance_session`, `record` | POST'ta `AFTERNOON→EVENING` düzeltme + oturum oluşturma | `test_class_period_attendance`, `e2e` |
| FL-03 | Yoklama yokla / kaydet | Admin/Koç | `ClassAttendanceEditor.tsx` | `GET/POST /api/academic/class-period-attendance/<pk>/student-attendance/` | `class_period_student_attendance_api` | `get_or_build_period_roster`, `save_period_attendance` | R/W: `class_period_attendance_record`, **GET'te `ogrenci_veli` yazabilir** | `on_commit` → `safe_process_period_followup` (koç özet/risk) | `test_class_period_attendance`, `audit_db_perf.py` |
| FL-04 | Günlük durum listesi & dışa aktar | Admin/Koç | `DayStatusList.tsx` | `GET .../coach-day-roster/` ve `.../export/` | `class_period_attendance_coach_day_roster_*` | `build_coach_period_day_roster`, `export_coach_period_day_roster` | R: `class_period_attendance_*`, `kutuphane_yoklama_kayit`, `ogrenci` | XLSX/CSV indirme | `e2e` |
| FL-05 | Sınıf veli/öğrenci bildirimi önizleme & gönderim | Admin/Koç | `AttendanceNotifySheet.tsx` | `POST /api/academic/class-attendance/notify/preview/` & `send/` | `class_attendance_notify_*_api` | `ClassAttendanceNotificationService` | R/W: `academic_class_attendance_notify_log`, `comm_message`, `comm_outbound_queue` | WhatsApp kuyruğu (`on_commit`), `OgrenciVeli` legacy insert riski | `test_class_period_attendance`, `e2e` |
| FL-06 | Sınıf bildirimi zamanlama | Admin/Koç | `AttendanceNotifySheet.tsx` | `GET/PUT/DELETE .../class-period-attendance/<pk>/notification-plan/` | `period_attendance_notification_plan_api` | `eligible_guardians`, `run_due_plan` | R/W: `academic_periodattendancenotificationplan` | `send_period_attendance_plans` cron | `test_class_period_attendance` |
| FL-07 | Otomasyon ayarları & elle çalıştırma | Yetkili Admin | `app/admin/yoklama/otomasyon/page.tsx` | `GET/PUT/POST /api/academic/attendance-automation/` | `attendance_automation_api` | `attendance_automation.py` | R/W: `academic_attendanceautomationsetting`, `comm_message`, `app_notification` | Preview'de rollback, POST `run` kuyruğa atar + PDF | `test_class_period_attendance`, `e2e` |
| FL-08 | Devam Analizi panosu & filtreler | Admin/Koç | `AttendanceAnalyticsPage.tsx` | `GET /api/coaching/attendance-followup/analytics/` | `AttendanceFollowupAnalyticsView` | `build_attendance_analytics` | R: `class_period_*`, `lesson_attendance`, `kutuphane_yoklama_*`, `comm_message`; W: `threshold` auto-create | Yok (eşik satırı hariç) | `test_attendance_analytics`, `audit_db_perf.py` |
| FL-09 | Öğrenci geçmişi & takvim PDF | Admin/Koç | `YoklamaStudentDrawer.tsx`, `StudentAnalyticsDrawer.tsx` | `GET /api/coaching/attendance-followup/students/<id>/` (`?export=pdf`) | `AttendanceFollowupStudentView` | `student_history_payload`, `render_attendance_calendar_pdf` | R: yoklama tabloları; Chromium render | PDF stream | `test_attendance_followup`, `e2e` |
| FL-10 | Öğrenci takvim WhatsApp / toplu veli raporu | Admin/Koç | `YoklamaStudentDrawer.tsx`, `BulkNotifyModal` | `POST .../notify-send/` & `.../parent-report/` | `AttendanceCalendarNotifySendView`, `AttendanceParentReportView` | `send_attendance_calendar_notify`, `send_parent_reports` | R/W: `comm_message`, PDF dosya deposu | `on_commit` kuyruk, `pg_advisory_xact_lock` (yalnız `parent-report`) | `test_attendance_followup`, `e2e` |
| FL-11 | Öğrenci izni CRUD | Admin/Koç | `DevamIzinModal.tsx`, `YoklamaStudentDrawer.tsx` | `GET/POST/PUT/DELETE /kutuphane/api/izinler/**` | `api_ogrenci_izin_*` | `OgrenciIzinService`, `sync_academic_attendance_for_student` | R/W: `kutuphane_ogrenci_izin`, açık kütüphane + akademik kayıtlar | Otomatik durum senkronu | `test_ogrenci_izin_range`, `test_kutuphane_izin_sync` |
| FL-12 | Kütüphane salon paneli & gömülü oturum | Admin/Koç | `LibraryAttendancePanel.tsx` → `YoklamaTab.tsx` | `GET /kutuphane/api/salon/`, `.../yoklama/**` | `api_library_list_create`, `api_attendance_*` | `AttendanceService`, `AttendanceNotificationService` | R/W: `kutuphane_yoklama_oturum`, `kayit`, `bildirim_log` | **GET kayıt oluşturabilir**, `schedule_library_followup` | `test_attendance_notification`, `e2e` |
| FL-13 | Devam eşikleri (kurum geneli) | Yetkili Admin | `/admin/coaching/settings` (paylaşılan API) | `GET/PUT /api/coaching/attendance-thresholds/` | `AttendanceThresholdView` | `get_or_create_thresholds` | R/W: `coaching_attendance_threshold` | Kurum geneli eşik değişimi | `test_attendance_followup` |

## 4. Çapraz Modül Bağımlılıkları ve Yönetim Komutları

- `backend/apps/academic/management/commands/send_period_attendance_plans.py` (Sistem Yönetimi registry'de `* * * * *` tanımlı; repo içinde crontab/Celery Beat çağrısı yok).
- `backend/apps/dashboard/application/admin_dashboard_service.py:655` → günlük yoklama KPI kartı (`/admin/yoklama` linki).
- `backend/apps/student_portal/services/schedule_service.py:1045` → öğrenci portalı devam oranı.
- `backend/apps/coaching/services/coach_student_service.py` → Öğrenci 360 devamsızlık özeti.
- `backend/apps/communication/application/notification_events.py` → `sinif.yoklama.gelmedi`, `sinif.yoklama.gec`, `sinif.yoklama.gunluk_ozet`, `devamsizlik.takvim`.
- Kullanılmayan/ölü uç ve fonksiyonlar: `GET /api/coaching/attendance-followup/analysis/` (frontend çağırmıyor), `coach_followup_payload` (çağıran yok), `fetchAttendanceFollowupAnalysis` (frontend çağıran yok).

# 04 — Backend, API ve İşlem Güvenliği (`devam-merkezi`)

## 1. Teknoloji Yığını ve Çalışma Ortamı

- Python `3.12.16` (Docker `lms-dev-backend-1`), Django `5.2.20`, DRF `3.17.2`, PostgreSQL `17.10`.
- `TIME_ZONE = 'Europe/Istanbul'`, `USE_TZ = True` (`config/settings/base.py:238,240`); PostgreSQL sunucu saati `UTC`.
- `COMMUNICATION_ALLOW_STUB_SEND = False` (`base.py:150`), `test.py:55` içinde `True`.
- Docker dev ortamında `redis` ve `celery-worker` kapalı; kuyruk DB'de kalıcı, `on_commit` ile daemon thread veya cron fallback (`process_communication_queue`) ile işlenir.
- Kimlik doğrulamasız canlı problar (`http://localhost:8000`):
  - `GET /api/academic/class-period-attendance/coach-context/` → `401`
  - `GET /api/coaching/attendance-followup/` → `401`
  - `GET /api/academic/attendance-automation/` → `401`
  - `GET /api/coaching/attendance-thresholds/` → `401`

## 2. Kritik Backend / API Bulguları Özeti (Tam Liste `09-bulgular.md`)

1. **Çapraz kiracı IDOR (`kutuphane/views.py:2826-3020`, `service.py:1386-1400`)**: `api_ogrenci_izin_*` uçları `_mandatory_ctx` yerine başlık/oturumdan kör `_get_kurum_id` kullanır; `GET /izinler/` öğrenci kapsam/rol kontrolü yapmaz; `list_izinler` `ogrenci_id` veya `library_id` verilince `kurum_id` filtresini tamamen yok sayar.
2. **CSRF kapalı (`@csrf_exempt`)**: `api_library_list_create` (`:773`), `api_ogrenci_izin_list_create` (`:2825`), `api_ogrenci_izin_detail` (`:2896`), `api_ogrenci_izin_replace` (`:2977`).
3. **Mass assignment & kiracı kontrolsüzlüğü (`kutuphane/application/service.py:947-963`)**: `record_attendance` istemci JSON'ındaki neredeyse tüm anahtarlara `setattr` yapar (`seat_id`, `kaydeden_id`, `kayit_zamani`), `ogrenci_id`/`seat_id` kurum/salon sahipliğini doğrulamaz.
4. **Şablon kiracı kontrolü eksik (`kutuphane/application/notification_service.py:549-567`)**: `update_config` farklı kurum şablon ID'sini bağlayabilir.
5. **Aşırı yetki (`kutuphane/coach_scope.py:27`)**: `finans.read` izni `is_kutuphane_infra_admin` (salon CRUD + WA bildirim ayarı yazma) yetkisi veriyor!
6. **Ham `str(e)` sızıntısı ve `traceback.print_exc()`**: `kutuphane/views.py:830,1933,2890,2953,2971,3018`.
7. **Yarış koşulları (Concurrency)**:
   - `class_attendance_notify_service.py:507-511`: `LESSON` gönderiminde `select_for_update` yok (çift WhatsApp riski).
   - `attendance_followup.py:673-702`: `_notify_coach_digest` içinde `select_for_update` yok (çift özet / `student_ids` kaybı).
   - `attendance_calendar_notify.py:174`: `AttendanceCalendarNotifySendView` üzerinde `pg_advisory_xact_lock` veya tekrar gönderim engeli yok.
   - `class_period_attendance_service.py:180-220`: `_adopt_misclassified_evening_session` kilit olmadan `AFTERNOON→EVENING` güncellemesi yapar.
8. **Transaction içinde yavaş Chromium PDF**: `send_attendance_calendar_notify` ve `send_parent_reports`, `transaction.atomic()` (ve `pg_advisory_xact_lock`) açıkken Playwright PDF render çalıştırıyor (kötü durumda onlarca saniye DB kilidi!).
9. **GET / önizleme içinde gizli DB yazmaları**:
   - `GET /api/academic/class-period-attendance/<pk>/student-attendance/` ve `POST .../notify/preview/` → `ensure_legacy_veli_record` ile `OgrenciVeli` satırı yaratabilir.
   - `GET /kutuphane/api/salon/<id>/yoklama/<pk>/` → eksik kayıtları oluşturur ve güncel izin değişimini yazar.
   - `GET /api/coaching/attendance-followup/**` → eksikse `AttendanceThresholdSetting` oluşturur.
10. **Doğrulama / Sözleşme açıkları**:
    - `save_period_attendance`: `records` tipi, `int(sid)`, `note` uzunluğu kontrolsüz; `late_time_or_now` geçersiz saati (`'99:99'`) sessizce `NOW` yapıyor! `saved: len(records)` atlanan satırları da sayıyor.
    - `normalize_schedule`: Python `bool`, `isinstance(v, int)` geçtiği için `True/False` → `1/0`.
    - `AttendanceFollowupAnalyticsView:200`: `range=all` aktif döneme indirgeniyor.
    - `api_ogrenci_izin_*`: `_parse_izin_item` (`kutuphane/views.py:2816`) `date.today()` kullanıyor.
    - `recipient_types` string verilirse karakterlere bölünüyor; `force_resend="false"` → `True`.
11. **Export güvenliği**: `csv_export_service.py` veri hücrelerini formül enjeksiyonuna karşı kaçırıyor ama başlık ve antet satırlarını (`write_letterhead_rows`, `[c.label for c in cols]`) kaçırmıyor. `api_attendance_sheet_export` istemciden gelen `columns`/`rows` verisini boyut/tip sınırı olmadan dışa aktarıyor.
12. **İş mantığı / entegrasyon hataları**:
    - `attendance_analytics.py:100`: `source_module` listesi gerçek bildirim modüllerini (`'yoklama_bildirim'`, `'akademik_yoklama'`, `'yoklama_gunluk'`) içermiyor → `needs_followup` hiç düşmüyor!
    - `attendance_followup.py:589` & `attendance_analytics.py:206`: iptal edilmiş/pasif `LessonAttendanceRecord` kayıtları sayıma giriyor.
    - `attendance_calendar_pdf.py:115-120`: kısmi günler paydada çift sayılıyor ve `css_page_size=True` verilmediği için `@page` marjinleri eziliyor.
    - `attendance_followup.py:955-960` ve `attendance_analytics.py:332,367,430,539`: ada göre eşleştirme/gruplama + kaynak yanlış atıfı.
    - `attendance_followup.py:1203-1213`: `today_status` içinde `'PARTIAL'` eksik.
    - `attendance_followup.py:538-550`: `_primary_assignments` pasif/gelecek koçları filtrelemiyor.
    - `notification_service.py:175,340`: başarısız mesajlar (`FAILED`/`CANCELLED`) yeniden gönderimi kalıcı engelliyor.
    - `period_notification_plan.py:45-55`: `result.errors` dolu olsa bile `finished_at` set ediliyor (yeniden deneme yok).
    - `class_attendance_notify_service.py:282-330`: manuel gönderim `izinli_mi=True` + `ABSENT` kayıtları atlamıyor (planlanan/otomatik atlıyor).
    - `kutuphane_izin.py:144-146`: zaten `EXCUSED` + `izinli_mi=True` kaydı gereksiz yere `save()` ediyor.
    - `ensure_period_session`: `term.egitim_yili` yerine `_active_year()` atıyor.
    - `send_period_attendance_plans`: `Command` içinde örtüşme kilidi yok.

## 3. Hata Yönetimi ve Loglama

- `kutuphane/views.py` dışındaki modüllerde loglar öğrenci adı/telefonu içermeden ID (`session=%s`, `library=%s`) ile yazılıyor.
- Sessiz `except` blokları: `coach_scope.py:17-30`, `attendance_followup.py:447`, `attendance_analytics.py:88`, `kutuphane/application/service.py:670,773,1013` (izin sorgusu patlarsa öğrenciyi sessizce `PRESENT` sayabilir!).

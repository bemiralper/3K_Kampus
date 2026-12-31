# 10 — Değişiklikler ve Geri Dönüş Planı (`devam-merkezi`)

Önceden var olan kirli kullanıcı değişiklikleri **dokunulmadan korundu**. Üretilen 3 veritabanı migration'ı yalnızca izole test DB'de doğrulandı; canlı `lms_db`'ye **uygulanmadı**.

## 1. Backend Dosyaları (Faz 1 + Faz 2)

| Dosya | Değişiklik Özeti | Bulgu |
| --- | --- | --- |
| `backend/apps/kutuphane/coach_scope.py` | `'finans.read'` izni `is_kutuphane_infra_admin`'den çıkarıldı | F-03 |
| `backend/apps/kutuphane/infrastructure/repository.py` | `get_by_ogrenci` & `get_by_library` opsiyonel `kurum_id` filtresi | F-01 |
| `backend/apps/kutuphane/application/service.py` | `record_attendance` allowlist + kurum/salon doğrulama + çift `on_commit` temizliği; `list_izinler` `kurum_id`; `_check_conflict` (`kurum_id`+`library_id`); `_items_conflict` + `_validate_batch_conflicts` (`bulk_create_izinler` ve `replace_student_izinler`) | F-01, F-03, F-16 |
| `backend/apps/kutuphane/application/notification_service.py` | `FAILED`/`CANCELLED` dışlama; `update_config` şablon `kurum_id`; `preview(..., create_if_missing=False)`, `send()` içinde `create_if_missing=True` | F-03, F-11, F-16 |
| `backend/apps/kutuphane/views.py` | `@csrf_exempt` kaldırıldı; `_mandatory_ctx` + `_validate_izin_refs` + GET kapsam; `timezone.localdate()`; `logger.exception`; `yoklama-export` boyut/tip sınırı; `NOT_AT_DESK` `katilim_orani` içinde **Var sayıldı** (`A1`); `_attendance_notify_pending_map` `FAILED`/`CANCELLED` hariç; `_attendance_student_info_map` `create_if_missing=False` | F-01, F-02, F-04, F-11, F-13, F-14.1, F-16 |
| `backend/shared/export/csv_export_service.py` | `@classmethod` `_csv_cell` + `_safe_text` formül kaçırma | F-13 |
| `backend/apps/ogrenci/application/veli_contact.py` | `list_outbound_veliler`, `default_veli_contacts_map`, `default_veli_contact_from_instance` → `create_if_missing: bool = True` parametresi | F-16 |
| `backend/apps/coaching/services/attendance_analytics.py` | `_last_notification_map` gerçek `source_module` değerleri; iptal/pasif ders hariç; ID bazlı gruplama/atıf | F-08, F-09 |
| `backend/apps/coaching/services/attendance_followup.py` | Aktif/başlamış koç filtresi; iptal/pasif ders hariç; `_notify_coach_digest` lock; ID eşleştirme; `'PARTIAL'` | F-09, F-11 |
| `backend/apps/coaching/services/attendance_calendar_pdf.py` | `_extended_counts` çift sayım düzeltmesi; `css_page_size=True` | F-10 |
| `backend/apps/coaching/services/attendance_calendar_notify.py` | PDF render `transaction.atomic()` dışında; `pdf_bytes` parametresi; `pg_advisory_xact_lock`; `existing_refs` tekrar engeli (`FAILED`/`CANCELLED` hariç) | F-11 |
| `backend/apps/coaching/api/attendance_followup_views.py` | `range=all` → `all_time=True`; `AttendanceCalendarNotifyView.post` dış `atomic()` yalnız `dry_run=True` iken; `user_can_edit_attendance_thresholds` (`PUT` yalnız `super_admin`/`kurum_yoneticisi`/`admin`/superuser, `A3`); `bool` reddi + `atomic` + `select_for_update` | F-11, F-14.3, F-15, F-16 |
| `backend/apps/academic/application/attendance_automation.py` | `normalize_schedule` `bool` reddi; `send_parent_reports` PDF render işlemini `_lock_student_report` / `transaction.atomic()` dışına taşıma + `kurum_id` filtreli `_report_messages` | F-11, F-13 |
| `backend/apps/academic/application/class_attendance_notify_service.py` | `send()` `LESSON` `select_for_update`; `_load_source` (`PERIOD` & `LESSON`) `izinli_mi=True` ve canlı kütüphane iznini `ABSENT`'te hariç tutar (`A2`); `preview(..., create_if_missing=False)`, `send()` `create_if_missing=True` | F-11, F-14.2, F-16 |
| `backend/apps/academic/application/period_notification_plan.py` | `result.sent == 0` ve `errors` varsa `30 dk` (`PLAN_RETRY_WINDOW`) boyunca `finished_at=None` bırakıp tekrar dener | F-11 |
| `backend/apps/academic/management/commands/send_period_attendance_plans.py` | `pg_try_advisory_lock` / `pg_advisory_unlock` çakışma koruması | F-11 |
| `backend/apps/academic/interfaces/views/lesson_operations.py` | `records`/`recipient_types` list kontrolü, doğru `saved` sayımı, `force_resend` bool parse | F-13 |
| `backend/apps/academic/services/kutuphane_izin.py` | `bulk_library_izins_for_academic` + `prefetched_izin`; gereksiz `save()` kaldırıldı | F-12 |
| `backend/apps/academic/services/class_period_attendance_service.py` | Toplu izin sorgusu (`40 → 1`); `_period_roster_extras` `create_if_missing=False`; katı doğrulama; `term.egitim_yili` ve export yılı | F-12, F-13, F-15, F-16 |

### Üretilen DB Temizlik Migration'ları (A4 — **canlı `lms_db`'de `[ ]`!**)
- `backend/apps/academic/domain/class_period_attendance.py` → `backend/apps/academic/migrations/0032_alter_classperiodattendancerecord_session_and_more.py` (`sinif`/`session` `db_index=False`, `acad_period_att_rec_status_chk`, `acad_period_att_rec_exit_gte_late`)
- `backend/apps/coaching/models.py` → `backend/apps/coaching/migrations/0009_alter_attendancecoachdigest_coach_and_more.py` (`coach` `db_index=False`, 7 `AttendanceThresholdSetting` `CheckConstraint`)
- `backend/apps/kutuphane/domain/models.py` → `backend/apps/kutuphane/migrations/0007_remove_attendancerecord_kutuphane_y_attenda_c127cb_idx_and_more.py` (`attendance_session` `db_index=False`, `kutuphane_y_attenda_c127cb_idx` silindi, `kutuphane_izin_date_range_chk`)

### Yeni/Genişletilmiş Regresyon Test Dosyaları
- `backend/apps/kutuphane/tests/test_devam_audit_regressions.py` (**12 test**)
- `backend/apps/academic/tests/test_devam_audit_regressions.py` (**13 test**)

## 2. Frontend Dosyaları (Faz 1 + Faz 2)

| Dosya | Değişiklik Özeti | Bulgu |
| --- | --- | --- |
| `frontend/components/ui/app-date-picker.css` | `html[data-coach-theme="dark"]` kuralları `html[data-admin-theme="dark"]` ile eşlendi | F-06, F-19 |
| `Yoklama.module.css`, `analytics.module.css`, `StudentDayLog.module.css`, `TimeStepper.module.css`, `DropdownSelect.module.css`, `DevamIzinModal.module.css`, `yoklama-student-drawer.css`, `AttendanceAutomation.module.css`, `otomasyon.module.css` | Admin/koç koyu tema eşlemesi; ana marka rengi **`#0061a6`** (koyu `#38bdf8`); `prefers-reduced-motion`; `26–28px+` hedefler; `.warnBanner`; `.panel` kart çerçevesi; `.datePickerWrap`/`.customDates`/`.ysd-pdf-range` sadeleştirmesi; `.rateBar` ve `.settingControls` ölü CSS kaldırıldı | F-06, F-29, F-30, F-31, F-32 |
| `frontend/components/attendance/devam/devam.module.css` | Silindi (`0` import) | F-31 |
| `frontend/components/attendance/TimeStepper.tsx` | Opsiyonel `showNow?: boolean` (`true` varsayılan) eklendi | F-19 |
| `frontend/components/attendance/AttendanceCenter.tsx` | `AppDatePicker`, `popstate` URL senkronu, `groupTitle` `<h3>` → `<h2>` (`headingSkips: 0`), `contextKey` hidrasyon güvenli kapatma, `openLibSeq`, dinamik tarih metni | F-18, F-19, F-27, F-30 |
| `frontend/components/attendance/analytics/AttendanceAnalyticsPage.tsx` | `AppDatePicker` (özel başlangıç/bitiş), `popstate`, `.warnBanner`, `BulkNotifyModal` (`useEscape(onClose, !busy)`, `useRestoreFocus`, `tabIndex={-1}`), `?date=&mode=today`, `thresholds` koruması, `queued === 0` fix | F-07, F-17, F-19, F-21, F-22, F-30 |
| `frontend/components/attendance/analytics/StudentAnalyticsDrawer.tsx` | `/ogrenciler/[id]` 404 fix, `#0061a6`, `histSeq`/`notifySeq`, `useRestoreFocus`, `sendBusy` Escape/backdrop engeli, `tabIndex={-1}` | F-05, F-18, F-21, F-30 |
| `frontend/components/attendance/analytics/AnalyticsCharts.tsx` | `#0061a6`, `role="tab"` + `aria-selected` | F-30, F-32 |
| `frontend/components/attendance/analytics/StudentTrackingTable.tsx` | `aria-sort`, `<tr>` `tabIndex={0}` + Enter/Space, `selectedIds` temizleme, `toggleAllVisible` + `indeterminate` | F-24, F-30 |
| `frontend/components/attendance/analytics/utils.ts` | `not_at_desk: 'Masada Değil'`, `safeExcelCell`, kullanılmayan `formatShortTR` silindi | F-24, F-26, F-31 |
| `frontend/components/attendance/YoklamaStudentDrawer.tsx` | `AppDatePicker`, `useRestoreFocus`, `tabIndex={-1}`, `history.days` koruması, `izinError`, Escape `confirmDeleteIzin` önceliği, `istanbulToday()` | F-07, F-19, F-20, F-21, F-23 |
| `frontend/components/attendance/AttendanceNotifySheet.tsx` | `AppDatePicker`, `useEscape(onClose, enabled)`, `useRestoreFocus`, `addMinutesIstanbul` `hourCycle: 'h23'`, `previewSeq`, `res.sent === 0` fix | F-18, F-19, F-22, F-23 |
| `frontend/components/attendance/DayStatusList.tsx` | `ExportSheet` `useEscape(onClose, !busy)`, `useRestoreFocus`, etiket/boş durum metni | F-21, F-27 |
| `frontend/components/attendance/StudentDayLog.tsx` | `role="row"` + `role="columnheader"` (`role="grid"`), legend `Masada yok` | F-26, F-30 |
| `frontend/components/attendance/ClassAttendanceEditor.tsx` | `loadSessionsSeq`, polling iptali, kısayol kilidi, mobil toast/metin, `save()` bool dönüşü | F-18, F-21, F-22, F-27, F-28 |
| `frontend/components/attendance/EditorInspector.tsx` | `maxLength={255}` | F-13 |
| `frontend/components/attendance/attendance-utils.ts` | `nowHm()` `hourCycle: 'h23'` | F-23 |
| `frontend/components/attendance/devam/DevamIzinModal.tsx` | `AppDatePicker`, `role="option"` + `aria-selected`, geçersiz `aria-pressed` kaldırıldı | F-19, F-30 |
| `frontend/app/admin/yoklama/otomasyon/page.tsx` | `AppDatePicker`, `AuraSelect`, `TimeStepper` (`showNow={false}`), `useUnsavedChangesGuard` + `UnsavedChangesModal` (hem çıkış hem `Şimdi gönder` onayı; `window.confirm` kaldırıldı), Türkçe iyelik ekleri, `istanbulToday`/`shiftISO`, `previewSeq` | F-18, F-19, F-23, F-25, F-26 |
| `frontend/components/kutuphane/yoklama/YoklamaTab.tsx` | Çift `salon-detail-polish.css` importu silindi, `parseInt(..., 10)`, `toLocaleUpperCase('tr-TR')` | F-31 |
| `frontend/e2e/attendance-center.spec.ts` | `AppDatePicker` `GG.AA.YYYY` formatlı giriş/beklenti, `320×640` bekleme, izin metni | — |

## 3. Çapraz Modül Bağlantı Düzeltmeleri (Ek Tur)

| Dosya | Değişiklik Özeti |
| --- | --- |
| `frontend/components/attendance/analytics/AttendanceAnalyticsPage.tsx` | `?student=<id>` ile gelen Risk Merkezi linkinde ilgili öğrenci çekmecesini otomatik açar; `mode=today` olmadan gelen `?date=YYYY-MM-DD` linklerini destekler (`student` varsa 30 günlük pencere, yoksa tek gün) |
| `backend/apps/coaching/services/coach_student_service.py` | `_student_attendance`: `ClassPeriodAttendanceRecord` sorgusuna `session__is_active=True` filtresi eklendi |
| `backend/apps/student_portal/services/schedule_service.py` | `NOT_AT_DESK` `A1` kararıyla eşitlendi (`present_count += 1`, `status: 'not_at_desk'`, `status_label: 'Masada Değil'`, `tone: 'warn'`) |
| `backend/apps/coaching/api/attendance_followup_views.py`, `frontend/lib/coaching-api.ts`, `frontend/app/admin/coaching/settings/page.tsx` | `GET /api/coaching/attendance-thresholds/` yanıtına `can_edit` eklendi; yetkisiz rollerde (`sube_yoneticisi`/`mudir_yardimcisi` vb.) ayar formu salt okunur uyarı ile devre dışı |
| `backend/apps/etut_merkezi/services.py` | `compute_analytics`: `NOT_AT_DESK` `present_like`, `trend_buckets`, `peak_map` ve `hall_att` içinde **Var sayıldı** (`A1` ile eşitlendi) |
| `backend/apps/academic/tests/test_devam_audit_regressions.py` | +3 test (`can_edit`, pasif oturum dışlama, `etut_merkezi` `NOT_AT_DESK`, öğrenci portalı `NOT_AT_DESK` — `29/29 OK` `etut_merkezi` paketiyle) |
| `frontend/e2e/attendance-center.spec.ts` | +1 E2E testi (Risk Merkezi `?student=&date=` ve bildirim `?date=` derin bağlantıları) |

## 4. Devam Analizi Özel Denetim Turu

| Dosya | Değişiklik Özeti |
| --- | --- |
| `frontend/components/attendance/analytics/StudentAnalyticsDrawer.tsx` | `res.data.sent === 0` sahte başarı koruması (`notifyError` gösterir, kutuyu kapatmaz), kısmi atlama notu, `calLegend`'e `Masada Değil` eklendi |
| `frontend/components/attendance/analytics/AnalyticsCharts.tsx` | Grafik `Katılım %` çizgisi/noktaları/legend/eksen/rozet **`#0061a6`** / `#38bdf8` ile birleştirildi; `PieChart`/`BarChart` inline açık kenarlık kaldırıldı (koyu tooltip uyumu); `TrendTooltip` içine `Masada Değil` satırı; `BreakdownCard` `<Cell key={r.id ?? r.name}>` |
| `frontend/components/attendance/analytics/AttendanceAnalyticsPage.tsx` | `DropdownSelect` → **`AuraSelect`** (`AGENTS.md` uyumu); `contextKey` değişiminde açık çekmece/modal/filtre sıfırlama; `bulkSeq` yarış koruması |
| `frontend/components/attendance/analytics/analytics.module.css` | Mobil `<=720px` 5. KPI tam genişlik (`.kpiGrid > :last-child:nth-child(odd)`), `.filterDropWrap`, `.calSwatch`/`.calCell[data-state="not_at_desk"]` (açık+koyu), koyu seçili satır `rgba(56,189,248,0.14)`, ölü `.customDates input[type="date"]` kuralı silindi |
| `backend/apps/coaching/services/attendance_analytics.py` | Türkçe alfabe sıralaması (`_tr_sort_key`) — `filter_options`, `breakdown`, `student_rows` (`İ/I/Ç/Ş/Ğ/Ö/Ü`) |
| `frontend/e2e/attendance-center.spec.ts` | +1 E2E testi (`AuraSelect` filtre, `Masada Değil`, `/notify-send/` `sent=0` koruması) |

## 5. Geri Dönüş
Herhangi bir dosya için: `git checkout -- <dosya>`. Migration dosyaları henüz canlı `lms_db`'ye uygulanmadığından geri dönüş maliyeti sıfırdır; silmek gerekirse üç migration dosyası ve ilgili `models.py`/`class_period_attendance.py` farkları geri alınabilir.

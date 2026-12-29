# 02 — Akademik/Planlama Envanteri ve Akış Haritası

**Hedef:** `Akademik/Planlama` (`/akademik-planlama/planlama/...` ve `/muhasebe/akademik-planlama/planlama/...`)  
**Kaynak Doğrulama:** `frontend/lib/akademik-routes.ts`, `frontend/components/akademik/akademikTabPages.tsx`, `backend/apps/academic/urls.py`  
**Önceki İlgili Kayıt:** `docs/audits/akademik-modulu/` (genel Akademik + Özel Ders denetimi; bu çalışma yalnızca **Planlama** ve onun doğrudan yönettiği `Tanımlar` alt rotalarına odaklanır).

## 1. Kapsam İçi ve Kapsam Dışı Ekranlar

### Kapsam İçi — `planlama` ve doğrudan bağlı `tanimlar` rotaları
| Rota | Görünürlük | Bileşen | Durum |
|---|---|---|---|
| `/akademik-planlama/planlama/program-kurulumu` (`?adim=1\|2\|3`) | Menüde görünür | `ProgramKurulumuClient` | Aktif (3 adımlı ana akış) |
| — Adım 1: Zaman Yapısı | Sekme içi | `StepZamanYapisi.tsx`, `ZamanYapisiBoardDrawer.tsx`, `ClockField.tsx` | Aktif |
| — Adım 2: Sınıf & Öğretmen | Sekme içi | `StepSinifOgretmen.tsx`, `TeacherOffHoursDrawer.tsx`, `SlotAvailabilityGrid.tsx` | Aktif |
| — Adım 3: Program Izgarası | Sekme içi | `StepProgramIzgara.tsx`, `CopyPlacementsModal.tsx`, `TeacherMiniScheduleDrawer.tsx`, `ScheduleExportModal.tsx`, `ScheduleNotifyModal.tsx` | Aktif |
| `/akademik-planlama/planlama/sinif-ders-planlari` | `hidden: true` (canlı rota) | `SinifDersPlanlariClient.tsx` | Aktif |
| `/akademik-planlama/planlama/ders-programi` | `hidden: true` | `redirect(...?adim=3)` | Yönlendirme |
| `/akademik-planlama/planlama/otomatik-program-olusturucu` | `hidden: true` | `AkademikTabContent` | Placeholder ("Yakında") |
| `/akademik-planlama/planlama/cakisma-merkezi` | `hidden: true` | `AkademikTabContent` | Placeholder ("Yakında") |
| `/akademik-planlama/tanimlar/ders-saatleri` | `hidden: true` (canlı rota) | `DersSaatleriClient.tsx`, `TemplateEditorDrawer.tsx` | Aktif |
| `/akademik-planlama/tanimlar/haftalik-gun-yapilari` | `hidden: true` (canlı rota) | `CalismaTakvimiClient.tsx`, `TakvimEditorDrawer.tsx` | Aktif |
| `/akademik-planlama/tanimlar/ogretmen-uygunluklari` | Yönlendirme | `redirect(...?adim=2)` | Yönlendirme |
| `/akademik-planlama/tanimlar/program-kurallari` | `hidden: true` | `AkademikTabContent` | Placeholder ("Yakında") |
| `/muhasebe/akademik-planlama/...` | Portal kopyası | Aynı bileşenler (`MUHASEBE_AKADEMIK_BASE`) | Aktif |

### Kapsam Dışı (Komşu Gruplar — Değişiklik Yapılmayacak)
- `ders-operasyonlari` (yoklamalar, ders oturumları, ek ders, ücret, revizyonlar)
- `ozel-ders-yonetimi` (`apps.ozel_ders`, 1-1 programlar, paketler, hakediş)
- `goruntuleme` (salt okunur program görüntüleme ekranları)
- `analiz` (gizli placeholderlar)

## 2. Frontend Dosya Boyutları (Planlama Çekirdek)
| Dosya | Satır | Not |
|---|---:|---|
| `program-kurulumu/program-kurulumu.css` | 6.944 | Büyük tek CSS (37 koyu tema kuralı) |
| `program-kurulumu/StepProgramIzgara.tsx` | 2.557 | Monolit bileşen (izleme notu) |
| `program-kurulumu/ZamanYapisiBoardDrawer.tsx` | 1.562 | 7 günlük atomik saat editörü |
| `program-kurulumu/StepSinifOgretmen.tsx` | 1.198 | Sınıf ders planı + öğretmen atama + uygunluk |
| `sinif-ders-planlari/SinifDersPlanlariClient.tsx` | 989 | Gizli ama canlı rota |
| `ders-programi/schedule-modals.css` | 945 | Dışa aktarım & bildirim modal stilleri |
| `program-kurulumu/TeacherOffHoursDrawer.tsx` | 756 | Öğretmen kapalı saat drawer |
| `program-kurulumu/AuraPicker.tsx` | 713 | Ortak seçici bileşen |
| `ders-saatleri/TemplateEditorDrawer.tsx` | 710 | Şablon düzenleyici |
| `ders-programi/ScheduleNotifyModal.tsx` | 682 | WhatsApp/bildirim gönderim modalı |
| `calisma-takvimi/CalismaTakvimiClient.tsx` | 664 | Çalışma takvimi yönetimi |
| `program-kurulumu/StepZamanYapisi.tsx` | 567 | Haftalık saat programları listesi |
| `program-kurulumu/ProgramKurulumuClient.tsx` | 516 | 3 adımlı kabuk ve URL senkronu |
| `ders-programi/ScheduleExportModal.tsx` | 450 | CSV/XLSX/PDF dışa aktarım |

## 3. Uçtan Uca Akış Matrisi

| Akış ID | Ekran ve İşlem | Rol | İstemci | Metot ve Rota | Sunucu Giriş Noktası | Kural ve Servis | Okunan / Yazılan Tablolar | Yan Etki | Test / Kanıt |
|---|---|---|---|---|---|---|---|---|---|
| PLN-01 | Adım 1 · Liste / Detay / Kopya / Sil / Atomik Board Kaydı | Akademik Yazma (`egitim_tanimlari.write` / `sinif.manage` / süper) | `StepZamanYapisi.tsx`, `ZamanYapisiBoardDrawer.tsx` | `GET/POST/PUT/DELETE /api/academic/weekly-cycles/...`, `POST .../sync-board/`, `/schedule-templates/...` | `weekly_cycle.py`, `schedule_template.py`, `timeslot.py` | `weekly_board_sync.sync_weekly_board`, `SaveWeeklyPlan` | `academic_weekly_cycle`, `academic_weekly_day`, `ScheduleTemplate`, `TimeSlot`, `academic_program_grid_cell` | Hücre/oturum/uygunluk relink | `test_weekly_board_sync.py` |
| PLN-02 | Adım 2 · Bağlam, Sınıf Ders Planı CRUD, Alandan Doldur, Kopyala | Akademik Okuma / Yazma (öğretmen yalnız kendi planı) | `ProgramKurulumuClient.tsx`, `StepSinifOgretmen.tsx`, `SinifDersPlanlariClient.tsx` | `GET /class-lesson-plan/context/`, `GET /ders-options/`, `GET/POST/PATCH/POST /class-lesson-plan/...` | `class_lesson_plan.py` | `ClassLessonPlanService`, `owns_plan` | `ClassLessonPlan`, `Sinif`, `Ders`, `Term`, `Personel`, `academic_schedule_change_log` | `ScheduleChangeLog` kaydı | `test_class_lesson_plan.py`, `test_teacher_write_scope.py` |
| PLN-03 | Adım 2 · Öğretmen Listesi & Uygunluk Kaydı | Akademik Yazma / Öğretmen kendi kaydı | `TeacherOffHoursDrawer.tsx`, `SlotAvailabilityGrid.tsx` | `GET /teacher-availability/teachers/`, `GET .../detail/`, `PUT/POST .../save/`, `DELETE .../temporary/<id>/` | `teacher_availability.py` | `teacher_availability_service` (`list_teachers`, `save_availability_set`, `contract_conflicts`) | `academic_teacher_availability_set`, `academic_teacher_availability_calendar`, `academic_teacher_availability_cell`, `PersonelSozlesme`, `PersonelGorevlendirme` | Sözleşme çakışma uyarısı (409 / `force_save`) | `test_teacher_availability_list.py`, `test_contract_hour_warnings.py` |
| PLN-04 | Adım 3 · Grid İskeleti, Takvimden Ayır, Doldur, Temizle, Taşı/Değiştir | Akademik Yazma | `StepProgramIzgara.tsx` | `POST /program-grid/ensure-version/`, `unbind-classroom/`, `cells/<id>/fill/`, `clear/`, `cells/swap/`, `clear-placements/` | `program_grid.py` | `grid_engine`, `manual_placement_service` (`fill_cell`, `clear_cell`, `swap_cells`) | `academic_schedule_version`, `academic_program_grid_cell`, `academic_schedule_change_log` | Öğretmen çakışma + haftalık saat + kilit kontrolü | `test_ders_programi_grid.py` |
| PLN-05 | Adım 3 · Toplu Hücre Güncelleme, Doluluk Özeti, Öğretmen Önizleme, Sınıf Kopyalama | Akademik Okuma / Yazma | `StepProgramIzgara.tsx`, `CopyPlacementsModal.tsx` | `POST /program-grid/cells/bulk-update/`, `GET /fill-summary/`, `GET /teacher-slot-preview/`, `POST /copy-placements/` | `program_grid.py` | `manual_placement_service` (`get_fill_summary`, `get_teacher_slot_preview`, `copy_classroom_placements`) | `academic_program_grid_cell`, `academic_schedule_version`, `ClassLessonPlan` | `ScheduleChangeLog` kaydı | Kod incelemede **kritik bulgular** tespit edildi |
| PLN-06 | Adım 3 · Program Versiyonları (Liste, Oluştur, Aktif, Kopyala, Kilitle, Kilidi Aç, Sil) | Akademik Okuma / Yazma | `ProgramKurulumuClient.tsx`, `StepProgramIzgara.tsx` | `GET/POST/PUT/DELETE /schedule/versions/...` | `schedule_version.py` | `ScheduleVersion` model metodları | `academic_schedule_version`, `academic_program_grid_cell` | Tek aktif versiyon kısıtı | Kod incelemede **N+1 ve gate bulguları** |
| PLN-07 | Adım 3 · Dışa Aktarma (CSV/XLSX/JSON/PDF) | Akademik Okuma | `ScheduleExportModal.tsx` | `GET /api/academic/schedule/export/` | `schedule_export.py` | `schedule_export_service` | `academic_program_grid_cell`, `Sinif`, `academic_schedule_version` | PDF üretimi (Playwright) | `test_schedule_template_export.py` |
| PLN-08 | Adım 3 · Bildirim Önizleme / Gönderim / Geçmiş | İletişim / Akademik Yazma | `ScheduleNotifyModal.tsx` | `POST /schedule/notify/preview/`, `send/`, `GET progress/`, `history/` | `schedule_notify.py` | `schedule_notify_service` | `academic_class_schedule_notify_log`, `StudentClassPlacement` | İletişim kuyruğuna ekleme | `test_schedule_notify.py` (2 eski fixture hatası) |
| PLN-09 | Otomatik Program Oluşturucu (Backend API var, UI placeholder) | Akademik Yazma | Placeholder (`AkademikTabContent`) | `POST /scheduler/run-preview/`, `run-execute/`, `reset-grid/`, `GET runs/` | `scheduler.py` | `SchedulerService` | `ScheduleRun`, `academic_program_grid_cell` | — | Kod incelemede `limit` / `gate_term` bulgusu |
| PLN-10 | Sınıf/Öğretmen Atama & Havuz API'leri | Akademik Okuma / Yazma | Yardımcı uçlar | `/class-lesson-teachers/...`, `/lesson-teacher-pool/...` | `class_lesson_teacher_assignment.py`, `lesson_teacher_pool.py` | Servisler | `ClassLessonTeacherAssignment`, `LessonTeacherPool` | — | `test_class_lesson_teacher_assignment.py` |

## 4. Veritabanı ve Zaman Dilimi Özeti (Salt Okunur Doğrulama)
- `academic_*` altında **18 tablo** doğrulandı; `makemigrations academic --check --dry-run` → **bekleyen migration farkı yok** (`0030` uygulanmış).
- **DB Timezone:** `UTC` (`USE_TZ=True`), **Django `TIME_ZONE`:** `Europe/Istanbul`.
- **Arka Plan / Otomasyon:** Bu yerel Docker ortamında `CELERY_BROKER_URL` ve `REDIS_URL` tanımlı değil (`CELERY_SET=False`, `REDIS_SET=False`); yönetim komutları (`process_schedule_notify_jobs`, `send_period_attendance_plans`, `transfer_academic_term`, `dedupe_classroom_calendars`, `plan_academic_history_repair`) cron/manuel çalışır.

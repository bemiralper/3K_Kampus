# Akademik Modülü — Envanter, Mimari ve Veri Akış Haritası

**Denetim Tarihi:** 28 Aralık 2026  
**Kapsam:** `Akademik Operasyon` (`backend/apps/academic/`, `backend/apps/ozel_ders/`, `frontend/app/akademik-planlama/`, `frontend/app/muhasebe/akademik-planlama/`, `frontend/components/akademik/`, `frontend/lib/akademik-*.ts`)  
**Çalışma Modu:** MOD 2 — Denetim ve Düzeltme (yeni özellik, şema/migration değişikliği ve onay gerektiren iş kuralı değişiklikleri hariç)

---

## 1. Frontend Envanteri

### Route Yapısı
- `/akademik-planlama` → `AkademikOperasyonHome`
- `/akademik-planlama/[group]/[tab]` → `renderAkademikTabPage`
- `/muhasebe/akademik-planlama/...` → Aynı bileşenler, `MUHASEBE_AKADEMIK_BASE` ile
- Yönlendirmeler:
  - `planlama/ogretmen-atamalari` → `planlama/sinif-ders-planlari`
  - `ozel-ders-yonetimi/resmi-tatiller` → `/admin/takvim/resmi-tatiller` (muhasebe: `/muhasebe/takvim`)

### Sekme Grupları ve Ekran Durumu
| Grup | Sekme | Bileşen | Durum |
|---|---|---|---|
| Tanımlar | `ders-saatleri` | `DersSaatleriClient` | Aktif |
| Tanımlar | `haftalik-gun-yapilari` | `CalismaTakvimiClient` | Aktif |
| Tanımlar | `ogretmen-uygunluklari` | `OgretmenUygunluguClient` | Aktif |
| Tanımlar | `program-kurallari` | `AkademikTabContent` | Placeholder ("Yakında") |
| Planlama | `sinif-ders-planlari` | `SinifDersPlanlariClient` | Aktif |
| Planlama | `ders-programi` | `DersProgramiClient` | Aktif |
| Planlama | `otomatik-program-olusturucu` | `AkademikTabContent` | Placeholder ("Yakında") |
| Planlama | `cakisma-merkezi` | `AkademikTabContent` | Placeholder ("Yakında") |
| Ders Operasyonları | `bugunku-dersler` | `BugunkuDerslerClient` | Aktif |
| Ders Operasyonları | `ders-oturumlari` | `DersOturumlariClient` | Aktif |
| Ders Operasyonları | `ogretmen-yoklamalari` | `OgretmenYoklamalariClient` | Aktif |
| Ders Operasyonları | `ogrenci-yoklamalari` | `OgrenciYoklamalariClient` | Aktif |
| Ders Operasyonları | `ozel-dersler` | `OzelDerslerClient` | Aktif |
| Ders Operasyonları | `telafi-dersleri` | `TelafiDersleriClient` | Aktif |
| Ders Operasyonları | `ek-dersler` | `EkDerslerClient` | Aktif |
| Ders Operasyonları | `ders-ucretleri` | `DersUcretleriClient` | Aktif |
| Ders Operasyonları | `program-revizyonlari` | `ProgramRevizyonlariClient` | Aktif |
| Özel Ders Yönetimi | `ogrenci-programlari` | `OgrenciProgramlariClient` | Aktif |
| Özel Ders Yönetimi | `ogrenci-ozel-ders` | `OgrenciOzelDersClient` | Aktif (gizli rota) |
| Özel Ders Yönetimi | `haftalik-program-sablonlari` | `HaftalikSablonlariClient` | Aktif (gizli rota) |
| Özel Ders Yönetimi | `birebir-ders-oturumlari` | `BirebirOturumlarClient` | Aktif |
| Özel Ders Yönetimi | `birebir-telafi-dersleri` | `BirebirTelafiClient` | Aktif |
| Özel Ders Yönetimi | `premium-paketler` | `PremiumPaketlerClient` | Aktif |
| Özel Ders Yönetimi | `hakedis-takibi` | `HakedisTakibiClient` | Aktif |
| Görüntüleme | `sinif-programi` | `SinifProgramiClient` | Aktif |
| Görüntüleme | `ogretmen-programi` | `OgretmenProgramiClient` | Aktif |
| Görüntüleme | `derslik-programi` | `DerslikProgramiClient` | Aktif |
| Görüntüleme | `brans-programi` | `BransProgramiClient` | Aktif |
| Görüntüleme | `canli-ders-durumu` | `CanliDersDurumuClient` | Aktif |
| Analiz | 6 sekme | — | Gizli (`hidden: true`) |

**Önemli API çapraz kontrolü:** Frontend'deki tüm `/api/academic/*`, `/api/ozel-ders/*` ve `/egitim-paketleri/api/premium-paketler/` çağrıları Django `urls.py` desenleriyle birebir eşleşmektedir.

---

## 2. Backend Envanteri

### `backend/apps/academic/` (`/api/academic/`)
- **Domain Modelleri:** `ScheduleTemplate`, `TimeSlot`, `WeeklyCycle`, `WeeklyDay`, `ProgramGridCell`, `ScheduleVersion`, `ScheduleRun`, `ScheduleChangeLog`, `ClassLessonPlan`, `LessonTeacherPool`, `ClassLessonTeacherAssignment`, `ClassroomGroup`, `StudentClassPlacement`, `TeacherAvailabilitySet`/`Cell`, `LessonSession`, `LessonAttendance`, `ClassPeriodAttendanceSession`/`Record`, `ClassScheduleNotifyLog`.
- **View Grupları:** `schedule_template`, `timeslot`, `weekly_cycle`, `program_grid`, `class_lesson_plan`, `lesson_teacher_pool`, `class_lesson_teacher_assignment`, `classroom_group`, `student_class_placement`, `scheduler`, `schedule_view`, `schedule_export`, `schedule_notify`, `schedule_version`, `teacher_availability`, `lesson_operations`, `attendance_automation`.
- **Arka Plan Komutları:** `process_schedule_notify_jobs`, `send_period_attendance_plans`, `transfer_academic_term`, `dedupe_classroom_calendars`, `plan_academic_history_repair`, `e2e_teacher_availability`.
- **Yetkilendirme:** `AcademicModulePermission` (DRF), `ClassPeriodAttendancePermission` (DRF + koç), `@academic_view_permission` (düz Django view).

### `backend/apps/ozel_ders/` (`/api/ozel-ders/`)
- **Domain Modelleri:** `BirebirProgram`, `BirebirHaftalikSlot`, `BirebirDersOturumu`, `BirebirHakedis`, `BirebirOturumBildirimLog`, `UcretKurali`, `OzelDersTatilKarari`, `PremiumKota`, vb.
- **Servisler:** `program_service`, `slot_service`, `sync_service`, `materialize_service`, `oturum_service`, `conflict_service`, `ucret_engine`, `hakedis_service`, `hakedis_report`, `bordro_bridge`, `quota_service`, `premium_kota_service`, `ders_tatil_service`, `resmi_tatil_karar_service`, `tatil_etkilenen_service`, `closure_marks`, `scope_guard`, `notify_service`, `student_lesson_summary`, `ogrenci_ozel_ders_dashboard`, `haftalik_program_pdf`, `ders_rapor_pdf`, `pdf_brand`, `meta_service`.
- **Yetkilendirme:** `@ozel_ders_api` (`require_module_permission('ozel_ders')` + `guard_bad_input`), `ozel_ders.hakedis_approve`, `ozel_ders.manage`, `personel.manage`.

---

## 3. Modüller Arası Bağımlılık Haritası

```mermaid
flowchart LR
  FE["Frontend: /akademik-planlama & /muhasebe/akademik-planlama"] --> AC["apps.academic (/api/academic/)"]
  FE --> OD["apps.ozel_ders (/api/ozel-ders/)"]
  AC --> PER["apps.personel (sözleşme/bordro/mesai)"]
  OD --> PER
  AC --> COM["apps.communication (WhatsApp/bildirim)"]
  OD --> COM
  AC --> SIN["apps.sinif / apps.oda / apps.term / apps.egitim_yili"]
  AC --> TAK["apps.takvim / apps.kutuphane (izin/tatil)"]
  OD --> TAK
  OD --> EP["apps.egitim_paketleri / apps.odeme_takip"]
  MOB["apps.mobile_identity / student_portal / coaching"] --> AC
  MOB --> OD
```

- **En yoğun giden bağımlılıklar (import sayıları):** `personel` (55), `communication` (51), `ogrenci` (44), `egitim_tanimlari` (43), `sinif` (33), `term` (32), `egitim_yili` (32), `kurum` (31), `sube` (29), `takvim` (21), `egitim_paketleri` (12), `coaching` (10), `roller` (9), `odeme_takip` (8), `kutuphane` (5), `oda` (3).
- **En yoğun gelen bağımlılıklar:** `mobile_identity` (32), `coaching` (21), `ogrenci` (18), `student_portal` (14), `kutuphane` (13), `sinif` (10), `odeme_takip` (8).

---

## 4. Ortam & Doğrulama Notları
- `frontend`: `npx tsc --noEmit` — **Başarılı (0 hata)**.
- `backend`: `manage.py check --deploy` (`DJANGO_ENV=test`) — **Uygulama kaynaklı hata yok** (yalnızca test ortamına özgü 7 güvenlik uyarısı).
- `backend`: `makemigrations academic ozel_ders --check --dry-run` — **Bekleyen migration farkı yok**.
- `backend`: PostgreSQL test suite (`localhost:5432`) sandbox içinde `Operation not permitted` verdiğinden birim/entegrasyon testleri statik doğrulama sonrası PostgreSQL erişimli ortamda çalıştırılmalıdır.

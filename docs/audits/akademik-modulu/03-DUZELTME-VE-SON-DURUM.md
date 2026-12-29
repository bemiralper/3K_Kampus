# Akademik Modülü — Uygulanan Düzeltmeler ve Son Durum (28 Aralık 2026)

## 1. Doğrulama Sonuçları (Güncel — 3. Dalga Dahil)
- **Backend PostgreSQL test suite** (`apps/academic`, `apps/ozel_ders`, `apps/personel`): **422 / 422 test BAŞARILI (`OK`, 22.917s)**  
  *(Komut: `cd backend && DJANGO_ENV=test ./venv/bin/python manage.py test apps/academic apps/ozel_ders apps/personel --noinput`)*  
  *(Not: Test çıktısındaki 2 traceback `test_denetim_fixes.py:407,418` negatif test senaryolarına aittir.)*
- **Django sistem kontrolü** (`manage.py check`): **0 sorun (`System check identified no issues (0 silenced).`)**.
- **Migration tutarlılığı** (`makemigrations academic ozel_ders --check --dry-run`): **`No changes detected in apps 'ozel_ders', 'academic'`**.
- **Frontend TypeScript kontrolü** (`cd frontend && npx tsc --noEmit`): **Başarılı (`TSC_OK`, 0 hata)**.
- **Düz Django CSRF kontrolü:** `schedule_template.py`, `timeslot.py`, `weekly_cycle.py`, `teacher_availability.py` düz Django view dosyalarında **0 `@csrf_exempt`** kaldı. *(Kalan 11 view dosyası DRF `@api_view` + `SessionAuthentication` kullanır; DRF session authentication CSRF doğrulamasını uygular.)*
- **`str(e)` 500 sızıntı kontrolü:** `schedule_template.py` dahil hedeflenen view'larda 500 yanıtlarında **0 `str(e)` sızıntısı** kaldı (kalan `'error': str(e)` satırlarının tamamı 400 doğrulama yanıtlarıdır).
- **Ortak UI bileşen kontrolü (`frontend/components/akademik/`):**
  - `window.confirm(` → **0 eşleşme**
  - `type="date"` → **0 eşleşme**
  - `<select` → **0 eşleşme**
  - Statik `Modal.confirm(` / `Modal.warning(` → **0 eşleşme** (tümü `App.useApp().modal`)
  - Deprecated `destroyOnClose` → **0 eşleşme** (tümü `destroyOnHidden`)
- **Koyu tema CSS kontrolü (`frontend/components/akademik/**/*.css`):** **14 / 14 CSS dosyasında** `html[data-admin-theme="dark"]` kuralları mevcut; parantez dengesi kontrolü: **14 dosya, 0 dengesiz dosya (`UNBALANCED_CSS []`)**.
- **Docker veritabanı geçişleri (`lms-dev-db-1`, `localhost:5433`):** 10 kısıt kapsamının tamamında `0` mükerrer satır doğrulandı; `academic.0030` ve `ozel_ders.0009` uygulandı (**`OK`**). *(Homebrew `localhost:5432/lms_db`'ye dokunulmadı.)*
- **Canlı tarayıcı doğrulaması (`http://localhost:3000`, salt okunur, 25/25 rota):**
  - **Genişlikler:** `320, 360, 375, 390, 412, 430, 480, 540, 600, 640, 720, 768, 820, 900, 912, 960, 1024, 1100, 1200, 1280, 1366, 1440, 1536, 1600, 1728, 1920, 2048, 2560 px` *(yalnızca `/akademik-planlama` ilk 16 ana genişlikte, `ders-saatleri` 27 genişlikte ölçüldü)*.
  - **HTTP `>= 400`:** **0**.
  - **Konsol hataları:** Yeniden doğrulama turunda **0** *(tarayıcı alt ajanında `console.warn` düzeyi doğrudan sorgulanamadığından AntD uyarıları statik `Modal.*`/`destroyOnClose` kaldırma üzerinden temizlendi)*.
  - **Tema & etkileşimler:** Koyu tema ve açık tema spot kontrolleri (5 rota, `320px` & `1440px`) geçti; `TemplateEditorDrawer` (`320px` + `1440px`), `OgrenciProgramlari` Drawer (`Tab` focus trap + `Escape` odak geri dönüşü), koyu `modal.confirm`, `AppDatePicker`, `AuraSelect`, `.ou-teacher-select`, breadcrumb ve KPI etiketleri **PASS**.
  - **Not:** Bu son frontend turunda backend Python kodu değiştirilmediği için 422/422 PostgreSQL test suite önceki dalgada doğrulandığı haliyle geçerlidir.

---

## 2. Birinci Dalga Düzeltmeler (P0–P2)

### `backend/apps/academic/`
1. **P0 CSRF bypass kapatıldı:** `schedule_template.py`, `timeslot.py`, `weekly_cycle.py`, `teacher_availability.py` düz Django view'larından `@csrf_exempt` kaldırıldı.
2. **P0 Yazılabilir `kurum`/`sube` FK açıkları kapatıldı:** `ScheduleTemplateCreateSerializer`/`UpdateSerializer` ve `WeeklyCycleCreateSerializer` üzerinde `kurum`/`sube` `read_only_fields` yapıldı; create view'larda context'ten enjekte edildi, update'te gövdeden silindi. `WeeklyDayUpdateSerializer`'a şablon kurum/şube kontrolü eklendi.
3. **P0 IDOR kapatıldı:** `weekly_day_detail_api` ve `weekly_day_delete_api` içine `gate_weekly_day_drf(request, pk)` eklendi.
4. **P1 `TimeSlotUpdateSerializer`:** `schedule_template` `read_only_fields` yapıldı; `validate()` `self.instance` üzerinden okuyor.
5. **P1 `gate_weekly_cycle[_drf]`:** Merkezi `sube_context.py` kullanıldı; `if not kurum_id or kurum_id != ctx['kurum_id']` ile null/başka kurum engellendi.
6. **P1 `student_schedule_api` kesin `FieldError`:** `ogrenci_id`/`sinif` → `student_id`/`classroom`.
7. **P1 `program_grid_cell_update_api` / `bulk_update_api`:** Geçerli alanlar (`status`, `notes`, `is_active`) ve `CellStatus.values` doğrulaması eklendi.
8. **P1 `grid_ensure_version_api`:** `ScheduleVersion.resolve_default` öncesi `gate_sinif_drf`, `gate_term_drf`, `gate_weekly_cycle_drf` çalıştırıldı.
9. **P1 `program_grid_cells_swap_api`:** `target_cell_id` için de gating eklendi.
10. **P1 `class_period_student_attendance_api`:** `sinif__kurum_id=ctx['kurum_id']` ve `assert_academic_sube_access_drf(..., allow_null_sube=False)`.
11. **P1 `term_plan_transfer_service._move`:** `plan_ids` `plans.update(...)` öncesinde materyalize edildi.
12. **P2 Atomiklik & veri tutarlılığı:** `weekly_cycle_copy_api` (`bulk_create`) ve `save_weekly_plan` `transaction.atomic()` içine alındı; `swap_cells` `notes` sızıntısı kapatıldı; `pay_summary` şube filtresine `sinif__isnull=True` eklendi; `teacher_availability_save_api` `kind` doğrulaması; `schedule_export_service.py` CSV formül enjeksiyonu koruması (`_csv_safe`); `schedule_template.py` `str(e)` sızıntısı yerine `logger.exception` ve gereksiz `.count()` temizliği (`timeslot.py` dahil).

### `backend/apps/ozel_ders/`
1. **P1 `bordro_bridge.py`:** Kilit sırası `PersonelSozlesme → AylikHakedis → BirebirHakedis` olarak hizalandı.
2. **P1 `notify_service.py`:** Hard exception'da kalıcı `message=None` log satırı kaldırıldı; `serialize_bildirimler` `msg is None` iken `status='FAILED'`, `status_display='Başarısız'`, `gonderildi=False`.
3. **P1 `oturum_service.py`:** `_resolve_telafi_durumu` `if child:` olarak düzeltildi; `create_telafi` string `'false'`/`'0'` değerini doğru parse ediyor.
4. **P1 `ders_tatil_service.py`:** `sube_id=sube_id` filtresi eklendi; aktif telafi bağlantısı olan oturumların pasifleştirilmesi engellendi.
5. **P1 `slot_service.py`:** `other_slots` içine `program__kurum_id=program.kurum_id` eklendi; `end_slot_early` `consumed or None` düzeltildi.
6. **P2 `ucret_engine.py`:** `seed_default_rules` exact-scope kontrolü; `_calc_amount` çarpma-önce `Decimal` hassasiyeti ve `DERS_BASI` `.quantize(0.01)`.
7. **P2 `sync_service.py`:** `_catalog_sync_kind` içine `kurum_id`/`sube_id` filtresi.
8. **P2 `ogrenci_ozel_ders_dashboard.py`:** `satin_alinan` çift sayımı ve `weekly = len(slots)`.
9. **P2 `views.py`:** `seed_ucret_kurallari` `@guard_bad_input`.
10. **P2 `tatil_etkilenen_service.py`:** `timezone.localtime(ev.baslangic).date()`.

### `frontend/components/akademik/`
1. `GoruntulemeNotifyModal.tsx`: sonsuz spinner/poll ve alıcı hariç tutma kaybı düzeltildi.
2. `ScheduleNotifyModal.tsx`: kilitlenen `sending` durumu ve geçersiz `batchId` temizliği.
3. `HakedisTakibiClient.tsx`: `/muhasebe` içinde kırık `/admin/personel/sozlesmeler/puantaj` linki kaldırıldı; toplu onay toast'u `okCount === 0` / kısmi hata ayrımı (`error` / `info`).
4. `SlotAvailabilityGrid.tsx`: `row-copy`/`week-apply` `UNAVAILABLE` temizleme.
5. `SinifDersPlanlariClient.tsx`: `saveGorunenAd` sahte başarı toast'u düzeltildi; `"önceçilenmiş"` → `"önseçilmiş"`.
6. `OgrenciOzelDersClient.tsx`: `onDelete` optimistic state rollback.
7. `OgretmenUygunluguClient.tsx`: `loadDetail` bağımlılığından `mode` çıkarıldı (`modeRef`).
8. `DersUcretleriClient.tsx`: hata durumunda `totals` sıfırlama.
9. `ClassAttendanceNotifyModal.tsx`: boş `recipientTypes` durumunda alıcı listesi temizleme.
10. `ProgramRevizyonlariClient.tsx` & `TakvimEditorDrawer.tsx`: sessiz catch'ler yerine hata bildirimi.
11. `GoruntulemeNotifyHistory.tsx`: `Map` gruplama ve yalnızca `RUNNING` batch varken koşullu poll (`2.5s`, `res.items`).
12. `CalismaTakvimiClient.tsx`: çift `"Pasife Al"` menü öğesi tekilleştirildi.
13. `AkademikOperasyonHome.tsx`: gizli sekmeler ekran sayısından hariç tutuldu.
14. `AkademikGroupLayout.tsx`: trailing slash normalize edildi.
15. `DersProgramiClient.tsx`: `"önceçilenir"` → `"önseçilir"`.

---

## 3. İkinci Dalga Düzeltmeler

### `backend/apps/academic/`
1. `manual_placement_service.py`: `_resolve_teacher` kurum + şube/görevlendirme kontrolü; `fill_cell` `transaction.atomic()` + `select_for_update(of=('self',))`; `log_schedule_change` uyarı logu.
2. `lesson_teacher_pool_service.py`: `_validate_teacher_active` ders-öğretmen kurum uyumu kontrolü.
3. `student_class_placement_service.py`: `_validate_tenant_match` (dönem, sınıf, öğrenci kurum/şube uyumu); `bulk_assign` `transaction.atomic()` + `Sinif.select_for_update()` + `group.capacity` kontrolü.
4. `teacher_availability_service.py`: `save_availability_set` içinde `calendar_ids` tenant/aktif doğrulaması, `valid_slot_ids`, `0 <= dow <= 6`, `status in SlotAvailabilityStatus.values`; `date.today()` → `timezone.localdate()`.
5. `slot_generator.py`: `_add_minutes` 00:00–23:59 sınır kontrolü; `generate_create` `transaction.atomic()`.
6. `grid_engine.py`: `ensure_version_classroom_grid` içinde doğrulama yıkıcı `_release_other_term_calendars` önüne alındı + `transaction.atomic()`.
7. `class_attendance_notify_service.py`: `_load_source` içine `kurum_id` filtresi (hem `LESSON` hem `PERIOD`) ve `Q` import'u.
8. `class_period_attendance_service.py`: `save_period_attendance` gelecek tarih engeli.
9. `lesson_session_service.py`: `no_show` durum geçişi/log koruması, `set_teacher_attendance` `CANCELLED` engeli, `save_student_attendance` `select_for_update(of=('self',))` + gelecek tarih engeli + döngü dışı roster cache.
10. `attendance_automation.py`: `_report_messages` / `pdf_sent_student_ids` `kurum_id` filtresi ve güvenli `parts` parse.
11. `views/timeslot.py` & `serializers/timeslot.py`: `timeslot_bulk_shift_api`, `timeslot_bulk_duration_api` ve `TimeSlotBulkCreateSerializer.create` `transaction.atomic()`, 24 saat sınırı, `int()` 400 doğrulaması ve `logger.exception`.

### `backend/apps/ozel_ders/`
1. `ucret_engine.py`: `_outside_mesai_minutes` aynı gündeki çoklu aktif vardiya aralıklarını birleştirerek çıkarıyor.
2. `quota_service.py`: `parse_hedef_dakika` geçersiz metin değerinde sessiz `None` yerine `OzelDersError` fırlatıyor.
3. `scope_guard.py`: `ensure_egitim_yili` ve `ensure_term` yardımcıları eklendi.
4. `sync_service.py`: `date.today()` → `timezone.localdate()`, `bitis_tarihi` `max(today, baslangic_tarihi)`, `GRANTING_DURUMLAR` merkezi import.
5. `student_lesson_summary.py` & `ogrenci_ozel_ders_dashboard.py`: `date.today()` → `timezone.localdate()` (`timezone` import'ları eklendi).
6. `haftalik_program_pdf.py`: `preview_haftalik_program(..., payload=payload)` ile `send_haftalik_program` içindeki çift `collect_weekly_program` çağrısı kaldırıldı.

### `frontend/`
1. `SlotAvailabilityGrid.tsx`: `mousedown`/`click` çift toggle engeli (`didMouseDownToggle`) ve sürükleme sırasında güncel `cellsRef` / `paintStatusRef`.
2. `ScheduleNotifyModal.tsx`: `selectedIds` değiştiğinde eski `preview`/`includeUnchanged` temizleniyor.
3. `TemplateEditorDrawer.tsx`: `handleSaveMeta` `validateFields` try/catch, `persistSlotPatch` ve `handleDeleteSlot` hata toast'ları.
4. `HaftalikProgramNotifyDrawer.tsx`: `<label>` içinde `<button>` geçersiz iç içe yapısı `<div>` + `aria-label`'lı checkbox olarak düzeltildi.
5. `PremiumPaketlerClient.tsx`: mükerrer `ders_id` engeli, kayıt sonrası `rows` senkronu (string tipleriyle) ve şube/kurum değişiminde (`contextKey`) sıfırlanıp yeniden yükleme.
6. `SinifDersPlanlariClient.tsx`: `filteredClassrooms` eksik `context?.active_term_id` dependency'si eklendi.
7. `OgrenciYoklamalariClient.tsx`: `loadRoster` için `rosterSeq` yarış koşulu koruması.
8. `useGoruntulemeContext.ts`: kurum/şube değişiminde `termId`/`calendarId`/`calendars` sıfırlanıp yeniden yükleniyor.
9. `OgretmenUygunluguClient.tsx`: takvim kartında `Enter` + `Space` klavye desteği.
10. `frontend/lib/ders-saatleri-print.ts`: `openDersSaatiSablonPrintWindow` `onload` sırası `document.close()` öncesine alındı ve popup engeli için `boolean` dönüşü eklendi.

---

## 4. Üçüncü Dalga Düzeltmeler ("tamamını düzelt" — Tamamlandı & 422 Testle Doğrulandı)

### Backend (`backend/apps/ozel_ders/` & `backend/apps/academic/`)
1. **`DERS_BASI` kısmi mesai dışı kuralı:** `ucret_engine.py` içinde `MESAI_DISI_SADECE` altında `payable_minutes * 2 < sure_dk` ise ücret `Decimal('0.00')` (`'Dersin yarısından azı mesai dışında — ders başı ücret yok'`), aksi halde tam `birim` (`0.01` kuantize). `test_ucret_engine.py` dosyasına `10/60`, `30/60`, `50/60` için 3 birim testi eklendi.
2. **Hakediş yetki sıkılaştırması & `Decimal` hassasiyeti:** `ozel_ders/interfaces/views.py` içine `_can_view_hakedis` eklendi (`is_superuser`, `is_staff`, `ozel_ders.hakedis_approve`, `ozel_ders.manage`, `personel.manage` dışı — salt `ozel_ders.read` dahil — `hakedis_list` ve `hakedis_for_bordro` uç noktalarında **403** alır). `hakedis_service.py` içinde `birim_ucret`/`tutar` kuantize `Decimal` olarak tutuldu; float toplama yerine `Decimal` toplama ve JSON sınırında `_hakedis_json_row` kullanıldı.
3. **Koşullu `UniqueConstraint` ve indeks + 2 yeni migration *(canlı DB'ye uygulanmadı)*:**
   - [0030_remove_scheduletemplate_unique_active_template_name_per_branch_and_more.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/academic/migrations/0030_remove_scheduletemplate_unique_active_template_name_per_branch_and_more.py):
     - `LessonSession(term, session_date)` üzerine `idx_ls_term_date` indeksi eklendi.
     - `ScheduleTemplate`: `unique_active_template_name_per_kurum` (`sube__isnull=True`) ve `unique_active_template_name_per_branch` (`sube__isnull=False`).
     - `WeeklyCycle`: `unique_work_calendar_name_global_active`, `unique_work_calendar_name_per_kurum_active`, `unique_work_calendar_name_per_branch_active`.
   - [0009_remove_ozelderstatilkarari_unique_ozel_ders_tatil_karari_and_more.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/ozel_ders/migrations/0009_remove_ozelderstatilkarari_unique_ozel_ders_tatil_karari_and_more.py):
     - `OzelDersTatilKarari`: `unique_ozel_ders_tatil_karari_kurum` (`sube__isnull=True`) ve `unique_ozel_ders_tatil_karari_sube` (`sube__isnull=False`).
     - `UcretKurali`: `unique_ucret_kurali_global`, `unique_ucret_kurali_kurum`, `unique_ucret_kurali_sube`.
4. **`scope_guard.py` entegrasyonu:** `ensure_egitim_yili` (`EgitimYili` global olduğu için `kurum` filtresi olmadan varlık kontrolü, yoksa 404) düzeltildi; `program_service.py` (`ensure_egitim_yili`/`ensure_term`) ve `oturum_service.py` (`ensure_egitim_yili`) içine bağlandı.
5. **Hata yakalama ve yan etki temizliği:**
   - `conflict_service.py`: opsiyonel importlar `ImportError` olarak daraltıldı; beklenmeyen `except Exception:` bloklarına `logger.exception(...)` eklendi.
   - `ders_rapor_pdf.py`: `preview_ders_ozet`/`preview_ders_timeline` içine opsiyonel `payload=None` eklenerek çift `collect_*` çağrısı kaldırıldı.
   - `kutuphane_izin.py`: `virtual_izin_status` salt okunur hale getirildi ve `apply_izin_badge_on_save` çift sorgusu kaldırıldı.
   - `ogrenci_ozel_ders_dashboard.py`: ölü `pass` dalı kaldırıldı.
6. **PDF `layout` backend desteği:** `schedule_export_service.py`, `schedule_notify_service.py` ve `views/schedule_export.py` içinde opsiyonel `layout` (`stacked` / `per_class_sheet`, varsayılan `per_class_sheet`) eklendi.
7. **Kalan `str(e)`, `EgitimYili.objects.get`, `date.today()` ve ölü kod:**
   - `program_grid.py`, `scheduler.py`, `class_lesson_plan.py`, `lesson_teacher_pool.py`, `class_lesson_teacher_assignment.py`, `classroom_group.py`, `student_class_placement.py`, `timeslot.py` ve `schedule_template.py` içindeki 500 `str(e)` sızıntıları temizlendi (`schedule_template_copy_api` `transaction.atomic()` + `bulk_create` yapıldı).
   - `schedule_view.py`, `schedule_version.py`, `scheduler.py`: `EgitimYili.objects.get(aktif_mi=True)` → `get_active_academic_year()`.
   - `lesson_operations.py`, `schedule_view.py`: `date.today()` → `timezone.localdate()`.
   - Kullanılmayan `active_academic_year_api` ve `helper_data_api` (`views/student_class_placement.py`) ile `_classroom_attendance_snapshot` (`class_period_attendance_service.py`) kaldırıldı.

### Frontend Koyu Tema (`html[data-admin-theme="dark"]`)
1. `AkademikShell.tsx`: `data-admin-theme` için `MutationObserver`, `AKADEMIK_ANT_DARK_THEME` (`theme.darkAlgorithm`, `#38bdf8`, koyu yüzey/kenarlık/metin tokenları; `AKADEMIK_ANT_THEME` korundu).
2. `OzelDersToast.tsx`: `MutationObserver` ile koyu tema stilleri.
3. `ScheduleNotifyModal.tsx`: satır içi açık renkler (`#e5e7eb`/`#fffbeb`/`#f8fafc`) yerine `.dp-notify-class-list` ve `.dp-notify-preview-card` sınıfları (`ders-programi.css`).
4. **14 / 14 CSS dosyasının tamamına** koyu tema kuralları eklendi (`ogrenci-programlari.css`, `oturum-listesi.css`, `telafi.css` için `@media (max-width: 640px)` ve `telafi.css` `380px` mobil kırılımları dahil).

### Frontend Ortak Bileşen Göçü, Yetki, Rota & Temizlik
1. **Yetki & menü hizalaması:** `akademik-permissions.ts` (`OZEL_DERS_READ_PERMISSIONS`/`OZEL_DERS_WRITE_PERMISSIONS`, `canReadOzelDers`/`canWriteOzelDers`), `adminNavItems.tsx` (`ozel_ders.*` izinleri eklendi), `AkademikGroupLayout.tsx` (grup bazlı okuma kontrolü + salt okuma kullanıcıda `<Alert type="info" message="Salt okuma görünümü" />`).
2. **Placeholder sekmeler:** `akademik-routes.ts` içinde `program-kurallari`, `otomatik-program-olusturucu`, `cakisma-merkezi` için `hidden: true` (doğrudan URL ile erişilebilir).
3. **Ortak bileşen göçü:** `SlotSureFields.tsx`, `SlotClockFields.tsx`, `YoklamaDurumDrawer.tsx`, `PremiumPaketlerClient.tsx`, `BirebirTelafiClient.tsx`, `BirebirOturumlarClient.tsx`, `OgrenciProgramlariClient.tsx`, `HaftalikSablonlariClient.tsx`, `OgrenciOzelDersClient.tsx`, `HakedisTakibiClient.tsx` genelinde tüm `window.confirm` → `Modal.confirm`, `<input type="date">` → `AppDatePicker`, ham `<select>` → `AuraSelect` göçü tamamlandı (`0` kalan).
4. **İstemci doğrulamaları & yarış koşulları:**
   - `HakedisTakibiClient.tsx`: `DERS_BASI` kural açıklaması `>= %50` mesai dışı kuralıyla güncellendi.
   - `ScheduleExportModal.tsx` & `GoruntulemeExportModal.tsx`: ana PDF `downloadScheduleExportFile` çağrısına `layout` iletildi.
   - `OgrenciHaftalikTakvim.tsx`: koşullu `onWheel` `preventDefault()` + `active` prop (`OgrenciOzelDersClient.tsx` `active={tab === 'program'}` geçiriyor).
   - `SessionBrowserClient.tsx`: `cancel` `onOk` try/catch ve `searchStudents` try/catch + `studentSearchSeq`.
   - `BirebirTelafiClient.tsx` (`loadSeq` + `session_date`/`end_time > start_time`) & `BirebirOturumlarClient.tsx` (`session_date`/`end_time > start_time`).
5. **Doğrulanmış ölü export temizliği:** `ders-saatleri/constants.ts` (`DEFAULT_LUNCH`, `lessonOnlyCount`), `program-tipi.ts` (`programTipiLabel`), `oturumDurum.ts` (`PRIMARY_YOKLAMA_ACTIONS`, `SECONDARY_YOKLAMA_ACTIONS`), `useDersDisplayPref.ts` (`useDefaultSureDk`, `useHaftalikSaatConfig`).

---

## 5. Dördüncü Dalga — Docker Migration, Ertelenen Maddeler ve Canlı `320px–2560px` Doğrulama
1. **Docker migration'lar uygulandı (`localhost:5433`):** 10 `UniqueConstraint` kapsamında mükerrer satır kontrolü yapıldı (`0` mükerrer); `academic.0030` ve `ozel_ders.0009` uygulandı (**`OK`**). *(Prod ortamında uygulamadan önce aynı mükerrer kontrolünün prod DB üzerinde de çalıştırılması önerilir.)*
2. **Ertelenen teknik & erişilebilirlik maddeleri tamamlandı:**
   - `OgrenciProgramlariClient.tsx` & `ogrenci-programlari.css`: iç içe `button`-in-`role="link"` yapısı `<article>` + stretched `<Link>` desenine taşındı.
   - `ozelDersUi.tsx` `Drawer`: `Tab`/`Shift+Tab` focus trap, açılışta ilk odak, `Escape` sonrası `requestAnimationFrame` ile tetikleyiciye odak geri dönüşü ve `aria-labelledby`.
   - `TemplateEditorDrawer.tsx`: `<Col xs={24} sm={12} md={8}>` kırılımları (`Durum` / `Varsayılan` `xs={24} sm={12}`), `InputNumber` `0`/taslak değer koruması (`shiftMinutes === 0` engeli), `styles={{ wrapper: { maxWidth: '100vw' } }}` ve `destroyOnHidden`.
   - `SessionBrowserClient.tsx`: `saveSubstitute` `confirmLoading`/kapatma kilidi ve satır bazlı `busySessionId`.
   - `AkademikAccessContext.tsx` & `AkademikGroupLayout.tsx`: `useAkademikWrite()` bağlamı eklendi; `OgrenciProgramlariClient` ve `SessionBrowserClient` yazma aksiyonları salt okuma modunda devre dışı/gizli.
3. **Canlı `320px–2560px` tarayıcı testinde yakalanıp düzeltilen ve tekrar doğrulanan sorunlar:**
   - `ders-saatleri` `320px` Drawer sol kenar taşması (`541.59px` → `307px`, `x: 13`, `right: 320`) ve `"Durum"` / `"Varsayılan"` etiket kırpılması → **PASS**.
   - `premium-paketler` `320–480px` kota satırı taşması (`right: 595` → `.pp-quota-row` mobil 2 satırlı ızgara, `bodyW === w`) → **PASS**.
   - `sinif-programi` `Günlük` koyu tema `.gv-agenda-card` ve `strong` başlık okunabilirliği (`color: rgb(87, 36, 25)` on `rgb(245, 223, 219)` pastel) → **PASS**.
   - `ders-programi` koyu tema pastel çip/hücre kontrastı (`.has-color`) ve `1024–1536px` ızgara sıkışması (`.dp-workspace` `<=1280px`, `.dp-layout` `<=1440px`, `.dp-card-body` yatay kaydırma) → **PASS**.
   - Koyu temada beyaz kalan statik `Modal.confirm` / `Modal.warning` (11 dosya → `App.useApp().modal`) ve deprecated `destroyOnClose` (`0` kalan → `destroyOnHidden`) → **PASS**.
   - `ogretmen-uygunluklari` `.ou-teacher-select` placeholder hizalaması (`320/768/1440px`) → **PASS**.
   - `bugunku-dersler`, `hakedis-takibi`, `sinif-programi` `320px` breadcrumb sarma ve KPI `.ak-stat-label` kırpılmasız gösterim → **PASS**.
   - `calisma-takvimi.css`, `TakvimEditorDrawer.tsx`, `ui/index.tsx` (`<Field width>`), `ozel-ders-ops.css` (`.od-week-mobile-days` `<=420px`), `ogretmen-uygunlugu.css`, `akademik-operasyon.css`, `ozel-ders.css` statik `320px` korumaları eklendi.

## 6. Ürün / Mimari Kararı Bekleyenler (Bilinçli Olarak Değiştirilmedi)
- `scheduler_engine.py` yeniden tasarımı ve gizlenmiş placeholder modüller için tam arayüz geliştirme.
- `HaftalikSablonlariClient` emeklilik / `OgrenciOzelDersClient` ile birleştirme kararı.
- `"Ders Operasyonları"` vs `"Özel Ders Yönetimi"` isimlendirme kararı.

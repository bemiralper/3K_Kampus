# 04 — Backend, Çağrı Zinciri ve API Sözleşmeleri

## 1. İncelenen Giriş Noktaları ve Düzeltmeler
- `backend/apps/academic/interfaces/views/program_grid.py`
  - `grid_ensure_version_api`: `classroom_id`, `version_id`, `term_id`, `weekly_cycle_id` için güvenli `int()` ayrıştırma (`400`); önce `gate_sinif_drf` / `gate_term_drf` / `gate_weekly_cycle_drf`.
  - `grid_unbind_classroom_api`: `gate_sinif_drf` ve `gate_term_drf` / `gate_weekly_cycle_drf` çağrıları `Term.objects.get` / `WeeklyCycle.objects.get` öncesine taşındı (404/403 probe kapatıldı).
  - `program_grid_cell_fill_api`: `class_lesson_plan_id` ve `ogretmen_id` güvenli `int()` ayrıştırma (`400`).
  - `program_grid_cell_bulk_update_api`: `cell_ids` tam sayı listesi doğrulaması; `kurum_id` + `is_active=True` kapsamı; kilitli `ScheduleVersion` / `Term` reddi (`400`); doğrudan `FILLED` ataması engellendi (`/fill/` zorunlu).
  - `program_grid_fill_summary_api`: `gate_term_drf` eklendi.
  - `program_grid_teacher_slot_preview_api`: `gate_term_drf`, `gate_sinif_drf` ve öğretmen `kurum_id`/`sube_id` (`PersonelGorevlendirme` dahil) kontrolü eklendi.
  - `program_grid_copy_placements_api`: `gate_term_drf` ve kaynak/hedef `gate_sinif_drf` kontrolleri eklendi.
- `backend/apps/academic/services/manual_placement_service.py`
  - `clear_cell`: `@transaction.atomic` + `select_for_update(of=('self',))` eklendi; log etiketi `'fill_cell'` → `'clear_cell'` düzeltildi.
  - `get_teacher_slot_preview`: `select_related(..., 'sinif')` eklendi ve `virtual_cells` içine `sinif_id`/`sinif` taşındı — artık kapalı saat (`unavailable`) ve kurum/şube bazlı sözleşme uyarıları önizlemede eksiksiz hesaplanıyor.
- `backend/apps/academic/interfaces/views/teacher_availability.py`
  - `_parse_date`: hatalı formatta `ValueError` → HTTP `400`.
  - `teacher_availability_save_api`: `calendar_ids` liste/int ve `cells` dict doğrulaması; `valid_from > valid_until` reddi (`400`).
- `backend/apps/academic/interfaces/views/schedule_version.py`
  - `serialize_version`: N+1 yerine annotated `_cell_count`/`_filled_cell_count` (tekil uçta tek `aggregate(Count(...))` sorgusu).
  - `version_list_api` & `version_create_api`: `term_id`/`schedule_template_id`/`weekly_cycle_id` güvenli `int()` + `gate_term_drf`.
- `backend/apps/academic/interfaces/views/schedule_template.py` & `weekly_cycle.py`
  - `copy` uçları: yalnız boşluktan oluşan adlarda `f'{name} (Kopya)'` varsayılanına düşüyor.
  - `usage` uçları: `annotate(_filled_cell_count=Count(...))` ile N+1 giderildi.
  - `weekly_cycle_update_api`: çift aktif ad `IntegrityError` → HTTP `400`.
- `backend/apps/academic/interfaces/views/scheduler.py`
  - `run_preview` / `run_execute`: `gate_term_drf` eklendi.
  - `list_runs`: `limit` doğrulaması ve `1..200` sınırı eklendi.
- `backend/apps/academic/interfaces/views/schedule_export.py`
  - `all=1`: `Sinif` sorgusuna `kurum_id` eklendi.
  - `teacher_id`: kurum/şube/görevlendirme doğrulaması eklendi.
  - PDF hata bloğuna `logger.exception` eklendi.
- `backend/apps/academic/interfaces/views/class_lesson_plan.py`
  - `ders-options` ve `list`: güvenli `int()` ayrıştırma (`400`), `gate_term_drf` ve çok yıllı listede `contract_year_id = None` (tek yıla düşürme hatası kapatıldı).

## 2. Transaction, Eş Zamanlılık ve İşlem Sonrası Tutarlılık
- `fill_cell`, `clear_cell`, `swap_cells` ve `copy_classroom_placements` artık tamamı `@transaction.atomic` + satır kilidi (`select_for_update`) ile çalışır.
- `sync_weekly_board` (`weekly_board_sync.py`) 7 günlük saat yapısını tek transaction içinde günceller.
- Arka plan worker: yerel Docker ortamında Celery/Redis kapalı (`CELERY_SET=False`, `REDIS_SET=False`); zamanlanmış/bildirim komutları `process_schedule_notify_jobs` ile çalışır.

## 3. Kapsam Dışı / Dokunulmayan Alanlar
- `ders-operasyonlari` (`lesson_operations.py`), `ozel_ders`, `goruntuleme` ve dış entegrasyon modüllerinin iş kurallarına dokunulmadı.

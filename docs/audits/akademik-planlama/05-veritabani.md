# 05 — Veritabanı Bütünlüğü, Kısıtlar ve Sorgu Maliyeti

## 1. Şema ve Migration Doğrulaması
- **Komut:** `docker exec lms-dev-backend-1 python manage.py makemigrations academic --check --dry-run` → `No changes detected in app 'academic'`.
- **Son uygulanan migration:** `0030_remove_scheduletemplate_unique_active_template_name_per_branch_and_more` (`[X]`).
- **Yeni migration üretilmedi** (MOD 2 sınırı).

## 2. Tablo ve İndeks Özeti (`lms_db` salt okunur metadata)
| Tablo | Sütun | İndeks | Not |
|---|---:|---:|---|
| `academic_schedule_version` | 12 | 9 | Tek aktif versiyon unique constraint (`term`, `schedule_template`, `weekly_cycle` where `is_active`) |
| `academic_program_grid_cell` | 17 | 16 | Aktif hücre indeksleri mevcut |
| `academic_weekly_cycle` | 13 | 7 | Çalışma takvimi |
| `academic_weekly_day` | 10 | 4 | `unique_day_per_cycle` |
| `academic_teacher_availability_set` | 11 | 5 | Default / Temporary uygunluk seti |
| `academic_teacher_availability_calendar` | 3 | 4 | `unique_calendar_per_availability_set` |
| `academic_teacher_availability_cell` | 6 | 5 | `unique_teacher_availability_cell` |
| `academic_schedule_change_log` | 10 | 7 | Değişiklik geçmişi |
| `academic_lesson_session` | 28 | 26 | Operasyon oturumları (komşu kapsam) |

*(Toplam 18 `academic_*` tablosu doğrulandı. Canlı öğrenci/veli/öğretmen satırları okunmadı.)*

## 3. Zaman Dilimi Hizalaması
- **PostgreSQL (`lms_db`):** `UTC` (`now()` UTC offset).
- **Django (`settings`):** `TIME_ZONE = 'Europe/Istanbul'`, `USE_TZ = True`.
- Tarih/saat ayrımı doğru; `TimeSlot.start_time`/`end_time` naive `TimeField` (duvar saati) olarak saklanır.

## 4. Giderilen Sorgu Maliyeti (N+1) Sorunları
- `schedule_version.version_list_api` + `serialize_version`: versiyon başına **4 ayrı SQL `COUNT`** → tek `annotate(Count(...))` sorgusu.
- `schedule_template.schedule_template_usage_api` ve `weekly_cycle.weekly_cycle_usage_api`: versiyon başına `v.filled_cell_count` N+1 → tek `annotate(Count(...))` sorgusu.
- **Kalan gözlem (onay/ölçüm bekleyen):** `teacher_availability_service.list_teachers` her aday öğretmen için `get_active_contract` çağırıyor (büyük kadroda batch yüklemeye alınabilir; `11-oneriler.md`'ye eklendi).

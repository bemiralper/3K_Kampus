# 08 — Test Sonuçları, Loglar ve Performans Ölçümleri

## 1. Backend Test Koşuları (İzole `test_lms_planlama_audit`)
| Koşu | Komut | Sonuç | Süre | Not |
|---|---|---|---|---|
| Başlangıç (`task-2438`) | `DJANGO_ENV=test TEST_DB_NAME=test_lms_planlama_audit python manage.py test apps/academic --keepdb` | **160 test — 157 geçti, 3 başarısız** (`exit=1`) | 7.90s | 3 eski fixture (`test_schedule_notify.py`, `test_teacher_write_scope.py`) `403` döndü. |
| Doğrulama (`task-2554`) | Aynı komut (+ `test_planlama_regressions.py`) | **166 test — 166 geçti, 0 başarısız (`OK`)** (`exit=0`) | 23.35s | 3 fixture düzeltildi + 6 yeni regresyon testi (`PLN-B01..B11`) eklendi. |

### Eklenen Regresyon Testleri (`test_planlama_regressions.py`)
1. `test_bulk_update_rejects_filled_locked_and_bad_ids`
2. `test_cross_branch_gates_on_copy_and_preview`
3. `test_teacher_slot_preview_reports_unavailable_warning`
4. `test_invalid_ids_and_dates_return_400_not_500`
5. `test_copy_whitespace_name_uses_default_suffix`
6. `test_clear_cell_is_atomic_and_clears`

## 2. Frontend Statik Doğrulama
- `cd frontend && npx tsc --noEmit` → **`TSC_OK` (0 hata)** (hem başlangıçta hem düzeltme sonrası).
- Mor/indigo taraması: `0` eşleşme.
- Yerel `window.confirm` / `alert` / `prompt`: `0` eşleşme.
- `console.log` / `debugger` / `TODO` / `FIXME` / `any`: `0` eşleşme.

## 3. Tarayıcı & Log Doğrulaması (`http://localhost:3000`)
- **İlk tarama (Steps 1–3, klasik rotalar, yönlendirmeler):** `0` konsol hatası, `0` 4xx/5xx, `33/33` responsive kontrol `0 px` sayfa taşması.
- **Yeniden doğrulama (Steps 1–3, 35 izlenen API isteği):** `0` konsol hatası, `0` 4xx/5xx.
  - `15/15 bağlı sınıf · tamam` doğrulandı (önce `2/15`).
  - `– öğretmenli ders` → `126/126 öğretmenli ders` geçişi doğrulandı (önce `0/0`).
  - `Varsayılan` switch `aria-label="Varsayılan program"` ve çekmecede `0` etiketsiz kontrol doğrulandı; `Escape` çekmeceyi kapattı.
  - `Planı Kopyala` modalı: odak içindeyken `Escape` kapatıyor (`closedAfterClickEsc: true`); modal açılır açılmaz odak tetikleyicide kaldığı için ilk `Escape` kapatmadı (`closedOnFirstEsc: false`).
- **Docker log gözlemi:** Dev StrictMode'da `schedule/versions/`, `fill-summary/`, `schedule/class/` ve `ders-options/` istekleri 1 saniye içinde 2 kez göründü (`18:06:24` / `18:06:25`). Production build ile ayrı ölçüm önerilir.

## 4. Sorgu Maliyeti / İyileştirme Notu
- `schedule_version.version_list_api`: versiyon başına 4 `COUNT` sorgusu → tek `annotate(Count(...))` sorgusu.
- `schedule_template_usage_api` & `weekly_cycle_usage_api`: versiyon başına `filled_cell_count` N+1 → tek `annotate(Count(...))` sorgusu.
- **Test edilmeyen alanlar:** Gerçek ölçek (10.000–100.000 sentetik satır) yük testi, production build çift-istek ölçümü, %67–%400 gerçek tarayıcı yakınlaştırması ve fiziksel iOS/Android cihaz testleri.

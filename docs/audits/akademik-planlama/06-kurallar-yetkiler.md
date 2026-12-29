# 06 — Kurallar, Yaşam Döngüsü, Yetki Matrisi ve Gizlilik

## 1. Yetkilendirme Mimarisi (`permissions.py`, `teacher_write_scope.py`, `shared/sube_access.py`)
- **Okuma (`SAFE_METHODS`):** `sinif.read/write/manage` veya `egitim_tanimlari.read/write/manage` veya akademik tam erişim.
- **Yazma (şube geneli):** `sinif.manage`, `egitim_tanimlari.write`, `egitim_tanimlari.manage` veya akademik tam erişim.
- **Salt öğretmen sınırı:** `sinif.write` durur; öğretmen yalnız kendi ders planını (`owns_plan`), kendi oturumunu (`owns_session`) ve kendi uygunluk kaydını (`owns_personel`) güncelleyebilir.
- **Zorunlu şube erişimi (`shared/sube_access.py`):**
  - `kurum_yoneticisi`: `UserRole.kurum` bağlı olduğu kurumun tüm şubelerine erişir.
  - Diğer roller (`egitim_yoneticisi`, `ogretmen`, vb.): aktif `Personel` kaydı veya `PersonelGorevlendirme` ile şubeye bağlı olmalıdır.

## 2. Kapatılan Yetki / Kapsam Boşlukları (MOD 2)
| Giriş Noktası | Önce | Sonra |
|---|---|---|
| `program-grid/cells/bulk-update/` | `kurum_id` eksik, `is_active` eksik, kilitli versiyon/dönem kontrolü yok, `FILLED` doğrudan atanabiliyordu | `kurum_id` + `is_active=True`, kilit reddi (`400`), `FILLED` reddi (`400`) |
| `program-grid/copy-placements/` | Yalnız `weekly_cycle_id` kapısı | `term_id` + kaynak/hedef `sinif_id` + `weekly_cycle_id` kapıları |
| `program-grid/teacher-slot-preview/` | Yalnız `weekly_cycle_id` kapısı | `term_id` + `sinif_id` + `weekly_cycle_id` + öğretmen kurum/şube/görevlendirme kontrolü |
| `program-grid/fill-summary/` | Yalnız `weekly_cycle_id` kapısı | `term_id` + `weekly_cycle_id` kapıları |
| `schedule/versions/` (`GET`/`POST`) | `term_id` kapısı yok | `term_id` + `schedule_template_id` + `weekly_cycle_id` kapıları |
| `scheduler/run-preview/`, `run-execute/` | `term_id` kapısı yok | `term_id` kapısı eklendi |
| `schedule/export/` | `all=1` içinde `kurum_id` yok; `teacher_id` kapsam kontrolü yok | `kurum_id` ve öğretmen kurum/şube/görevlendirme kontrolü eklendi |
| `class-lesson-plan/` (`GET`) | `term_id` kapısı yok | `term_id` kapısı eklendi |

## 3. Yaşam Döngüsü Özeti (Program & Hücre)
- **Zaman Şablonu / Çalışma Takvimi:** Aktif → `DELETE` pasife alır (`is_active=False`) → Pasiften `DELETE` kullanılmıyorsa kalıcı siler / `PATCH is_active=True` aktife alır.
- **Program Versiyonu:** Taslak (`is_locked=False`) ↔ Kilitli/Yayında (`is_locked=True`); kilitli veya aktif versiyon silinemez; kilitli versiyonda hücre doldurma/temizleme/toplu güncelleme/kopyalama reddedilir.
- **Grid Hücresi:** `EMPTY` ↔ `FILLED` (yalnız `/fill/`, `/clear/`, `/swap/`, `/copy-placements/` üzerinden; `bulk-update` ile `FILLED` yasak).

## 4. Gizlilik ve Veri Minimizasyonu
- Denetim sırasında canlı öğrenci, veli veya öğretmen kişisel verisi raporlara yazılmadı; testler sentetik kayıtlarla izole test veritabanında yürütüldü.

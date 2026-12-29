# 10 — Dosya Bazında Değişiklik ve Geri Dönüş Kaydı

Tüm değişiklikler küçük, geri alınabilir ve MOD 2 yetki sınırı içindedir. Yeni migration, tablo, sütun, rol, izin veya ürün özelliği eklenmedi. Commit/push/deploy yapılmadı.

## Değiştirilen Dosyalar (MOD 2 — Bu Denetim)
| Dosya | Değişiklik Özeti | Geri Dönüş |
|---|---|---|
| `backend/apps/academic/interfaces/views/program_grid.py` | `PLN-B01`, `PLN-B02`, `PLN-B04` (güvenli `int()`, kapsam/kilit/FILLED doğrulamaları) | `git diff` üzerinden ilgili blokları geri al |
| `backend/apps/academic/services/manual_placement_service.py` | `PLN-B03` (`virtual_cells` `sinif`/`sinif_id`), `PLN-B11` (`clear_cell` atomic + lock + log) | İlgili 3 bloğu geri al |
| `backend/apps/academic/interfaces/views/teacher_availability.py` | `PLN-B05` (tarih/tip/sıra doğrulaması) | İlgili 3 bloğu geri al |
| `backend/apps/academic/interfaces/views/schedule_version.py` | `PLN-B06` (`term_id` kapısı + `annotate(Count(...))`) | İlgili 4 bloğu geri al |
| `backend/apps/academic/interfaces/views/schedule_template.py` | `PLN-B07` (boşluk ad + `usage` annotate) | İlgili 2 bloğu geri al |
| `backend/apps/academic/interfaces/views/weekly_cycle.py` | `PLN-B07` (boşluk ad + `usage` annotate + `update` IntegrityError) | İlgili 3 bloğu geri al |
| `backend/apps/academic/interfaces/views/scheduler.py` | `PLN-B08` (`limit` clamp + `gate_term_drf`) | İlgili 4 bloğu geri al |
| `backend/apps/academic/interfaces/views/schedule_export.py` | `PLN-B08` (`kurum_id`, öğretmen kapsamı, `logger.exception`) | İlgili 4 bloğu geri al |
| `backend/apps/academic/interfaces/views/class_lesson_plan.py` | `PLN-B09` (güvenli `int()`, `gate_term_drf`, çok yıllı sözleşme kontrolü) | İlgili 2 bloğu geri al |
| `backend/apps/academic/tests/test_schedule_notify.py` | `PLN-B10` (`UserRole` `kurum=self.kurum`) | Tek satır |
| `backend/apps/academic/tests/test_teacher_write_scope.py` | `PLN-B10` (`manager_personel` fixture) | 4 satır |
| `backend/apps/academic/tests/test_planlama_regressions.py` | **Yeni dosya:** 6 regresyon testi (`PLN-B01..B11`) | Dosyayı sil |
| `frontend/components/akademik/program-kurulumu/ProgramKurulumuClient.tsx` | `PLN-B12` (`plansLoaded` + `totalBoundClassCount`) | İlgili 6 bloğu geri al |
| `frontend/components/akademik/program-kurulumu/ZamanYapisiBoardDrawer.tsx` | `PLN-B13` (`aria-label="Varsayılan program"`) | Tek satır |
| `frontend/components/akademik/program-kurulumu/StepSinifOgretmen.tsx` | `PLN-B14` (`keyboard` + `window` `Escape` dinleyicisi) | İlgili bloğu geri al |
| `backend/apps/academic/services/teacher_availability_service.py` | `get_active_contracts_batch` + `_serialize_active_contract` ile `list_teachers()` N+1 giderildi | İlgili 2 bloğu geri al |
| `frontend/components/akademik/program-kurulumu/izgaraHelpers.ts` | **Yeni dosya:** `StepProgramIzgara.tsx` saf yardımcıları ve tipleri | Dosyayı sil ve geri import et |
| `frontend/components/akademik/program-kurulumu/IzgaraContextMenu.tsx` | **Yeni dosya:** `StepProgramIzgara.tsx` sağ tık menü portalı | Dosyayı sil ve geri import et |
| `frontend/components/akademik/program-kurulumu/StepProgramIzgara.tsx` | Modüler çıkarma: `2.557` → `1.560` satır (`-997` satır toplam; bu turda `-694` satır) + mükerrer `schedule/versions/?weekly_cycle_id=` kaldırıldı (`PLN-B15`) | İlgili blokları geri al |
| `frontend/components/akademik/program-kurulumu/IzgaraLessonPool.tsx` | **Yeni dosya:** Step 3 sol/üst ders havuzu bileşeni (`300` satır) | Dosyayı sil ve geri al |
| `frontend/components/akademik/program-kurulumu/IzgaraScheduleTable.tsx` | **Yeni dosya:** Step 3 haftalık program ızgarası + `FragmentRow` (`491` satır) | Dosyayı sil ve geri al |
| `frontend/components/akademik/program-kurulumu/IzgaraPlanEditDrawer.tsx` | **Yeni dosya:** Step 3 hızlı ders düzenleme çekmecesi (`194` satır) | Dosyayı sil ve geri al |
| `frontend/components/akademik/program-kurulumu/program-kurulumu.css` | Sıralı `@import` barrel dosyasına dönüştürüldü (`6.983` → `7` satır; orijinal cascade sırası bayt bayt korundu) + `max-width: 640px` altında `.pk-aura-crumbs` gizlendi | Parçaları geri birleştir |
| `frontend/components/akademik/program-kurulumu/pk-*.css` | **6 yeni CSS parçası:** `pk-base.css` (`500`), `pk-drawer.css` (`985`), `pk-board-toast.css` (`2.188`), `pk-step2-pickers.css` (`1.281`), `pk-availability.css` (`417`), `pk-step3-ctx.css` (`1.612`) — toplam `6.983` satır | Parçaları silip barrel'a geri al |
| `frontend/components/akademik/ders-saatleri/DersSaatleriClient.tsx` | Arama alanı `width={240}` → `width={290}` | Tek satır |
| `frontend/components/akademik/calisma-takvimi/CalismaTakvimiClient.tsx` | Arama alanı `width={220}` → `width={290}`, alt başlık `Program Kurulumu` terminolojisi | 2 satır |
| `frontend/components/akademik/sinif-ders-planlari/SinifDersPlanlariClient.tsx` | Alt başlık `Program Kurulumu`, dönem `minWidth: 150` | 2 satır |
| `frontend/components/akademik/ui/akademik-ui.css` | `--ak-purple` / `--ak-purple-soft` kurumsal camgöbeğine güncellendi | 2 satır |
| Yerel dev DB (`lms_db`) | `WeeklyCycle #6` (`Mezun Dİl` → `Mezun Dil`) + ilgili `ScheduleVersion` adı güncellendi | Geri adlandır |
| `docs/audits/akademik-planlama/*.md` | `00`–`12` denetim rapor dosyaları | Dizini sil |

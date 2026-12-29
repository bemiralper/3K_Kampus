# 11 — Ürün ve Mimari Önerileri (Durum Güncellemesi)

| Öncelik | Alan | Öneri | Durum |
|---|---|---|---|
| **Kısa vade** | Performans (`teacher_availability_service.py`) | `list_teachers()` sözleşme batch yükleme (`get_active_contracts_batch`). | **Uygulandı ve doğrulandı** (`test_list_teachers_batches_active_contracts`). |
| **Kısa vade** | Terminoloji | Klasik rotalardaki `Ders Programı` atıflarını `Program Kurulumu` ile hizalamak. | **Uygulandı ve doğrulandı** (`CalismaTakvimiClient.tsx`, `SinifDersPlanlariClient.tsx`). |
| **Kısa vade** | Klasik rotalar | `ders-saatleri` ve `haftalik-gun-yapilari` arama kutularını genişletmek (`290px`), `sinif-ders-planlari` dönem seçicisini daraltmak (`150px`). | **Uygulandı ve doğrulandı**. |
| **Kısa vade** | Veri temizliği | `Mezun Dİl` program adını `Mezun Dil` olarak düzeltmek. | **Uygulandı ve doğrulandı** (`WeeklyCycle #6` + `ScheduleVersion` #1). |
| **Kısa vade** | Mobil başlık | `390×844` görünümde breadcrumb ve `<h1>Planlama</h1>` tekrarını sadeleştirmek. | **Uygulandı ve doğrulandı** (`mobileBreadcrumbVisible: false`, `0 px` taşma). |
| **Orta vade** | Frontend mimarisi | `StepProgramIzgara.tsx` (`izgaraHelpers.ts`, `IzgaraContextMenu.tsx`, `IzgaraLessonPool.tsx`, `IzgaraScheduleTable.tsx`, `IzgaraPlanEditDrawer.tsx` — **`2.557 → 1.560` satır**) ve `program-kurulumu.css` (`6` sıralı `pk-*.css` parçası + barrel — `6.983` satır bayt bayt korundu). | **Uygulandı ve doğrulandı** (`tsc --noEmit` `0` hata; Step 1/2/3 Light + Dark + `390×844` canlı doğrulama geçti, `0` konsol/ağ hatası, `0 px` sayfa taşması). |
| **Orta vade** | Çift istek analizi | `StepProgramIzgara` mükerrer `schedule/versions/?weekly_cycle_id=` çağrısı kaldırıldı; kalan dev StrictMode çift çağrısı production build ile ölçülmeli. | **Uygulandı** (gerçek mükerrer çağrı kaldırıldı). |
| **Uzun vade** | Placeholder ekranlar | `Otomatik Program Oluşturucu`, `Çakışma Merkezi` ve `Program Kuralları`. | **Kaldırıldı (ölü frontend kodu silindi):** 3 rota, `AkademikTabContent.tsx`, `Yakında` rozeti ve CSS kuralları temizlendi. DB migration/yedek uyumu için `ScheduleRun` modeli korundu. |

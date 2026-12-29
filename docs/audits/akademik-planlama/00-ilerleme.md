# 00 — Denetim İlerleme Kaydı

- **Hedef modül:** Akademik/Planlama (`/akademik-planlama/planlama/...`, `/muhasebe/akademik-planlama/planlama/...`, bağlı `tanimlar` rotaları)
- **Çalışma modu:** MOD 2 (Denetim → Başlangıç Raporu → Doğrulanmış Hata Düzeltme & Optimizasyon → Regresyon Testi → Yeniden Doğrulama)
- **Onaylanan geliştirmeler:** Yok
- **Rapor dizini:** `docs/audits/akademik-planlama/`
- **Git tabanı:** `HEAD 40e38cde` (başlangıçtaki 254 çalışma ağacı değişikliği korundu; commit/push/deploy yapılmadı)
- **Ortam:** Docker `lms-dev-backend-1` (Django 4.2.9), `lms-dev-frontend-1` (Next.js 14), `lms-dev-db-1` (PostgreSQL 17, izole test DB `test_lms_planlama_audit`)

## Aşama Durumu
- [x] Aşama 1: Keşif, ortam/izolasyon doğrulaması ve araç envanteri (`01-araclar.md`)
- [x] Aşama 1.2: Envanter ve uçtan uca akış matrisi (`02-envanter.md`)
- [x] Aşama 2–14: Başlangıç testleri, şema/TZ, canlı tarayıcı + 320→2560px responsive + koyu tema + a11y ve sabit puan tablosu (`03-baslangic.md`)
- [x] Aşama 15: P1/P2/P3 doğrulanmış hataların düzeltilmesi ve 6 yeni regresyon testi (`test_planlama_regressions.py`)
- [x] Aşama 16: İkinci denetim — `166/166` backend testi, `tsc --noEmit` (`0` hata), canlı tarayıcı yeniden doğrulaması
- [x] Aşama 17: Tüm teslim dosyaları (`00`–`12`) tamamlandı

## Sonuç Özeti (2. Tur — Öneriler ve Kalan Gözlemler Uygulandı)
- **Backend testleri:** `157/160` (başlangıç) → `166/166` (1. tur) → **`167/167`** (2. tur, `OK`, `11.9s` — sözleşme batch N+1 testi dahil)
- **Frontend `tsc --noEmit`:** `0` hata (`TSC_OK`)
- **Canlı tarayıcı doğrulaması:** `0` konsol hatası, `0` 4xx/5xx, `390×844` mobil başlık ve `0 px` taşma doğrulandı, `Planı Kopyala` ilk `Escape` kapatma doğrulandı (`closedOnFirstEsc: true`), `Mezun Dil` ve `IzgaraContextMenu` doğrulandı, klasik rota arama kutuları & alt metinler doğrulandı.
- **Genel puan:** `82.5 / 100` (önce) → **`90.1 / 100`** (2. tur, `+7.6`)
- **Placeholder temizliği:** `Otomatik Program Oluşturucu`, `Çakışma Merkezi` ve `Program Kuralları` placeholder rotaları, `AkademikTabContent.tsx`, `Yakında` rozeti ve ilgili CSS kuralları silindi.
- **Öğretmen ders programı düzeltmesi:** Özel dersler kısmi çakışmada sınıf slotuna sıkıştırılmak yerine gerçek başlangıç–bitiş saatini koruyor ve açık/koyu temada turuncu kesikli vurgulamayla gösteriliyor (`168/168` test OK).
- **Modüler parçalama tamamlandı:** `StepProgramIzgara.tsx` (`2.557 → 1.560` satır; yeni `IzgaraLessonPool.tsx`, `IzgaraScheduleTable.tsx`, `IzgaraPlanEditDrawer.tsx`) ve `program-kurulumu.css` (`6` sıralı `pk-*.css` parçası + `7` satırlık `@import` barrel). `tsc --noEmit` `0` hata; canlı tarayıcı Step 1/2/3 (Açık/Koyu + `390×844`) `0` konsol/ağ hatası, `0 px` taşma.

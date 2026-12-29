# 07 — Arayüz, UX, Responsive ve Erişilebilirlik Denetimi

**Korunan Tema:** `#0061A6` / `#0262a7` ve beyaz açık tema + `html[data-admin-theme="dark"]` koyu tema.  
**Önemli Kısıt:** `chrome-devtools` MCP oturumunda giriş yapılmadığı için (`/?giris=1`) korumalı `/ogrenciler` ekranlarında canlı kimlikli DevTools/Lighthouse ölçümü alınamadı; arayüz, E2E ve responsive kontroller mock API kullanan Playwright + kod inceleme ile yürütüldü.

## Kritik ve Önemli Arayüz Bulguları (Değişiklik Öncesi)

### Excel Sözleşme Uyumsuzluğu ve İşlev Hataları
- **`F-FE-01` (P1 — Kritik İşlev Kaybı):** `frontend/app/ogrenciler/misafir/page.tsx` (`L102-120`, `L830-880`, `L1460-1545`) Excel önizleme ve toplu kayıt sözleşmesi backend `RowOutcome.as_dict()` / `summarize()` ile **uyuşmuyor**:
  - Backend `sinif_seviyesi` ve `message` döndürürken arayüz `r.sinif` ve `r.detail` okuyor → her satırda Sınıf ve Açıklama `"—"` görünür ve commit isteğine `sinif: undefined` gider.
  - Backend `summarize()` içinde `toplam` alanı yokken arayüz `excelModal.ozet.toplam` okuyor → `"Toplam: "` boş kalır.
  - Ayrıca `<input type="file">` yükleme sonrasında `value` sıfırlanmıyor (aynı dosya tekrar seçilemiyor), `confirmIptal`/`confirmOturum` hataları açık modalın arkasında kalıyor.
- **`F-FE-02` (P1 — Fail-Open Yetki):** `frontend/app/ogrenciler/misafir/page.tsx` (`L263-277`) `!user` durumunda `canWrite`/`canDeactivate`/`canReactivate` değerlerini `true` döndürür (fail-open) ve `user.is_staff` üzerinden `canDeactivate` izni verir.
- **`F-FE-03` (P1 — Ücret Parse Tutarsızlığı):** `frontend/app/ogrenciler/yeni-kayit/steps/UcretStep.tsx` (`L41`) `value.replace(/[^\d]/g, "")` yaptığı için `"100.5"` → `1005`, `"0.50"` → `50` olarak yorumlanır ve ödeme alanları yanlış açılır.
- **`F-FE-04` (P2 — Liste Durumu & Yarış Koşulu):** `frontend/app/ogrenciler/page.tsx` içinde `fetchOgrenciler` ve `loadFilterOptions` için `AbortController` / sıra koruması yok; `hasActiveFilters` `statusFilter === "all"` durumunu unutur; `handleClearFilters` `lastPushedSearchRef.current` değerini sıfırlamaz; `selectedIds` filtre/arama/şube/yıl değişiminde ve silme sonrasında temizlenmez; `parseFiltersFromSearchParams` negatif `page`/`page_size` değerine izin verir.
- **`F-FE-05` (P2 — PortalHesabiTab Hata / State):** `PortalHesabiTab.tsx` `load`/`handleCreate`/`handleResetPassword`/`handleToggleAccess` içinde `try/catch` eksik (ağ hatasında sonsuz yükleme); `credentials` state'i `data.id` değiştiğinde temizlenmez ve kapatma butonu yoktur.
- **`F-FE-06` (P2 — Detay ve Alt Sekme Hataları):**
  - `OgrenciDetayClient.tsx`: `notesCount` her sekme geçişinde `/notlar/` yeniden çağırır; hata bildirimi `role="status"` (`role="alert"` olmalı).
  - `OgrenciProfilKart.tsx`: `egitim_kalemleri` `finans` yetkisi olmadan da `odeme-takip` bağlantısı verir; `ogd-avatar-btn` `aria-label` eksik.
  - `OgrenciBilgiDrawer.tsx`: Metadata effect `data.adresler` bağımlılığı yüzünden gereksiz tekrarlar yapar ve varsayılan yerine `[0]` seçer; `loadDistrictsForCityName` yarış koşuluna açık.
  - `IletisimTab.tsx`: Öğrenci WhatsApp butonunda `whatsapp_uygun !== false` kontrolü yok; `load` iptal koruması yok.
  - `VeliTab.tsx`: `editingVeliObj.kisi_id` backend `_veli_api_dict`'te olmadığı için hep `undefined`; `meslek` alanı `email` varken gizleniyor; body overflow koşulsuz sıfırlanıyor.
  - `FinansTab.tsx`: `new Date("YYYY-MM-DD")` UTC kaymasına açık; hata durumunda `role="alert"` ve yeniden dene yok; tablo `scope="col"` eksik.
  - `NotlarTab.tsx`: `load` iptal koruması yok; `dateFrom > dateTo` kontrolü yok; silme hatası tüm sekmeyi hata görünümüyle değiştiriyor.
- **`F-FE-07` (P2 — Sihirbaz Hataları):** `OgrenciKayitClient.tsx` içinde `wizard-step-item` klavyeyle erişilemeyen `<div>`; `fetchPackages` yarış koşuluna açık; adım 1'de kısmi `student.telefon` uzunluğu doğrulanmıyor; `hasWizardUserInput` `yayin_paketi_ids`/`sinif` alanlarını atlıyor. `PaketStep` kartları `disabled` özelliğini `SelectRow`'a aktarmıyor.
- **`F-FE-08` (P2 — Türkçe Büyük/Küçük Harf & Tarih):**
  - `OgrenciBelgesiModal.tsx` ve `OgrenciIzinBelgesiModal.tsx` resmi kurum adlarında `.toUpperCase()` kullanıyor (`LİSESİ` → `LISESI`!).
  - `ogrenciler/page.tsx`, `OgrenciDetay/utils/index.ts`, `IletisimTab.tsx`, `VeliTab.tsx`, `misafir/page.tsx` baş harflerde `.toUpperCase()` kullanıyor (Türkçe `i` → `I` hatası).
  - `OgrenciIzinBelgesiModal.tsx` ≥1 gün satırı zorunlu tutmuyor; `calculateAge` geçersiz takvim tarihini korumuyor.
- **`F-FE-09` (P2 — Sınıf Yoklama Çıktısı):** `OgrenciSinifRosterExportButton.tsx` `/api/siniflar/api/aktif-donem/` isteğinde bağlam başlıkları (`X-Kurum-ID`/`X-Sube-ID`) göndermiyor; `seviyeIds.length > 1` durumunda yalnızca seçili seviyeler yerine `scope: "all"` dışa aktarıyor.
- **`F-FE-10` (P2 — PDF Font Cache):** `ogrenciListPdfExport.ts` `loadFonts()` reddedilen Promise'i kalıcı önbelleğe alıyor (geçici ağ hatasından sonra sayfa yenilenene kadar PDF çalışmıyor).

### Erişilebilirlik (WCAG 2.2 AA), Modal ve Koyu Tema
- **`F-A11Y-01` (P2):** `ConfirmModal.tsx` `role="dialog"` kullanıyor (`role="alertdialog"` olmalı), odak taşıma/tuzağı/dönüşü eksik.
- **`F-A11Y-02` (P2):** `ProfilFotoUpload.tsx` kırpma ve kamera modalları `role="dialog"`, `aria-modal="true"`, Escape kapatma, odak tuzağı/dönüşü ve kapat/zoom butonlarında `aria-label` içermiyor; `handleCropWheel` React pasif `onWheel` uyarısı üretiyor; `handleCropComplete` `blob === null` durumunu sessizce yutuyor.
- **`F-A11Y-03` (P2):** `ogrenciler/page.tsx` `deleteTarget` alertdialog, `OgrenciProfilKart` lightbox, `OgrenciBilgiDrawer`, `VeliTab` drawer, `NotlarTab` drawer, `OgrenciKayitClient` başarı modalı ve `KisiBulunduModal` odak tuzağı/dönüşünden yoksun.
- **`F-A11Y-04` (P3):** `SinavTab.tsx` masaüstü tablosunda 2 boş `<th>` başlığı, `mToggle` SVG'de `aria-hidden` eksik; sekme listelerinde ok tuşu gezinmesi yok.
- **`F-DARK-01` (P2):** `OgrenciKocAtama.tsx` sabit açık tema renkleri (`#fff`, `#fef2f2`, `#92400e` vb.) koyu temada kontrastı bozuyor; `loadCoaches` hatalarını sessizce yutuyor; `SinavStep`/`UcretStep`/`OgrenciIzinBelgesiModal`/`OgrenciKocAtama` ham `<select>` kullanıyor (`AuraSelect` kuralı).
- **`F-DARK-02` (P3):** `OgrenciKimlikEkPanel.tsx` sabit Tailwind açık renk sınıfları (`bg-slate-50`, `bg-emerald-100` vb.) koyu temada kontrol edilmelidir (önceden var olan kullanıcı stilleri korunacak).

## Responsive / Tarayıcı Doğrulama Durumu
- Başlangıç Playwright çalıştırması (`task-233`: `ogrenci-detay-profil.spec.ts`, `deneme-ogrencileri.spec.ts`) **devam ediyor**; sonuçlar tamamlandığında bu dosyaya ve `08-test-performans.md`'ye işlenecektir.
- Gerçek cihaz (iPhone/iPad/Android), Safari/Firefox/Edge ve gerçek tarayıcı zoom (%67–%400) bu oturumda **test edilmedi (engellendi/mevcut değil)** — Chromium emülasyonu gerçek Safari veya gerçek cihaz yakınlaştırması olarak raporlanmayacaktır.

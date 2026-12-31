# 07 — Arayüz, Responsive, Erişilebilirlik ve Tarayıcı Denetimi

## Test Yöntemi ve Kapsam

- **Playwright Chromium** (mocked API, sentetik veri): 9 rota × 27 genişlik (`320`–`2560`, özellikle `390×844` iPhone 13) + açık/koyu tema (`data-admin-theme`) + `AvansDrawer` denetimi + ekran görüntüleri (`/scratch/audit-shots/`).
- **Playwright WebKit** (motor testi — gerçek Safari değildir): `list`, `detail`, `edit`, `puantaj` @ `390×844` ve `1440×900`.
- **Chrome DevTools MCP:** `/admin/personel/sozlesmeler` canlı erişim testi (oturumsuz `/` yönlendirmesi, 0 console error).
- **Engellenen:** Gerçek Safari, Firefox, Edge, fiziksel iPhone/iPad/Android, ekran okuyucu ve gerçek tarayıcı yakınlaştırma yüzdeleri (%67–%400).

## İkinci Denetim Ekran Bulguları (MOD 2 Düzeltme Sonrası)

| Rota | Taşma (27 kırılım) | Koyu Tema | `390×844` Görsel | DOM / A11y (Önce → Sonra) |
| --- | :---: | :---: | :---: | --- |
| `list` | 0 | **İyi** (AntD arama/butonlar ve tek kenarlık düzeltildi) | Temiz | `unlabeled=0`, `brokenLabels=0` |
| `new` | 0 | **İyi** | **İyi** | `unlabeled: 13 → 0`, `tinyTargets=0`, `unnamedBtns=0`, `previewHesapBurst: 4 → 1` |
| `detail` | 0 | **İyi** | Temiz | `unlabeled=0`, `brokenLabels=0` (1 küçük metin linki `21px`) |
| `edit` | 0 | **İyi** (`edit-1440-dark.png`) | **İyi** (`edit-390x844.png`, başlık/özet tam sığıyor) | `unlabeled: 13 → 0`, yanlış `"Değişiklikler kaydedildi."` kalktı, `previewHesapBurst: 4 → 1` |
| `puantaj` | 0 | **İyi** (`puantaj-1440-dark.png`, `Aralık 2026` net) | Temiz | `AvansDrawer`: `brokenLabels: 1 → 0`, `unlabeled: 4 → 0`, `"Avans Tutarı"`, `"Ana Banka (Banka)"` ve `"Havale / EFT"` kesilmeden sığıyor (`puantaj-avans-drawer-1440.png`) |
| `odeme-onay` | 0 | **İyi** (`odeme-onay-1440-dark.png`, tüm isim/toplam/arama net) | Temiz | `unlabeled=0`, `brokenLabels=0` (küçük AntD checkbox 16px, satır link 20px) |
| `rapor` | 0 | **İyi** (`rapor-1440-dark.png`) | Temiz | `role="tab"`, `aria-selected`, `aria-pressed` eklendi; `tinyTargets=0`, `unlabeled=0` |
| `odeme-gecmisi` | 0 | **İyi** (`odeme-gecmisi-1440-dark.png`) | Temiz | `PdfPreview` tekrar dene eklendi; **E2E 3/3 PASS** |
| `print` | 0 | Beyaz kasıtlı (`print-1440-light.png`) | Temiz | **`printDays`: `["Pazartesi","Salı","Çarşamba","Perşembe","Cuma","Cumartesi","Pazar"]`** |

## WebKit Sonuçları (İkinci Denetim)

- `list`, `detail`, `edit`, `puantaj` @ `390×844` ve `1440×900`: `scrollWidth === innerWidth` (0 taşma), `webkitErrors = []`.
- Kalan küçük P3 görsel not: `BordroIbanLine` içindeki küçük `IBAN` düğmesi koyu temada açık tonda kalıyor; `11-oneriler.md` içine eklendi.

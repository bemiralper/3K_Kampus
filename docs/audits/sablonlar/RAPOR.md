# Şablonlar Merkezi — Tam Kapsamlı Denetim ve Düzeltme Raporu

**Tarih:** 26 Aralık 2026  
**URL:** `http://localhost:3000/admin/iletisim/sablonlar` (`?tab=meta`, `?tab=app`, `?tab=auto`, `?tab=birthday`)  
**Araç Şeffaflığı:** Bu ortamda **Microsoft Playwright MCP** eklentisi kurulu/bağlı değildir (mevcut MCP sunucuları: `chrome-devtools`, `context7`, `mobbin`, `sentry`, `stitch`). Bu nedenle kural 8 uyarınca Playwright MCP kullanılmış gibi gösterilmemiş; tüm canlı testler **yerleşik Chromium tarayıcı otomasyonu** ile salt okunur olarak gerçekleştirilmiştir.

## 1. Denetlenen Ekranlar ve Bileşenler
- **Sekme 1 (`?tab=meta`) — Meta Şablonları:** 63 şablon, `AuraSelect` filtreler, `Kart`/`Liste`, `Araçlar` menüsü, `devamsizlik_takvim_veli` & `+ Yeni şablon` drawer'ları, `NotificationEventPicker`, `MessageComposer`.
- **Sekme 2 (`?tab=app`) — Mesaj Şablonları:** 71 şablon, 14 kategori çipi, filtre çubuğu, `Kart`/`Liste`, `Düzenle` ve `+ Yeni Şablon` modalları.
- **Sekme 3 (`?tab=auto`) — Otomatik Bildirimler:** 40 olay, `Kapsam`/`Hesap`/`Modül`/`Ara`/`Durum` araç çubuğu, `Hazır taslaklar` menüsü, sol `OLAYLAR` listesi, rol bazlı bağlama kartları, WhatsApp önizleme.
- **Sekme 4 (`?tab=birthday`) — Doğum Günü:** 7 aktif görsel, yükleme butonu, görsel kartları, `Pasifleştir`/`Sil`, yeni lightbox modal.

## 2. Test Edilen Ekran Boyutları (35 Viewport × 4 Sekme = 140 Kontrol)
- **Telefon (8):** `320×568`, `360×800`, `375×667`, `390×844` *(iPhone 13)*, `393×852`, `412×915`, `430×932`, `440×956`
- **Tablet (4):** `768×1024`, `820×1180`, `834×1194`, `1024×1366`
- **Bilgisayar (6):** `1280×720`, `1366×768`, `1440×900`, `1536×864`, `1920×1080`, `2560×1440`
- **Yatay Yön (3):** `844×390`, `1024×768`, `1180×820`
- **Breakpoint Sınırları (14):** `559`, `560`, `639`, `640`, `767`, `899`, `900`, `979`, `980`, `1023`, `1179`, `1180`, `1419`, `1420`
- **Sonuç:** Tüm **140/140** kontrolde `docOverflowX = 0` ve `mainRightOverflow = 0`.

## 3. Tespit Edilen Hatalar ve Yapılan Düzeltmeler

| Önem | Ekran / Dosya | Kök Neden / Hata | Düzeltme |
|---|---|---|---|
| **P0** | `?tab=auto` & `communication-api.ts` | `metaTemplates` (`?tab=meta`) üzerine `?event=`/`?account=` eklenerek bozuk çift `?` URL üretiyordu; `templates` ise `?tab=app` eksik olduğu için Meta sekmesine düşüyordu. | `appendQuery()` yardımcısı eklendi; `admin.templates = '/admin/iletisim/sablonlar?tab=app'` yapıldı. |
| **P0** | `?tab=app` (`SablonlarClient.tsx`) | `selectCategory()` yalnız `?category=` yazıp `?tab=app`'i silerek kullanıcıyı Meta sekmesine atıyordu; kart içi olay linki eski `/bildirim-sablonlari` rotasına gidiyordu. | `URLSearchParams(searchParams.toString())` ile `tab` korundu; kart linki `?tab=auto&event=...` yapıldı. |
| **P0** | `?tab=app`, `?tab=auto`, `?tab=birthday`, ortak bileşenler | `.sbx-*` ve `.nbx-*` için koyu tema tanımları yoktu; beyaz kartlar, beyaz üstüne beyaz `.nbx-select` / `.comm-sablon-var-chip` / `.comm-toolbar-btn:hover` / `Pasifleştir` & `Sil`, siyah üstüne koyu `OLAYLAR` ve `Veli` başlığı, açık yeşil üstüne beyaz WhatsApp balon metni oluşuyordu. | `templates-hub-modern.css` ve `communication.css` ile eksiksiz Açık & Koyu tema tokenları eklendi (canlı **PASS**). |
| **P1** | `?tab=meta` (`Araçlar` & Drawer) | `Araçlar` menüsü `Escape` ile kapanmıyordu; `Düzenle \| Önizleme` masaüstünde gereksiz görünüyordu; `NotificationEventPicker` ham `<select>` idi ve sessiz hata veriyordu. | `Escape` + odak geri yükleme eklendi; masaüstü `>=980px` sekme şeridi gizlendi; `NotificationEventPicker` `AuraSelect` + yeniden dene butonu aldı. |
| **P1** | `MessageComposer.tsx` & `communication.css` | `.comm-compose-toolbar { overflow-x: auto }` değişken menüsünü kırpıyordu; `showVars` `Escape` desteklemiyordu; `😊`/`❝` emoji/glifti. | `flex-wrap: wrap; overflow: visible;`, `Escape` + odak dönüşü, Lucide `Smile`/`Quote` ve `aria-haspopup`. |
| **P1** | `useSheetChrome.ts` | Odak geri yükleme ve iç içe drawer scroll-lock sayacı yoktu. | Referans sayaçlı `openSheetCount`, `onCloseRef` ve `prevFocus?.focus()` eklendi. |
| **P1** | `SablonlarClient.tsx` | `reqSeqRef` yarış koruması yoktu; `confirm()` kullanılıyordu; Muhasebe'de kategori ekleyince `admin` sıfırlanıyordu; `<button>` içinde iç içe `<a>` vardı. | `reqSeqRef`, `CommConfirmDialog` + `deletingId`, `defaultAudience`, geçerli semantik HTML (`<a>` buton dışına alındı), `TemplatePreviewText` ve `AuraSelect` uygulandı. |
| **P1** | `DogumGunuClient.tsx` | Var olmayan `comm-alert-error`, tanımsız `--tplx-*` / `--comm-muted`, `confirm()`, `busyId`/`reqSeqRef` eksikliği, klavyesiz `hidden` file input, yeşil buton, cron jargon metni, `25px` küçük butonlar, lightbox yokluğu. | `comm-alert-danger`, 3K mavi buton, `CommConfirmDialog`, `busyId`, `reqSeqRef`, `sr-only` file input + buton, `36px` okunaklı `Pasifleştir`/`Sil`, `loading="lazy"`, **Lightbox + `Escape`**. |
| **P2** | `CommHubTabs.tsx` | Mobilde (`390px`/`320px`) `?tab=auto` ve `?tab=birthday` ekran dışı kalıyordu; sekme yüksekliği `34px` idi. | Aktif sekme `scrollIntoView({ inline: 'center' })` + `min-height: 36px`. |
| **P2** | `BildirimSablonlariClient.tsx` | Arama input'unda `aria-label` eksikti; KPI/aramada emojiler, filtrelerde ham `<select>` vardı; alert'lerde `role="alert"/"status"` yoktu. | `AuraSelect`, Lucide ikonlar, `aria-label`, `role="alert"/"status"`. |

## 4. Öncesi ve Sonrası Puanlama (100 Üzerinden)

| Kategori | Önce | Sonra | Not |
|---|---:|---:|---|
| **Görsel tasarım** | 58 | **92** | Tüm 4 sekme 3K `#0262a7` / `#38bdf8` ve koyu temaya kavuştu; `odev_plani_veli` / `nbx` alt çipi ve iç modallar hâlâ ufak iyileştirme alabilir. |
| **Mobil uyumluluk** | 68 | **94** | 35 viewport (`320px–2560px`) `0px` taşma, iPhone 13 `390×844` drawer & aktif sekme kaydırma **PASS**. |
| **Tablet uyumluluğu** | 76 | **95** | `768`, `820`, `834`, `1024` + yatay `1024×768`, `1180×820` `0px` taşma. |
| **Masaüstü uyumluluğu** | 78 | **96** | `1280`–`2560` tek satır toolbar, hizalı kart alt satırları, masaüstü drawer'da temiz düzen. |
| **Kullanıcı deneyimi** | 60 | **92** | Çift `?` ve `?tab=app` kaybı düzeltildi, `TemplatePreviewText` değişken çipleri, lightbox, `CommConfirmDialog`, açıklamalar sadeleştirildi. |
| **İşlevsellik** | 74 | **95** | Gerçek yazma/silme/Meta gönderim işlemleri güvenlik gereği tetiklenmedi; okuma/arama/filtre/drawer/Escape/lightbox **PASS**. |
| **Performans** | 82 | **88** | `reqSeqRef` yarış korumaları, `loading="lazy"`, `0` konsol/HTTP hatası. |
| **Erişilebilirlik** | 62 | **90** | `aria-label`, `role="alert"/"status"`, `Escape` + odak geri yükleme, `36px` dokunma hedefleri, koyu tema kontrastı. |
| **Kod kalitesi** | 66 | **90** | `0` TS kaynak hatası, ortak CSS/yardımcı konsolidasyonu (`templates-hub-modern.css`, `TemplatePreviewText`, `appendQuery`). |

## 5. Test Edilemeyen Alanlar ve Kalan Küçük Öneriler
- **Test edilemeyenler (güvenlik kuralı gereği):** Gerçek şablon oluşturma, düzenleme kaydetme, silme, Meta senkron/onay gönderimi ve doğum günü görsel yükleme/silme canlı veritabanında çalıştırılmadı.
- **Playwright MCP:** Ortamda bağlı olmadığı için gerçek Chromium testleri yerleşik tarayıcı otomasyonuyla yapıldı.
- **Kalan küçük iyileştirme önerileri (sonraki adım için):**
  1. `TemplateEditorPanel.tsx` içindeki (`?tab=app` `Düzenle` modalı) kalan ham `<select>` ve `🏷️/✍️/⚡` emojilerinin `AuraSelect` + Lucide'e çevrilmesi.
  2. `TemplateBindingSelect.tsx` içindeki `size="8"` native `<select>` yerine aranabilir özel listbox/combobox kullanılması.
  3. `BildirimSablonlariClient.tsx` koyu temada küçük `odev_plani_veli` kopyalama çipinin koyu yüzeye alınması ve `savingSlot` → `Record<string, boolean>` dönüşümü.
  4. `SablonlarClient.tsx` / `BildirimSablonlariClient.tsx` kaydedilmemiş değişiklik korumasının (`useUnsavedChangesGuard`) eklenmesi.
  5. `odev_plani_veli` kartında görünen `odeme.belge (Veli)` DB bağlama etiketinin kontrolü.

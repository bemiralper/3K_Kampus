# Özel Dersler — v2 Tasarım Mimarisi (MOD 2)

## 1. Stitch Canvas Referans Projesi
- **Proje:** [3K Kampüs · Özel Dersler v2 (Aura Pearl Glass)](https://stitch.google.com/projects/5037625151029762648) (`5037625151029762648`)
- **Canvas Düğümleri (1440×900 masaüstü referansları):**
  1. **Öğrenci Planları** (`node_10952686352955592388` → `screens/ogrenci-planlari/OgrenciPlanlari.html`): Tek satırlı arama + `Tümü / Devam Eden / Tamamlanan` kapsam seçicili komut çubuğu; baş harfli avatar + sakin `···` taşma menüsü + kompakt ilerleme çubuğu + mor olmayan kurumsal mavi etiketli Pearl Glass öğrenci kartları (`1 / 2 / 3` sütun).
  2. **Oturum & Yoklama** (`node_15867465540979249198` → `screens/oturum-yoklama/OturumYoklama.html`): Yüzen üst onay çubuğu (`Bu aralıkta onay bekleyen N oturum · Tümünü Onayla`) + gün gruplu cam oturum listesi + satır başına tek birincil **✓ İşlendi** butonu ve ikincil durumlar için sakin **⋯** açılır menüsü (DOM şişmesini ve 4 butonlu kalabalığı kaldırır).
  3. **Hakediş & Bordro Komuta Merkezi** (`node_9146847383696400080` → `screens/hakedis-bordro/HakedisBordroKomutaMerkezi.html`): Tek tıkla filtrelenebilir 4'lü net KPI şeridi, tek satırlı dönem + arama/öğretmen/ders + `Öğretmen Özeti | Oturum Defteri` görünüm seçici, çerçeve yormayan Pearl Glass tablo ve sağdan açılan detay çekmecesi + erişilebilir `AppModal` onay diyaloğu.

## 2. Ortak UI & WCAG 2.2 AA Sözleşmesi
- **Renk ve Kontrast:** `--primary: #0061a6` / `--accent: #0284c7`, sıfır mor ton (`purple` rozet ve gradyanlar kurumsal mavi/indigo/teal/kehribar sistemine taşınır). Açık temada `--od-muted: #475569` (≥ 7:1), koyu temada `#94a3b8` (`≥ 6.5:1`); tüm rozetlerde `>= 4.5:1` metin kontrastı; koyu temada açık sarı yerine uyumlu slate/rose tehlike butonu (`planı kapat`).
- **Odak ve Klavye:** Tüm etkileşimli öğelerde `:focus-visible` halkası; AntD `Modal` / `modal.confirm` yerine portal + focus-trap + `Escape` + önceki odağa geri dönüş destekli `AppModal` & `AppConfirmModal`; `Drawer` açılışında ilk odak ve kapanışta odak iadesi garantisi.
- **Erişilebilir Alan Etiketleri:** `AppDatePicker` bileşenine `ariaLabel` prop'u; tüm filtre `<input>`, `AuraSelect` ve zaman seçicilere `<label htmlFor>` / `aria-label` eşlemesi.
- **Modern Saat Seçimi (`QuickTimePicker`):** Çıplak tarayıcı `<input type="time">` yanında hızlı ders süresi/saat presetleri ve düzenli saat girişi (telafi, ek oturum ve paket kota ekranları).

## 3. Ekran Bazlı Dönüşüm Planı
| Ekran | Önceki Sorun | v2 Aura Pearl Glass Yapısı |
|---|---|---|
| **Ortak Temel** (`ozelDersUi.tsx`, `ozel-ders.css`, `AppDatePicker.tsx`) | AntD Modal/confirm, 3.65:1 muted kontrast, mor rozetler, eksik odak iadesi, çıplak time input | `AppModal`, `ConfirmModal`, `QuickTimePicker`, WCAG AA kontrastlar, sıfır mor, evrensel `:focus-visible` |
| **Öğrenci Planları** | Çift üst arama + kontrol kutusu, otomatik `sync` fırtınası, mor etiket, koyu sarı `Kapat` | Tek satırlı komut + filtre çubuğu, anlamlı ilerleme çubuklu Pearl Glass kartlar, sakin `···` işlem menüsü |
| **Oturum & Yoklama** | `Bu Ay` modunda 2.352+ buton, 4 butonlu kalabalık satırlar, alt toplu çubuk | Üstte sabit hızlı onay çubuğu, gün gruplu cam timeline, `✓ İşlendi` + `⋯` satır menüsü |
| **Telafiler** | Üst üste 2 dev boş durum kutusu, çıplak `<input type="time">` | Tek `Bekleyenler \| Planlanan & Geçmiş` segmented seçici, birleşik arama & modern drawer |
| **Hakediş & Bordro** | KPI ve alt durum pilleri çifte filtre, `<dl>` AntD Modal, yoğun dikey tablo | Tek birleşik durum filtresi + `Öğretmen Özeti / Defter` görünüm seçici + Slide-Over Drawer + `AppModal` |
| **Paket Kotaları** | Eski form kutusu ve çıplak saat seçimi | Kompakt Pearl Glass kota editörü + önizlemeli `QuickTimePicker` |
| **Öğrenci Özel Ders 360** | 2.690 satırlık monolit, 6 butonluk header, mor KPI ikonu, yukarıda kaybolan takvim | Ayrılmış seçici/ayar görünümleri (`OgrenciSeciciPanel` / `ProgramAyarlarPanel`), kompakt aksiyon menüsü, takvim hemen görünür |

## 4. Regresyon Koruması
- `ResmiTatillerClient.tsx` tarafından kullanılan `Badge`, `EmptyState`, `SkeletonRows`, `useOzelDersToast`, `EtkilenenDerslerDrawer`, `icons` ve `ozel-ders.css` API/export sözleşmeleri korunur.
- `PuantajClient.tsx` linkleri (`/akademik-planlama/ozel-ders-yonetimi/...`) ve `/muhasebe/akademik-planlama/...` rotaları aynen korunur.

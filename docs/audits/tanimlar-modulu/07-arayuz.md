# 07 — Arayüz, UX, Responsive, Koyu Tema ve Erişilebilirlik Denetimi

## 1. Canlı Tarayıcı QA Matrisi (`Playwright Chromium`, Salt-Okunur)
Test edilen görünümler: `1440×900` Açık, `1440×900` Koyu (`data-admin-theme="dark"`), `1024×768` Açık, `768×1024` Açık, `390×844` Açık (**iPhone 13**), `320×740` Açık.

| Sayfa | HTTP `>= 400` | Konsol / Hydration Hatası | `docScrollOverflow` (Tüm 6 Görünüm) | `TanimlarTabs` (`tabsOutside`) | A11y / DOM Kanıtı |
|---|---:|---:|---:|---:|---|
| `/admin/olcme-degerlendirme/kazanimlar` | 0 | 0 | 0 | 0 | `0` ham select/date, `0` küçük buton, **`~2.966` DOM düğümü** (`Türkçe` + `Aç`); kod denetiminde klavye/form label/hover-only `.nodeActions` eksikleri |
| `/admin/olcme-degerlendirme/ayarlar` | 0 | 0 | 0 | 0 | **`54` etiketsiz `<input type="number">`** (`aria-label`/`label[for]` eksik) |
| `/admin/olcme-degerlendirme/oturum-gruplari` | 0 | 0 | 0 | 0 | Yükleme sırasında `0` sayısı görünüyor; boş `<th scope="col" />` |
| `/admin/olcme-degerlendirme/salonlar` | 0 | 0 | 0 | 0 | Temiz (`seatGridFound: true`); `NewSalonCard` dirty guard eksik |
| `/admin/olcme-degerlendirme/optik-formlar` | 0 | 0 | — | — | `/admin/olcme-degerlendirme/daire-dizisi` rotasına temiz yönlendirme |
| `/admin/olcme-degerlendirme/daire-dizisi` | 0 | 0 | 0 | 0 | **`Yardım` butonu `94×19 px` (`< 24 px`)**, **`2` etiketsiz input** (`Yeni şablon adı`, file input) |
| `/admin/olcme-degerlendirme/optik-okuma` | 0 | 0 | 0 | 0 | **`1` etiketsiz `<input type="file">`**; kodda `ERROR`/`error_message` UI eksik |

*Not:* `fonts.googleapis.com` alt ajan sandbox'ında engellendi (uygulama kaynaklı değil). Fiziksel cihazlar (iPhone, iPad, Android), Safari/Firefox/Edge ve gerçek tarayıcı `%67–%400` yakınlaştırması bu ortamda test edilemedi (`Engellendi`). Ekran görüntüleri sandbox sınırı nedeniyle ana ajan tarafından doğrudan açılmadı; bulgular alt ajan DOM/ölçüm raporuna dayanır.

## 2. Kod Denetimiyle Doğrulanan Ek UI / Koyu Tema / A11y Kusurları
- **Koyu tema:**
  - `DaireDizisiEditor.tsx:1327`: sabit açık yeşil inline stiller (`#f0fdf4`, `#bbf7d0`, `#166534`, `#15803d`).
  - `daireDizisi.module.css:279` (`html[data-admin-theme="dark"] .toolBtn` `0,2,1`) `.toolOn` (`:406` `0,1,0`) stilini eziyor → koyu temada seçili araç belirsiz.
  - `.sep` (`:425`), `.empty` (`:585`), `.formBtn span`/`.fieldBtn span` (`:334`) koyu tema override'ı eksik.
- **Kısa ekran responsive:** `daireDizisi.module.css:294,322` `.card { height: 100%; overflow: hidden }` + `.stack { flex-shrink: 0 }` — şablon seçiliyken ~768px yükseklikte alt butonlar kesilebiliyor.
- **Klavye / Modal:** `DaireDizisiEditor.tsx:548-670` global kısayolları modal açıkken çalışıyor (`[role="dialog"]` kontrolü yok, bağımlılık dizisi yok); `TanimlarModal`, `kazanimlar` modalları ve `OptikTanimlaYardim` focus trap içermiyor.
- **Erişilebilirlik:** `kazanimlar` ders kartları/konu/kazanım satırları `<div onClick>` (klavye erişimi yok), inline input'larda label yok, `.nodeActions` >900px'de hover-only; `optik-okuma` SVG `<circle>` klavyesiz ve çok küçük; `DaireDizisiEditor` resize tutamaçları `14×14 px`.
- **Türkçe & Terminoloji:** `Optik Formlar` vs `/daire-dizisi`; `OptikTanimlaYardim.tsx` eski buton adları (`Otomatik algıla`, `Sol ize hizala`, `Cmd+`); `Ör:` / `Örn:` / `Örn.` karışımı; `Alt Kazanım` vs `Maarif açıklaması`.
- **`AGENTS.md` Ortak Bileşen Uyumu:** Ham `<select>` = **0**, ham `<input type="date">` = **0**, `window.confirm`/`alert` = **0**. Eksikler: `useUnsavedChangesGuard` (`kazanimlar` yok; `salonlar` `NewSalonCard` eksik; `daire-dizisi` create/copy/changePage atlıyor), `outcome-search.ts:229-237` `.toLowerCase()`.

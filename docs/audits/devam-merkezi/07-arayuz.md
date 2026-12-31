# 07 — Arayüz, UX, Responsive, Koyu Tema ve Erişilebilirlik (`devam-merkezi`)

## 1. Başlangıç Ekran Görüntüsü Kanıtları (`scratch/screenshots-before/`)

- `admin-yoklama-dark.png`: **Kırık koyu tema** — `mainCardBg = rgb(255, 255, 255)`, başlık lacivert zemin üstünde görünmez.
- `coach-yoklama-dark.png`: **Düzgün koyu tema** — `mainCardBg = rgb(19, 28, 43)` (kök neden: 10 devam CSS dosyasının tamamında `data-admin-theme="dark"` sayısı **`0`**).
- `admin-takip-dark.png`: **Kırık koyu tema** — beyaz kartlar, görünmez `Devam Analizi` başlığı.
- `coach-takip-dark.png`: **Düzgün koyu tema**.
- `admin-otomasyon-dark.png`: **Kırık koyu tema** — sol kartlar beyaz, sağ `Gönderim özeti` koyu lacivert üstüne siyah yazı (okunmuyor).
- `admin-yoklama-390x844.png` (iPhone 13): `0` yatay taşma; ancak `Tamamlan...` kesilmesi, `Bugünkü periyot` 2 satıra kayma ve ham US `<input type="date">` (`12/30/2026` + çift takvim ikonu).
- `admin-takip-390x844.png`, `admin-otomasyon-390x844.png`: `0` yatay taşma (`Paz` tek başına alt satıra iniyor, `<input type="time">` `06:00 PM` 12 saat US biçimi).
- `admin-takip-drawer.png`: `Öğrenci 360` linki `/admin/ogrenciler/3` (**404**).

## 2. Akışkan Boyut Taraması (`320–2560px`, `<=16px` adım + kritik kırılımlar)

- Toplam `162` genişlik (`320, 336, ..., 360, 375, 390, 412, 430, 480, 540, 600, 639/640/641, 720, 767/768/769, 820, 899/900/901, 912, 960, 1023/1024/1025, 1100, 1200, 1279/1280/1281, 1366, 1440, 1536, 1600, 1728, 1920, 2048, 2560`).
- `/admin/yoklama`: `overflows: []` (`0/162`)
- `/admin/yoklama/takip`: `overflows: []` (`0/162`)
- `/admin/yoklama/otomasyon`: `overflows: []` (`0/162`)
- E2E `320×640` `ClassAttendanceEditor` mobil alt sayfa: `durum Var alt = 685.46 > 642` (200ms `translateY(105%)` geçiş animasyonu sırasında ölçüm).

## 3. WCAG 2.2 AA & Tema Kontrolleri

- `role="tablist"` içinde `role="tab"` olmayan butonlar: `AnalyticsCharts.tsx:330` (`tablistWithNonTab: 2`).
- `role="radio"` üstünde geçersiz `aria-pressed`: `DevamIzinModal.tsx:283,292` (ESLint `jsx-a11y/role-supports-aria-props`).
- `role="listbox"` içinde `role="option"` olmayan butonlar: `DevamIzinModal.tsx:186`.
- `role="grid"` içinde `role="row"` eksikliği: `StudentDayLog.tsx:166`.
- `24×24` hedef boyutu (WCAG 2.5.8) altı kontroller:
  - `admin-takip`: `Katılım: 64×17`, `Yok: 41×17`, `Geç: 40×17`, `7G Trend: 73×17`.
  - `admin-otomasyon`: `12` metin aksiyonu (`Yoklama Merkezi: 142×20`, `Önizle: 42×20`, `Şimdi gönder: 90×20`).
- Başlık hiyerarşisi: `admin-yoklama` / `coach-yoklama` `headingSkips: 1` (`h1` → `h3`). Koç portalda `h1Count: 2` (shell + sayfa).
- `TimeStepper.module.css:61`: `.input` `outline: none`, sarmalayıcı `.stepper`'da `:focus-within` halkası yok.
- `prefers-reduced-motion`: 10 CSS dosyasından 9'unda eksik.
- Odak tuzağı/dönüşü: `ClassAttendanceEditor` ve `YoklamaStudentDrawer` içinde eksik; `confirmDeleteIzin` Escape bug'ı (`YoklamaStudentDrawer.tsx:195`).
- Renk tutarlılığı: `globals.css` marka rengi `#0061a6` bu modülün 10 CSS dosyasında **`0`** kez kullanılmış (`#0262a7`, `#075b87`, `#5446dc`, `#111827`).

## 4. `AGENTS.md` Zorunlu Bileşen Uyumsuzluğu (Admin Portal)

- `window.confirm`: `otomasyon/page.tsx:248`.
- Ham `<input type="date">`: `AttendanceCenter.tsx:233`, `AttendanceAnalyticsPage.tsx:348,356`, `YoklamaStudentDrawer.tsx:413,415`, `AttendanceNotifySheet.tsx:474`, `DevamIzinModal.tsx:216,229`, `otomasyon/page.tsx:534,544,553`.
- Ham `<select>`: `otomasyon/page.tsx:460,466`.
- `useUnsavedChangesGuard`: `otomasyon/page.tsx` içinde `dirty` durumu için hiçbir çıkış uyarısı yok.

## 5. Terminoloji ve Türkçe Metinler

- `"Ayın 2’i"`, `"Ayın 3’i"`, `"Ayın 6’i"`, `"Ayın 10’i"` (`otomasyon/page.tsx:468`).
- Geçmiş/gelecek günde sabit `"Bugünkü periyot"`, `"Bugün planlı ders yok"`, `"Bugün kayıt yok"`, `"Bugün yoklama kapalı"`.
- `Yalnız geç / yok / izinli` filtresi gerçekte `NOT_AT_DESK` ve erken çıkışlı `PRESENT` satırlarını da bırakıyor (`DayStatusList.tsx:113,399`).
- `ClassAttendanceEditor.tsx:346`: mobilde de `"sağ panelden seçim yapın"` diyor.
- `analytics/utils.ts:57`: `DAY_STATE_LABEL` içinde `not_at_desk` eksik.

## 6. Tarayıcı ve Cihaz Sınırı

- Doğrulanan motor: Playwright Chromium (`Desktop Chrome`) + `chrome-devtools` MCP + `playwright` MCP.
- Test edilmemiş: gerçek iPhone/iPad/Android cihazlar, gerçek Safari/Firefox/Edge, gerçek tarayıcı `%67–%400` zoom, VoiceOver/NVDA ekran okuyucu.

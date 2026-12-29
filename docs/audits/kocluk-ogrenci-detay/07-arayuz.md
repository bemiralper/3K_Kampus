# 07 — Arayüz, UX, Responsive ve WCAG 2.2 AA Denetimi

## 1. Responsive Tarama (`320–2560 px`, 16 px Adımlar + `390×844` + Kırılım Noktaları)

Playwright betiği (`audit_student360_ui.mjs`) ile `Özet`, `Ödev & Plan`, `Sınavlar` ve `İletişim` sekmeleri **141+ genişlik adımında** (`320..2560`, `390×844`, `520`, `680`, `720`, `768`, `860`, `980`, `1024`, `1119`, `1120`, `1121`, `1280`, `1440`, `1920`, `2560`) tarandı:
- `Özet`, `Ödev & Plan`, `İletişim`: **0 yatay taşma**.
- **`Sınavlar` (`KOD-10`):** **`1008 px`** genişlikte `scrollWidth=1040 > innerWidth=1008` yatay taşma saptandı (`TABLE.right = 1042`). Kök neden: `.stack`, `.section` ve `.tableCard` üzerinde `min-width: 0` olmaması nedeniyle masaüstü tablo `.tableScroll` içinde kaydırılmak yerine kapsayıcıyı genişletiyor.

## 2. WCAG 2.2 AA ve `axe-core` Bulguları

- **Kontrast İhlalleri (`KOD-08`):**
  - `StudentProfileV3`: Açık temada `10` ihlal — `--p-faint: #94a3b8` (`2.56:1` beyazda, `2.26:1` vurgulu satırda), `--p-warn: #d97706` yumuşak arka planda (`2.85:1`), `--p-bad: #dc2626` yumuşak arka planda (`4.19:1`), `--p-muted: #64748b` açık mavi satır zeminde (`4.21:1`).
  - `ExamAnalyticsWorkspace` (`Derin Analiz` çekmecesi): `3` kontrast ihlali (`#61728a` / `#718299` koyu zemin üzerinde veya düşük kontrastlı yardımcılar).
- **Yuvalanmış Etkileşim (`KOD-07`):**
  - `StudentAcademicV3`: `Ödev & Plan` sekmesinde `DRAFT` ödev kartı `<div role="button">` içinde `<button>Ata</button>` barındırıyor (`axe nested-interactive` ciddi ihlal).
- **Pencere & Form Erişilebilirliği (`KOD-05`, `KOD-06`, `KOD-12`):**
  - `StudentExamsV3` (`Derin Sınav Analizi` çekmecesi): `Escape` tuşu çekmeceyi kapatmıyor (`deepOpenBeforeEsc=true`, `deepOpenAfterEsc=true`).
  - `GorusmeDetailDrawer`: `role="dialog"` / `aria-modal` / `Escape` eksik, `3` adet etiketsiz buton (`button-name` kritik), `2` adet etiketsiz input (`label` kritik), `window.confirm` kullanımı ve koyu tema desteğinin tamamen eksik olması.
  - `StudentProfileV3`: `moreMenu` öğelerinde `role="menuitem"` eksik; sekmelerde `aria-controls` / `aria-labelledby` bağları eksik; `ProfilFotoUpload` gizli dosya girişi `axe label` (`2` adet) veriyor.
- **Hedef Boyutu `< 24×24 px` (`KOD-09`):**
  - `.railLink` (`Geçmiş` `44×17`, `Detay →` `48×17`), `.coach-phone-link` (`h: 21px`), `GorusmeDetailDrawer` aksiyon checkbox butonu (`20×20px`).
- **Kapsam Dışı Kabuk Bulgusu:** `CoachSidebar` & `CoachTopbar` üzerindeki `Bugünkü Durum` (`h: 17`), `Koçluk` (`h: 20`) ve `.coach-nav-section-title` kontrastı tüm koç portalı kabuğuna aittir ve `11-oneriler.md`'de ayrıca raporlanacaktır.

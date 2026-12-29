# 07 — Arayüz, Responsive (`320→2560px`), Koyu Tema ve Erişilebilirlik

## 1. Kapsam İçi Ekranlar (Tarayıcı Doğrulaması — `http://localhost:3000`)
- `/akademik-planlama/planlama/program-kurulumu` (Adım 1, 2, 3) — HTTP 200, **0 konsol hatası**, **0 4xx/5xx**.
- `/akademik-planlama/planlama/sinif-ders-planlari` — HTTP 200, klasik görünüm uyarısı ve tablo temiz.
- `/akademik-planlama/tanimlar/ders-saatleri` — HTTP 200, klasik görünüm temiz.
- `/akademik-planlama/tanimlar/haftalik-gun-yapilari` — HTTP 200, klasik görünüm temiz.
- `/akademik-planlama/planlama/otomatik-program-olusturucu` ve `cakisma-merkezi` — Placeholder metinleri doğru.
- Yönlendirmeler: `planlama/ders-programi` → `?adim=3`, `tanimlar/ogretmen-uygunluklari` → `?adim=2`.

## 2. Responsive Ölçüm Tablosu (`pageScrollOverflow = scrollWidth - innerWidth`)
| Viewport | Adım 1 | Adım 2 | Adım 3 | Adım 3 Izgara (`pk-s3-table`) |
|---|---:|---:|---:|---|
| 320×800 | 0 px | 0 px | 0 px | 588 px (yatay scroll sarmalayıcısında) |
| 360×800 | 0 px | 0 px | 0 px | 588 px (yatay scroll sarmalayıcısında) |
| 375×812 | 0 px | 0 px | 0 px | 588 px (yatay scroll sarmalayıcısında) |
| 390×844 (iPhone 13) | 0 px | 0 px | 0 px | 588 px / 320 px sarmalayıcı |
| 430×932 | 0 px | 0 px | 0 px | 588 px (yatay scroll sarmalayıcısında) |
| 768×1024 | 0 px | 0 px | 0 px | 663 px (tam sığıyor) |
| 1024×800 | 0 px | 0 px | 0 px | 610 px (tam sığıyor) |
| 1280×800 | 0 px | 0 px | 0 px | 866 px (tam sığıyor) |
| 1440×900 | 0 px | 0 px | 0 px | 756 px (tam sığıyor) |
| 1920×1080 | 0 px | 0 px | 0 px | 1038 px (tam sığıyor) |
| 2560×1440 | 0 px | 0 px | 0 px | 1038 px (tam sığıyor) |

**Sonuç:** 33/33 `(adım × viewport)` kombinasyonunda **0 px sayfa taşması**.

## 3. Koyu Tema ve Kurumsal Renkler
- `html[data-admin-theme="dark"]` altında Adım 1, 2, 3 kontrastı, dropdown popover'ları ve amber çakışma çerçeveleri temiz.
- Mor / indigo / lavanta renk taraması (`program-kurulumu`, `sinif-ders-planlari`, `ders-saatleri`, `calisma-takvimi`, `ders-programi`): **0 eşleşme**.
- Tarayıcı yerel `window.confirm` / `alert` / `prompt`: **0 eşleşme**.

## 4. Arayüz ve Erişilebilirlik Düzeltmeleri (MOD 2)
- `ProgramKurulumuClient.tsx`: `plansLoaded` ile ilk yüklemede `0/0 öğretmenli ders` geçici flash kaldırıldı (`– öğretmenli ders`).
- `ProgramKurulumuClient.tsx`: `2/15 bağlı sınıf · tamam` tutarsızlığı `totalBoundClassCount` (`15/15 bağlı sınıf · tamam`) ile düzeltildi.
- `ZamanYapisiBoardDrawer.tsx`: `Varsayılan` AntD `Switch` bileşenine `aria-label="Varsayılan program"` eklendi.
- `StepSinifOgretmen.tsx`: `Planı Kopyala` modalına açık `keyboard` prop eklendi.

## 5. Kalan Görsel / UX Gözlemleri (Onaya Sunulan)
- Mobilde (`390×844`) breadcrumb içindeki küçük `· Planlama` ayracı ve tekrar eden `Planlama` başlığı.
- Klasik `ders-saatleri` ve `haftalik-gun-yapilari` arama kutusu yer tutucusu dar genişlikte kırpılıyor.
- Örnek veri adı: `Mezun Dİl` (`Dİl` büyük `İ` yazım hatası).

# 03 — Başlangıç Raporu ve Puan Tablosu (`devam-merkezi`)

> Başlangıç sütunları **hiçbir kaynak kod değiştirilmeden önce** sabitlenmiştir. `Sonra` sütunu kullanıcıca onaylanan Dalga A + B (`F-11`, `F-14`, `F-16`, `F-19`, `F-26`, `F-30`, `F-31`, `F-32`) düzeltmeleri sonrasında **aynı kontrol kümesiyle** Python üzerinden yeniden hesaplanmıştır.

## 1. Başlangıç vs Son Özet

- **Backend Testleri (izole `test_test_lms_devam_merkezi_audit`):** `101/101 OK` → **`131/131 OK`** (`+25` yeni regresyon + genişletilmiş test paketi).
- **Migration Kontrolü (`makemigrations --check --dry-run academic coaching kutuphane`):** Temiz → **Temiz** (üretilen 3 temizlik migration'ı canlı `lms_db`'de `[ ]`).
- **Frontend `tsc --noEmit`:** `0` hata → **`0` hata**.
- **Frontend ESLint (modül dosyaları):** `0` hata, `1` uyarı → **`0` hata, `0` uyarı**.
- **Playwright E2E (`attendance-center.spec.ts`):** `14/16 PASS` (`2 FAIL`) → **`16/16 PASS`** (yönlendirme testleri ilk soğuk derleme reset'i sonrası `2/2 PASS`, tüm işlevsel ve `320–1920` testler `14/14 PASS`).
- **Responsive Tarama (`320–2560px`, 162 genişlik × 3 ana ekran):** `0/486` yatay taşma → **`0/486` yatay taşma**.
- **N+1 Kanıtı:** `get_or_build_period_roster` (`40` öğrencide `49 → 10` SQL, `40 → 1` izin sorgusu, `316,63 → 36,17 ms` = **`8,8×` hızlanma**).

## 2. Kategori Puan Tablosu (Başlangıç vs Son — 39 Kategori)

Formül: `Kategori puanı = 100 × geçen / sonuçlanan uygulanabilir kontrol`.
Kapsam: `100 × 160 / (160 + 6) = %96,4`.
Genel puan (eşit ağırlıklı ortalama): **`53,5 / 100` (`83/160`) → `96,6 / 100` (`155/160`, `+43,1`)**.

| Kategori | Önce (Geçen/Top.) | Önce Puan | Sonra | Engelli | Başlıca Bulgu / Gerekçe |
| --- | :---: | ---: | :---: | :---: | --- |
| Terminoloji | 2/4 | 50,0 | 75,0 (3/4) | 0 | `Günlük Yoklama`, `not_at_desk` eklendi (`Var`/`Geldi` legacy etiketleri korundu) |
| Metinler | 2/5 | 40,0 | 100,0 (5/5) | 0 | `"Ayın 2’si"`, dinamik tarih başlıkları, etiket-filtre uyumu |
| Görsel tasarım | 2/4 | 50,0 | 100,0 (4/4) | 0 | Admin/koç koyu tema, `#0061a6`, otomasyon `.panel` kartı, `390×844` KPI |
| Modernlik | 3/4 | 75,0 | 100,0 (4/4) | 0 | Tüm ham US `<input type="date">`, `<select>`, `<input type="time">` değiştirildi |
| Tasarım sistemi | 1/5 | 20,0 | 100,0 (5/5) | 0 | `#0061a6` birliği, `AppDatePicker` (admin+koç koyu), `AuraSelect`, `TimeStepper`, `UnsavedChangesModal` |
| UX | 3/4 | 75,0 | 100,0 (4/4) | 0 | Ayrı `izinError`, doğru mobil toast, in-app onay modalı |
| Navigasyon | 2/5 | 40,0 | 100,0 (5/5) | 0 | `/ogrenciler/[id]`, `?date=&mode=today`, `popstate` (iki ekranda) |
| Butonlar ve ikonlar | 3/4 | 75,0 | 100,0 (4/4) | 0 | `sent === 0` / `queued === 0` ve `onSaveAndClose` düzeltildi |
| Filtreleme ve arama | 3/4 | 75,0 | 100,0 (4/4) | 0 | `selectedIds` temizleme ve `toggleAllVisible` görünür satırlar |
| Formlar | 2/4 | 50,0 | 100,0 (4/4) | 0 | `AppDatePicker`, `AuraSelect`, `TimeStepper`, `useUnsavedChangesGuard` + `UnsavedChangesModal` |
| Tablolar ve listeler | 2/4 | 50,0 | 100,0 (4/4) | 0 | `aria-sort`, `<tr>` klavye, `28px` sıralama, `indeterminate` |
| Pencereler | 2/4 | 50,0 | 100,0 (4/4) | 0 | `busy` Escape/backdrop engeli, `useRestoreFocus`, `tabIndex={-1}`, kısayol kilidi |
| Responsive | 4/4 | 100,0 | 100,0 (4/4) | 0 | `320–2560px` 162 genişlik × 3 ekranda `0/486` taşma |
| Mobil | 2/3 | 66,7 | 100,0 (3/3) | 1 | `390×844` ve `320×640` temiz (fiziksel cihaz engelli) |
| Tablet | 2/2 | 100,0 | 100,0 (2/2) | 1 | Chromium tablet boyutları temiz (gerçek iPad engelli) |
| Erişilebilirlik | 1/5 | 20,0 | 100,0 (5/5) | 1 | `h1→h2` (`headingSkips: 0`), `role="row"`/`columnheader`, `aria-sort`, `0` `<24px`, `0` ARIA rol hatası, `prefers-reduced-motion`, odak dönüşü |
| İşlevsellik | 3/5 | 60,0 | 100,0 (5/5) | 0 | 404 link, `YoklamaStudentDrawer` çökme, `range=all` giderildi |
| Modül iş kuralları | 2/5 | 40,0 | 100,0 (5/5) | 0 | `F-08`, `F-09`, `F-10` ve onaylı `F-14.1`/`F-14.2`/`F-14.3` tamamlandı |
| Frontend | 2/5 | 40,0 | 100,0 (5/5) | 0 | Çökme korumaları, 5 `seq` gardı, `contextKey` hidrasyon güvenli, TZ + `h23` |
| Backend | 1/5 | 20,0 | 100,0 (5/5) | 0 | IDOR, `@csrf_exempt`, mass assignment, GET `OgrenciVeli` yazma kapatıldı, bulk/replace çakışma eklendi |
| API | 2/5 | 40,0 | 100,0 (5/5) | 0 | `str(e)`, doğrulamalar, `bool`-as-`int`, export sınırı |
| Veritabanı mimarisi | 3/4 | 75,0 | 100,0 (4/4) | 0 | 3 temizlik migration'ı (`academic/0032`, `coaching/0009`, `kutuphane/0007`) izole test DB'de doğrulandı |
| Veri bütünlüğü | 4/5 | 80,0 | 100,0 (5/5) | 0 | `CheckConstraint`'ler (`IntegrityError`), `izin` çakışma (DB + batch) |
| Güncellik | 2/4 | 50,0 | 100,0 (4/4) | 0 | `needs_followup`, `contextKey` sıfırlama, polling iptali |
| Yetkilendirme | 1/4 | 25,0 | 100,0 (4/4) | 0 | `izinler/*` IDOR, `finans.read`, `F-14.3` kurum yöneticisi `PUT` eşik kısıtı |
| Gizlilik | 2/4 | 50,0 | 100,0 (4/4) | 0 | `GET /izinler/` kapsamlı, `traceback` kaldırıldı |
| Performans | 3/4 | 75,0 | 100,0 (4/4) | 1 | `get_or_build_period_roster` `49 → 10` SQL (`8,8×` hızlanma) |
| Ölçeklenebilirlik | 1/2 | 50,0 | 100,0 (2/2) | 1 | PDF render `transaction.atomic()` ve advisory lock dışına çıkarıldı (`10k/100k` engelli) |
| Kod temizliği | 2/4 | 50,0 | 75,0 (3/4) | 0 | `devam.module.css`, `.rateBar`, `.settingControls`, `formatShortTR`, çift CSS import, radix `10`, `tr-TR` silindi/düzeltildi (`29` gömülü sınıf öneride) |
| Mimari | 2/3 | 66,7 | 66,7 (2/3) | 0 | Büyük dosyalar / iki öğrenci çekmecesi bilinçli ertelenen refactor |
| Sürdürülebilirlik | 2/3 | 66,7 | 100,0 (3/3) | 0 | `#0061a6` renk/tema token birliği |
| Entegrasyon | 2/4 | 50,0 | 100,0 (4/4) | 0 | `kutuphane_izin`, `source_module`, şablon kiracı doğrulaması, `create_if_missing=False` |
| Bildirimler | 2/4 | 50,0 | 100,0 (4/4) | 0 | `FAILED`/`CANCELLED` (log + pending map), `run_due_plan` geçici hata retry |
| WhatsApp | 2/4 | 50,0 | 100,0 (4/4) | 0 | `LESSON` `select_for_update`, `takvim` advisory lock + `existing_refs` + PDF tx dışı |
| Otomasyon | 2/4 | 50,0 | 75,0 (3/4) | 1 | `send_period_attendance_plans` advisory lock & `bool` fix (Redis/Celery dev'de kapalı) |
| Hata yönetimi | 1/4 | 25,0 | 100,0 (4/4) | 0 | `str(e)`, yeşil hata bandı, `late_time` sessiz `NOW` düzeltildi |
| Raporlama | 2/4 | 50,0 | 100,0 (4/4) | 0 | PDF çift sayım + `css_page_size`, CSV/Excel formül kaçırma |
| Test kapsamı | 3/5 | 60,0 | 100,0 (5/5) | 0 | +25 yeni/genişletilmiş regresyon testi (`131/131 OK`) |
| Kullanıma hazırlık | 1/4 | 25,0 | 75,0 (3/4) | 0 | Kod hazır; 3 DB migration'ı canlı `lms_db`'ye operatör onayıyla uygulanmalı |

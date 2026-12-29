# 03 — Başlangıç Denetim Raporu ve Puan Tablosu (Önce)

**Tarih:** 28 Aralık 2026  
**Durum:** Yenileme ve MOD 2 düzeltmeleri öncesi sabitlenen taban ölçümü.

## 1. Doğrulanmış Başlangıç Bulguları

| ID | Öncelik | Tür | Konum | Kök Neden & Kanıt | Planlanan Çözüm |
|---|---|---|---|---|---|
| **OZL-B01** | **P1** | Güvenlik / Kapsam (IDOR) | `views.py:827`, `views.py:1138`, `oturum_service.py:798` | `ogretmen_gunluk_doluluk` `ensure_ogretmen` çağırmıyor ve `teacher_day_schedule` içindeki `LessonSession` sorgusu `sinif__kurum_id`/`sinif__sube_id` filtresi olmadan tüm kurumlardan eşleşen oturumları çekebiliyor. `hakedis_bulk_recalculate` geçersiz `ogretmen_id` değerini `400` yerine `None`'a düşürüp tüm öğretmenleri hesaplıyor ve `ensure_ogretmen` doğrulaması yapmıyor. | `ensure_ogretmen`, `sinif__kurum_id`/`sube_id` kapsam filtresi ve sıkı pozitif int doğrulaması (`400`) + regresyon testi. |
| **OZL-B02** | **P1** | Performans / N+1 (Sentry `BACKEND-8`) | `program_service.py:142,153`, `sync_service.py:93` | `GET /api/ozel-ders/programlar/` **294 olayda 176 tekrarlı SQL sorgusu (~671 ms)** üretiyor: `serialize_program` her program için `slots.filter(aktif=True).count()` ve `resolve_paket_dersleri` atıyor. | `list_programs` içinde toplu `slot_count` (`Count('id')`) + toplu `OzelDers`/`PremiumPaketDersKota` önyüklemesi (`<= 6` sorgu). |
| **OZL-B03** | **P1** | Performans / N+1 (Sentry `BACKEND-2M`) | `student_lesson_summary.py:173`, `ders_tatil_service.py:114` | `GET /api/ozel-ders/ogrenci/{id}/ozet-donem/` **106 tekrarlı `takvim_etkinlik` sorgusu (~641 ms)** üretiyor; döngüdeki her gün için ayrı `is_holiday()` çağrısı yapıyor. | `conflict_service.blocked_holiday_dates(kurum_id, sube_id, start, end)` aralık toplu seti (`list_holidays` temelli tek geçiş). |
| **OZL-B04** | **P2** | Performans / HTTP Yükü (Sentry `BACKEND-9`, `FRONTEND-5`) | `sync_service.py:529`, `OgrenciProgramlariClient.tsx:318` | `sync_sube_programs` döngü içinde öğrenci/katalog sorgusu + iç içe SAVEPOINT açıyor (371 span / 1.15s). Frontend ise her sekme açılışında otomatik `syncProgramlar` + 5 paralel GET atarak HTTP/1.1 kuyruk daralması (`348` olay) üretiyor. | Batch önyükleme + sadece program yoksa/talep edilince senkron; özet KPI'larda gereksiz tekrarlı `fetchProgramlar` çağrısını kaldırmak. |
| **OZL-B05** | **P2** | API Sınır & Hata Yönetimi | `views.py:283–560`, `views.py:356` | `ogrenci_ozet_donem` / PDF / özet uçlarında `start_date > end_date` veya `ogrenci_id <= 0` erken 400 kontrolü standart değil; `oturum_list_create` GET içinde yazma yan etkisi sessiz hata yutuyor (`pass`). | İstek doğrulama tutarlılığı ve loglu hata yönetimi. |
| **OZL-B06** | **P1** | Erişilebilirlik (WCAG 2.2 AA — Odak/Escape) | `BirebirOturumlarClient` (`Modal`), `OgrenciProgramlariClient` (`Drawer`), `HakedisTakibiClient` (`Modal`) | Canlı testte: `Kalanları İşlendi Onayla` AntD modalında odak tetikleyicide kalıyor ve `Escape` kapatmıyor (`bulkClosedOnEsc: false`); `Yeni Program` açılışta odak boş ve `Escape` sonrası tetikleyiciye dönmüyor (`yeniFocusAfterEsc: null`); `Hakediş Ayrıntı` modalı `Escape` sonrası odağı geri vermiyor. | AntD `<Modal>` yerine ortak **Aura `AppModal`** (odak tuzağı + `Escape` yığını + tetikleyiciye odak dönüşü); `Drawer` açılışında ilk/kapat odağı ve dönüş düzeltmesi. |
| **OZL-B07** | **P1** | Erişilebilirlik (Etiketler & `:focus-visible`) | `BirebirOturumlarClient`, `OgrenciOzelDersClient`, `OgrenciProgramlariClient`, `ozel-ders.css` | 14 form elemanı (`AppDatePicker`, `type="time"`, arama ve not alanları) programatik `<label htmlFor>`/`aria-label` olmadan render ediliyor; `.od-btn`, `.od-filter-pill`, `.op-btn`, `.op-segmented`, `.op-card-stretched-link` üzerinde görünür `:focus-visible` halkası eksik. | Her girdi için gerçek `<label htmlFor>`/`id` eşleşmesi veya `aria-label`; evrensel `:focus-visible` odak halkası. |
| **OZL-B08** | **P1** | Kontrast & Kurumsal Renk İhlali | `ozel-ders.css`, `ogrenci-programlari.css`, `ozelDersUi.tsx` | Açık temada `--od-muted` (`3.65:1`), `.od-badge.success` (`3.15:1`), `warning` (`2.74:1`), `info` (`3.27:1`), `secondary` (`3.92:1`) WCAG AA `< 4.5:1` FAIL. `.op-tag-pack` ve `.od-badge.purple` kurumsal `#0061a6`/beyaz palette mor kullanıyor; koyu temada `Kapat` butonu sarı renk ile birincil CTA'yı bastırıyor. | WCAG `>= 4.5:1` metin/rozet paleti; morların `#0061a6`/teal/slate kurumsal tonlara çevrilmesi; sakin `Kapat` ikincil butonu. |
| **OZL-B09** | **P1** | Modernlik & Bütünleşik UX (Kullanıcı Şikayeti) | Tüm `ozel-ders-yonetimi/*` ekranları ve pencereler | Yalnız üst hero yenilenmiş; içerideki filtre kutuları, klasik HTML `<table>` satırları, 3 katmanlı kalabalık barlar, `Oturum & Yoklama`'daki 2.352 butonlu satır altı kalabalığı, ham `<input type="time">`, AntD `Modal` kutuları ve 2.690/2.954 satırlık monolitler modern ve akıcı değil. | Stitch + Pearl Clay / Aura Soft Glass 2.0 tasarım sistemiyle **menü, liste/kart, zaman çizelgesi, çekmece, modal ve seçicilerin sıfırdan sade & benzersiz yeniden inşası**. |
| **OZL-B10** | **P2** | E2E Test Uyumu & Hook Sağlığı | `frontend/e2e/ozel-ders-hakedis.spec.ts`, Sentry `FRONTEND-N` | E2E spec kaldırılan `<PageHeader>` (`Hakediş Takibi` heading) seçicisine bağımlı; Sentry'de `Rendered more hooks` dev/route geçiş izi kayıtlı. | Hook sıralarının doğrulanması ve `ozel-ders-hakedis.spec.ts` + yeni UI akış testlerinin güncellenmesi. |

## 2. Başlangıç Ölçüm ve Puan Tablosu (Önce)

- **Backend Testleri:** `126 / 126 OK` (`test_lms_planlama_audit`)
- **TypeScript / Build:** `tsc --noEmit` `0 hata` (`TSC_OK`)
- **Responsive (`320`–`2560 px` & zoom):** `0 px` sayfa taşması; ancak `Oturumlar` ve `Hakediş` yoğun araç çubukları katmanlı sıkışma üretiyor.

| Kategori | Önce | Gerekçe |
|---|---:|---|
| Görsel modernlik & benzersizlik | 54 | Yalnız üst hero güncel; içerideki kart, liste, tablo, zaman seçici ve modallar eski şablonda, mor rozetler mevcut (`OZL-B08`, `OZL-B09`). |
| Tasarım sistemi & pencere bütünlüğü | 56 | Custom `Drawer` + AntD `Modal` + ham `<input type="time">` karışık; modal stilleri uyumsuz (`OZL-B06`, `OZL-B09`). |
| Kullanılabilirlik & sadelik | 58 | 3 katmanlı filtre barları, çift durum filtresi (`Hakediş`), satır başına 4 kalıcı buton (`Oturumlar` — 2.352 buton DOM), `Telafiler` boş çift kutu (`OZL-B09`). |
| Erişilebilirlik (WCAG 2.2 AA) | 60 | `14` etiketsiz input, `3` modal/çekmece Escape/odak dönüş hatası, açık tema muted/rozet kontrastı `< 4.5:1` FAIL (`OZL-B06`–`OZL-B08`). |
| Performans (Backend N+1 & HTTP) | 62 | `programlar/` 176 N+1, `ozet-donem/` 106 N+1, `sync/` 371 span + açılışta gereksiz otomatik sync (`OZL-B02`–`OZL-B04`). |
| Güvenlik & Kapsam Doğrulama | 74 | `ogretmen_gunluk_doluluk` / `LessonSession` kurum-şube filtresi ve `hakedis_bulk_recalculate` `ogretmen_id` doğrulama eksiği (`OZL-B01`, `OZL-B05`). |
| Mimari & Kod Temizliği | 68 | `OgrenciOzelDersClient.tsx` (2.690 satır), `ozel-ders.css` (2.954 satır), `BirebirOturumlarClient.tsx` (1.555 satır) monolitleri (`OZL-B09`). |
| Test Kapsamı (Backend + E2E) | 80 | 126 backend testi geçiyor ancak IDOR/N+1 regresyonları ve güncel UI E2E spec'i eksik (`OZL-B01`, `OZL-B10`). |
| **GENEL BAŞLANGIÇ PUANI** | **64 / 100** | *8 ana kategorinin ortalaması: `512 / 8 = 64.0`* |

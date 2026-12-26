# 02 — Tespit Edilen Hatalar (Düzeltme Öncesi)

Denetim üç paralel koldan yürütülmüştür: **Backend / API / Kuyruk / DB Denetçisi**, **Frontend / UX / Erişilebilirlik / CSS Denetçisi** ve **Canlı Tarayıcı QA (Salt Okunur)**. Gerçek öğrenci/veli verisi, telefon numarası veya gizli anahtar raporda yer almamaktadır.

## Özet Dağılım

| Önem | Backend | Frontend | Canlı QA |
|---|---:|---:|---:|
| **P0 — Kritik** | 3 | 2 | 3 (Koyu tema kontrast) + 1 (Muhasebe varsayılan hat) |
| **P1 — Yüksek** | 10 | 10 | 1 (Çift `<h1>`) |
| **P2 — Orta** | 13 | 6 grup | Alt çubuk örtmesi / kopya buton / etiket kayması |
| **P3 — Düşük / Ölü Kod** | 7 | 2 CSS (165 ölü sınıf) + 6 ölü export | — |

---

## Backend Bulguları

### P0 — Kritik
- **BE-P0-1 (`send_options` enjeksiyonu):** `create_draft` kullanıcıdan gelen `send_options` sözlüğünü doğrudan kopyalıyor; `_resolve_channel_config` ise `kurum_id` filtresi olmadan `opts['channel_config_id']` okuyordu (`campaign_service.py:1205`, `outbound_processor.py:244-255, 648-655`). Yetkisiz hat/tenant ve şablon doğrulaması atlatılabiliyordu.
- **BE-P0-2 (`channel_config_id IS NULL` ve `client_token` replay ifşası):** Yönetici olmayan kullanıcılar `channel_config_id IS NULL` kampanyaları listeleyebiliyor, detay/teslimat/dışa aktarma uçlarına erişebiliyordu. Ayrıca `client_token` çakışmasında farklı kullanıcıya/şubeye mevcut kampanya detayı `200 OK` ile dönüyordu (`campaigns.py:286-290, 390-397, 424-431, 472, 538, 773`).
- **BE-P0-3 (`NameError: UNCERTAIN_SEND_ERROR_PREFIX`):** `outbound_processor.py` içinde hata yakalayıcı `UNCERTAIN_SEND_ERROR_PREFIX` kullanıyor ancak import edilmemişti (`outbound_processor.py:14, 905-918`).

### P1 — Yüksek
- **BE-P1-4:** `cancel_pending_for_campaign` durum koruması olmadan `SENT` mesajları `CANCELLED` yapabiliyordu (`repository.py:1710-1727`).
- **BE-P1-5:** `process_scheduled_campaigns` `draft_only=True` olarak kaydedilmiş `DRAFT` kampanyaları da otomatik onaylayıp gönderme riski taşıyordu (`process_scheduled_campaigns.py:42-44, 62-64`). *(Not: İlk düzeltmede kullanılan `.exclude(send_options_json__draft_only=True)` PostgreSQL JSONB `NULL` davranışı nedeniyle testlerde yakalanıp düzeltildi.)*
- **BE-P1-6:** Açık `sube_id` / `sinif_id` / `custom_ids` / `query` ağacı ile şube kapsamı aşılabilme riski (`campaign_service.py:1076-1083`, `audience_query.py:446`). *(P4 / ayrı sertleştirme notu olarak izleniyor.)*
- **BE-P1-7:** `MetaTemplateService.get_approved` açık `channel_config_id` verildiğinde alakasız WABA/departmana fallback yapıyordu (`meta_template_service.py:1091-1102`).
- **BE-P1-8:** `retry_failed_for_campaign` `_rate_defer_count` sayacını sıfırlamadığı için rate-limit yeniden denemeleri ilk seferde kalıcı başarısızlığa düşüyordu (`repository.py:1750-1772`).
- **BE-P1-9:** `CampaignService.retry_failed`, `cancel_requested_at` alanını kontrol etmiyor ve uçtan olmayan kampanya durumunu koşulsuz `QUEUED` yapıyordu (`campaign_service.py:1732-1748`).
- **BE-P1-10:** `_eval_student_tree` boş grup / eşleşmeyen `OR` grubunda tüm öğrencileri döndürüyor; `_eval_staff_tree` `join == 'or'` parametresini yok sayıyordu (`audience_query.py:469-486, 512-525`).
- **BE-P1-11:** `_collapse_same_phone` 3+ öğrencili birleşmelerde `loser.student_links` bilgisini kaybediyordu (`audience_query.py:919-925`).
- **BE-P1-12:** `_filter_by_mali` tüm istisnaları sessizce yutup filtrelenmemiş öğrenci listesini döndürüyordu (`campaign_service.py:537-538`).
- **BE-P1-13:** Aynı ek dosya her alıcı için Meta'ya tekrar tekrar yükleniyordu (`campaign_service.py:1657-1665`, `outbound_processor.py:148-150`). *(P4 / mimari iyileştirme olarak raporlandı.)*

### P2 — Orta & P3 — Düşük (Öne Çıkanlar)
- **BE-P2-14:** `CampaignPreviewView` sayfalama ve `apply_list_filters` `channel_config_id` UUID ayrıştırmasında HTTP 500 riski.
- **BE-P2-17:** Tek tek iptal edilen tüm mesajlardan sonra kampanya durumu `CANCELLED` yerine `COMPLETED` olabiliyordu.
- **BE-P2-22:** `coach_id` filtresi tüm tenant'lardan aktif kayıtları `list(...)` ile belleğe alıyordu; `materialize_queue` ve `saved_audience_service` N+1 / eksik indeksler (P4'e alındı).
- **BE-P2-25:** `_campaign_deliveries` içindeki `skipped_recipients` tekilleştirme anahtarı uyuşmazlığı.
- **BE-P3-1:** `test_bulk_send_hardening.py` içindeki `_query_filter()` yanlış şema anahtarı (`'conditions'` yerine `'filters'`) kullanıyordu.
- **BE-P3-3 / P3-4:** Kullanılmayan `_resolve_kurum_id` importu ve `_collapse_same_phone` içinde gölgelenen `person` döngü değişkeni.

*(Diğer P2/P3 kalemleri: `GUNU_BIRLIK` toplayıcı tutarlılığı, GET üzerinde `release_stale_sending_for_campaign`, çift `resolve()`, `attachments[0]` sınırı, `_update_template_stats[:1]`, session-level advisory lock, `SavedAudienceDetailView` 403/404 davranışı — P4 ve sonraki iterasyonlar için kayıtlıdır.)*

---

## Frontend Bulguları

### P0 — Kritik
- **FE-P0-1 (Şablon ve yazılan mesaj kaybı):** `StepMessage.tsx` yüklenme (`loading`) bitmeden fallback `useEffect`'i çalıştırıp `templateName` ve `variableValues` değerlerini sıfırlıyordu; `onTemplateChange` state updater içinde yan etki çağırıyordu.
- **FE-P0-2 (Koyu tema okunaksızlık):** `studio.css`, `toplu-gonder.css`, `bulk-send.css` ve portalanan `.bs-rcpt`, `.bs-pop`, `.comm-dialog`, `.comm-wa-bubble` öğelerinde koyu tema desteği eksikti.

### P1 — Yüksek
- **FE-P1-1:** Son kişi türü temizlendiğinde `previewLoading` sonsuza kadar `true` kalabiliyordu.
- **FE-P1-2:** `resetAll()` sonrası `client_token` ve `error` temizlenmiyordu; `send()` içinde senkron `sendingRef` çift-tıklama koruması yoktu.
- **FE-P1-3:** `attachments`, `scheduleMode`, `scheduledAt` taslak kalıcılığında değildi (P4'e not edildi).
- **FE-P1-4:** `PersonPicker` yarış durumu (`seq` yok) ve sessiz hata yutma.
- **FE-P1-5:** `RecipientsModal` her checkbox değişiminde sayfa 1'e dönüyor, çift istek atıyor ve hataları yutuyordu.
- **FE-P1-6:** `CommConfirmDialog`, async `onConfirm` bitmeden kapanıyordu.
- **FE-P1-7:** Serbest metin filtre girişi `"seçilmedi"` metniyle dolu geliyordu.
- **FE-P1-8:** Medya şablonundan metin şablonuna geçildiğinde eski ekler sessizce gönderime ekleniyordu.
- **FE-P1-9:** Kişi türü kaldırıldığında kapsam dışı filtreler ağaçta gizli kalıyordu (P4'e not edildi).
- **FE-P1-10:** Ortak UI uyumsuzlukları — `StepMessage` ham `<select>` (`AuraSelect` olmalı) ve `PersonPicker` / `RecipientsModal` / `StepReview` ham telefon gösterimi (`formatPhone` olmalı). `StepReview` `<input type="datetime-local">` ise P4 olarak bırakıldı.

### P2 — Orta & Erişilebilirlik
- `CommDialog`, `RecipientsModal`, `AnchoredPopover` odak yönetimi, `aria-labelledby` ve `.muhasebe-main, .muhasebe-content` scroll-lock eksiklikleri.
- `StepAudience` kaydetme input'unda `aria-label` + Enter gönderim eksikliği, çip kaldırma düğmelerinde bağlamsız `"Kaldır"`, `StepMessage` medya filtresinde `aria-pressed` eksikliği, `<label>` içine sarılmış `RichVarInput`.
- `RecipientsModal` içinde `covered_students` ile hata nedenlerinin aynı kırmızı `<em>` görünümü.
- `message-helpers.ts` içinde `QUIET_HOURS_LABEL` `padStart(2, "0")`, `DOCUMENT` başlığında `video/*` reddi, `PAUSED`/`DISABLED`/`IN_APPEAL` Türkçe etiketleri.
- `StepMessage` şablon yükleme hatasının sessiz yutulması ve role göre yanlış `emptyHint` mesajı; `BulkSendStudio` polling `cancelled`/`inFlight` koruması; `useBulkSendDraft` geri yüklenen `accountId` doğrulaması ve portal moduna göre varsayılan hat seçimi.
- Türkçe metin düzeltmeleri (`"{N} kişi için zamanla"`, `"Hat yok"`, `"gönderim geçmişinden"`, `minSchedule` 5 dk uyumu).

### P3 — Doğrulanmış Ölü Kod (Raporlandı)
- `bulk-send.css`: **84 / 159** sınıf kullanılmıyor (%53).
- `toplu-gonder.css`: **81 / 96** sınıf kullanılmıyor (%84).
- `studio.css`: **70 / 70** sınıf aktif.
- Dış çağrısı olmayan export'lar: `CampaignProgress.tsx` (`CampaignStatBoard`, `MessageStatusBadge`, `formatDateTime`, `formatRelative`), `campaign-template-catalog.ts` (`variableFieldLabel`, `isAutoResolvedVariable`).

---

## Canlı Tarayıcı QA (Düzeltme Öncesi)
- **`/admin/iletisim/toplu-gonder`**: HTTP `200`, `0` 4xx/5xx, `0` konsol hatası, `320px–2560px` tüm 10 kırılımda **`0px`** yatay taşma.
- **`/muhasebe/iletisim/toplu-gonder`**: HTTP `200`, `0` 4xx/5xx, `0` konsol hatası; **çift `<h1>`** (`WhatsApp · Toplu Gönderim` + `Toplu Gönderim`) ve **Muhasebe hattının varsayılan seçilmemesi** (varsayılan `3K Kampüs Koçluk` geliyordu) tespit edildi.
- **Koyu tema (`1440×900`)**: WhatsApp önizleme balonu, `Son kontrol` satırları ve `Filtre` haplarında kritik okunaksızlık tespit edildi.

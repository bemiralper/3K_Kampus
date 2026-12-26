# 04 — Geliştirme ve Mimari Önerileri (Durum Güncellemesi)

İlk denetimde P4 olarak ayrılan kalemlerin **tamamına yakını uygulanıp doğrulandı**; aşağıda her kalemin güncel durumu yer almaktadır.

## Backend / Mimari

| # | Öneri | Durum |
|---|---|---|
| 1 | Legacy `audience_type` dallarında tek kitle motoru / ortak kural | **Kısmi (Tamamlandı — Kurallar Eşitlendi):** Tüm toplayıcılarda (`_collect_veliler`, `_collect_ogrenciler`, `_collect_coach_parents`) `GUNU_BIRLIK_CODE` dışlaması eşitlendi; tam ağaç adaptörü isteğe bağlı gelecek refactoring olarak kaldı. |
| 2 | `GET /api/communication/campaigns/saved-audiences/?include_counts=0` | **Uygulandı & Test Edildi** (`test_saved_audience_get_404_and_include_counts_zero`). |
| 3 | `SavedAudience` tekil `GET /<id>/`, `404` dönüşü ve şube kapsamı | **Uygulandı & Test Edildi**. |
| 4 | `CampaignDeliveriesExportView` streaming CSV + `write_only=True` XLSX & `archive_campaign_deliveries` chunked tarama | **Uygulandı & Test Edildi** (`StreamingHttpResponse` + `500`'lük dilimler). |
| 5 | Kampanya bazlı tek seferlik Meta medya yükleme (`provider_media_id` önbellekleme) | **Uygulandı** (`comm:media_id:...` Django cache, 24 gün TTL). |
| 6 | `materialize_queue` toplu optimizasyonları | **Kısmi:** `outbound` medya önbelleği + 5 yeni DB indeksi uygulandı; tam `bulk_create` geçişi gelecek performans adımıdır. |
| 7 | Eksik DB indeksleri (`OutboundCampaign`, `OutboundQueueItem`, `Message`) | **Uygulandı & Migrate Edildi** (`0038_campaign_queue_message_indexes.py`). |
| 8 | Açık `sube_id` ağaç doğrulaması (`BE-P1-6`) | **Uygulandı & Test Edildi** (`create_draft` + `AudienceQueryService.resolve` yetkisiz `sube_id` için `[-1]` kıskaçlaması). |
| 9 | `release_stale_sending_for_campaign` GET yolundan çıkarılması | **Uygulandı** (`process_scheduled_campaigns` cron'una taşındı + `_retry_send_options` korundu). |
| 10 | `CampaignPreviewView` tek `AudienceResolver.resolve()` çağrısı | **Uygulandı**. |

## Frontend / UI-UX

| # | Öneri | Durum |
|---|---|---|
| 1 | Ölü CSS temizliği (`bulk-send.css` & `toplu-gonder.css`) | **Uygulandı** (`bulk-send.css` `1.913 → 911` satır / `227` ölü kural; `toplu-gonder.css` `1.252 → 237` satır / `156` ölü kural; **toplam −2.017 satır, `0` kayıp aktif sınıf**). |
| 2 | Ölü export temizliği (`CampaignProgress.tsx`, `campaign-template-catalog.ts`) | **Uygulandı** (`6` dış çağrısız export kaldırıldı). |
| 3 | Otomatik değişken override alanları `<details>` | **Uygulandı & Canlıda Doğrulandı** (varsayılan kapalı). |
| 4 | `StepReview` geçen satırlarda `"Düzenle"` bağlantısı | **Uygulandı & Canlıda Doğrulandı** (`5` bağlantı). |
| 5 | Marka tutarlılığı (`.bss-message-text` 3K mavi yüzey) | **Uygulandı & Canlıda Doğrulandı** (açık & koyu tema). |
| 6 | Taslak kalıcılığı (`attachments`, `scheduleMode`, `scheduledAt`) + `pagehide`/unmount flush | **Uygulandı**. |
| 7 | `StepReview` `AppDatePicker` + saat seçici | **Uygulandı & Canlıda Doğrulandı** (`0` `datetime-local`). |
| 8 | Mobil/tablet yapışkan alt çubuk yüksekliği | **Uygulandı & Canlıda Doğrulandı** (`390×844` `.bss-bar` = `366×54`). |
| 9 | Tekrarlı `"Alıcı listesini aç"` temizliği + Suspense inline style | **Uygulandı & Canlıda Doğrulandı** (exact `1` buton; `.comm-route-fallback`). |
| 10 | Muhasebe portal geneli koyu tema anahtarı | **Ayrı Kapsam (Portal Kabuğu):** Tüm Muhasebe portalını etkileyen küresel kabuk değişikliği olduğundan Toplu Gönderim kapsamı dışında tutuldu. |
| 11 | Kapsam dışı hayalet filtre uyarısı ve `"Temizle"` | **Uygulandı** (`FilterBuilder.tsx`). |
| 12 | ARIA (`role="option"` içi checkbox kaldırma, `radiogroup` yön tuşları, `disableDismiss`) | **Uygulandı & Canlıda Doğrulandı**. |

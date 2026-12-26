# 14 — Düzeltilen Hatalar ve Değişiklik Özeti

> Tüm değişiklikler küçük, geri alınabilir ve mevcut iş kurallarını/şemayı/şablonları/canlı veriyi bozmayan minimal hata düzeltmeleridir.

| # | Öncelik | Dosya | Düzeltme | Durum |
|---|---|---|---|---|
| 1 | 🔴 P0 | `account_resolver.py:277-285` | `sibling_access_token()` çapraz WABA token fallback'i kaldırıldı; yalnızca eşleşen `waba_id` kullanılır. | ✅ |
| 2 | 🔴 P0 | `whatsapp_cloud.py:628-668` | `/{app_id}/uploads` çağrısında `access_token` query string'den `Authorization: Bearer` başlığına taşındı; ham `str(exc)` log/yanıt sızıntısı kapatıldı. | ✅ |
| 3 | 🔴 P0 | `whatsapp_cloud.py:694-730` | `download_media()` için `100 MB` akış (stream) RAM sınırı, `follow_redirects=False` ve Meta alan adı doğrulaması eklendi. | ✅ |
| 4 | 🔴 P0 | `inbound_processor.py:45-48` | `verify_signature()` boş `app_secret` durumunda `False` döner (fail-closed). | ✅ |
| 5 | 🔴 P0 | `webhook.py:94-110` | Çoklu farklı `app_secret` içeren batch webhook payload'ları reddedildi (`403`). | ✅ |
| 6 | 🔴 P0 | `inbound_processor.py:475-505` | Gelen webhook medya dosya adları `os.path.basename` + karakter temizleme + güvenli uzantı allowlist'i ile XSS'e karşı korundu. | ✅ |
| 7 | 🔴 P0 | `message_reaction_service.py:30,62-75` + `inbound_processor.py:364` | Giden reaksiyon `conversation.channel_config` hattını kullanır; gelen reaksiyon `kurum_id` ve `channel_config_id` ile filtrelenir. | ✅ |
| 8 | 🔴 P0 | `interfaces/views/meta_templates.py:16-35` | Yerel `_resolve_kurum_id` yerine `resolve_kurum_and_sube(request)` kullanılarak çapraz kurum sızıntısı kapatıldı. | ✅ |
| 9 | 🔴 P0 | `cost_estimator.py` | Sabit `$0.0009` yerine kategori bazlı Ekim 2026 Türkiye liste fiyatları (`MARKETING: $0.0109`, `UTILITY/AUTH/SERVICE: $0.0009`) eklendi (geriye uyumlu). | ✅ |
| 10 | 🔴 P0 | `ChatWorkspace.tsx:954` | `<ChatComposer key={selected.id}>` eklendi — sohbet değişiminde taslak/ek sızıntısı kapatıldı. | ✅ |
| 11 | 🔴 P0 | `ChatWorkspace.tsx:918` | `<ChatTimeline key={selected.id}>` eklendi — sohbet değişiminde `lastIdRef`/`unseen`/kaydırma durumu sıfırlanıyor. | ✅ |
| 12 | 🔴 P0 | `BulkSendStudio.tsx:209` | Koç `"Gönderim geçmişi"` bağlantısı `paths.history` olarak düzeltildi. | ✅ |
| 13 | 🔴 P0 | `useCommunicationSSE.ts:301` | `releaseShared()` içinde `shared.lastStamp = null` sıfırlaması eklendi. | ✅ |
| 14 | 🔴 P0 | `useBulkSendDraft.ts:36-46` | `sessionStorage` taslak anahtarı `kurum:sube:mode` olarak kapsamlandırıldı. | ✅ |
| 15 | 🟠 P1 | `whatsapp_cloud.py:23-28` | `GRAPH_API_BASE` `WHATSAPP_GRAPH_API_VERSION` ayarından okunur hale getirildi (sürüm geçişine hazır; mevcut varsayılan `v21.0`). | ✅ |
| 16 | 🟠 P1 | `session_window.py:40-57` | `100`, `130472`, `131026`, `131042`, `131049`, `131053`, `132000`, `132015`, `132016` kalıcı hata kümesine alındı (boşuna 5× retry önlendi). | ✅ |
| 17 | 🟠 P1 | `session_window.py:252-255` | `channel_config_id` boşken `channel_config_id__isnull=True` filtresi eklendi (hatlar arası 24s pencere sızıntısı kapatıldı). | ✅ |
| 18 | 🟠 P1 | `delivery_error.py` | `131042`, `131049`, `131056`, `130472` ve İngilizce Meta başlıkları (`healthy ecosystem engagement`, `part of an experiment`, `business eligibility payment issue`, `marketing opt-out`) Türkçeleştirildi. | ✅ |
| 19 | 🟠 P1 | `recipients.py:100-175` | Koçlar için `RecipientSearchView` `scoped_student_ids(request.user)` ile sınırlandırıldı. | ✅ |
| 20 | 🟠 P1 | `conversation_template_send.py:238-266` | `POST` ucunda `usage_scope=PERSONAL`, `APPROVED` (dev/demo hariç) ve Muhasebe/Koçluk departman uyumu zorunlu kılındı. | ✅ |
| 21 | 🟠 P1 | `payment_reminders.py:14-24` | `PaymentReminderPermission` yalnızca `communication.manage` ve `finans.manage` ile sınırlandı. | ✅ |
| 22 | 🟠 P1 | `chat_actions.py:231,415-432` | `MessageRetryView` `user=request.user` geçiriyor; `StarredMessagesView` `filter_conversations_for_user` + `sube_id` ile filtreleniyor. | ✅ |
| 23 | 🟠 P1 | `integration_hooks.py:29,80-84` | `already_sent()` `FAILED` ve `CANCELLED` kayıtlarını hariç tutuyor (başarısız gönderim sonrası yeniden deneme kilidi kaldırıldı). | ✅ |
| 24 | 🟠 P1 | `gun_sonu_whatsapp_service.py:389` | `%100` başarısız gönderimde `mark_sent()` çağrılması engellendi. | ✅ |
| 25 | 🟠 P1 | `phone_change_sync.py:49-51` | Numara değişiminde `last_customer_message_at=None` sıfırlanıyor (devredilen numarada sahte 24s penceresi engellendi). | ✅ |
| 26 | 🟠 P1 | `repository.py:1241-1250` | `FAILED → SENT/DELIVERED/READ` geçişinde `failed_reason` temizleniyor. | ✅ |
| 27 | 🟠 P1 | `chat_context.py:114` | `GET` context ucunda `allow_live_lookup=False` yapıldı (gereksiz DB yazımı kaldırıldı). | ✅ |
| 28 | 🟠 P1 | `campaigns.py:383-395` | `GET` kampanya detayında arka plan kuyruk thread'i başlatma kaldırıldı. | ✅ |
| 29 | 🟠 P1 | `celery_dispatch.py:92-97` | `.delay()` yerine `apply_async(..., retry=False)` kullanıldı. | ✅ |
| 30 | 🟠 P1 | `outbound_processor.py:854-868` | Dış `except` bloğunda `provider_call_started_at` doluysa `permanent=True` belirsiz hata korunuyor (çift gönderim riski kapatıldı). | ✅ |
| 31 | 🟠 P1 | `useBulkSendDraft.ts:170` | Şablon değişiminde `variableValues` sıfırlanıyor. | ✅ |
| 32 | 🟠 P1 | `IletisimPanelClient.tsx:20,66-92` | `"düünden"` → `"dünden"` yazım hatası, `reqSeqRef` yarış koşulu koruması ve gizli sekmede polling durdurma eklendi. | ✅ |
| 33 | 🟠 P1 | `ChatComposer.tsx:473` | Enter gönderiminde `!e.nativeEvent.isComposing` eklendi. | ✅ |
| 34 | 🟡 P2 | `chat-utils.ts:51` | `initials()` içinde Türkçe `.toLocaleUpperCase("tr-TR")` kullanıldı. | ✅ |
| 35 | 🟡 P2 | `notification_events.py:338` | Bozuk markdown `*“Gelmedi” *` → `*“Gelmedi”*` düzeltildi. | ✅ |
| 36 | 🟡 P2 | `debug_trace.py` | Sabit yerel geliştirici yolu (`/Users/taner/...`) kaldırılıp güvenli no-op + `mask_phone` bırakıldı. | ✅ |
| 37 | 🟡 P2 | `bulk-send.css:95-100` | `.bs-btn-primary` için `var(--bs-blue, #0262a7)` fallback eklendi (`"+ Yeni gönderim"` kontrast hatası düzeltildi). | ✅ |
| 38 | 🧪 Test | `test_communication.py:583`, `test_delivery_sla_hardening.py:169` | Testler yeni fail-closed `verify_signature` ve `apply_async(retry=False)` davranışına güncellendi. | ✅ |
| 39 | 🔴 P0 | `attachments.py`, `api_urls.py`, `serializers/config.py`, `media_storage.py`, `docker/nginx/default.conf` | `MessageAttachmentDownloadView` kimlik doğrulamalı indirme ucu eklendi (`attachment`, `nosniff`, `private`), S3 `ACL='private'` yapıldı, nginx `/media/communication/` `internal;` korumasına alındı. | ✅ |
| 40 | 🔴 P0 | `inbound_processor.py` | Gelen `STOP`/`IPTAL`/`İPTAL`/`DURDUR`/`CIKIS`/`ÇIKIŞ`/`UNSUBSCRIBE` anahtar kelimeleri için `_handle_opt_out_keyword()` (`OgrenciVeli.sms_bildirimleri` + `OPT_OUT_REQUESTED` olayı) eklendi. | ✅ |
| 41 | 🔴 P0 | `outbound_processor.py`, `campaign_service.py` | Gönderim anında `veli_allows_outbound(veli, 'duyuru')` ve `Ogrenci.aktif_mi=False` yeniden kontrolü, veli/öğrenci ortak telefon ayrımı, `channel_config_id` bazlı şablon `blocked` kontrolü, rate-limit `defer_item` üst sınırı (10, exponential backoff). | ✅ |
| 42 | 🔴 P0 | `campaigns.py`, `queue.py`, `queue_monitor_service.py` | `CampaignListCreateView`, `CampaignDetailView`, `CampaignDeliveriesView` ve `QueueMonitorService` `AccountResolver.accessible_account_ids` + `created_by`/`sender_user` kapsamına alındı (`channel_config_id__isnull=True` geriye uyumlu). | ✅ |
| 43 | 🔴 P0 | `conversation_open.py` | `user_can_access_conversation` kontrolü DB mutasyonlarından önceye taşındı. | ✅ |
| 44 | 🟠 P1 | `config/settings/base.py`, `whatsapp_cloud.py` | `WHATSAPP_GRAPH_API_VERSION` varsayılanı **`v22.0`** yapıldı (`v21.0` 21.01.2027 bitişi öncesi), `CELERY_TASK_ACKS_LATE`, `SOFT/TIME_LIMIT` ve Redis socket timeout eklendi. | ✅ |
| 45 | 🟠 P1 | `template_component_builder.py`, `test_whatsapp_template_send.py` | Meta'nın reddettiği `\r/\n/\t`, 4+ ardışık boşluk ve boş/`None` parametreler sanitize edildi (`'-'`); test Meta kuralına güncellendi. | ✅ |
| 46 | 🟠 P1 | `attachment_service.py`, `birthday_media_service.py`, `meta_template_mgmt.py` | Meta medya limitleri (`5 MB` görsel, `16 MB` mp4, `100 MB` pdf), `.webp` kaldırma, `os.path.basename` ve geçersiz `account_id` için `404`. | ✅ |
| 47 | 🟠 P1 | `pdf_render_service.py`, `html_to_pdf.py`, `contact_resolver.py`, `token_crypto.py`, `bulk_dispatch.py` | ReportLab Türkçe `DejaVuSans` fontu, Chromium `BoundedSemaphore(2)` + `load`, `00905...` normalizasyon, bozuk Fernet token için `''`, `_next_phone` pruning. | ✅ |
| 48 | 🟠 P1 | `serializers/config.py`, `conversation_merge.py`, `repository.py`, `campaigns.py`, `communication-api.ts` | `ConversationDetailSerializer.get_messages` `deleted_at__isnull=True` filtresi; `conversation_thread_key` içine `channel_config_id`; gerçek `scheduled=1` kampanya filtresi. | ✅ |
| 49 | 🟠 P1 | `ChatComposer.tsx`, `ChatTemplateSheet.tsx`, `ChatWorkspace.tsx`, `useChatThread.ts`, `useChatConversations.ts`, `useCommunicationSSE.ts`, `communication-api.ts` | `sendingRef` çift gönderim kilidi + başarısızlıkta taslak/ek koruma; `targetConvId`/`sentConvId` yarış korumaları; `3k-context-changed` SSE yeniden bağlanma; 60s upload timeout + `401` olay yayını; konuşma listesi `id` tekilleştirme; toast timer temizliği. | ✅ |
| 50 | 🟠 P1 | `StepAudience.tsx`, `BulkSendStudio.tsx`, `CampaignExplorer.tsx`, `useBulkSendDraft.ts`, `CampaignProgress.tsx` | `window.confirm` → `CommConfirmDialog`, `onSaveAudience`/`onDeleteSaved` hata toastı, `CampaignExplorer` `AppDatePicker` + `dError` + `detailSeq` + gizli sekme polling durdurma + `"Zamanlanmış"` gerçek filtre, tek `<main>` landmark, `QUEUED` segmenti. | ✅ |
| 51 | 🟡 P2 | `communication.css`, `bulk-send.css`, `chat.css`, `iletisim-panel.css`, `kuyruk.css`, `IletisimPanelClient.tsx`, `panel-charts.tsx`, `KuyrukClient.tsx`, `CommunicationPageShell.tsx` | Tüm 5 Admin sayfası için kapsamlı Koyu Tema düzeltmeleri (`.comm-page-title-block h1`, `.bs-kpi`, `.bss-tile`, `.bs-family`, `.ipanel-*`, `.qpage-*`, `.chat-workspace` baloncuklar/banner/hover `⋮`, `.bss-alert.tone-*`), `1024px` kuyruk tablo kaydırması, mobil `chat-chips` genişlik sınırı, mor→teal/mavi, emoji→Lucide ve ham dakika (`13 g 9 sa`) biçimlendirmesi. | ✅ |
| 52 | 🧪 Test | `backend/apps/communication/tests/test_audit_fixes.py` | 15 yeni regresyon testi eklendi; tam paket **`1.045/1.045 OK`**. | ✅ |

## Bilerek Dokunulmayanlar (Çalışma Kuralları Gereği & Güncel Meta Durumu)
- **Canlı şablon kategorileri (`WA-13` netleştirme):** Canlı veritabanında 27 şablon değil toplam `120` kayıt (`117 APPROVED`, `3 DRAFT`) vardır. `CAMPAIGN` kapsamındaki `10` satırın `6`'sı zaten `MARKETING` (`veli_toplu_duyuru`, `toplu_duyuru`, `toplu_duyuru_gorsel`), yalnızca `4`'ü `UTILITY`'dir (`toplu_duyuru_pdf`, `bilgilendirme_metin_personel`, `bilgilendirme_metin_ogrenci`). "27 şablon" ifadesi yalnızca `campaign_duyuru_template_seed.py:154` taslak üretecinin varsayılan olarak `UTILITY` yazmasından kaynaklanmıştır; yeni taslak oluşturulurken kategori içeriğe göre seçilmelidir.
- **Webhook aboneliği:** Webhook'lar canlıda aktif çalışmaktadır (`1.508` alınan mesaj, `45.092` teslimat durumu). Yalnızca `developers.facebook.com` panelindeki ek webhook alanlarının (`message_template_status_update`, `account_update`, `message_template_quality_update`) ekran görüntüsü paylaşılmadığı için kod dışından görsel teyit önerilmiştir.
- **Adres alanı:** Her iki WhatsApp telefon numarası profilinde (`+90 540 233 12 34` ve `+90 547 233 12 34`) adres zaten doludur (`Lalapaşa Mah. İslam Hoca Sok. Ömer Erturan İş Merkezi NO:5/3`, `info@3kkampus.com`). Boş görünen alan yalnızca üst düzey **Business Portfolio → İşletme Bilgileri** kaydındaki ayrı adres satırıdır.
- **Meta gizlilik anahtarı (`Gizlilik ve veri paylaşımı`):** `"Bu hesaptaki konuşmalardan sipariş ve potansiyel müşteri olaylarını otomatik algıla"` LMS tarafında değil Meta panelinde varsayılan olarak açık duran bir ayardır; öğrenci/veli konuşmaları için gerekli olmadığından KVKK veri minimizasyonu adına kapatılması isteğe bağlı bir öneridir.
- **Yeni veritabanı şeması / migration / indeksler:** Onaysız şema değişikliği yasak olduğundan `15-GELISTIRME-ONERILERI.md`'de listelendi.
- **Gerçek mesaj gönderimi / canlı kuyruk tetikleme / Meta ayarları:** Kesinlikle dokunulmadı.

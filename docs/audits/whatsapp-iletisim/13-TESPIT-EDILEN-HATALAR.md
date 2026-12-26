# 13 — Tespit Edilen Hatalar (Öncelikli Master Liste)

## 🔴 P0 — Kritik
- **WA-01 (P0):** `whatsapp_cloud.py:139-142,411-422` + `account_resolver.py:263-286` — `sibling_access_token()` farklı WABA token fallback.
- **WA-02 (P0):** `whatsapp_cloud.py:567-580,628-636,667-668` — URL query string içinde `access_token` + log/yanıt sızıntısı.
- **WA-03 (P0):** `inbound_processor.py:45-48` + `webhook.py:59-60` — `verify_signature()` fail-open (`not app_secret → True`) ve çoklu hat batch imza karışması.
- **WA-04 (P0):** `message_reaction_service.py:30,62-72` — Giden reaksiyon varsayılan hattan gidiyor; gelen reaksiyon kiracı/hat kontrolsüz.
- **WA-05 (P0):** `docker/nginx/default.conf:49-53` + `media_storage.py:94-100` — Kimlik doğrulamasız `/media/` + S3 `public-read` fallback.
- **WA-06 (P0):** `inbound_processor.py:456-481` + `whatsapp_cloud.py:694-710` — Gelen webhook medyasında XSS (ham `filename`), sınırsız RAM okuma ve `follow_redirects=True` Bearer sızıntısı.
- **WA-07 (P0):** `interfaces/views/meta_templates.py:16-67` — `WhatsAppMetaTemplatesView` çapraz kurum (`kurum_id`) sızıntısı.
- **WA-08 (P0):** `interfaces/views/campaigns.py:210-390` + `queue.py:27-55` — Kampanya/kuyruk listelerinde Muhasebe/Koçluk departman izolasyonu yok.
- **WA-09 (P0):** `interfaces/views/conversation_open.py:40-59,191-291` — Yetki kontrolünden (`:299`) önce DB mutasyonu / silinmiş sohbet diriltme.
- **WA-10 (P0):** `inbound_processor.py:300-430` — Gelen `STOP`/`IPTAL`/`DURDUR` opt-out işleme yok (Meta politika uyumsuzluğu).
- **WA-11 (P0):** `outbound_processor.py:555-827` — Kuyruk gönderim anında `veli_allows_outbound()` ve `aktif_mi` yeniden kontrol edilmiyor.
- **WA-12 (P0):** `cost_estimator.py:11-26` — Sabit `$0.0009` (Marketing `$0.0109`'a göre 12,1× eksik tahmin).
- **WA-13 (P0):** `campaign_duyuru_template_seed.py:218` — 27 açık uçlu `{{mesaj}}` kampanya şablonu `UTILITY` (yüksek Meta yeniden sınıflandırma/ret riski — *şablonlar kural gereği değiştirilmedi*).
- **WA-14 (P0):** `campaign_service.py:1471-1492` + `outbound_processor.py:673-702` — `meta_tpl is None` sessiz düşüşü + sanitize edilmemiş `template_component_builder`.
- **WA-15 (P0):** `ChatWorkspace.tsx:954-967` — `<ChatComposer>` `key={selectedId}` eksik (taslak/dosya yanlış veliye sızabilir).
- **WA-16 (P0):** `useCommunicationSSE.ts:31-51,288-303` — Singleton SSE kurum/şube/kullanıcı değişiminde yenilenmiyor, `lastStamp` sıfırlanmıyor.
- **WA-17 (P0):** `useBulkSendDraft.ts:35` — `sessionStorage` taslak anahtarı kullanıcı/kurum/şube kapsamlı değil.
- **WA-18 (P0):** `BulkSendStudio.tsx:210` — Koç geçmiş bağlantısı bozuk (`"/coach/toplu-gonder"` → kendisine gidiyor).

## 🟠 P1 — Yüksek
- **WA-19 (P1):** `whatsapp_cloud.py:23` — Graph API `v21.0` sabit (`21.01.2027` sona erme!).
- **WA-20 (P1):** `session_window.py:42-48,86-119` + `outbound_processor.py:801-817` + `repository.py:1430-1448` — `131049`, `132000`, `132015`, `132016`, `131053`, `131026`, `130472`, `131042`, `100`, 4xx gereksiz retry; `defer_item` sonsuz 60s döngüsü.
- **WA-21 (P1):** `whatsapp_cloud.py:194-205,509-532` — `133010` son 10 hane ile `phone_number_id` auto-mutate.
- **WA-22 (P1):** Çoklu hat izolasyonu (`conversation_merge.py:13-20`, `repository.py:720-725`, `inbound_processor.py:338-340`, `account_resolver.py:157-186,557-576`).
- **WA-23 (P1):** 24s pencere hataları (`session_window.py:242-243`, `outbound_processor.py:397`, `inbound_processor.py:561`).
- **WA-24 (P1):** Celery/Redis down davranışı (`base.py:91-98`, `celery_dispatch.py:93-111`, `campaigns.py:393` GET'te thread!).
- **WA-25 (P1):** Belirsiz sağlayıcı çağrısı sırası (`outbound_processor.py:607,854-860`).
- **WA-26 (P1):** `repository.py:1244-1255` — `FAILED → SENT/DELIVERED/READ` geçişinde `failed_reason` temizlenmiyor.
- **WA-27 (P1):** `integration_hooks.py:72-91` — `already_sent()` `FAILED`/`CANCELLED` durumlarını hariç tutmuyor.
- **WA-28 (P1):** `interfaces/views/conversation_template_send.py:217-222` — `APPROVED`/`PERSONAL`/departman kontrolü eksik.
- **WA-29 (P1):** `interfaces/views/recipients.py:85-235` — Koçlara şube geneli öğrenci/veli/TC/telefon sızıntısı.
- **WA-30 (P1):** `phone_change_sync.py:42-69` — Numara değişiminde `last_customer_message_at` sıfırlanmıyor.
- **WA-31 (P1):** `contact_resolver.py:374-396` — `whatsapp_uygun=False` öğrenci veliyi de engelliyor.
- **WA-32 (P1):** `GET` uçlarında DB yazma (`campaigns.py:272-274,368-378`, `chat_context.py:114`).
- **WA-33 (P1):** `notification_events.py:451,476,501,877` — Ödeme PDF'leri ve `devamsizlik.takvim` yanlışlıkla `duyuru` opt-in'ine bağlı.
- **WA-34 (P1):** `gun_sonu_whatsapp_service.py:390` — %100 başarısız gönderimde `mark_sent()`.
- **WA-35 (P1):** `integration_hooks.py` `send_*` — `aktif_mi` kontrolü yok.
- **WA-36 (P1):** `meta_template_mgmt.py:448-504` — Örnek medya yüklemede boyut/MIME/uzantı kontrolü yok.
- **WA-37 (P1):** `serializers/config.py:386-388` — `ConversationDetailSerializer` silinmiş (`deleted_at`) mesajları sızdırıyor.
- **WA-38 (P1):** `chat_actions.py:410-436` (`StarredMessagesView`) & `:216-243` (`MessageRetryView`) yetki eksikliği.
- **WA-39 (P1):** `payment_reminders.py:14-26` — `communication.write` sahibi finans dışı roller ödeme hatırlatması atabiliyor.
- **WA-40 (P1):** Frontend sohbet/toplu/panel/kuyruk: taslağın hata öncesi silinmesi, çift gönderim ref kilidi eksikliği, async wrong-chat mutasyonu, `ChatTimeline` `lastIdRef`/`unseen` reset eksikliği, `useBulkSendDraft` `variableValues` temizleme eksikliği, `IletisimPanelClient` `"düünden"` yazım hatası, `CampaignProgress` kümülatif/ayrık çelişkisi, `sendConversationMessage` timeout/401 eksikliği, `ChatWorkspace` mobil Escape hatası, `isComposing` eksikliği, koyu tema eksikliği.

## 🟡 P2 & 🔵 P3
- `pdf_render_service.py` Türkçe font (`TTFont`) eksik; `html_to_pdf.py` `networkidle` + semaphore yok; `integration_hooks` çift PDF yazımı; `attachment_service` 5/16/100 MB yerine tek 16 MB; `birthday_media_service` `.webp`; `contact_resolver.py` `00905...` reddi; `debug_trace.py` sabit geliştirici yolu; `token_crypto.py` decrypt fallback; `inbound_processor.py:137` 403 loglama; `ai/suggest-reply/` stub; `chat-utils.ts` `.toUpperCase("tr-TR")` & `CANCELLED` etiketi; `window.confirm` (18), ham `<select>` (30+), mor renkler ve emojiler; DB indeks eksikleri; `notification_events.py:339` bozuk markdown `*“Gelmedi” *`.

# 03 — Mimari ve Veri Akışı

## 1. Giden Mesaj Akışı (Gerçek Mimari)
```mermaid
flowchart LR
  U["Kullanıcı / Modül Hook"] --> V["API View / integration_hooks"]
  V --> AR["account_resolver / coach_scope"]
  AR --> DB["Message + OutboundQueueItem (DB)"]
  DB --> CD["celery_dispatch (on_commit / daemon thread / cron)"]
  CD --> OP["outbound_processor.process_queue_item"]
  OP --> SW["24s Pencere + Hat + Şablon Kontrolü"]
  SW --> WA["whatsapp_cloud.py (Graph API v21.0!)"]
  WA --> WH["webhook.py → RawWebhookEvent"]
  WH --> IP["inbound_processor → MessageStatusEvent"]
  IP --> SSE["events.py SSE (DB polling)"]
```
**Tespit Edilen Kırılma Noktaları:**
1. `whatsapp_cloud.py:139-142,411-422`: Token eksik/hatalıysa `sibling_access_token` başka WABA'daki token'ı dener (**P0**).
2. `outbound_processor.py:673-702`: Yerel `meta_tpl` yoksa sessizce sanitize edilmemiş `template_component_builder`'a düşer (**P0**).
3. `outbound_processor.py:555-827`: Kuyruk gönderim anında veli opt-out (`veli_allows_outbound`) ve `ogrenci/personel.aktif_mi` yeniden kontrol edilmiyor (**P0**).
4. `celery_dispatch.py:93-111`: Redis erişilemezse `.delay()` `retry=False` olmadan bekleyip HTTP isteği içinde senkron `process_pending_batch()` çalıştırabilir (**P1**).
5. `campaigns.py:393`: `GET` isteği arka plan kuyruk thread'i (`drain=True, background=True`) başlatır (**P1**).

## 2. Gelen Mesaj Akışı
```mermaid
flowchart LR
  M["Meta Webhook POST"] --> WH["webhook.py (HMAC-SHA256 raw bytes)"]
  WH --> R["RawWebhookEvent (unmasked payload!)"]
  R --> IP["inbound_processor.process_payload"]
  IP --> CR["ContactResolver (E.164 + son 10 hane)"]
  CR --> C["Conversation + Message + MessageAttachment"]
  C --> SSE["useCommunicationSSE → Sohbetler UI"]
```
**Tespit Edilen Kırılma Noktaları:**
1. `webhook.py:59-60`: Çoklu `phone_number_id` içeren batch payload'da **tek** hattın App Secret imzası tüm batch'i geçerli sayar (**P0**).
2. `inbound_processor.py:456-481`: Gelen medya `filename` filtresiz kaydedilir → Stored XSS riski (**P0**).
3. `inbound_processor.py:338-340`: Gelen mesaj var olan `conversation.channel_config` değerini sessizce başka hatta ezebilir (**P1**).
4. `inbound_processor.py:300-430`: Gelen `STOP` / `IPTAL` / `DURDUR` mesajları opt-out olarak işlenmez (**P0**).
5. `inbound_processor.py:224-226`: API yanıtından önce gelen status webhook sessizce düşürülüp yalnızca 20 dk'lık `replay_recent_status_webhooks` taramasına bırakılır (**P1**).
6. `useCommunicationSSE.ts`: Kurum/şube/kullanıcı değişiminde singleton `EventSource` yeniden bağlanmaz ve `lastStamp` sıfırlanmaz (**P0**).

## 3. Otomatik Mesaj Akışı
- Kaynak modüller (`ogrenci`, `odeme_takip`, `finans`, `coaching`, `assignment_manual`, `academic`, `kutuphane`, `ozel_ders`, `olcme_degerlendirme`, `takvim`) → `notification_dispatcher` / `integration_hooks` → `NotificationTemplateBinding` → `Message` + `OutboundQueueItem`.
- `already_sent()` `FAILED`/`CANCELLED` durumlarını hariç tutmadığı için başarısız gönderim sonrası yeniden denemeyi kalıcı bloke eder (**P1**).
- `odeme.plan`, `odeme.makbuz`, `odeme.sozlesme` yanlışlıkla `opt_in_category='genel'` → `'duyuru'` eşlemesi kullandığı için duyuru iznini kapatan veliye sözleşme/makbuz PDF'i gitmez (**P1**).
- `gun_sonu_whatsapp_service.py:390` %100 başarısız gönderimde dahi `mark_sent()` çağırır (**P1**).

## 4. Çapraz Modül Entegrasyon Tablosu
Detaylı tetikleyici, alıcı, hat, şablon, tekilleştirme ve geçmiş kaydı matrisi `09-SABLON-DENETIMI.md` dosyasında yer almaktadır.

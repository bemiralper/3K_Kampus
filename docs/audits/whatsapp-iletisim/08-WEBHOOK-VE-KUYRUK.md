# 08 — Webhook, SSE, Celery/Redis ve Kuyruk Denetimi

## 1. Webhook Güvenliği & Güvenilirliği
- **İyi olanlar:** Raw `request.body` üzerinde `hmac.compare_digest` ile `X-Hub-Signature-256` doğrulaması (`inbound_processor.py:53-58`); canlıda `51.860/51.860` olay `signature_valid=True`; `READ → DELIVERED → SENT` geriye düşmesi `STATUS_RANK` ile engelleniyor.
- **Eksikler:**
  - **P0:** `verify_signature()` boş `app_secret` durumunda `True` dönüyor (`inbound_processor.py:46-47`) — fail-closed (`False`) yapılmalı.
  - **P0:** Çoklu `phone_number_id` içeren batched webhook'ta tek bir hattın App Secret imzası tüm batch'i geçerli sayıyor (`webhook.py:59-60`).
  - **P0:** Gelen medya `filename` sanitize edilmeden kaydediliyor (`inbound_processor.py:456-481`) → Stored XSS riski; `download_media()` RAM sınırı yok (`whatsapp_cloud.py:694-710`) + `follow_redirects=True` ile Bearer token gidiyor.
  - **P1:** Celery kapalıyken medya indirmeleri (30s timeout) HTTP webhook isteği içinde senkron çalışıyor (`webhook.py:117`).
  - **P1:** `FAILED → SENT/DELIVERED/READ` geçişinde `failed_reason` temizlenmiyor (`repository.py:1244-1255`).
  - **P1:** API yanıtından önce gelen status webhook sessizce düşüyor; `replay_recent_status_webhooks()` tüm kurumların son 20 dakikasını N+1 tarıyor.
  - **P2:** `RawWebhookEvent` üzerinde `provider_message_id` yalnızca index `[0]` kaydediliyor; retry'larda duplicate raw satır oluşuyor.
  - **P2:** `RawWebhookEvent.payload` maskesiz PII içeriyor.

## 2. Meta Hata Kodu Retry Matrisi
| Kod | Meta Anlamı | Mevcut Davranış | Olması Gereken |
|---|---|---|---|
| `131047` | 24s pencere kapalı | Kalıcı + varsa şablon fallback | ✅ Doğru |
| `131049` | Ekosistem/pazarlama limiti (canlı: **121 hata**) | **5× retry!** | ❌ **Kalıcı / hemen retry edilmemeli** |
| `131056` | Pair rate limit | `defer_item(60s)` (sınırsız!) | ⚠️ Backoff + maksimum defer sınırı |
| `130429` | Throughput limiti | `defer_item(60s)` (sınırsız!) | ⚠️ Backoff + `Retry-After` + üst sınır |
| `131048` / `80007` / HTTP `429` | Rate limit | `defer_item(60s)` (sınırsız!) | ⚠️ Backoff + `Retry-After` + üst sınır |
| `132000` / `132015` / `132016` | Şablon parametre/kısıt | **5× retry!** | ❌ **Kalıcı** |
| `132001` / `132012` | Şablon yok / format hatası | Kalıcı | ✅ Doğru |
| `131053` | Medya boyut/MIME hatası | **5× retry!** | ❌ **Kalıcı** |
| `131026` | Message undeliverable (canlı: **576 hata**) | **5× retry!** | ❌ **Kalıcı** |
| `130472` | Meta deney grubu (canlı: **70 hata**) | **5× retry!** | ❌ **Kalıcı** |
| `131042` | Ödeme/faturalama sorunu (canlı: **44 hata**) | **5× retry!** | ❌ **Kalıcı + alarm** |
| `190` | Access token geçersiz/süresi dolmuş | Kalıcı + hesap flag | ✅ Doğru |
| `133010` | Numara kayıtlı değil | Kalıcı + **DB `phone_number_id` auto-mutate!** | ⚠️ Otomatik mutasyon kaldırılmalı |
| `100` | Geçersiz parametre | Yalnızca metin eşleşirse kalıcı | ❌ **Kalıcı** |
| HTTP `4xx` (non-429) | İstemci hatası | **5× retry!** | ❌ **Kalıcı** |
| Timeout (`ReadTimeout`/`WriteTimeout`) | Belirsiz gönderim | `uncertain=True` (otomatik retry yok!) | ✅ Doğru |

## 3. Celery, Redis & Kuyruk Güvenilirliği
- `config/settings/base.py:91-98`: Kombu `socket_timeout`, `CELERY_TASK_SOFT_TIME_LIMIT`, `CELERY_TASK_TIME_LIMIT`, `CELERY_TASK_ACKS_LATE` tanımlı değil (**P1**).
- `celery_dispatch.py:93`: `.delay()` çağrısında `retry=False` yok; Redis düştüğünde HTTP isteği kilitlenip senkron `process_pending_batch()` çalıştırabilir (**P1**).
- `campaigns.py:393`: `GET` isteği arka plan kuyruk drain thread'i başlatıyor (**P1**).
- `SendGate` (`bulk_dispatch.py:42-86`): Bellek içi/process-başına olduğu için çoklu worker'da toplam limit aşılıyor; `_next_phone` sözlüğü hiç temizlenmiyor (**P2**).

## 4. SSE (`events.py` & `useCommunicationSSE.ts`)
- **P0 (Frontend):** Kurum/şube/kullanıcı değişiminde singleton `EventSource` yeniden bağlanmıyor ve `lastStamp` sıfırlanmıyor.
- **P2 (Backend):** `_stream_slots` process-başına bellekte; `poll_sec=8s` boyunca 11 join + prefetch'li queryset çalıştırıyor; `Last-Event-ID` yok; eski sohbet silme/arşivleme `Max(updated_at)` değiştirmediği için kaçırılıyor; `channel_config_id` filtresi yok.
- **P2 (Frontend):** 8 hatadan sonra 20s polling + 60s sonsuz reconnect (401/403 dahil).

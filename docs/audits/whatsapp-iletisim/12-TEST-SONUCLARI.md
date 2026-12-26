# 12 — Test Sonuçları (İzole Ortam & 35 Zorunlu Senaryo)

## 1. Otomatik Test Paketleri
- **Önce (baz):** `apps/communication/tests` — **654/654 OK** (`17.79s`, `0` system check hatası).
- **Sonra (17 rapor tam düzeltme geçişi):** `apps/communication/tests apps/finans/tests` (yeni 15 testlik `test_audit_fixes.py` dahil) — **`1.045/1.045 OK`** (`52.399s`, `0` hata, `0` system check hatası).
- **Frontend `tsc --noEmit`:** **`0` kaynak hatası** (eski `.next/types/app/api/sentry-test/route.ts` hariç).
- **Canlı Salt Okunur Tarayıcı Doğrulaması (2 geçiş):** 5 Admin sayfası (`/sohbetler`, `/panel`, `/toplu-gonder`, `/kampanyalar`, `/kuyruk`) — Açık & Koyu tema + `320px → 2560px` responsive:
  - Açık Tema: `+ Yeni gönderim` kontrastı, 25 kampanya kartında sıfır dikey çakışma, `"Zamanlanmış"` filtresi, `AppDatePicker` tarih seçici, `"dünle aynı"` (yazım hatası giderildi), `"13 g 9 sa"` okunaklı süre, mor vurgu yok (`0`), Lucide ikon (`kuyruk`), 24s pencere kapalı bannerı ve Türkçe hata mesajları doğrulandı.
  - Koyu Tema (düzeltme sonrası yeniden doğrulama): `h1` başlıklar, `Yenile` / `Eski hataları temizle`, 4 hızlı erişim kartı, koç çubukları, donut lejantı, tüm `Hazır kitle` kalıpları, adım rayı, 6 kampanya özet kartı, `Gönderilen mesaj` kutusu, `Alıcılar` grupları, mesaj baloncukları, 24s bannerı ve hover `⋮` butonu yüksek kontrastlı/okunaklı doğrulandı. Küçük bilgi şeridi (`.bss-alert.tone-info`) düzeltildi.
  - Responsive: Tüm 5 sayfada `320–2560px` sayfa yatay taşması yok (`bodyW === viewportWidth`); `1024px` Kuyruk `"Eski hatalar (15)"` tablosu kendi sarmalayıcısında kayıyor; `/toplu-gonder` tek `<main>` landmark.
  - Konsol / Ağ: 4 sayfada 0 hata; `/sohbetler` `ChatWorkspace.tsx` tekrarlı `key` (`61f594e5-...`) uyarısına karşı hem `useChatConversations.load()` hem `ChatWorkspace.sidebarItems` tekilleştirildi. (Koyu tema testi sırasında görülen tek seferlik 502 geçici backend bağlantısı ardından tüm istekler `200 OK` döndü.)
- *Not: Gerçek Meta API'ye tek bir mesaj bile gönderilmemiş ve canlı kuyruk tetiklenmemiştir.*

## 2. 35 Zorunlu Senaryo Kapsam Matrisi
> Kod incelemesi + mevcut 654 iletişim testi (`test_delivery_sla_hardening`, `test_outbound_transaction_guard`, `test_provider_uncertainty`, `test_webhook_integrity`, `test_multi_account`, `test_sube_isolation`, `test_phone_change_sync`, `test_bulk_dispatch`, `test_realtime_fixes`, `test_queue_recovery`, `test_template_pairing`, `test_whatsapp_template_send`) üzerinden dürüst durum:

| # | Senaryo | Kanıt / Karşılık | Durum |
|---|---|---|---|
| 01 | 24 saat dışında serbest mesaj gönderme | `test_delivery_sla_hardening` + `session_window.py` | ✅ Doğrulandı |
| 02 | Kuyrukta beklerken 24 saatin dolması | `outbound_processor.py` `_closed_window_fallback` + `session_window.py:252` düzeltildi | ✅ Doğrulandı (hat izolasyonu düzeltildi) |
| 03 | Aynı mesajın iki kez gönderilmesi | `comm_msg_provider_id_uniq`, `client_token` unique, `outbound_processor` | ⚠️ Backend ✅ / Frontend `ChatComposer` çift tıklama ref kilidi **kısmi** |
| 04 | Aynı webhook'un birden fazla gelmesi | `test_webhook_integrity` (`MessageStatusEvent` unique) | ✅ Doğrulandı |
| 05 | Okundu bilgisinin teslim edildiden önce gelmesi | `test_webhook_integrity` (`STATUS_RANK`) | ✅ Doğrulandı |
| 06 | Celery çalışmıyorken mesaj gönderme | `test_delivery_sla_hardening` + `apply_async(retry=False)` | ✅ Doğrulandı |
| 07 | Redis bağlantısının kesilmesi | `apply_async(retry=False)` düzeltildi (HTTP kilitlenmesi azaltıldı); izole Redis-kill testi koşulmadı | ⚠️ Kısmi doğrulandı |
| 08 | Transaction başarısızlığında mesaj kuyruğu | `test_outbound_transaction_guard` (`on_commit`) | ✅ Doğrulandı |
| 09 | API yanıtı alınamadan bağlantı kesilmesi | `test_provider_uncertainty` + `outbound_processor.py:854` düzeltildi | ✅ Doğrulandı |
| 10 | WhatsApp API'nin mesajı reddetmesi | `session_window.py` kalıcı kodlar (`100`, `130472`, `131026`, `131042`, `131049`, `131053`, `132000`, `132015`, `132016`) + `delivery_error.py` | ✅ Doğrulandı |
| 11 | Token geçerliliğinin sona ermesi (`190`) | `ACCOUNT_LEVEL_ERROR_CODES` + `test_delivery_sla_hardening` | ✅ Doğrulandı |
| 12 | Şablonun gönderim öncesinde duraklatılması | `outbound_processor.py:675-691` (`blocked` kontrolü) | ⚠️ `meta_tpl is None` sessiz düşüşü **açık** |
| 13 | Şablon değişkeninin eksik olması | `132000` kalıcı hata eklendi; `template_component_builder` sessiz düşüşü **açık** | ⚠️ Kısmi |
| 14 | PDF oluşturulurken hata meydana gelmesi | Mevcut `test_template_document_send` | ✅ Doğrulandı |
| 15 | Aynı anda farklı öğrencilere PDF hazırlanması | Önbellek yok (`html_to_pdf.py`); semaphore eksik | ⚠️ İzole paralel yük testi koşulmadı |
| 16 | Yanlış öğrenci ve veli eşleştirmesi | `ContactResolver` + `recipients.py` koç kapsamı düzeltildi | ⚠️ `whatsapp_number_allowed` ortak telefon sorunu **açık** |
| 17 | Aynı velinin iki farklı öğrencisinin bulunması | `audience_query.py:846-910` (`join_tr` yalnızca isim/sınıf birleştirir) | ⚠️ Kodla tespit edildi (bilinçli iş kuralı + ikinci çocuk detayı riski) |
| 18 | Muhasebe hattına yetkisiz kullanıcı erişimi | `test_multi_account` + `payment_reminders` + `conversation_template_send` düzeltildi; **Kampanya/Kuyruk listesi açığı (`WA-08`) raporlandı** | ❌ Kısmi (`WA-08` ve `/media/` **açık**) |
| 19 | Hat değişiminde eski sohbetlerin kalması | Kod denetimi + `useCommunicationSSE` `lastStamp` sıfırlandı | ⚠️ Canlı çoklu-hat etkileşimli test koşulmadı |
| 20 | Sohbet değişiminde önceki mesaj taslağının kalması | `<ChatComposer key={selected.id}>` & `<ChatTimeline key={selected.id}>` | ✅ Düzeltildi (tarayıcıda etkileşimli doğrulama önerilir) |
| 21 | Toplu gönderimin yarıda kesilmesi | `test_queue_recovery` + `test_bulk_dispatch` | ✅ Doğrulandı |
| 22 | Başarılı alıcılara tekrar gönderim riski | `retry_failed_for_campaign` yalnızca `FAILED` seçer | ✅ Doğrulandı |
| 23 | İletişim izninin gönderim öncesi kaldırılması | `outbound_processor.py` `veli_allows_outbound()` yeniden kontrolü **açık** | ❌ Açık (`WA-11`) |
| 24 | Telefon numarasının sonradan değiştirilmesi | `test_phone_change_sync` + `last_customer_message_at=None` düzeltildi | ✅ Doğrulandı |
| 25 | İşlem sırasında sayfanın yenilenmesi | `client_token` idempotency + kapsamlı `sessionStorage` taslağı | ✅ Doğrulandı |
| 26 | Aynı sohbetin iki personel tarafından açılması | `claim_version` + `test_ticket_routing` | ✅ Doğrulandı |
| 27 | İki personelin aynı anda mesaj göndermesi | DB + kuyruk atomik; `claim_service` | ⚠️ Eşzamanlı UI testi koşulmadı |
| 28 | Şablon önizlemesinin seçili şablonu değiştirmesi | `useBulkSendDraft.ts:170` `variableValues` temizliği düzeltildi | ✅ Düzeltildi |
| 29 | Alıcı yüklemenin gereksiz DB yazması | `chat_context.py:114` `allow_live_lookup=False` düzeltildi (`recipients.py` zaten salt okunur) | ✅ Düzeltildi |
| 30 | Büyük mesaj geçmişinde performans | Canlı 42.261 mesaj incelendi; `pg_trgm` / indeks önerileri `07` ve `15`'te | ⚠️ Sentetik 1M testi koşulmadı |
| 31 | Gelen mesajın yanlış hatta gösterilmesi | `webhook.py` çoklu secret reddi + `inbound_processor` reaksiyon kontrolü; `channel_config` ezme **açık** | ⚠️ Kısmi |
| 32 | Geç gelen webhook'un durumu geriye düşürmesi | `STATUS_RANK` + `test_webhook_integrity` + `failed_reason` temizliği | ✅ Doğrulandı |
| 33 | Mobil klavye açıldığında gönderim alanı | `100dvh` mevcut; `visualViewport` dinleyicisi yok | ⚠️ Fiziksel cihazda doğrulanmadı |
| 34 | Oturum kapandıktan sonra önceki konuşmalar | `useCommunicationSSE` `lastStamp=null` + `useBulkSendDraft` scoped key | ⚠️ Canlı oturum-kapatma testi koşulmadı |
| 35 | Kaynak işlem iptal edildiğinde otomatik mesaj | `already_sent()` düzeltildi; `odeme`/`ozel_ders` iptal hook'u denetlendi | ⚠️ Bazı modüllerde (`gorusme`, `takvim`) kaynak iptal kontrolü yok |

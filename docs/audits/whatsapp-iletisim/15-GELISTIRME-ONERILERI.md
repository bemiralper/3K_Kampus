# 15 — Geliştirme ve Mimari Öneriler (Kod Değişikliği Yapılmadı)

> Çalışma kuralları gereği yeni özellikler, şema değişiklikleri, yeni şablonlar ve Meta panel yapılandırmaları **yalnızca öneri** olarak buraya yazılmıştır.

1. **Opt-In / Opt-Out & İYS/KVKK Altyapısı (P0 Politika):** Öğrenci, veli ve personel için zaman damgalı, kaynaklı, kategori bazlı (`duyuru`/`hizmet`/`pazarlama`) izin kayıt tablosu + gelen `STOP`/`IPTAL`/`DURDUR` kelimelerini otomatik işleyen akış ve İYS senkronizasyonu (hukuk danışmanı onayıyla).
2. **Kimlik Doğrulamalı Medya İndirme Proxy'si (P0 Güvenlik):** Nginx `/media/` doğrudan sunumunu kapatıp `X-Accel-Redirect` veya imzalı kısa ömürlü URL üzerinden RBAC + departman + `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` zorunlu kılmak.
3. **Marketing Messages API Geçiş Planı (13 Ekim 2027):** Standart Cloud API marketing gönderimi son tarihinden önce ayrı istemci katmanı planlamak.
4. **27 Kampanya Şablonunun Kategori & Metin Revizyonu:** Açık uçlu `{{mesaj}}` şablonlarını amaç bazlı ayrıştırmak veya Meta'da doğru `MARKETING` bütçesiyle tanımlamak (işlem kuralları/Meta paneli onayıyla).
5. **Veritabanı İndeks & TTL Migration'ı:** `Message(source_module, source_ref_id, created_at)`, `Message(conversation, direction, campaign_id)`, `Message(body)` GIN `pg_trgm`, `CommunicationLog(created_at)`, `RawWebhookEvent(created_at)`, `MessageStatusEvent(created_at)`, `MessageAttachment/CampaignAttachment(created_at, provider_media_uploaded_at)`, `OutboundQueueItem` partial index.
6. **Merkezi Redis Pub/Sub SSE & Dağıtık `SendGate`:** Çoklu Gunicorn/Celery worker'larında throughput/pair rate limit'in Redis token bucket ile paylaşılması ve SSE olaylarının DB polling yerine pub/sub ile iletilmesi.
7. **Playwright Tarayıcı Havuzu:** PDF üretiminde her defasında yeni Chromium başlatmak yerine sınırlı havuz (pool) kullanmak.
8. **Meta Business Manager Doğrulaması (Manuel Kontrol):** İşletme doğrulaması, portföy mesajlaşma limiti kademesi, kalite rengi, `131042` ödeme kartı sorunu (canlıda 44 hata!) ve `message_template_status_update`/`account_update` webhook aboneliklerinin panelden kontrolü.
9. **Business-Scoped User ID (BSUID) Hazırlığı:** Gelecekteki WhatsApp kullanıcı adı geçişi için telefon numarası dışı eşleme desteği.
10. **Arşivleme Akışı:** `archive_campaign_deliveries.py` için tek dev JSON sütunu yerine parça parça (chunked) arşivleme.
11. **Kapsamlı Tasarım Sistemi Uyumu:** `AGENTS.md` kapsamındaki 18 `window.confirm()`, 30+ ham `<select>`, ham `<input type="date">`, emoji ikonlar ve 7 CSS dosyasındaki koyu tema desteğinin aşamalı olarak ortak bileşenlere (`AuraSelect`, `AppDatePicker`, `CommConfirmDialog`) taşınması.

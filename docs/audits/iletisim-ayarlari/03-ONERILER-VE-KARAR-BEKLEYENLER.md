# İletişim Ayarları — Öneriler ve Uygulama Durumu

**Güncelleme:** 2026-12-27 — Tüm uygulanabilir öneriler tamamlandı ve testlerle doğrulandı.

| # | Başlık | Durum | Uygulama Özeti |
|---|---|---|---|
| 1 | Legacy tek hesaplı uç noktalar (`PUT /config/whatsapp/`, `POST /config/whatsapp/test/`) | **Tamamlandı** | Kullanılmayan `PUT` metodu ve `WhatsAppConfigTestView` (`config/whatsapp/test/`) kaldırıldı (`405` / `404`). `WebhookInfoCard` ve testler tarafından kullanılan `GET /config/whatsapp/` ve `GET /config/whatsapp/templates/` korundu. |
| 2 | Yetki tutarlılığı (`IA-BE-04`) | **Tamamlandı** | `accounts.py`: şube/rol kapsamlı `communication.config` kullanıcıları `GET /accounts/` listesinde `AccountResolver.list_accessible` ile filtrelenir; `Detail` (`GET`/`PUT`/`DELETE`) ve `Test` uç noktaları `SyncTemplates` ile aynı `user_can_access_account` kontrolünü uygular. |
| 3 | Google OAuth `state` `HttpOnly` çerez bağlama | **Tamamlandı** | `connect` yanıtı `gcontacts_oauth_nonce` (`HttpOnly`, `SameSite=Lax`, callback path kısıtlı) çerezi yazar; callback `hmac.compare_digest` ile doğrular ve yönlendirmede çerezi siler. |
| 4 | Google Kişiler arka plan işleme (Celery + thread fallback) | **Tamamlandı** | `communication.drain_google_contacts` Celery görevi (`tasks.py`) ve `dispatch_drain_google_contacts` (`celery_dispatch.py`) eklendi. `CELERY_BROKER_URL` yoksa otomatik daemon thread fallback kullanılır. |
| 5 | `test_campaign_list_filtered_by_sube` ve `UserRole.kurum` fixture'ları | **Tamamlandı** | `test_sube_isolation.py`: `UserRole` yardımcılarına `kurum` parametresi, kampanya fixture'larına `created_by=self.bulk_user` eklendi (`15/15 OK`). Üretim yetki filtresi korunuyor. |
| 6 | Canlı ortamda doğrulanmayan dış akışlar | **Güvenlik gereği kapsam dışı** | Gerçek Meta Graph API bağlantısı/şablon senkronizasyonu ve gerçek Google OAuth izin/rehber yazma-silme işlemleri güvenlik kuralları gereği canlıda tetiklenmedi; izole testlerle doğrulandı. |

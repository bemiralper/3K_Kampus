# İletişim Ayarları — Envanter ve Mimari

**Tarih:** 2026-12-27  
**Kapsam:** MOD 2 — Tam Teknik Denetim ve Düzeltme (`/admin/iletisim/whatsapp-hesaplari` birleşik 3 sekmeli ayar merkezi)

## 1. Frontend Rotaları ve Bileşenleri

| Rota | Rol | Ana Dosyalar |
|---|---|---|
| `/admin/iletisim/whatsapp-hesaplari` | Ana 3 sekmeli merkez (`accounts`, `routing`, `google`) | `frontend/components/communication/CommSettingsHubClient.tsx`, `CommHubTabs.tsx` |
| `/admin/iletisim/ayarlar` | Yönlendirme → `whatsapp-hesaplari` | `frontend/app/admin/iletisim/ayarlar/page.tsx` |
| `/admin/iletisim/yonlendirme` | Yönlendirme → `whatsapp-hesaplari?tab=routing` | `frontend/app/admin/iletisim/yonlendirme/page.tsx` |
| `/admin/iletisim/google-kisiler` | Yönlendirme → `whatsapp-hesaplari?tab=google` (`searchParams` korumalı) | `frontend/app/admin/iletisim/google-kisiler/page.tsx` |
| Sekme 1: WhatsApp Hatları | Hat CRUD, test, şablon senkronu, webhook bilgisi | `WhatsAppHesaplariClient.tsx`, `AccountFormDrawer.tsx`, `WebhookInfoCard.tsx` |
| Sekme 2: Yönlendirme Kuralları | Öncelikli yönlendirme kuralları CRUD | `YonlendirmeClient.tsx` |
| Sekme 3: Google Kişiler | OAuth istemci kaydı, hesap bağlantısı, senkron/purge | `GoogleKisilerClient.tsx` |
| Ortak Stil & API | Tema, responsive, dialog, API katmanı | `communication.css`, `useSheetChrome.ts`, `CommDialog.tsx`, `AuraSelect.tsx`, `UnsavedChangesModal.tsx`, `frontend/lib/communication-api.ts` |

## 2. Backend API, Servis ve Modeller

| Katman | Dosya | Sorumluluk |
|---|---|---|
| Webhook | `backend/apps/communication/interfaces/views/webhook.py`, `application/inbound_processor.py` | Meta challenge doğrulama, hesap bazlı HMAC-SHA256 imza doğrulama, idempotent payload işleme |
| Hesaplar API | `interfaces/views/accounts.py`, `interfaces/serializers/config.py`, `interfaces/views/config.py` | WhatsApp hatları listeleme/oluşturma/güncelleme/pasifleştirme/kalıcı silme, test, şablon senkronu |
| Çözümleyici & Kripto | `application/account_resolver.py`, `application/token_crypto.py`, `application/sla_service.py` | Rol+şube hibrit kapsam çözümleme, `Fernet`/`MultiFernet` şifreleme, SLA eşik kontrolü |
| Yönlendirme Kuralları | `interfaces/views/routing_rules.py` | `ConversationRoutingRule` CRUD ve JSON koşul/aksiyon doğrulama |
| Google Kişiler | `interfaces/views/google_contacts.py`, `application/google_contacts/oauth.py`, `sync.py` | OAuth tek kullanımlık nonce + state, istemci bilgileri, arka plan senkron ve purge |
| Veritabanı & Migrasyon | `domain/models.py`, `migrations/0041_...py` | `CommunicationChannelConfig`, `ConversationRoutingRule`, `GoogleContactsAccount` indeks & kısmi unique kısıtları |

## 3. Veritabanı Kısıtları ve İndeksler (`communication.0041`)

Docker canlı geliştirme DB (`localhost:5433`) üzerinde yinelenen kayıt olmadığı doğrulandıktan sonra uygulandı:

- `comm_cfg_verify_tok_idx` — `CommunicationChannelConfig(webhook_verify_token)`
- `comm_rrule_kurum_act_prio_idx` — `ConversationRoutingRule(kurum, is_active, priority)`
- `comm_cfg_kurum_ch_default_uniq` — Kısmi UNIQUE `(kurum, channel)` WHERE `is_default=True`
- `comm_cfg_active_phone_uniq` — Kısmi UNIQUE `(phone_number_id)` WHERE `is_active=True AND phone_number_id <> ''`
- `comm_gcontact_acct_default_uniq` — Kısmi UNIQUE `(kurum)` WHERE `is_default=True AND is_active=True`

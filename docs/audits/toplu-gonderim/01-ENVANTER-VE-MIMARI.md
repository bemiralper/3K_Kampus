# 01 — Toplu Gönderim Envanteri ve Mimari

**Denetim Tarihi:** 26 Aralık 2026  
**Denetim Modu:** MOD 2 (Denetim ve Doğrulanmış Hata Düzeltme — yeni özellik/sayfa eklenmeden)  
**Kapsam:** `/admin/iletisim/toplu-gonder`, `/muhasebe/iletisim/toplu-gonder`, `/coach/toplu-gonder` ve bağlı backend servis, API, kuyruk, şablon ve veritabanı bileşenleri.

## 1. Portal Rotaları ve Erişim

| Portal | Yol | Yetki / Mod | Not |
|---|---|---|---|
| Admin | `/admin/iletisim/toplu-gonder` | `mode="admin"` (`communication.bulk` / `communication.manage`) | Tüm yetkili hatlar, `<h1>` `CommunicationPageShell` üzerinde |
| Muhasebe | `/muhasebe/iletisim/toplu-gonder` | `mode="muhasebe"` (`communication.bulk`) | Varsayılan hat `ACCOUNTING` olarak seçilir; `titleAs="h2"` ile çift `<h1>` önlenir |
| Koç | `/coach/toplu-gonder` | `mode="coach"` (`communication.bulk`) | Varsayılan hat `COACHING` olarak seçilir; `titleAs="h2"` ile çift `<h1>` önlenir |
| Gönderim Geçmişi | `/admin/iletisim/kampanyalar`, `/muhasebe/iletisim/kampanyalar`, `/coach/toplu-gonder/gecmis` | Ortak Ledger v3.1 | Ayrı yeniden tasarım tamamlandı, bu raporda paylaşım katmanı kapsamındadır |

## 2. Frontend Dosya Envanteri

### Çekirdek Stüdyo (`frontend/components/bulk-send/`)
- `BulkSendStudio.tsx`: 3 adımlı gönderim sihirbazı (Kime → Mesaj → Gönder), taslak geri yükleme/silme, `client_token` idempotency, gönderim onay diyaloğu ve canlı kampanya durum yoklama.
- `useBulkSendDraft.ts`: `sessionStorage` tabanlı taslak kalıcılığı, hat (`accounts`) seçimi ve portal moduna göre varsayılan departman eşlemesi, önizleme ve katalog yükleme, `pickedLabels` durumu.
- `StepAudience.tsx`: Hazır kitle kartları, kişi türü seçimi, filtre oluşturucu, tek tek kişi ekleme, kitle kaydetme/silme ve alıcı listesi tetikleyicisi.
- `StepMessage.tsx`: `AuraSelect` ile WhatsApp hattı seçimi, isteğe bağlı başlık, medya tipi filtresi, onaylı Meta şablon seçimi, değişken girişi (`RichVarInput`), ek dosya yükleme ve canlı `WhatsAppPhonePreview`.
- `StepReview.tsx`: Alıcı özeti, hemen/ileri tarih zamanlama, son kontrol satırları, ilk alıcı önizlemesi ve telefon formatlama (`formatPhone`).
- `AnchoredPopover.tsx`: Filtre seçim popover'ı (portaled, scroll-lock, `Escape`).
- `CampaignProgress.tsx`: Gönderim sonrası durum rozeti ve segment çubuğu (`CampaignSegmentBar`, `CampaignStatusBadge`).
- `message-helpers.ts`: Sessiz saatler etiketi, ek/header MIME doğrulama, Meta şablon durum etiketleri ve minimum zamanlama süresi.
- `studio.css` (70/70 aktif), `bulk-send.css` (75/159 aktif, 84 ölü sınıf raporlandı).

### Admin Klasörü Altındaki Paylaşılan Bileşenler (`frontend/app/admin/iletisim/toplu-gonder/`)
- `FilterBuilder.tsx`: Dinamik filtre hapları ve `AddFilterPicker` popover'ı.
- `PersonPicker.tsx`: Ad/telefon bazlı öğrenci-veli-personel arama ve tek tek ekleme.
- `RecipientsModal.tsx`: Sayfalı alıcı listesi, hariç tutma/geri ekleme anahtarları (`Escape`, scroll-lock).
- `audience-utils.ts`: Kitle ağaç normalizasyonu, etiketleme ve yardımcı fonksiyonlar.
- `toplu-gonder.css` (15/96 aktif, 81 ölü sınıf raporlandı).

### Ortak İletişim Bileşenleri (`frontend/components/communication/`)
- `CommunicationPageShell.tsx`: Ortak sayfa başlığı ve ekmek kırıntısı (`titleAs?: "h1" | "h2"` eklendi).
- `CommDialog.tsx`: Gönderim onayı ve kitle silme onay diyaloğu.
- `WhatsAppPhonePreview.tsx`: Canlı WhatsApp mesaj balonu önizlemesi.
- `communication.css`: Ortak tema ve portal/diyalog koyu tema stilleri.

## 3. Backend Dosya Envanteri (`backend/apps/communication/`)

| Katman | Dosya | Sorumluluk |
|---|---|---|
| API Views | `interfaces/views/campaigns.py` | Önizleme, liste/özet/oluşturma (`client_token` idempotency), detay, alıcı teslimatları, CSV/XLSX dışa aktarma |
| API Views | `interfaces/views/audience_query.py` | Kitle kataloğu, dinamik önizleme/alıcı listeleme, kayıtlı kitle CRUD |
| Servisler | `application/campaign_service.py` | `AudienceResolver`, `CampaignService`, `CampaignStatsService`, `_sanitize_user_send_options`, `_filter_by_mali`, `materialize_queue`, `retry_failed` |
| Servisler | `application/audience_query.py` | `AudienceQueryService` (öğrenci ve personel ağaç değerlendirme, aynı telefon tekilleştirme) |
| Servisler | `application/meta_template_service.py` | Meta şablon senkronu ve `get_approved` WABA bazlı şablon doğrulama |
| Servisler | `application/outbound_processor.py` | Kuyruk işleyici, `_resolve_channel_config`, rate-limit erteleme, iptal ve belirsiz gönderim yönetimi |
| Repository | `infrastructure/repository.py` | `OutboundCampaignRepository`, `OutboundQueueRepository` (`apply_list_filters`, `cancel_pending_for_campaign`, `retry_failed_for_campaign`) |
| Yönetim Komutu | `management/commands/process_scheduled_campaigns.py` | Zamanı gelen kampanyaları işleme (`draft_only=True` hariç) |

## 4. Veri Akışı

```text
[StepAudience] → POST /api/communication/campaigns/preview/ (veya /audience/recipients/)
               → AudienceResolver / AudienceQueryService (kapsam + aynı telefon tekilleştirme)

[StepMessage]  → GET /api/communication/meta-templates/ (hat bazlı APPROVED şablonlar)
               → POST /api/communication/campaigns/attachments/ (ek dosya yükleme)

[StepReview]   → POST /api/communication/campaigns/ (client_token + allowlisted send_options)
               → CampaignService.create_draft() → OutboundCampaign + materialize_queue()
               → OutboundQueueItem → process_communication_queue (cron/Celery)
               → WhatsApp Cloud API → Meta Webhook → MessageStatusEvent → CampaignStatsService
```

## 5. Güvenlik ve Politika Notları
- Gerçek mesaj gönderimi yapılmadı, Meta panel ayarlarına dokunulmadı.
- `CampaignProgress.tsx` içindeki `"İletildi (okundu yok)"` ifadesi Meta gizlilik kuralı gereği korundu (okundu bilgisi kapalı olan alıcılar kesin olarak "okunmadı" diye etiketlenmez).
- Tüm raporlarda öğrenci/veli adları ve telefon numaraları maskelenmiştir.

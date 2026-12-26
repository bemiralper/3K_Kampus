# 02 — Modül Envanteri

> Tüm sayımlar 26 Aralık 2026 tarihinde maskeli (kişisel veri/token olmadan) salt okunur olarak alınmıştır.

## 1. Backend (`backend/apps/communication/`)
- **API yönlendirme:** `api_urls.py` (107 rota), `webhook_urls.py`, `config/urls.py`
- **Taşıyıcı & Altyapı:** `infrastructure/channels/{base.py, dispatcher.py, whatsapp_cloud.py, email_stub.py, sms_stub.py}`, `infrastructure/media_storage.py`, `infrastructure/repository.py`
- **Uygulama Servisleri (seçili ana bileşenler):**
  - Hesap & Yetki: `account_resolver.py`, `app_id_resolver.py`, `coach_scope.py`, `token_crypto.py`
  - Mesajlaşma & Akış: `communication_service.py`, `outbound_processor.py`, `inbound_processor.py`, `bulk_dispatch.py`, `celery_dispatch.py`, `claim_service.py`, `conversation_router.py`, `conversation_merge.py`, `conversation_display.py`, `conversation_events.py`, `conversation_phone_sync.py`, `phone_change_sync.py`, `message_reaction_service.py`, `session_window.py`, `sla_service.py`, `delivery_error.py`
  - Şablon & Kampanya: `meta_template_service.py`, `meta_template_mapper.py`, `meta_template_validation.py`, `template_component_builder.py`, `campaign_service.py`, `campaign_template_catalog.py`, `audience_catalog.py`, `audience_query.py`, `contact_resolver.py`, `cost_estimator.py`, `notification_binding_service.py`, `notification_dispatcher.py`, `notification_events.py`, `notification_schedule_service.py`, `notification_template_resolver.py`, `integration_hooks.py`, `legacy_notification_config.py`, `*_template_seed.py` (10 adet)
  - Medya & PDF: `pdf_render_service.py`, `html_to_pdf.py`, `attachment_service.py`, `attachment_retention.py`, `birthday_media_service.py`, `birthday_wish_service.py`
  - İzleme / Diğer: `dashboard_service.py`, `queue_monitor_service.py`, `debug_trace.py` *(artık kod — sabit yerel yol)*, `google_contacts/*`
- **Kuyruk / Görevler / Sinyaller:** `tasks.py`, `signals.py`, `management/commands/` (`process_communication_queue`, `process_scheduled_campaigns`, `check_conversation_sla`, `purge_communication_logs`, `archive_campaign_deliveries`, `send_birthday_wishes`, `send_gun_sonu_reports`, `merge_duplicate_conversations`, `repair_veli_conversations`, `backfill_conversation_names`, `sync_google_contacts`, `seed_*_templates`)
- **Testler:** 65 test dosyası / **654 test** (`OK`, `17.79s`)

## 2. Frontend
- **4 Ana Sayfa ve Portal Karşılıkları:**
  - **Sohbetler:** `frontend/app/{admin,muhasebe}/iletisim/sohbetler`, `frontend/app/coach/sohbetler`, `frontend/components/chat/*`
  - **İletişim Paneli:** `frontend/app/admin/iletisim/panel/*`
  - **Toplu Gönderim:** `frontend/app/{admin,muhasebe}/iletisim/toplu-gonder`, `frontend/app/coach/toplu-gonder`, `frontend/components/bulk-send/*`, `frontend/app/admin/iletisim/toplu-gonder/*`
  - **Gönderim Geçmişi / Kuyruk:** `frontend/app/{admin,muhasebe}/iletisim/{mesajlar,kuyruk,kampanyalar}`, `frontend/app/admin/iletisim/kuyruk/KuyrukClient.tsx`
- **İkincil Yönetim Sayfaları:** `ayarlar`, `bildirim-sablonlari`, `dogum-gunu`, `google-kisiler`, `meta-sablonlar`, `sablonlar`, `whatsapp-hesaplari`, `yonlendirme`
- **Ortak İstemci & Kancalar:** `frontend/components/communication/*`, `frontend/lib/communication-api.ts`, `frontend/lib/communication-template-usage-sync.ts`, `frontend/hooks/useCommunicationSSE.ts`
- **Not:** `frontend/app/ogrenci/iletisim/page.tsx` yalnızca kurum içi `studentPortalApi` mesajlaşmasıdır (WhatsApp Cloud API kullanmaz).

## 3. Canlı Veritabanı Envanteri (Maskeli Satır Sayıları)
| Model / Tablo | Satır | Not |
|---|---:|---|
| `CommunicationChannelConfig` (`comm_channel_config`) | 2 | `3K Kampüs Muhasebe` (`ACCOUNTING`, `ALL_SUBES`) ve `3K Kampüs Koçluk` (`COACHING`, `SELECTED_SUBES`). İkisinde de `is_default=False`, `quota_json={}`, `last_synced_at=2026-09-19`. |
| `Conversation` (`comm_conversation`) | 1.248 | 613 Muhasebe + 633 Koçluk + **2 adet `channel_config=None`** |
| `Message` (`comm_message`) | 42.261 | 1.139 gelen (`DELIVERED`) + 41.122 giden (`READ`: 33.842, `DELIVERED`: 4.925, `FAILED`: 1.938, `SENT`: 411, `CANCELLED`: 6). Mükerrer `provider_message_id`: **0** |
| `MessageStatusEvent` (`comm_message_status_event`) | 115.445 | `SENT`: 39.512, `DELIVERED`: 38.752, `READ`: 33.888, `FAILED`: 3.293 |
| `RawWebhookEvent` (`comm_raw_webhook_event`) | 51.860 | Tümü `event_type='messages'`, `processing_status='PROCESSED'`, `signature_valid=True` |
| `CommunicationLog` (`comm_log`) | 51.860 | Webhook ham gövdede PII kısmen maskeli |
| `MessageAttachment` (`comm_message_attachment`) | 24.324 | Meta media TTL alanı yok |
| `CampaignAttachment` (`comm_campaign_attachment`) | 535 | Meta media TTL alanı yok |
| `OutboundCampaign` (`comm_outbound_campaign`) | 649 | `COMPLETED`: 486, `PARTIAL`: 157, `CANCELLED`: 4, `QUEUED`: 2 |
| `OutboundQueueItem` (`comm_outbound_queue_item`) | 16 | **14'ü** `"Şablon bilgisi bulunamadı; PDF ekli mesaj düz metin olarak gönderilmedi."` (`attempts=5/5`), **2'si** `UNCERTAIN_SEND_ERROR` |
| `WhatsAppMetaTemplate` (`comm_whatsapp_meta_template`) | 120 | `UTILITY APPROVED`: 103, `MARKETING APPROVED`: 14, `UTILITY DRAFT`: 3 |
| `MessageTemplate` (`comm_message_template`) | 89 | 26 kategori |
| `NotificationTemplateBinding` (`comm_notification_template_binding`) | 103 | Otomatik bildirim eşlemeleri |
| `ContactIdentity` (`comm_contact_identity`) | 608 | |
| `ConversationEvent` (`comm_conversation_event`) | 44.794 | |
| `ConversationUserState` (`comm_conversation_user_state`) | 700 | |
| `CampaignDeliveryArchive` (`comm_campaign_delivery_archive`) | 0 | Henüz arşiv çalışmamış |
| `NotificationAutoSchedule` (`comm_notification_auto_schedule`) | 0 | |
| `SavedAudience` (`comm_saved_audience`) | 0 | |
| `BirthdayMediaAsset` / `BirthdayWishLog` | 7 / 1 | |
| `GoogleContactsAccount` / `Mapping` | 1 / 607 | |
| `MessageReaction` | 112 | |

## 4. Başarısız Giden Mesaj Kök Neden Dağılımı (`1.938` kayıt, maskeli)
| Adet | Pay | Kök Neden (Meta / Yerel) |
|---:|---:|---|
| 996 | %51,4 | Kota / hız sınırı (`Gönderim kotası doldu`) — `130429`/`131056`/`131048` |
| 537 + 39 | %29,7 | `Message undeliverable` (`131026`) |
| 121 | %6,2 | Ekosistem / pazarlama limiti (`131049`) |
| 96 + 16 | %5,8 | 24 saat penceresi kapalı / `Re-engagement message` (`131047`) |
| 70 | %3,6 | Meta deney grubu (`130472`) |
| 44 | %2,3 | `Business eligibility payment issue` (`131042` — Meta faturalandırma) |
| 14 | %0,7 | Şablon bilgisi eksik PDF (5× boşuna yeniden denenmiş) |
| 2 | %0,1 | Alıcı pazarlama mesajı almayı durdurmuş (Meta user opt-out) |
| 2 | %0,1 | Belirsiz sağlayıcı yanıtı (mükerrer koruması devrede) |
| 1 | %0,05 | `Something went wrong` |

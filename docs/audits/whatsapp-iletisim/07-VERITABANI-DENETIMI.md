# 07 — Veritabanı Denetimi

- **Son Migration:** `0037_google_contacts_personel.py`
- **Canlı Ölçek:** 42.261 mesaj, 115.445 durum olayı, 51.860 webhook/log, 24.324 mesaj eki, 1.248 sohbet, 649 kampanya.

## 1. Benzersizlik & Idempotency Kısıtlamaları
| Kontrol | Durum | Not |
|---|---|---|
| `Message.provider_message_id` | ✅ | `comm_msg_provider_id_uniq` (boş olmayan değerler; canlıda **0 mükerrer**) |
| `MessageStatusEvent` | ✅ | `unique_message_status_event (message, status, provider_event_id)` |
| `OutboundCampaign.client_token` | ✅ | `comm_camp_client_token_uniq` (çift tıklama koruması) |
| `ContactIdentity` | ✅ | `unique_contact_e164_per_kurum (kurum, e164)` |
| `WhatsAppMetaTemplate` | ✅ | `comm_meta_tpl_account_name_lang_uniq (channel_config, name, language)` |
| `BirthdayWishLog` | ✅ | `comm_bday_wish_unique_year (kurum, ogrenci, year)` |
| `Conversation` `(kurum, channel, contact_phone, department)` | ⚠️ Eksik | Yalnızca Postgres advisory lock'a güveniyor (şema değişikliği onaysız yapılmadı) |
| `MessageAttachment` / `CampaignAttachment` `provider_media_uploaded_at` | ⚠️ Eksik | 30g/7g Meta TTL takibi yapılamıyor (`15-GELISTIRME-ONERILERI.md`) |

## 2. İndeks & Performans Eksikleri (100k–1M Mesaj Ölçeği)
| Tablo / Alan | Mevcut | Etki |
|---|---|---|
| `Message(source_module, source_ref_id, created_at)` | Eksik | `already_sent()` / `recently_sent_within_hours()` tam tarama riski |
| `Message(conversation, direction, campaign_id)` | Eksik | `_bump_campaign_reply_count` yavaşlar |
| `Message(body)` GIN `pg_trgm` | Eksik | `body__icontains` araması 100k–1M satırda tam tablo taraması yapar |
| `CommunicationLog(created_at)` / `(kurum, created_at)` | Eksik | `purge_communication_logs` tam tablo taraması |
| `RawWebhookEvent(created_at)` | Eksik | `purge_communication_logs` ve `replay_recent_status_webhooks` tüm kurumları tarar |
| `MessageStatusEvent(created_at)` | Eksik | Arşivleme/temizlik yavaşlar |
| `MessageAttachment(created_at)` / `CampaignAttachment(created_at)` | Eksik | `attachment_retention.py` yavaşlar |
| `OutboundQueueItem` partial index `WHERE locked_at IS NULL` | Eksik | Worker sorgu maliyeti artar |
| `Message.provider_message_id` | Mükerrer | Hem `db_index=True` hem partial `UniqueConstraint` mevcut |

## 3. Veri Bütünlüğü & N+1 Bulguları
- Canlı DB'de **2 sohbet** `channel_config=None` durumunda (eski kayıtlar; `session_window.py:242-243` açığını tetikliyor).
- `account_resolver.py:529,567` ve `serializers/config.py:96-106`: `prefetch_related` atlanarak hesap başına 4 ek sorgu atılıyor.
- `queue_monitor_service.py:42-56`: Kuyruk öğesi başına `CommunicationChannelConfig` sorgusu (N+1).
- `archive_campaign_deliveries.py:130`: `limit=1_000_000` ile tüm satırları tek JSON sütununa (`CampaignDeliveryArchive.rows`) ve belleğe yüklüyor.
- `MessageRepository.list_by_conversation` (`repository.py:665-672`): `before_id` için correlated subquery.
- **Saklama Politikası Uyuşmazlığı:** `config/settings/base.py:372` `communication_log_days=30` tanımlı iken `purge_communication_logs.py:24` varsayılanı `--days 90`.
- *Not: Veritabanı şeması onaysız değiştirilmemesi kuralı nedeniyle yeni migration eklenmemiştir; tüm indeks/sütun eklemeleri `15-GELISTIRME-ONERILERI.md`'de listelenmiştir.*

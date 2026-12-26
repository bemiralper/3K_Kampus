# 10 — Yetkilendirme, Veri Gizliliği ve Güvenlik

## 1. Rol Bazlı Yetki Matrisi (Tespit Edilen Mevcut Durum)
| İşlem / Kaynak | Süper Admin / `comm.manage` | Muhasebe | Koç (`CoachProfile`) | Öğretmen/Personel (`comm.read`) | Öğrenci |
|---|---|---|---|---|---|
| Sohbet Listele / Oku | Tümü | `ACCOUNTING` + kendi | `COACHING` + kendi/atanmamış | `COACHING` (fallback!) | 403 |
| Sohbet Detay (`conversations/<id>/`) | Tümü *(silinmişleri sızdırıyor!)* | `ACCOUNTING` *(silinmiş sızıyor!)* | `COACHING` *(silinmiş sızıyor!)* | `COACHING` *(silinmiş sızıyor!)* | 403 |
| **Ek / PDF İndirme (`/media/...`)** | **AUTH YOK (P0!)** | **AUTH YOK (P0!)** | **AUTH YOK (P0!)** | **AUTH YOK (P0!)** | **AUTH YOK (P0!)** |
| Kampanya Listesi / Teslimat (`GET`) | Tümü | **Tüm şube (P0!)** | **Muhasebe dahil tüm şube (P0!)** | **Muhasebe dahil tüm şube (P0!)** | 403 |
| Kuyruk Listesi (`GET`) | Tümü | **Tüm şube (P0!)** | **Muhasebe `body_preview` dahil tüm şube (P0!)** | **Tüm şube (P0!)** | 403 |
| Alıcı Arama (`recipients/search/`) | Tüm şube | Tüm şube | **Tüm şube TC/tel/ad sızıyor! (P1!)** | Tüm şube | 403 |
| Ödeme Hatırlatma (`payment-reminders/send/`) | İzinli | İzinli | **`comm.write` varsa izinli! (P1!)** | **`comm.write` varsa izinli! (P1!)** | 403 |
| Eski Meta Şablon Ucu (`config/whatsapp/templates/`) | Tüm kurumlar | **Çapraz kurum! (P0!)** | **Çapraz kurum! (P0!)** | **Çapraz kurum! (P0!)** | 403 |
| Yıldızlı Mesajlar (`messages/starred/`) | Kendi | **Yetki kaybı sonrası sızıyor! (P1!)** | **Yetki kaybı sonrası sızıyor! (P1!)** | **Yetki kaybı sonrası sızıyor! (P1!)** | 403 |
| Mesaj Tekrar Gönder (`MessageRetryView`) | İzinli | İzinli | **`user=None` bypass! (P1!)** | **`user=None` bypass! (P1!)** | 403 |

## 2. Kritik Güvenlik & Gizlilik Açıkları
- **P0:** Kimlik doğrulamasız `/media/` (`docker/nginx/default.conf:49-53`) + S3 `ACL: 'public-read'` fallback (`media_storage.py:94-100`). Tahmin edilebilir dosya adları: `odeme-hatirlatma-{taksit_id}.pdf`, `odev-{assignment_id}.pdf`.
- **P0:** Gelen webhook medyasında Stored XSS (`inbound_processor.py:456-481` ham `filename` + `/media/` inline + `nosniff` yok).
- **P0:** `WhatsAppMetaTemplatesView` (`meta_templates.py:16-67`) `kurum_id` izolasyonu eksik.
- **P0:** `CampaignListCreateView` / `CampaignDetailView` / `CampaignDeliveriesView` / `OutboundQueueListView` departman/hat filtresi eksik.
- **P0:** `ConversationOpenView` (`conversation_open.py:40-59,191-291`) yetki kontrolünden (`:299`) **önce** `ContactIdentity` güncelliyor ve silinmiş sohbeti diriltiyor.
- **P0:** `whatsapp_cloud.py:567-580,628-636` URL query string'de `access_token` taşıyor (`logger.exception` + `str(exc)` sızıntısı).
- **P0:** `inbound_processor.py:45-48` boş `app_secret` → `True` (fail-open); `webhook.py:59-60` çoklu hat batch imza karışması.
- **P1:** `MetaTemplateExampleMediaUploadView` (`meta_template_mgmt.py:448-504`) boyut/MIME/uzantı kontrolsüz yükleme.
- **P2:** `RawWebhookEvent.payload`, `CommunicationLog.request_body` (gövde/profil adı maskesiz) ve `MessageStatusEvent.raw_payload` içinde kişisel veriler saklanıyor; `DATA_RETENTION` (30 gün) ile `purge_communication_logs.py` (90 gün) uyuşmuyor.
- **P2:** `ClaimService.transfer` departman değiştirirken eski mesaj geçmişini (ör. muhasebe konuşmalarını) yeni departmana görünür bırakıyor.
- **P2:** `print_token` URL query parametresinde geçiyor (nginx/proxy erişim loglarına 5 dk süreli düşer).
- **Olumlu Bulgular:** `WhatsAppAccountSerializer` token/secret değerlerini API yanıtına döndürmüyor (yalnızca `has_*`). Canlı webhook'larda `51.860/51.860` `signature_valid=True`. Öğrenci/PDF önbelleği çapraz sızıntısı tespit edilmedi.

# Şablonlar Merkezi — Modül Envanteri, Mimari ve Yetki Matrisi

**Tarih:** 27 Aralık 2026  
**Mod:** MOD 2 — Denetim ve Düzeltme  
**Kapsam:** `/admin/iletisim/sablonlar` (`?tab=meta`, `?tab=app`, `?tab=auto`, `?tab=birthday`), bağımsız portallar (`/muhasebe/iletisim/sablonlar`, `/coach/iletisim/bildirim-sablonlari`), `backend/apps/communication/` şablon, bildirim ve doğum günü altyapısı.

## 1. Frontend Dosya Envanteri
| Katman | Dosya | Rol |
|---|---|---|
| Hub kabuğu | `frontend/components/communication/TemplatesHubClient.tsx` | Tek satır 4 sekmeli üst bar + `#tpl-hub-actions` portal slotu |
| Ortak stil sistemi | `frontend/components/communication/templates-studio.css` | Tekil `ts-*` Açık/Koyu tema sistemi (standalone portal tokenları dahil) |
| Ortak sekme stilleri | `frontend/components/communication/templates-hub-modern.css` | `.nbx*` ve `.bday*` Açık/Koyu stilleri |
| Portal slot hook | `frontend/components/communication/useHubActionsSlot.ts` | `useLayoutEffect` ile sekme aksiyonlarını tek üst bara taşır |
| Canlı önizleme paneli | `frontend/components/communication/TemplateInspectorPanel.tsx` | Yapışkan sağ WhatsApp önizleme + değişken listesi |
| Önizleme & başlık yardımcıları | `frontend/components/communication/TemplatePreviewText.tsx` | `humanizeTemplateTitle`, `dedupeUsageLabels`, `getTemplateVarLabel`, `WrappableSlug` |
| Meta Şablonları | `frontend/app/admin/iletisim/meta-sablonlar/MetaSablonlarClient.tsx` | Liste, canlı önizleme, `⋮` kurulum araçları, tam ekran Stüdyo |
| Mesaj Şablonları | `frontend/app/admin/iletisim/sablonlar/SablonlarClient.tsx` | Liste, `Kategoriler` modalı, canlı önizleme, tam ekran Stüdyo |
| LMS Şablon Editörü | `frontend/components/communication/TemplateEditorPanel.tsx` | Tam ekran 2 sütunlu Stüdyo (`AuraSelect` + Lucide ikonlar) |
| Otomatik Bildirimler | `frontend/app/admin/iletisim/bildirim-sablonlari/BildirimSablonlariClient.tsx` | Olay kataloğu, rol bazlı bağlama, personel alıcıları, gün sonu zamanlayıcı |
| Doğum Günü Görselleri | `frontend/app/admin/iletisim/dogum-gunu/DogumGunuClient.tsx` | Görsel havuzu, yükleme, aktif/pasif, silme, lightbox |
| Ortak yardımcılar | `MessageComposer.tsx`, `NotificationEventPicker.tsx`, `TemplateBindingSelect.tsx`, `TemplateVariablePanel.tsx`, `useSheetChrome.ts`, `CommDialog.tsx` | Metin düzenleyici, olay seçici, bağlama listesi, değişken çipleri, `Escape`/scroll-lock |

> **Silinen Yetim (Orphaned) Dosyalar:** `meta-sablonlar-modern.css` (1.346 satır) ve `meta-sablonlar-stitch.css` (1.359 satır) — `frontend/` genelinde 0 import doğrulandı ve kaldırıldı.

## 2. Backend API Envanteri (`/api/communication/`)
| Endpoint | Metot | View | Yetki |
|---|---|---|---|
| `config/whatsapp/templates/` | GET | `WhatsAppMetaTemplatesView` | `CommunicationModulePermission` |
| `meta-templates/` | GET, POST | `MetaTemplateListCreateView` | GET: Module / POST: Config |
| `meta-templates/example-media/` | POST | `MetaTemplateExampleMediaUploadView` | `CommunicationConfigPermission` |
| `meta-templates/import-app-templates/` | POST | `MetaTemplateImportAppBulkView` | `CommunicationConfigPermission` |
| `meta-templates/seed-*/` (8 endpoint) | POST | `MetaTemplateSeed*View` | `CommunicationConfigPermission` |
| `meta-templates/bulk-delete/` | POST | `MetaTemplateBulkDeleteView` | `CommunicationConfigPermission` |
| `meta-templates/<uuid>/` | GET, PATCH, DELETE | `MetaTemplateDetailView` | GET: Module / PATCH,DEL: Config |
| `meta-templates/<uuid>/submit\|resubmit\|refresh-status\|clone\|create-app-template/` | POST | `MetaTemplate*View` | `CommunicationConfigPermission` |
| `accounts/<uuid>/sync-templates/` | POST | `WhatsAppAccountSyncTemplatesView` | `CommunicationConfigPermission` |
| `notification-events/` | GET | `NotificationEventCatalogView` | `CommunicationModulePermission` |
| `notification-bindings/` | PUT, DELETE | `NotificationBindingUpsertView` | `CommunicationConfigPermission` |
| `notification-bindings/preview/` | POST | `NotificationBindingPreviewView` | `CommunicationModulePermission` |
| `notification-staff-recipients/` | GET, PUT | `NotificationStaffRecipientView` | `CommunicationConfigPermission` |
| `notification-schedules/` | GET, PUT | `NotificationScheduleView` | GET: Module / PUT: Config |
| `birthday-media/` | GET, POST | `BirthdayMediaListCreateView` | `CommunicationConfigPermission` |
| `birthday-media/<uuid>/` | PATCH, DELETE | `BirthdayMediaDetailView` | `CommunicationConfigPermission` |
| `birthday-media/<uuid>/file/` *(yeni)* | GET | `BirthdayMediaFileView` | `CommunicationModulePermission` |
| `templates/` | GET, POST | `TemplateListCreateView` | GET: Module / POST: `TemplateWritePermission` |
| `templates/<uuid>/` | GET, PATCH, DELETE | `TemplateDetailView` | GET: Module / PATCH,DEL: `TemplateWritePermission` |
| `templates/<uuid>/use/` | POST | `TemplateUseView` | `CommunicationModulePermission` |
| `templates/<uuid>/stats/` | GET | `TemplateStatsView` | `CommunicationModulePermission` |
| `template-categories/` | GET, POST | `TemplateCategoryListCreateView` | GET: Module / POST: `TemplateWritePermission` |
| `template-categories/<uuid>/` | PATCH, DELETE | `TemplateCategoryDetailView` | `TemplateWritePermission` |

## 3. Veritabanı Modelleri (`backend/apps/communication/domain/models.py`)
| Model | Tablo | Ana Kısıt / İndeks |
|---|---|---|
| `MessageTemplateCategory` | `comm_message_template_category` | Unique `(sube, slug)` |
| `MessageTemplate` | `comm_message_template` | Index `(kurum, sube)`; soft-delete (`is_active`) |
| `WhatsAppMetaTemplate` | `comm_whatsapp_meta_template` | Unique `(channel_config, name, language)`; Index `(kurum, status)`, `(channel_config, status)` |
| `NotificationTemplateBinding` | `comm_notification_template_binding` | 4 koşullu unique kısıt `(sube, channel_config)` |
| `BirthdayMediaAsset` | `comm_birthday_media` | Index `(kurum, sube, is_active)`; `upload_to='communication/birthday/%Y/%m/'` |
| `BirthdayWishLog` | `comm_birthday_wish_log` | Unique `(kurum, ogrenci, year)` |
| `NotificationStaffRecipient` | `comm_notification_staff_recipient` | 2 koşullu unique kısıt `(kurum, [sube,] event_key, personel)` |
| `NotificationAutoSchedule` | `comm_notification_auto_schedule` | 2 koşullu unique kısıt `(kurum, [sube,] event_key)` |

## 4. Veri Akışı Özeti
```text
Şablon Oluşturma/Düzenleme → AuraSelect/Stüdyo Formu → communication-api.ts
  → /api/communication/{meta-templates,templates,template-categories,notification-bindings,birthday-media}/
  → Yetki + Kurum/Şube + Audience Scope kontrolü → Servis katmanı (transaction.atomic)
  → PostgreSQL + (yalnız onay/senkron/silme aksiyonlarında) Meta Cloud API
  → Bildirim eşleşme değişiminde notifyCommunicationTemplateUsageChanged() → diğer sekmeler yenilenir
```

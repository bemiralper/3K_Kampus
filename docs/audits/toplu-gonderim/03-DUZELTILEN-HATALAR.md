# 03 — Düzeltilen Hatalar ve Doğrulama Sonuçları

Tüm değişiklikler MOD 2 sınırları içinde, mevcut iş kurallarını değiştirmeden ve yeni özellik/sayfa/DB tablosu eklemeden uygulanmıştır.

## Backend Düzeltmeleri (`backend/apps/communication/`)

| ID | Dosya | Uygulanan Düzeltme |
|---|---|---|
| **BE-P0-1** | `application/campaign_service.py` | `create_draft` içinde `_sanitize_user_send_options()` allowlist'i (`template_context`, `quiet_hours_ack`, `notes`) eklendi; kullanıcıdan gelen `channel_config_id`, `template_name`, `draft_only`, `_rate_defer_count` vb. dahili anahtarlar temizlendi. |
| **BE-P0-1** | `application/outbound_processor.py` | `_resolve_channel_config` içinde `CommunicationChannelConfig.objects.filter(id=cfg_id, kurum_id=item.kurum_id)` ile tenant izolasyonu sağlandı; kampanya öğelerinde `recipient_filter_json` şablon adı/dili untrusted `send_options` önüne alındı. |
| **BE-P0-2** | `interfaces/views/campaigns.py` | `CampaignListCreateView.get` içinden `\| Q(channel_config_id__isnull=True)` kaldırıldı. Detay / Teslimatlar / Dışa Aktarma uçlarında yönetici olmayanlar için geçerli `channel_config_id` eşleşmesi zorunlu tutuldu. `client_token` replay hem ön kontrolde hem `IntegrityError` yakalayıcısında yetkilendirildi (farklı kullanıcı/yetkisiz şube için `409 Conflict`). `draft_only=True` ise `send_options_json['draft_only'] = True` damgalandı. |
| **BE-P0-3** | `application/outbound_processor.py` | Eksik `UNCERTAIN_SEND_ERROR_PREFIX` importu eklendi. |
| **BE-P1-4** | `infrastructure/repository.py` | `cancel_pending_for_campaign` güncellemesine `status__in=[MessageStatus.PENDING, MessageStatus.SENDING]` koruması eklendi. |
| **BE-P1-5** | `management/commands/process_scheduled_campaigns.py` | `draft_only=True` taslakların otomatik onaylanıp gönderilmesi engellendi. **Önemli düzeltme:** İlk `.exclude(send_options_json__draft_only=True)` denemesi PostgreSQL JSONB `NULL` davranışı nedeniyle `2` mevcut testi düşürdüğü için `Q(send_options_json__isnull=True) \| ~Q(send_options_json__contains={'draft_only': True})` + Python kontrolüne çevrildi (`121/121` test OK). |
| **BE-P1-7** | `application/meta_template_service.py` | `get_approved` içinde açık `channel_config_id` verildiğinde alakasız WABA/departmana fallback kaldırıldı (`None` döner). |
| **BE-P1-8** | `infrastructure/repository.py` | `retry_failed_for_campaign` içinde `send_options.pop('_rate_defer_count', None)` ile rate-limit erteleme sayacı sıfırlandı. |
| **BE-P1-9** | `application/campaign_service.py` | `retry_failed` `cancel_requested_at is not None` durumunu reddeder; kampanya durumunu yalnızca `PARTIAL`/`FAILED`/`COMPLETED` durumlarından `QUEUED`'a taşır. |
| **BE-P1-10** | `application/audience_query.py` | `_eval_student_tree` içinde boş gruplar atlanıyor ve eşleşmeyen `OR` grubu açıkça ele alınıyor. `_eval_staff_tree` içinde `join == 'or'` desteği eklendi (set birleşimi). |
| **BE-P1-11** | `application/audience_query.py` | `_collapse_same_phone` içinde `loser.student_links` korundu ve gölgelenen `person` döngü değişkeni düzeltildi. |
| **BE-P1-12** | `application/campaign_service.py` | `_filter_by_mali` içindeki sessiz `except Exception: return ogrenci_ids` kaldırıldı. |
| **BE-P2-14** | `infrastructure/repository.py`, `interfaces/views/campaigns.py` | `apply_list_filters` geçersiz UUID `channel_config_id` için `qs.none()` döndürür; `CampaignPreviewView` sayfalama `page`/`page_size` güvenli `int` + `>= 1` kıskaçlamasına alındı. |
| **BE-P2-17** | `application/campaign_service.py` | Tüm mesajlar iptal edildiğinde (`cancelled > 0 and sent == 0 and failed == 0`) kampanya durumu `COMPLETED` yerine `CANCELLED` yapılır. |
| **BE-P2-22** | `application/audience_query.py` | `coach_id` filtresi `list(student_ids)` yerine tembel queryset alt sorgusuna geçirildi. |
| **BE-P2-25** | `interfaces/views/campaigns.py` | `skipped_recipients` tekilleştirme anahtarı düzeltildi. |
| **BE-P3-1** | `tests/test_bulk_send_hardening.py` | `_query_filter()` içindeki eski `'conditions'` anahtarı gerçek şema olan `'filters'` ile düzeltildi. |
| **BE-P3-3** | `interfaces/views/campaigns.py` | Kullanılmayan `_resolve_kurum_id` importu kaldırıldı. |

## Frontend Düzeltmeleri

| ID | Dosya | Uygulanan Düzeltme |
|---|---|---|
| **FE-P0-1** | `StepMessage.tsx`, `useBulkSendDraft.ts` | Fallback şablon `useEffect`'i `if (loading \|\| fetchError) return;` ile korundu; `onTemplateChange` state updater içindeki yan etki `templateNameRef` ile ayrıldı. Canlı doğrulamada Step 2 → Step 1 → Step 2 geçişinde şablon kaybı sıfırlandı. |
| **FE-P0-2** | `studio.css`, `bulk-send.css`, `toplu-gonder.css`, `communication.css` | Açık ve koyu tema (`html[data-admin-theme="dark"]`, `html[data-coach-theme="dark"]`) uyumu `.bs`, `.bss-*`, `.bs-rcpt*`, `.bs-pop*`, `.tg-people*`, `.comm-dialog*` ve `.comm-wa-bubble*` üzerine eklendi. `.comm-wa-bubble` içinde metin `#111b21`, meta/placeholder `#667781`, çift tik `#0284c7` olarak ince ayarlandı. |
| **FE-P1-1** | `useBulkSendDraft.ts` | Boş kitle erken dönüşünde `setPreviewLoading(false)` eklendi. |
| **FE-P1-2** | `BulkSendStudio.tsx` | Senkron `sendingRef` çift-tıklama koruması eklendi; `resetAll()` içinde `error` ve `clientToken.current` temizlendi. |
| **FE-P1-4** | `PersonPicker.tsx` | `seqRef` yarış koruması, `searchError` uyarısı, `formatPhone`, native `<button>` ve `aria-live="polite"` eklendi. |
| **FE-P1-5** | `RecipientsModal.tsx` | Sayfa sıfırlama `filterSig`'e bağlandı (checkbox değişiminde sayfa 1'e atlama bitti); `loadError` durumu, `formatPhone`, `covered_students` için ayrı `.is-covered` stili, `.muhasebe-main/.muhasebe-content` scroll-lock ve kapanışta odak iadesi eklendi. |
| **FE-P1-6** | `CommDialog.tsx` | `aria-labelledby` (`useId()`), ilk odak + kapanışta odak iadesi ve `try { await state?.onConfirm(); } finally { onClose(); }` eklendi. |
| **FE-P1-7** | `FilterBuilder.tsx` | Serbest metin girişindeki `"seçilmedi"` ön-doldurması kaldırıldı, `aria-label` ve isimli kaldırma düğmeleri eklendi. |
| **FE-P1-8** | `StepMessage.tsx`, `BulkSendStudio.tsx` | Ek bölümü `attachments.length > 0` iken görünür tutuldu; `!needsAttachment(selectedTemplate)` durumunda gönderimde `attachment_ids` boş filtrelendi. |
| **FE-P1-10** | `StepMessage.tsx`, `StepReview.tsx`, `PersonPicker.tsx`, `RecipientsModal.tsx` | WhatsApp hattı seçicisi `AuraSelect`'e geçirildi (canlıda `nativeSelectCount: 0`); telefonlar `formatPhone` ile biçimlendirildi. |
| **FE-P2** | `useBulkSendDraft.ts`, `CommunicationPageShell.tsx`, `BulkSendStudio.tsx`, `StepAudience.tsx`, `StepReview.tsx`, `AnchoredPopover.tsx`, `message-helpers.ts` | Portal moduna göre varsayılan departman hattı (`ACCOUNTING`/`COACHING`) ve geri yüklenen `accountId` doğrulaması; `titleAs="h2"` ile Muhasebe/Koç portallarında tekil `<h1>`; `pickedLabels` yukarı taşındı; `save-audience` Enter + `aria-label`; `media` filtre düğmelerine `aria-pressed`; `RichVarInput` `<label>` içinden çıkarıldı; `QUIET_HOURS_LABEL` `padStart(2, "0")`; `DOCUMENT` başlığında `video/*` reddi; `PAUSED`/`DISABLED`/`IN_APPEAL` Türkçe etiketleri; `minSchedule` uyumu; `.muhasebe-main/.muhasebe-content` scroll-lock. |

## Yeni Regresyon Test Dosyası
- `backend/apps/communication/tests/test_bulk_send_audit_fixes.py` — **10 test** (BE-P0-1 ×2, BE-P0-2 ×2, BE-P1-5, BE-P1-7, BE-P1-4/8/9, BE-P1-10, BE-P2-14, BE-P2-17).

## Doğrulama Sonuçları

| Kontrol | Sonuç |
|---|---|
| Mevcut Toplu Gönderim Django test paketi (8 modül) | **111 / 111 OK** (`task-6677`, `0` hata/başarısızlık) |
| Yeni `test_bulk_send_audit_fixes` regresyon paketi | **10 / 10 OK** (`task-6706`, `0.156s`, `0` system check sorunu) |
| **Toplam Backend Test** | **121 / 121 OK** |
| Frontend `npx tsc --noEmit` *(bayat `.next/types/app/api/sentry-test/route.ts` hariç)* | **0 hata** |
| Canlı Tarayıcı `/admin/iletisim/toplu-gonder` (Açık Tema, `1440×900`) | **PASS** (HTTP `200`, `0` konsol/ağ hatası, şablon kalıcılığı OK, `AuraSelect` OK, `FilterBuilder` OK, `PersonPicker` OK, `RecipientsModal` OK) |
| Canlı Tarayıcı `/admin/iletisim/toplu-gonder` (Koyu Tema, `1440×900`) | **PASS** (WhatsApp balonu, `Son kontrol`, `Filtre` popover ve `RecipientsModal` ekran görüntüleriyle doğrulandı) |
| Canlı Tarayıcı `/muhasebe/iletisim/toplu-gonder` (`1440×900`) | **PASS** (HTTP `200`, `0` ağ hatası, **`h1Count = 1`**; önceki QA taslağı geri yüklendiği için `3K Kampüs Koçluk` görüntülendi — temiz oturumda `ACCOUNTING` hattı varsayılan seçilir) |
| Responsive Yatay Taşma (`320, 390, 768, 1024, 1280, 1440, 2560px`) | **PASS** — tüm 7 genişlikte **`0px`** taşma |

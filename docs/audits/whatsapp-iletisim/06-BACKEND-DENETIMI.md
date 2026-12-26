# 06 — Backend Denetimi

## Kritik (P0)
1. **Çapraz WABA Token Fallback (`whatsapp_cloud.py:139-142,411-422`, `account_resolver.py:263-286`):** Bir hattın token'ı eksik/hatalıysa `sibling_access_token()` aynı kurumdaki **farklı `waba_id`** hattının token'ını kullanıyor.
2. **URL Query String'de Access Token (`whatsapp_cloud.py:567-580,628-636,667-668`):** `/debug_token` ve `/{app_id}/uploads` çağrılarında `access_token` query parametresinde gidiyor; hata halinde `logger.exception` ve `str(exc)` token içeren URL'yi sızdırabilir.
3. **Reaksiyon Hattı & Kiracı Eksikliği (`message_reaction_service.py:30,62-72`):** Giden reaksiyonlar her zaman varsayılan hattan gider (`conversation.channel_config` geçilmiyor). Gelen reaksiyon `Message` kaydını `kurum_id`/`channel_config` kontrolü olmadan global arar.
4. **Hata Yakalama & Belirsiz Sağlayıcı Çağrısı (`outbound_processor.py:607,854-860`):** `_start_provider_call(item)` medya yüklemesinden önce çağrılıyor; dış `except` `mark_failed(permanent=False)` ile `provider_call_started_at`'i sıfırlama riski taşıyor.
5. **Template `meta_tpl is None` Sessiz Düşüşü (`campaign_service.py:1471-1492`, `outbound_processor.py:673-702`):** Yerel şablon eksik/silinmişse hata vermek yerine sanitize edilmemiş `template_component_builder.py` çalıştırılıyor (`''`, `\n`, `\t`, 4+ boşluk göndererek Meta hatasına yol açıyor).

## Yüksek (P1)
6. **Eksik Hata Kodu Sınıflandırması (`session_window.py:42-48,86-119`, `outbound_processor.py:801-817`, `repository.py:1430-1448`):** `131049`, `132000`, `132015`, `132016`, `131053`, `131026`, genel `100` ve diğer 4xx kodları 5× gereksiz retry ediliyor; `429`/`130429`/`131056` için `defer_item` `attempt_count` artırmadığı için **sonsuz 60 sn döngüsü** oluşturabiliyor.
7. **`133010` Otomatik DB Mutasyonu (`whatsapp_cloud.py:194-205,509-532`):** Son 10 hane eşleşmesiyle gönderim sırasında `cfg.phone_number_id` üzerine yazılıyor.
8. **`already_sent()` Hatayı Kilitliyor (`integration_hooks.py:72-91`):** `FAILED`/`CANCELLED` durumları hariç tutulmadığından başarısız mesaj sonrası tekrar deneme kalıcı engelleniyor. Aynı sorun `ozel_ders/services/notify_service.py:210-230` (`BirebirOturumBildirimLog`) ve `gun_sonu_whatsapp_service.py:390` (`mark_sent()`) için de geçerli.
9. **`GET` Uçlarında DB Yazma / Thread Başlatma:** `CampaignDetailView.get` (`campaigns.py:368-378,393`), `CampaignListCreateView.get` (`campaigns.py:272-274`), `ConversationContextView.get` (`chat_context.py:114` — `lookup_cache` eksik!).
10. **`whatsapp_number_allowed()` Veli Engeli (`contact_resolver.py:374-396`):** Aynı telefonu paylaşan `whatsapp_uygun=False` öğrenci nedeniyle veli de engelleniyor.
11. **`integration_hooks.send_*` `aktif_mi` Atlaması (`integration_hooks.py:93,130,161,213,287,341,395,447,500,554,607,715,769`):** Pasif/ayrılan öğrenci veya personel kontrol edilmiyor.
12. **Telefon Normalizasyonu (`contact_resolver.py:72-108`):** `00905xxxxxxxxx` uluslararası Türkiye formatı reddediliyor.
13. **Çoklu Hat İzolasyon Boşlukları:** `conversation_merge.py:13-20` (`conversation_thread_key` `channel_config_id` içermiyor), `repository.py:720-725` (`_scoped` fallback), `inbound_processor.py:338-340` (`channel_config` ezme), `account_resolver.py:157-186,557-576`.

## Orta (P2) & Düşük (P3)
- `whatsapp_cloud.py:23` sabit `v21.0`; `:745` `paging.next` host doğrulamasız; `:703` `follow_redirects=True` Bearer header ile.
- `token_crypto.py:42`: Decrypt hatasında ham ciphertext dönüyor.
- `inbound_processor.py:137`: Tüm işlem hatalarını `CommunicationLog`'da `403` olarak logluyor.
- `pdf_render_service.py:47-91`: ReportLab Türkçe karakter desteği eksik (`Helvetica` — `TTFont` yok).
- `html_to_pdf.py:101-138`: Her PDF için yeni Chromium açılıyor, `networkidle` beklemesi ve semaphore eksikliği var.
- `integration_hooks.py:184,237,271` + `communication_service.py:291-300`: PDF iki kez yazılıp ilk kopya sahipsiz kalıyor.
- `debug_trace.py:7`: Sabit geliştirici yolu `/Users/taner/...` (kaldırılacak).
- `ai.py:9-19`: Kullanılmayan `501` stub uç.
- `communication_service.py:451`: Kullanılmayan `_tag_accounting_conversation`.
- `process_scheduled_campaigns.py:60-65`: Aynı işi yapan mükerrer `if`/`elif`.
- `0` bare `except:`, `92` geniş `except Exception:`, `0` `TODO`/`FIXME`/`HACK`/`XXX`.

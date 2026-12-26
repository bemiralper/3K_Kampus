# İletişim Ayarları — Bulgular ve Uygulanan Düzeltmeler

**Tarih:** 2026-12-27  
**Kapsam:** Backend (`IA-BE-*`), Frontend (`IA-FE-*`) ve Canlı Tarayıcı QA (`959b2a37`, `fa4dcd26`)

## 1. Kritik ve Yüksek Öncelikli Backend Düzeltmeleri

| Kod | Seviye | Sorun | Uygulanan Düzeltme |
|---|---|---|---|
| `IA-BE-01` | **P0** | `_candidate_secrets()` hem hattın `app_secret_encrypted` hem global `WHATSAPP_APP_SECRET` değerini listeye ekleyerek tek hesaplı webhook'larda `403 Ambiguous multi-account webhook batch` üretiyordu; bozuk Fernet sessizce global secret'a düşüyordu. | `webhook.py`: `phone_number_id` bazlı tekil secret çözümü; bozuk Fernet durumunda fail-closed `403`. |
| `IA-BE-02` | **P1** | Webhook verify token karşılaştırması `==` ile yapılıyordu ve `webhook_verify_token` indekssizdi. | `webhook.py` ve `inbound_processor.py`: `hmac.compare_digest`; `0041` ile `comm_cfg_verify_tok_idx`. |
| `IA-BE-03` | **P1** | Google OAuth `state` tek kullanımlık nonce içermiyordu (900 sn tekrar oynatma riski). | `oauth.py` ve `google_contacts.py`: CSPRNG `nonce`, cache tabanlı `kurum_id`/`user_id` eşleştirmesi ve tüketme (`consume=True`). |
| `IA-BE-05` | **P1** | Geçersiz `role_ids` 500 `IntegrityError`, farklı kurum `sube_ids` sessizce düşürülüyordu. | `accounts.py`: `_validate_role_ids` ve `_validate_sube_ids` ile `400` döndürme. |
| `IA-BE-06` | **P1** | `source_for_shared_meta` geçersiz `source_account_id` için varsayılan hesaba düşüyordu. | `account_resolver.py`: açık ID verilip bulunamadığında doğrudan `None`. |
| `IA-BE-07` | **P1** | `PUT` içinde `scope_type='SELECTED_SUBES'` ve `sube_ids` gönderilmediğinde tüm şubeler siliniyordu. | `account_resolver.py`: `sube_ids is None` durumunda mevcut `allowed_subes` korunur. |
| `IA-BE-08` | **P1** | Varsayılan değişimi, oluşturma ve kalıcı silme yarış durumuna açıktı; kısmi unique kısıt yoktu. | `accounts.py`: `transaction.atomic()` + `select_for_update()`; `models.py`/`0041` kısmi `UniqueConstraint`ler. |
| `IA-BE-09..19` | **P2** | `reuse_existing_number` kontrolü, token/secret `.strip()`, soft-delete'te `is_default=False`, pasif hesap düzenlemede phone çakışma kontrolü, `routing_rules.py` (`priority=0`, `0..32767`, `name` 120, `_parse_bool`, `conditions`/`actions` şeması, `GET` detayı), Google sync UUID `400` + katı `purge` bool + `client_id` değişiminde yeni secret zorunluluğu + `ipaddress` kontrolü, non-UTF-8/bozuk JSON `400`, `MultiFernet`/cache, `SLA >= 1`. | Tüm ilgili dosyalarda uygulandı ve testlerle doğrulandı. |
| `IA-BE-21..28` | **P3** | `WhatsAppAccountSerializer` ve `account_resolver.py` prefetch atlaması (N+1), `account_counts` tüm satırları RAM'e alma, `_webhook_diagnostics` `phone_number_id` filtresi, `_maybe_fill_app_id` sessiz exception. | Prefetch kullanımı, `values('status').annotate(c=Count('id'))`, `phone_number_id` filtresi ve `logger.warning` eklendi. |

## 2. Frontend, Tema (Dark Mode) ve Responsive Düzeltmeleri

| Kod | Seviye | Sorun | Uygulanan Düzeltme |
|---|---|---|---|
| `IA-FE-01/02` | **P0/P1** | `/admin/iletisim/google-kisiler` redirect'i `?google=...&email=...` parametrelerini siliyordu; `replaceState` `?tab=google` parametresini kaybediyordu. | Backend callback doğrudan `?tab=google&...` döndürür; redirect sayfası `searchParams` aktarır; client yalnız `google`/`email`/`message` siler. |
| `IA-FE-03` | **P1** | `AccountFormDrawer` `useEffect` her parent render'da formu sıfırlıyordu. | `initKeyRef` ile `(open, account?.id)` kilitleme. |
| `IA-FE-04` | **P1** | `GoogleKisilerClient` iptal edilmeyen paralel `while` polling döngüleri çalıştırıyordu. | Tek `useEffect` polling mekanizması ve unmount koruması (`mountedRef`/`purgeAbortRef`). |
| `IA-FE-05` | **P1** | `YonlendirmeClient` kayıt hataları drawer arkasında görünmüyordu. | Drawer içine `drawerError` banner'ı eklendi. |
| `IA-FE-06` | **P1** | `fetchWhatsAppConfig()` hatasında yanlış kırmızı webhook uyarısı çıkıyordu. | `configLoaded && config.configured === true && !config.webhook_event_count` koşulu. |
| `IA-FE-07/08` | **P1** | Eksik `input[type="url"|"number"]/select` stilleri, ölü `.form-control`, eksik Dark Mode override'ları (beyaz kart/pill/select/danger box hataları). | `communication.css` içinde tam Dark Mode (`html[data-admin-theme="dark"]` & `data-coach-theme="dark"`) ve semantik sınıflar (`.comm-danger-zone`, `.comm-gcontact-*`, `.comm-account-error-badge`). |
| `IA-FE-09/10/11` | **P1** | 5 adet ham `confirm()`, Escape ile kapanmayan drawer'lar, kaydedilmemiş değişiklik koruması yokluğu, 8 adet ham `<select>`. | `CommConfirmDialog`, `useSheetChrome`, `UnsavedChangesModal` ve `AuraSelect` geçişi tamamlandı. |
| `IA-FE-12/13/24` | **P1/P2** | `320px`'te `minmax(320px, 1fr)` taşması, WAI-ARIA tab klavye navigasyonu eksikliği, mobilde taşan yönlendirme tablosu ve `320px`/`360px` `Kopyala` kesilmesi. | `minmax(min(320px, 100%), 1fr)`, Arrow/Home/End roving `tabIndex` + `tabpanel`, `.comm-table-cards` mobil kartlar, `overflow-wrap: anywhere`, `<=560px` dikey yığılan URI satırı. |
| `IA-FE-15..34` | **P2/P3** | `autoComplete="new-password"`, `inputMode="numeric"`, `reused` bildirimi, per-account busy lock, metadata fetch retry, Google OAuth `https://accounts.google.com` kontrolü, Lucide ikonlar, 4 ölü legacy API fonksiyonunun silinmesi. | `WhatsAppHesaplariClient`, `AccountFormDrawer`, `YonlendirmeClient`, `GoogleKisilerClient`, `WebhookInfoCard`, `communication-api.ts` güncellendi. |

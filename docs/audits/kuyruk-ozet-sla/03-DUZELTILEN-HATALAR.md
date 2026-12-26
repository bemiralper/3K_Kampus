# 03 — Düzeltilen Hatalar ve Doğrulama (`Kuyruk` · `Özet & SLA`)

**Kapsam:** MOD 2 kapsamında uygulanan ve test edilen tüm backend, veritabanı, frontend, tema, responsive ve erişilebilirlik düzeltmeleri.

## Backend & Veritabanı

- [queue_monitor_service.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/application/queue_monitor_service.py)
  - `_valid_uuid()`, `_apply_user_scope()` (`visible_departments_for_user` → `coach_scope.py`, `ACCOUNTING` mali gizlilik izolasyonu, `accessible_account_ids` + oluşturucu/gönderici kapsamı).
  - `_base_qs()` çapraz şube `OR` sızıntısı kapatıldı (`conversation.sube_id` doluysa yalnız o şube).
  - `status_counts`, `error_groups`, `oldest_wait_minutes` kullanıcı kapsamına ve aktif `scope`'a (`live`/`archive`/`all`) bağlandı; hata grupları `explain_delivery_failure` ile çevrildi.
  - `_channel_info()` `kurum_id` kapsamına alındı ve N+1 sorgusu `cfg_map` ile giderildi.
  - `_locked_item()` ve `retry_failed_message()` `Message` satırını kilitledi; iptal edilmiş kampanya, `locked_at`, belirsiz gönderim ve sağlayıcı çağrısı başlamış `PENDING`/`SENDING` koruma kuralları eklendi.
  - `archive_old_failures()` yalnız `locked_at__isnull=True` ve `attempt_count__gte=F('max_attempts')` kayıtları siliyor.
- [dashboard_service.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/application/dashboard_service.py)
  - Eksik `SOURCE_LABELS` eklendi; soft-delete hariç tutuldu; `AWAITING_REPLY` `waiting` dışına alındı; `unanswered` `first_unanswered_at__isnull=False` olarak düzeltildi.
  - `reply_stats` çift kwarg hatası zincir `.filter()` ile düzeltildi; 30 günlük pencere ve deterministik sıralama eklendi.
  - `sla_aging` tek SQL `aggregate()` sorgusuna alındı; `accounts` şube kapsamına ve tam `inactive_accounts` sayımına geçirildi; `failed_archive` ve `contact_phone` alanları eklendi.
  - Uyarı bağlantıları konsolide `?view=queue` rotalarına yönlendirildi.
- [sla_service.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/application/sla_service.py): Aday başına `transaction.atomic()` + `select_for_update(skip_locked=True)` ve durum yeniden doğrulaması eklendi.
- [repository.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/infrastructure/repository.py): `mark_sent()`, `defer_item()`, `mark_failed()` eşzamanlı `CANCELLED` durumunu ezmeden yetim kuyruk satırını temizliyor.
- [chat_actions.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/interfaces/views/chat_actions.py): `MessageRetryView` `PermissionError` → `403`.
- [queue.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/interfaces/views/queue.py) & [_context.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/interfaces/views/_context.py): Non-dict `request.data` gövdeleri (`[]` vb.) için güvenli kontrol (`hasattr(request.data, 'get')` / `isinstance`).
- [models.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/domain/models.py) & [0039_message_dir_status_created_indexes.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/communication/migrations/0039_message_dir_status_created_indexes.py): `comm_msg_dir_created_idx` ve `comm_msg_status_created_idx` migrasyonu oluşturuldu ve Docker dev DB'ye uygulandı (`OK`).

## Frontend & Tasarım Sistemi

- [KuyrukClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/kuyruk/KuyrukClient.tsx): `.ipanel` sarmalayıcısı, `.qpage-kpis` + aksan sınıfları + `is-active`/`aria-pressed`, `AuraSelect`, `formatPhone`, kırpılmış markdown temizliği, `useSearchParams()` doğrulamalı başlatma, `3k-context-changed` + hedefli `storage`, `cancelled` hesap iptali, sessiz yoklamada hata koruma, `busy` onay kilidi, `"Toplam kuyruk"` filtre sıfırlama, opsiyonel `onToast`, tam WCAG nitelikleri.
- [kuyruk.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/kuyruk/kuyruk.css): Responsive `5→3→2→1` KPI ızgarası, tablet/muhasebe tablo kırılım iyileştirmeleri (`min-width: 780px` → `0` `<=1200px`), `.qpage-cell-primary { min-width: 138px; }` ve telefon `nowrap`.
- [IletisimPanelClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/panel/IletisimPanelClient.tsx): `by_coach_reply_time` null guard, `formatPhone`, hedefli `storage`, akıllı `"Tümü"` arşiv linki (`scope=archive`), `tr-TR` sayı biçimi, `<h2>` kart başlıkları, `role="progressbar"` / `role="alert"` / `role="status"`.
- [panel-charts.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/panel/panel-charts.tsx) & [iletisim-panel.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/panel/iletisim-panel.css): Koyu tema Donut `isAnimationActive={false}`, Trend legend (`tr-TR`), Aging `width={78}` + `<LabelList>`, `prefers-reduced-motion`, ölü değişken temizliği.
- [CampaignExplorer.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/bulk-send/CampaignExplorer.tsx) & [campaign-history-v2.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/bulk-send/history/campaign-history-v2.css): Muhasebe'de tek `<h1>` (`h2.cdl-title-heading`), `KuyrukClient`'a `onToast`, `.cdl-mode-switch` yatay kaydırma + `.cdl-mode-btn { flex: 0 0 auto; }`.
- [CommDialog.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/communication/CommDialog.tsx): `disableDismiss={busy}`.
- [communication.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/communication/communication.css): `.comm-alert` açık/koyu tema, `.comm-status-badge` koyu tema varyantları, `.comm-pagination` koyu tema + `flex-wrap: wrap`, 5 ölü CSS bloğu temizlendi.
- [communication-api.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/lib/communication-api.ts): `MESSAGE_STATUS_LABELS` Başlık düzeni, `communicationPortalPaths` konsolide rotaları, `failed_archive` ve `contact_phone` tipleri.
- [kuyruk/page.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/iletisim/kuyruk/page.tsx) & [muhasebe/iletisim/kuyruk/page.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/muhasebe/iletisim/kuyruk/page.tsx): Redirect sırasında query paramlarını koruma.

## Test ve Doğrulama Çıktıları

- **Django Test Paketi:** `43/43 OK` (`test_dashboard`, `test_delivery_sla_hardening`, `test_queue_monitor`, `test_queue_recovery`, `test_queue_dashboard_audit_fixes`; `0` system check uyarısı).
  - İlk 43'lük koşu (`task-7247`): `33/33` mevcut test + `9/10` yeni test geçti.
  - `_context.py` düzeltmesi sonrası `test_queue_dashboard_audit_fixes` (`task-7267`): **`10/10 OK`** (`0.169s`).
- **TypeScript (`npx tsc --noEmit`):** **`0`** kaynak hatası (önceden var olan `.next/types/app/api/sentry-test/route.ts` hariç).
- **Migrasyon:** `0039_message_dir_status_created_indexes` uygulandı (`OK`).

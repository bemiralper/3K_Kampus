# 01 — Envanter ve Mimari (`Kuyruk` · `Özet & SLA`)

**Kapsam:** Gönderim Takibi içindeki canlı kuyruk ve operasyon özeti ekranları (MOD 2 — Denetim ve Düzeltme).  
**Tarih:** 26 Aralık 2026  
**Gizlilik Notu:** Tüm öğrenci/veli adları, telefon numaraları ve gizli anahtarlar maskelenmiştir (`0XXX XXX XX XX`).

## 1. Rotalar ve Yönlendirmeler

| Portal | URL | Durum | Not |
|---|---|---|---|
| Admin | `/admin/iletisim/kampanyalar?view=queue` | Aktif | Gömülü `KuyrukClient` (`portal="admin"`) |
| Admin | `/admin/iletisim/kampanyalar?view=overview` | Aktif | Gömülü `IletisimPanelClient` |
| Muhasebe | `/muhasebe/iletisim/kampanyalar?view=queue` | Aktif | Gömülü `KuyrukClient` (`portal="muhasebe"`) |
| Admin (legacy) | `/admin/iletisim/kuyruk` | Redirect | Query paramlarını (`?status=...&scope=...`) koruyarak `?view=queue`'ya yönlendirir |
| Muhasebe (legacy) | `/muhasebe/iletisim/kuyruk` | Redirect | Query paramlarını koruyarak Muhasebe `?view=queue`'ya yönlendirir |

## 2. Frontend Envanteri

| Dosya | Rol |
|---|---|
| `frontend/app/admin/iletisim/kuyruk/KuyrukClient.tsx` | Canlı kuyruk (`Aktif kuyruk` / `Eski hatalar`), KPI kartları, hata türü grupları, `AuraSelect` filtreler, `formatPhone`, onay modalı |
| `frontend/app/admin/iletisim/kuyruk/kuyruk.css` | Responsive `5→3→2→1` KPI ızgarası, aksan sınıfları, mobil kart-satır tablo düzeni, koyu tema |
| `frontend/app/admin/iletisim/panel/IletisimPanelClient.tsx` | Canlı SLA/trafik özeti, uyarı şeritleri, 6 KPI kartı, kısayollar, koç yükü, başarısız gönderimler, WhatsApp hatları |
| `frontend/app/admin/iletisim/panel/iletisim-panel.css` | `--ip-*` tasarım tokenları (Açık & Koyu tema), KPI/kart/grafik/iskelet stilleri, `prefers-reduced-motion` |
| `frontend/app/admin/iletisim/panel/panel-charts.tsx` | Recharts tabanlı `TrendChart`, `HoursChart`, `DonutChart`, `AgingChart` |
| `frontend/components/bulk-send/CampaignExplorer.tsx` | `Gönderim Takibi` üst kabuğu (`Toplu gönderimler · Otomatik & tekil · Kuyruk · Özet & SLA`) |
| `frontend/components/bulk-send/history/campaign-history-v2.css` | `.cdl-mode-switch` sekme şeridi ve ortak başlık stilleri |
| `frontend/components/communication/CommDialog.tsx` | `CommConfirmDialog` (portal, Escape, `disableDismiss={busy}`) |
| `frontend/components/communication/communication.css` | `.comm-alert`, `.comm-status-badge` (Açık & Koyu tema), `.comm-pagination` |
| `frontend/lib/communication-api.ts` | API istemcisi, `communicationPortalPaths`, `MESSAGE_STATUS_LABELS`, `CommunicationDashboardData` tipleri |

## 3. Backend ve Veri Katmanı Envanteri

| Dosya | Rol |
|---|---|
| `backend/apps/communication/application/queue_monitor_service.py` | Kuyruk listeleme, departman/şube kapsamı, `status_counts`, `error_groups`, `retry_queue_item`, `retry_failed_message`, `cancel_queue_item`, `archive_old_failures` |
| `backend/apps/communication/application/dashboard_service.py` | `build_communication_dashboard()`, `SOURCE_LABELS`, SLA yaşlandırma, koç yük/yanıt süresi, son başarısızlar, hat sağlığı |
| `backend/apps/communication/application/sla_service.py` | `check_and_mark_needs_support()` — `select_for_update(skip_locked=True)` ile atomik SLA ihlal geçişi |
| `backend/apps/communication/infrastructure/repository.py` | `OutboundQueueRepository.mark_sent()`, `defer_item()`, `mark_failed()` |
| `backend/apps/communication/interfaces/views/queue.py` | `GET /api/communication/queue/`, `POST /queue/archive/`, retry/cancel endpoint'leri |
| `backend/apps/communication/interfaces/views/chat_actions.py` | `MessageRetryView` (`PermissionError` → `403`) |
| `backend/apps/communication/interfaces/views/_context.py` | `resolve_kurum_id()` / `resolve_kurum_and_sube()` |
| `backend/apps/communication/domain/models.py` | `Message` bileşik indeksleri (`comm_msg_dir_created_idx`, `comm_msg_status_created_idx`) |
| `backend/apps/communication/migrations/0039_message_dir_status_created_indexes.py` | İndeks migrasyonu (uygulandı: `OK`) |
| `backend/apps/communication/tests/test_queue_dashboard_audit_fixes.py` | P0/P1/P2 regresyon test paketi (`10` test) |

## 4. Veri Akışı Özeti

- **Kuyruk İzleme:** `KuyrukClient` → `GET /api/communication/queue/` (`15 sn` görünür sekme yoklaması + `3k-context-changed` / `storage`) → `_base_qs()` (şube) → `_apply_user_scope()` (departman/hesap/oluşturucu) → `_apply_scope()` (`live` 14g / `archive` 14g+ / `all`) → serileştirme + `explain_delivery_failure`.
- **Özet & SLA:** `IletisimPanelClient` → `GET /api/communication/dashboard/` (`20 sn` yoklama + bağlam olayı) → soft-delete hariç `Conversation`/`Message` SQL `aggregate()` sorguları → 14g trend, 7g yoğun saat, departman/teslimat donut, SLA yaşlandırma, koç yük/yanıt süresi, son başarısızlar.

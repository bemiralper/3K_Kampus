# 02 — Tespit Edilen Hatalar (`Kuyruk` · `Özet & SLA`)

**Denetim Yöntemi:** 3 paralel salt okunur denetim (Backend, Frontend, Canlı Tarayıcı QA) + Regresyon test doğrulaması.  
**Toplam:** 8 P0 · 10 P1 · 9 P2 · 5 P3 bulgu tespit edildi ve düzeltildi (ekstra test sırasında yakalanan 2 gerçek üretim hatası dahil).

## P0 — Kritik Güvenlik, Veri Bütünlüğü ve Çalışma Hataları

| ID | Katman | Bulgu | Etki |
|---|---|---|---|
| **P0-1** | Backend | `queue_monitor_service.py`: `_apply_user_scope()` eksikti; `ACCOUNTING` mali kuyruk kayıtları ve global `status_counts` / `error_groups` tüm yetkili kullanıcılara sızabiliyordu. | Mali gizlilik ve RBAC ihlali |
| **P0-2** | Backend | `_base_qs()` şube filtresindeki gevşek `OR` koşulu nedeniyle `conversation.sube_id` başka şubedeyken `campaign.sube_id` üzerinden çapraz şube kaydı dönebiliyordu. | Çok şubeli veri izolasyonu açığı |
| **P0-3** | Backend | `cancel_queue_item()` sağlayıcı çağrısı başlamış `SENDING` kaydını iptal edebiliyordu; `mark_sent()`, `defer_item()`, `mark_failed()` eşzamanlı `CANCELLED` durumunu ezebiliyordu; iptal edilmiş kampanya / kilitli kayıt yeniden denenebiliyordu. | Çift gönderim ve tutarsız mesaj durumu |
| **P0-4** | Backend | *(Test sırasında yakalandı)* `queue_monitor_service.py` içinde hatalı `apps.communication.application.department_access` import'u (`ModuleNotFoundError`); doğrusu `coach_scope.visible_departments_for_user`. | Kuyruk API'sinin 500 vermesi |
| **P0-5** | Backend | `error_groups` aktif `scope` (`live` / `archive`) ayrımını yok sayıyor ve ham hata metinlerini çevirmeden grupluyordu. | Yanlış filtreleme ve teknik hata sızıntısı |
| **P0-6** | Frontend | `KuyrukClient` `.ipanel` sarmalayıcısını içermediği için `--ip-*` CSS değişkenleri tanımsız kalıyordu; 5 KPI kartı şeffaf/bozuk görünüyordu. | Görsel kırılma (Açık & Koyu tema) |
| **P0-7** | Frontend | Koyu temada Recharts Donut halkası varsayılan animasyon nedeniyle görünmez kalabiliyordu; `IletisimPanelClient` içinde `by_coach_reply_time.find()` null guard eksikti. | Grafik veri kaybı / olası runtime crash |
| **P0-8** | Frontend | `.cdl-mode-switch` sekmeleri `320px–390px` genişlikte `flex-shrink: 0` olmadığı için sıkışıp üst üste biniyordu. | Mobilde erişilemez navigasyon |

## P1 — Yüksek Öncelikli Fonksiyonel, Yarış Durumu ve Tema Hataları

| ID | Katman | Bulgu |
|---|---|---|
| **P1-1** | Backend | `dashboard_service.py`: `last_reply_at__gte` çift kwarg `SyntaxError` (uygulanan düzenleme anında yakalandı ve zincir `.filter()` ile düzeltildi). |
| **P1-2** | Backend | `_context.py`: `resolve_kurum_id()` `request.data` liste/non-dict geldiğinde `AttributeError` (HTTP 500) üretiyordu (`test_p1_4` ile yakalandı). |
| **P1-3** | Backend | `queue.py`: `request.data.get('days')` dict dışı gövdede patlayabiliyordu. |
| **P1-4** | Backend | `MessageRetryView.post()` `PermissionError`'ı `403` olarak yakalamıyordu; geçersiz UUID filtreleri doğrulamadan sorguya giriyordu. |
| **P1-5** | Backend | `archive_old_failures()` kilitli veya deneme hakkı tükenmemiş kayıtları da silebiliyordu. |
| **P1-6** | Backend | `dashboard_service.py`: `accounts` şube filtresine uymuyordu ve `inactive_accounts` yalnızca ilk 12 satırdan sayılıyordu. |
| **P1-7** | Backend | `sla_service.py`: `check_and_mark_needs_support()` kilit kullanmadığı için eşzamanlı cron koşularında mükerrer SLA olayı/bildirimi üretebiliyordu. |
| **P1-8** | Backend | `dashboard_service.py`: soft-delete (`deleted_at__isnull=False`) sohbetler KPI/grafiklere dahil ediliyordu. |
| **P1-9** | Frontend | `CommConfirmDialog` `busy` durumunda dışarı tıklama / Escape ile kapanabiliyordu; sessiz yenileme aktif işlem hatasını siliyordu; çift toast riski vardı; `3k-context-changed` + hedefli `storage` yenilemesi eksikti. |
| **P1-10** | Frontend | `Son başarısız gönderimler` → `"Tümü"` linki aktif kuyrukta `0`, arşivde `15` kayıt varken boş `Aktif kuyruk` ekranına gidiyordu; koyu tema durum rozetleri parlak pastel kalıyordu; bare `.comm-alert` stilsizdi. |

## P2 — Erişilebilirlik, Responsive ve Standart Uyumsuzlukları (`AGENTS.md`)

- `KuyrukClient` içinde 2 ham `<select>` → `AuraSelect` ile değiştirildi.
- Ham `+90...` telefon numaraları (`KuyrukClient` ve `IletisimPanelClient`) → `formatPhone` (`0XXX XXX XX XX`) ile standartlaştırıldı.
- `MESSAGE_STATUS_LABELS` küçük harfli (`"başarısız"`) → Başlık düzeni (`"Başarısız"`).
- Mesaj önizlemesinde kalan ham WhatsApp markdown işaretleri (`*`, `_`, `~`, kırpılmış satır başı `*`) temizlendi.
- Kuyruk KPI ızgarası `320px–480px`'te 5 sütuna sıkışıyordu → `5→3→2→1` responsive ızgara.
- Muhasebe portalında çift `<h1>` (`h1Count = 2`) → `CampaignExplorer` Muhasebe modunda `<h2>` kullanacak şekilde düzeltildi (`h1Count = 1`).
- `1024px` Admin / `1440px` Muhasebe `İşlemler` sütunu taşma riski → `kuyruk.css` breakpoint ve `min-width` ayarlandı.
- Aging chart `"30–60 dk"` etiketi iki satıra kırılıyordu ve değer etiketleri eksikti; Trend chart legend'ı eksikti.
- Erişilebilirlik: `scope="col"`, non-empty `İşlemler` başlığı, `role="tablist"/"tab"/"aria-selected"`, `aria-pressed`, `role="alert"`, `role="status"`, `role="progressbar"`, `role="img"`, `<h2>` kart başlıkları.

## P3 — Kod Temizliği, Performans ve Ölü CSS/Yol

- `Message` tablosuna `comm_msg_dir_created_idx` ve `comm_msg_status_created_idx` indeksleri eklendi (`0039`).
- `dashboard_service.py`: `sla_aging` Python döngüsü tek SQL `aggregate()` sorgusuna alındı; `SOURCE_LABELS` eksik anahtarları tamamlandı (`yoklama_bildirim`, `campaign`, `manual`, vb.).
- `queue_monitor_service.py`: `_channel_info()` `kurum_id` kapsamlı ve toplu `cfg_map` sorgusuyla N+1 giderildi.
- `communication.css`: kullanılmayan `.comm-queue-status-pill*`, `.comm-dash-refresh-meta`, `.comm-dash-list`, `.comm-dash-empty`, `.comm-dash-hint` kuralları silindi.
- `iletisim-panel.css`: kullanılmayan 4 CSS değişkeni kaldırıldı.
- `communicationPortalPaths`, legacy redirect query param aktarımı ve `kampanyalar/page.tsx` metadata başlıkları güncellendi.

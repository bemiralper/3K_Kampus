# Sistem Yönetimi Modülü — Uçtan Uca Denetim ve Düzeltme Raporu (MOD 2)

**Tarih:** 2026-12-27  
**Mod:** MOD 2 (Denetim ve Doğrulanmış Düzeltme) + MOD 3 (Aura Soft Glass + Koyu Tema + Modern Onay Modalı + Arama/Filtre/Sayfalama).  
**Kapsam:** `frontend/app/admin/sistem-yonetimi/**`, `frontend/components/sistem-yonetimi/**`, `frontend/lib/sistem-yonetimi-api.ts` ve `backend/apps/sistem_yonetimi/**`.

---

## 1. Modül Envanteri

### Frontend
- **Sayfa:** `/admin/sistem-yonetimi` (`layout.tsx`, `page.tsx`) — URL `?tab=` ile 11 sekme (`Genel Durum`, `Sistem Sağlığı`, `Servisler`, `Log Merkezi`, `Hata Merkezi`, `Arka Plan Görevleri`, `Audit Log`, `Performans`, `Depolama`, `Günlükler`, `Ayarlar`).
- **Bileşenler:** [SistemYonetimiClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/sistem-yonetimi/SistemYonetimiClient.tsx) (971 satır), [sistem-yonetimi.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/sistem-yonetimi/sistem-yonetimi.css).
- **API İstemcisi:** [sistem-yonetimi-api.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/lib/sistem-yonetimi-api.ts).

### Backend (`backend/apps/sistem_yonetimi/`)
- **API (`interfaces/urls.py`, 17 uç):** `dashboard/`, `health/`, `alerts/`, `services/`, `logs/sources/`, `logs/`, `logs/download/`, `errors/`, `errors/<id>/`, `jobs/`, `jobs/runs/<id>/`, `audit/`, `timeline/`, `performance/`, `storage/`, `settings/`, `maintenance/`.
- **Modeller (`domain/models.py`):** `SystemSettings`, `SystemMetricSample`, `SystemErrorEvent`, `SystemAuditLog`, `SystemTimelineEvent`, `SystemJobRun`, `SystemAlertState`.
- **Servisler & Toplayıcılar:** `alerts.py`, `audit.py`, `cron_health.py`, `dashboard.py`, `data_retention.py`, `jobs.py`, `maintenance_control.py`, `service_control.py`, `collectors/{host,postgres,storage,systemd,logs,explanations}.py`, `middleware.py`.
- **Testler:** 6 test dosyası — **40 test** (`test_audit_regressions.py` bu denetimde 7 yeni regresyon testiyle eklendi).

### Veri Akışı
```mermaid
flowchart LR
  UI["/admin/sistem-yonetimi (11 sekme)"] --> API["sistem-yonetimi-api.ts"]
  API --> Views["interfaces/views.py"]
  Views --> Perm["api_permission_required"]
  Perm --> Svc["services/{dashboard,alerts,jobs,service_control,maintenance_control}"]
  Svc --> Col["collectors/{host,postgres,systemd,storage,logs}"]
  Svc --> DB["PostgreSQL (7 tablo)"]
```

### Kapsam Dışı Bırakılan Kriterler
- Modül amacıyla ilgisiz: Etüt planlama/çakışma/yoklama/hak limitleri, WhatsApp/SMS bildirim akışları, öğrenci/veli ekranları.
- Doğrulanamayan alanlar: Canlı Docker/production sunucusunda `systemctl` servis yeniden başlatma, Nginx bakım modu reload ve 320–2560 px gerçek tarayıcı turu bu oturumda yapılmamıştır.

---

## 2. Yetkilendirme Matrisi

| Uç Grup | İzin | Not |
| --- | --- | --- |
| `dashboard/`, `health/`, `alerts/`, `logs/sources/`, `logs/`, `errors/` (GET), `jobs/` (GET), `audit/`, `timeline/`, `performance/`, `storage/`, `settings/` (GET), `maintenance/` (GET) | `sistem_yonetimi.read` \| `manage` \| `sistem.admin` | ✅ |
| `logs/download/` (GET) | `sistem_yonetimi.manage` \| `sistem.admin` | ✅ **Bu denetimde kapatıldı** (önceden `write_codes` GET üzerinde çalışmadığı için salt-okunur `read` kullanıcısı 5 MB ham log indirebiliyordu!) |
| `services/` (POST), `maintenance/` (POST) | `sistem_yonetimi.ops` \| `sistem.admin` (+ onay metni) | ✅ |
| `errors/<id>/` (PATCH), `jobs/` (POST), `settings/` (PUT) | `sistem_yonetimi.manage` \| `sistem.admin` | ✅ |

---

## 3. P0–P4 Bulgular ve Uygulanan Düzeltmeler

| ID | Öncelik | Konum | Bulgu | Uygulanan Düzeltme |
| --- | :---: | --- | --- | --- |
| **SY-01** | **P0** | `interfaces/views.py:135` | `logs_download_view` `GET` metodunda `write_codes` kullanıyordu; `shared/permissions.py` yalnız yazma metotlarında `write_codes` baktığı için salt-okunur `read` kullanıcıları ham 5 MB log indirebiliyordu; indirme audit'e yazılmıyordu | `@api_permission_required('sistem_yonetimi.manage', 'sistem.admin')` olarak sıkılaştırıldı + `write_audit(action='log_download')` eklendi |
| **SY-02** | **P1** | `interfaces/views.py:216` | `error_detail_view` PATCH herhangi bir `status` dizisini kabul ediyor ve `update_fields=['status', 'last_seen_at']` nedeniyle eski hatayı kapatırken `last_seen_at`'i `now()` yapıp **yanlış "Yüksek hata oranı" alarmı** tetikliyordu | `VALID_ERROR_STATUSES = {'open', 'resolved', 'ignored'}` doğrulaması eklendi; yalnız `update_fields=['status']` güncelleniyor |
| **SY-03** | **P1** | `interfaces/views.py:345` | `settings_view` PUT geçersiz sayısal girdide `500`, `poll_interval_sec=0/-5`, `disk_warn >= disk_critical` gibi bozuk eşikleri kabul ediyordu | Sayısal tip + sınır doğrulaması (`poll_interval_sec: 5..3600`, `disk_warn < disk_critical`, vb.) eklendi; frontend'de `Math.max(5, ...)` ile korundu |
| **SY-04** | **P1** | `interfaces/views.py:118` | `logs_view` `?offset=abc` veya negatif offset ile `500 ValueError` veriyordu | `try/except ValueError` + negatif kontrolü (`400`) eklendi |
| **SY-05** | **P1** | `services/dashboard.py`, `services/alerts.py`, `interfaces/views.py` | `/dashboard/` ve `/health/` isteklerinde tüm sağlık kontrolleri **iki kez** (once `run_health_checks`, sonra `evaluate_alerts` içinde tekrar) çalıştırılıyordu | `evaluate_alerts(health_results=...)` parametresi eklendi; her istekte kontroller yalnız **1 kez** çalışır |
| **SY-06** | **P1** | `services/dashboard.py:259` | `metrics_series` `order_by('collected_at')[:5000]` ile **en eski** 5.000 örneği getiriyordu (30 günlük görünümde güncel veriler grafikten düşüyordu) | `order_by('-collected_at')[:5000]` + `reverse()` ile en güncel 5.000 nokta kronolojik sırayla döndürülüyor |
| **SY-07** | **P1** | `services/jobs.py` | Aynı `job_code` için eşzamanlı ikinci çalıştırma engellenmiyordu; worker thread'lerde `close_old_connections()` çağrılmıyordu | `status=RUNNING` kontrolü eklendi; thread başında ve `finally` bloğunda `close_old_connections()` çağrılıyor |
| **SY-08** | **P1** | `services/dashboard.py:217` | `record_error_event` `occurrence_count += 1` atomik değildi | Atomik `F('occurrence_count') + 1` güncellemesine geçildi |
| **SY-09** | **P1** | `interfaces/views.py`, `collectors/logs.py` | `services_view`/`jobs_view` beklenmeyen exception'ları `400` + ham `str(exc)` olarak sızdırıyordu; `logs.py` `OSError` mesajında dosya yolunu sızdırıyordu ve CRLF satırlarında byte offset kayıyordu | `ValueError → 400`, diğer hatalar `logger.exception` + genel Türkçe `500`; `logs.py` `splitlines(keepends=True)` ve genel `OSError` mesajı |
| **SY-10** | **P1** | `SistemYonetimiClient.tsx` | `patchError` sonucu kontrol edilmeden sahte `"Çözüldü"` / `"Yok sayıldı"` state güncellemesi yapılıyordu (`403`/`500` sessizce yutuluyordu) | `res.success` kontrolü, `busy` çift-tık koruması ve hata/başarı bildirimi eklendi |
| **SY-11** | **P2** | `SistemYonetimiClient.tsx` | Log Merkezi'ndeki **"Yenile"** butonu `loadTabData('logs')` çağırdığı için **hiçbir şey yapmıyordu**; `fetchLogs` hataları yutuluyordu; `liveLogs` yarış durumuna açıktı; `<p className="sistem-card-header p">` sınıf adı hatalıydı | `loadLogs()` + `logReqSeq` yarış koruması eklendi; Yenile butonu ve hata gösterimi düzeltildi; sınıf hatası giderildi |

---

## 4. MOD 3 Kapsamında Tamamlanan İyileştirmeler

- **Aura Soft Glass + Koyu Tema:** [sistem-yonetimi.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/sistem-yonetimi/sistem-yonetimi.css) tamamen `#0061A6` / `#0284c7`, açık/koyu tema (`html[data-admin-theme="dark"]`) ve Safari `appearance: none` buton korumalarıyla yenilendi.
- **Eski tarayıcı uyarı kutuları kaldırıldı:** `window.prompt` (servis başlat/durdur/yeniden başlat, bakım modu aç/kapat) ve `window.confirm` (görev çalıştır) yerine `AuraActionModal` eklendi (klavye `Escape`/`Enter`, yazılı onay metni doğrulama).
- **Modern açılır menüler:** Tüm ham `<select>` etiketleri `PortalSelect` bileşenine taşındı (`grep`: **0 eşleşme**).
- **Arama, filtreleme ve sayfalama (Önceki / Sonraki):**
  - *Hata Merkezi:* mesaj/tür/modül arama + durum filtresi (`Açık`, `Çözülenler`, `Yok sayılanlar`, `Tümü`) + sayfalama.
  - *Audit Log:* açıklama/işlem/modül arama + backend `modules` listesinden dinamik modül filtresi + sayfalama.
  - *Günlükler:* başlık/detay arama + kategori filtresi + sayfalama.
  - Backend [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/interfaces/views.py) içinde `Q(...)` çok alanlı arama, `all` durumu ve `modules` listesi eklendi.

### Kalan Düşük Öncelikli Öneriler
1. **[P3]** `collectors/systemd.py` içindeki `ActiveEnterTimestamp` parse işleminin sunucu saat dilimi farkına dayanıklı hâle getirilmesi.
2. **[P3]** `settings` ekranındaki `ops_enabled` anahtarının ortam kilidinden (`SISTEM_YONETIMI.ops_enabled`) ayrı gösterilmesi.

---

## 5. Puanlama (Yalnızca Uygulanabilir ve Doğrulanmış Kategoriler)

| Kategori | Önce | MOD 2 | MOD 3 Sonrası | Not |
| --- | :---: | :---: | :---: | --- |
| Yetkilendirme & Veri Gizliliği | 60 / 100 | 88 / 100 | **88 / 100** | `logs/download` `GET` açığı kapatıldı, indirme audit'e yazılıyor, ham hata sızıntıları giderildi |
| İş Kuralları & Veri Bütünlüğü | 68 / 100 | 88 / 100 | **88 / 100** | Hata `status` allowlist, `last_seen_at` korunumu, ayar sınırları, eşzamanlı job kilidi, atomik sayaç |
| Performans & Ölçeklenebilirlik | 68 / 100 | 85 / 100 | **85 / 100** | `/dashboard/` ve `/health/` 2× sağlık probe tekrarı kaldırıldı, 30 günlük grafik en güncel 5.000 noktayı alıyor |
| Hata Yönetimi & Dayanıklılık | 62 / 100 | 86 / 100 | **90 / 100** | Sahte başarılı `patchError`, ölü log Yenile butonu, `offset` `500`, `liveLogs` ve arama/sayfalama yarışları giderildi |
| Görsel Tasarım & Tema Uyumu | 65 / 100 | 65 / 100 | **90 / 100** | Aura Soft Glass, koyu tema, `PortalSelect`, `AuraActionModal`, `lucide-react` ikonlar |
| **GENEL ORTALAMA** | **64.6 / 100** | **82.4 / 100** | **88.2 / 100** | *Yukarıdaki uygulanabilir 5 kategorinin eşit ağırlıklı ortalamasıdır.* |

---

## 6. Doğrulama Sonuçları

- `grep -rnE "window\.prompt|window\.confirm|\balert\(|<select(\s|$)" frontend/components/sistem-yonetimi/ frontend/app/admin/sistem-yonetimi/` → **0 eşleşme (`CLEAN`)**
- `cd frontend && npx tsc --noEmit` → **0 hata**
- `cd frontend && npx next lint --file components/sistem-yonetimi/SistemYonetimiClient.tsx` → **`✔ No ESLint warnings or errors`**
- `cd backend && DJANGO_ENV=test python3 manage.py test apps/sistem_yonetimi` → **`Ran 40 tests in 5.258s — OK`** (33 mevcut + 7 yeni regresyon testi)

### Değiştirilen Dosyalar
- [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/interfaces/views.py)
- [alerts.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/services/alerts.py)
- [dashboard.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/services/dashboard.py)
- [jobs.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/services/jobs.py)
- [logs.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/collectors/logs.py)
- [test_audit_regressions.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/sistem_yonetimi/tests/test_audit_regressions.py)
- [SistemYonetimiClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/sistem-yonetimi/SistemYonetimiClient.tsx)

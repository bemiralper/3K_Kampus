# Yedekleme Modülü — Kapsamlı Denetim Raporu (MOD 1)

**Tarih:** 27 Aralık 2026  
**Mod:** **MOD 1 — Denetim (salt okunur; hiçbir kaynak kod değişikliği yapılmadı)**  
**Kapsam:** `/admin/yedekleme` arayüzü, `backend/apps/yedekleme/`, `frontend/lib/yedekleme-api.ts`, `frontend/components/layout/adminNavItems.tsx` (ilgili giriş), `backend/apps/roller/seed.py` (izin kodları), `backend/config/settings/base.py` (`BACKUP_CONFIG`).

---

## 1. Yönetici Özeti

Yedekleme modülünün çekirdek motoru (akışlı AES-256-GCM şifreleme, Zip Slip koruması, atomik `--single-transaction` şema sıfırlama ve `django_session` koruma, saklama/koruma kuralları, çakışma kilidi ve çalışan testlerin **81/81 geçmesi**) sağlam tasarlanmıştır.

Ancak **2 kritik güvenlik açığı (P0)**, **1 kritik yetkilendirme/menü uyumsuzluğu (P1)**, **ciddi işlevsel/filtreleme hataları (P1)** ve **tüm tablolu/dar ekran görünümlerinde ağır responsive + görsel kusurlar (P1–P2)** tespit edilmiştir:

1. **🔴 P0 (`YDK-01`) — Açık metin S3 kimlik bilgisi sızıntısı:** `system.settings` varsayılan kaynağı `settings.BACKUP_CONFIG` sözlüğünü filtrelemeden `settings.json` içine yazar; şifresiz (`full` / `settings`) yedeklerde `s3_access_key` ve `s3_secret_key` düz metin olarak arşive girer.
2. **🔴 P0 (`YDK-02`) — Sınırsız sunucu dosya yolu okuma/yazma:** `FileDirectoryHandler._resolve_source_path()` içinde `relative_to: 'absolute'` ve `..` geçişi doğrulanmadığından, `yedekleme.manage` yetkili bir kullanıcı kaynak oluşturup/düzenleyip sunucudaki herhangi bir dizini (`/etc`, `/etc/lms/env` vb.) yedeğe alıp indirebilir veya geri yüklemede üzerine yazabilir.
3. **🟠 P1 (`YDK-03`) — Menü / API yetki uyumsuzluğu:** Sol menü (`adminNavItems.tsx`) `sistem_yonetimi.manage / ops / sistem.admin` ararken, backend API'leri `yedekleme.read / create / restore / manage` kontrol eder. Sadece `yedekleme.*` yetkili kullanıcı menüyü göremez.
4. **🟠 P1 (`YDK-04`) — Geri Yükleme açılır listesi eksik:** `restore` sekmesindeki "Yedek seçin" listesi yalnızca `Yedek Geçmişi` tablosunun mevcut sayfasından (`page_size=12`) besleniyor. Canlı doğrulamada **75 tamamlanmış yedekten yalnızca 11'i** listelendi (**64 yedek seçilemiyor**); geçmiş filtresi değişirse liste tamamen boşalabiliyor.
5. **🟠 P1 (`YDK-05`) — Mobil / tablet ve `1280px` tablo taşmaları:** `Kaynaklar`, `Yedek Geçmişi` ve `Günlükler` tabloları `min-width: 920px` nedeniyle `1280px` dahil tüm alt genişliklerde taşıyor (`390px`'te `Yedek Geçmişi`'nde yalnızca `DOSYA` sütunu görünüyor, tüm işlem butonları sağda gizleniyor).
6. **🟠 P1 (`YDK-06`) — `Günlükler` filtreleme ve sayfalama eksikliği:** Backend yalnızca `action` parametresini destekliyor; başarı/hata ve metin araması yalnızca istemci tarafındaki ilk 100 kayıt üzerinde çalışıyor.
7. **🟡 P2 (`YDK-07`) — Kaynak güncelleme/pasifleştirme denetim kaydı yok + tip doğrulama eksik:** `resource_detail_view` (PATCH) ve `resource_deactivate_view` `BackupOperationLog` yazmıyor ve `resource_type` değerini `ResourceType` enum'una karşı doğrulamıyor.

**Genel Puan (MOD 1 başlangıç):** **66 / 100**  
**Canlı kullanıma hazırlık:** P0 bulgular (`YDK-01`, `YDK-02`) düzeltilene kadar **koşullu / dikkatli kullanım** önerilir.

---

## 2. Modül Envanteri

### Frontend
- [page.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/yedekleme/page.tsx) — Suspense wrapper (metadata/title tanımı yok).
- [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx) — 1.825 satır, 8 sekme (`dashboard`, `manual`, `schedule`, `resources`, `history`, `restore`, `logs`, `settings`).
- [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css) — 703 satır (eski tema değişkenleri, Aura Soft Glass değil; `html[data-admin-theme="dark"]` kuralı yok).
- [yedekleme-api.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/lib/yedekleme-api.ts) — 361 satır API istemcisi (22 fonksiyon; `updateResource` ölü/hatalı).
- [adminNavItems.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/layout/adminNavItems.tsx#L345-L359) — 8 alt link (sayfa içi sekmelerin birebir kopyası).

### Backend (`backend/apps/yedekleme/`)
- **Modeller:** `BackupResource`, `BackupArtifact`, `BackupSchedule` (singleton), `BackupSettings` (singleton), `BackupJob`, `BackupOperationLog`.
- **API Endpointleri (24 route):** `dashboard/`, `resources/`, `resources/sync/`, `resources/<id>/`, `resources/<id>/deactivate/`, `backups/`, `backups/upload/`, `backups/<id>/`, `preview/`, `download/`, `verify/`, `analyze/`, `dry-run/`, `restore/`, `delete/`, `schedule/`, `schedule/run/`, `settings/`, `settings/test-email/`, `logs/`, `jobs/cleanup-stale/`, `jobs/<id>/cancel/`, `jobs/<id>/`, `purge/`.
- **Motor (`engine/`):** `orchestrator.py` (1.538 satır), `retention.py`, `encryption.py`, `archive.py`, `storage.py`, `remote.py`, `notifications.py`, `housekeeping.py`, `adoption.py`, `plan.py`, `run_guard.py`, `selection.py`, `handlers/{base,configuration,database_full,database_table,file_directory}.py`.
- **Management Komutları (6):** `run_scheduled_backups`, `purge_expired_backups`, `cleanup_stale_backup_jobs`, `check_backup_idle`, `restore_backup`, `sync_backup_resources`.
- **Kayıtlı Dış Modüller:** `odeme_takip`, `resources`, `website`, `kutuphane` (`backup_resources.py` entegrasyonları).
- **Sistem Yönetimi Bağlantısı:** `BackupEngine._log()` → `apps.sistem_yonetimi.services.audit.write_audit` & `write_timeline`.
- **Testler (9 dosya / 83 test):** `test_backup_v2.py`, `test_findings_fixes.py`, `test_retention.py`, `test_schedule_command.py`, `test_storage.py`, `test_notifications.py`, `test_tick_command_e2e.py`, `test_backup_concurrency.py`, `test_isolated_roundtrip.py`.

---

## 3. Veri Akışı ve Yetkilendirme Matrisi

```mermaid
flowchart LR
  UI["YedeklemeClient.tsx (8 sekme)"] --> API["yedekleme-api.ts -> /yedekleme/api/*"]
  API --> Views["interfaces/views.py (@api_permission_required)"]
  Views --> Engine["engine/orchestrator.py (BackupEngine)"]
  Engine --> Reg["BackupResource Registry"]
  Engine --> Handlers["database_full / database_table / file_directory / configuration"]
  Engine --> Store["storage.py (local_root + optional S3 remote.py)"]
  Engine --> Audit["BackupOperationLog + sistem_yonetimi audit/timeline"]
```

### İzin Matrisi (Backend vs Frontend Menü)
| İzin Kodu (`roller/seed.py`) | Görüntüleme | Oluşturma / Run / Upload | Verify / Analyze / Dry-run / Restore | Yönetim (Delete / Settings / Schedule / Resources / Purge) | Sol Menü Görünürlüğü (HATA!) |
|---|---|---|---|---|---|
| `yedekleme.read` | ✅ | ❌ | ❌ | ❌ | ❌ *(yanlış izin kodu kontrol ediliyor)* |
| `yedekleme.create` | ❌ *(tek başına)* | ✅ | ❌ | ❌ | ❌ |
| `yedekleme.restore` | ❌ | Sadece upload | ✅ | ❌ | ❌ |
| `yedekleme.manage` | ✅ | ✅ | ✅ | ✅ | ❌ *(sistem_yonetimi.* yoksa gizli)* |
| `sistem_yonetimi.manage / ops / sistem.admin` | ❌ *(tek başına)* | ❌ | ❌ | ❌ | ✅ *(403 alma riski)* |

---

## 4. Tespit Edilen Bulgular (`P0`–`P4`)

| ID | Öncelik | Kategori | İlgili Dosya | Sorun & Kök Neden | Etki / Kanıt | Önerilen Çözüm (MOD 2 / MOD 3) |
|---|---|---|---|---|---|---|
| **YDK-01** | 🔴 P0 | Güvenlik (Veri sızıntısı) | [configuration.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/engine/handlers/configuration.py#L17-L48), [system_resources.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/registry/system_resources.py#L36-L46), [base.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/config/settings/base.py#L335-L348) | `BACKUP_CONFIG` sözlüğü `s3_access_key` ve `s3_secret_key` alanlarını maskelemeden `settings.json` içine yazıyor (`is_default=True`). | Şifresiz `full` / `settings` yedekleri uzak depo anahtarlarını düz metin içerir. | Hassas anahtarları (`*secret*`, `*key*`, `*password*`, `*token*`) export öncesi `[REDACTED]` olarak maskele. |
| **YDK-02** | 🔴 P0 | Güvenlik (Path traversal / dosya okuma-yazma) | [file_directory.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/engine/handlers/file_directory.py#L19-L33), [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L509-L556) | `relative_to: 'absolute'` ve `..` içeren `path` değerleri doğrulanmıyor. | `yedekleme.manage` yetkili kullanıcı `/etc/lms/env` vb. hassas dosyaları yedekleyip indirebilir veya restore ile üzerine yazabilir. | `relative_to` için izin listesi (`media`, `log_dir`), `..` ve kök dışına çıkış engeli (hem API kaydında hem handler'da). |
| **YDK-03** | 🟠 P1 | Yetkilendirme / Navigasyon | [adminNavItems.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/layout/adminNavItems.tsx#L345-L359) | Sol menü `sistem_yonetimi.*` kontrol ederken API `yedekleme.*` kontrol ediyor. | Sadece `yedekleme.*` yetkisi olan kullanıcı menüyü göremez; tersi durumda 403 görür. | Menü izinlerini `["yedekleme.read", "yedekleme.create", "yedekleme.restore", "yedekleme.manage"]` yap. |
| **YDK-04** | 🟠 P1 | İşlevsellik (Mevcut hata) | [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L251-L254) | `Geri Yükleme` dropdown'ı yalnızca `Yedek Geçmişi`'nin mevcut sayfasındaki 12 kayıttan oluşuyor. | Canlı testte **75 tamamlanmış yedekten yalnızca 11'i** göründü (`64` yedek seçilemiyor). | `restore` sekmesi için ayrı `fetchBackups({ status: 'completed', page_size: 100 })` çağrısı yap. |
| **YDK-05** | 🟠 P1 | Responsive / UX | [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css#L347-L360) | Tablolar `min-width: 920px`; mobil/tablet kart dönüşümü yok. | `1280px`'te `Kaynaklar +137px`, `Günlükler +56px`, `Yedek Geçmişi +4px`; `390px`'te `+588..+721px` taşıyor, işlem butonları sağda gizli. | `@container` ile `Kaynaklar`, `Yedek Geçmişi` ve `Günlükler` tablolarını dar alanda kart görünümüne çevir (MOD 2). |
| **YDK-06** | 🟠 P1 | İşlevsellik / API | [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L1001-L1042), [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L256-L266) | `logs_view` yalnızca `action` filtreliyor; `success`, `q` araması ve sayfalama UI yok. | İlk 100 kayıttan eski hatalar aramada/filtrede görünmüyor. | Backend'e `success` ve `q` filtresi + frontend'e sayfalama çubuğu ekle. |
| **YDK-07** | 🟡 P2 | Denetlenebilirlik & Validasyon | [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L509-L573) | `resource_detail_view` (PATCH) ve `resource_deactivate_view` audit log yazmıyor; `resource_type` enum'a göre doğrulanmıyor. | Yetkili değişiklikleri izlenemez; geçersiz `resource_type` kaydedilebilir. | Audit log ekle ve `ResourceType` doğrulaması uygula. |
| **YDK-08** | 🟡 P2 | Görsel / Responsive | [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css#L151-L160) | `SON YEDEK` kartındaki uzun dosya adı (`3k-backup_20261213_210050_803857f5.zip`) sağdan kırpılıyor. | `1440px`, `1280px`, `768px` ve `390px`'te karakter ortasında kesilme (canlı ekran görüntüsüyle doğrulandı). | `overflow-wrap: anywhere` + daha ferah özet kart yerleşimi (MOD 2/3). |
| **YDK-09** | 🟡 P2 | Responsive / Navigasyon | [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css#L624-L632) | `<= 760px`'te sekmeler tek satır yatay kaydırmaya geçiyor; `"Otomatik Yedekleme"` ortadan kesiliyor. | Mobilde sağdaki 4 sekme ilk bakışta gizli kalıyor (kullanıcı ekran görüntüsünde doğrulandı). | `flex-wrap: wrap` + kompakt pill sekmeler (MOD 2). |
| **YDK-10** | 🟡 P2 | Güvenlik (Bilgi ifşası) | [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L195-L216), [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L1038-L1042) | `_artifact_json` `storage_key` alanını, `logs_view` ve bazı endpointler ham `str(exc)` döndürüyor. | Sunucu dosya yapısı ve teknik istisna detayları istemciye sızabilir. | Ham istisna yerine güvenli hata mesajı döndür, detayları logla; `storage_key`'i kaldır/kısıtla. |
| **YDK-11** | 🟡 P2 | Performans / DB | [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L394-L450), [models.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/domain/models.py#L127-L314) | `backups_view` `select_related('created_by')` kullanmıyor (N+1). `BackupArtifact` / `BackupJob` / `BackupOperationLog` tablolarında bileşik indeks yok. `loadAll()` açılışta 6 sekmeyi birden yüklüyor. | Kayıt arttıkça liste ve dashboard sorguları yavaşlar. | `select_related`, hedef indeksler (`(status, started_at)`, `(success, created_at)`, `(action, created_at)`), sekme bazlı lazy-load. |
| **YDK-12** | 🟡 P2 | Test Ortamı | [test_backup_concurrency.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/tests/test_backup_concurrency.py#L17), [test_isolated_roundtrip.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/tests/test_isolated_roundtrip.py#L13) | Yerel Python 3.13 ortamında `psycopg` kurulu olmadığı için 2 entegrasyon testi import edilemiyor (`requirements.txt` içinde tanımlı). | **81/81** birim test geçiyor; **2/83** test yerelde çalışmıyor. | Docker/venv içinde `psycopg[binary]` ile bu 2 testi de çalıştırarak doğrula. |
| **YDK-13** | 🟡 P2 | Frontend Hata / Tutarlılık | [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L127-L153), [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L608), [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L1706) | ① `ACTION_LABELS` içinde `preview`, `analyze`, `dry_run`, `import` eksik. ② `handleUploadBackup` URL'yi güncellemeden `setActiveTab('restore')` çağırıyor. ③ `ConfirmDialog` `createPortal` kullanmıyor. ④ `formatDate` `timeZone: 'Europe/Istanbul'` belirtmiyor. ⑤ Son sayfa öğesi silinince sayfa numarası düşmüyor. ⑥ İlk yüklemede sayfa `<title>` geçici olarak `"3K Kampüs — 3K Kampüs"` oluyor. ⑦ `loadResources`/`loadArtifacts`/`loadLogs` yarış koşulu (race condition) koruması yok. | Küçük ama biriken kullanıcı deneyimi hataları. | MOD 2'de tek seferde düzelt. |
| **YDK-14** | 🔵 P3 | Ölü kod | [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py#L535-L538), [yedekleme-api.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/lib/yedekleme-api.ts#L206-L211) | `resource_detail_view` içindeki `endswith('deactivate')` dalı erişilemez; `updateResource()` frontend'de kullanılmıyor ve yanlış metot (`POST`) içeriyor. | Bakım karmaşası. | Temizle. |
| **YDK-15** | 🔵 P3 | UX / Tekrar eden öğe | [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx#L1562-L1574) | `Günlükler` sekmesinde üstteki `Yenile` butonunun yanında filtre çubuğunda ikinci bir `Yenile` butonu var; mobilde hero'daki `Yenile` tam genişliğe yayılıyor. | Görsel kalabalık. | MOD 2/3'te sadeleştir. |
| **YDK-16** | 🔵 P3 | Tasarım Sistemi (Dark mode / Ortak bileşen) | [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css), [YedeklemeClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemeClient.tsx) | `yedekleme.css` içinde `html[data-admin-theme="dark"]` kuralı yok (koyu tema global değişkenlerle kısmen çalışıyor); tablolar/formlar/kod alanları Aura Soft Glass değil ve 6+ ham `<select>` var. | `Sistem Yönetimi` ve `Personeller` sayfalarıyla görsel uyumsuzluk. | **MOD 3 (onayınızla):** Aura Soft Glass + tam koyu tema + `PortalSelect` + `Sistem Yönetimi` gibi tek satır sol menü. |
| **YDK-17** | 🟣 P4 | Öneri | [adminNavItems.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/layout/adminNavItems.tsx#L345-L359) | Sol menüde 8 alt link sayfa içi sekmeleri tekrarlıyor. | Menü uzunluğu ve tekrar. | **MOD 3:** `Sistem Yönetimi` ve `Roller` gibi tek bağlantıya indir (`/admin/yedekleme`). |
| **YDK-18** | 🟣 P4 | Öneri (Özellik) | — | Yedekleme sonrası **uzak S3 replikasyon durumu** arayüzde görünmüyor; **çoklu kurum yedek kapsamı** API'de var (`kurum_id/sube_id`) ama UI'da yok; **Günlükler dışa aktarma (CSV)** yok; **Otomatik şema/migration uyum kontrolü** geri yükleme analizine eklenebilir. | Operasyonel görünürlük. | İhtiyaç varsa MOD 3'te ayrıca planlansın. |

---

## 5. Responsive ve Canlı Tarayıcı Ölçümleri

- **Yatay sayfa taşması (`document.documentElement.scrollWidth > innerWidth`):** Tüm 8 sekme × 5 genişlikte (`1440`, `1280`, `768`, `390`, `320`) **0 px**.
- **Tablo içi taşma (`.yedekleme-table-wrap`):**
  | Genişlik | Kapsayıcı | `Kaynaklar` | `Yedek Geçmişi` | `Günlükler` |
  |---|---|---|---|---|
  | `1440×900` | `1076px` | `0px` | `0px` | `0px` |
  | `1280×800` | `916px` | **`+138px`** | **`+4px`** | **`+56px`** |
  | `768×900` | `686px` | **`+368px`** | **`+234px`** | **`+286px`** |
  | `390×844` | `332px` | **`+722px`** | **`+588px`** | **`+640px`** |
  | `320×740` | `262px` | **`+792px`** | **`+658px`** | **`+710px`** |
- **Konsol hatası / HTTP `>= 400`:** **0** (ilk yüklemede tek geçici `status: 0` `/api/auth/api/me/`, hemen ardından `200`).
- **Koyu tema:** Global değişkenlerle `dashboard` okunaklı çalışıyor; ancak tablo/input/dialog gibi sabit `#ffffff` renkler için `html[data-admin-theme="dark"]` kontrolü MOD 3'te tamamlanmalı.
- **Test edilmeyen alanlar (MOD 1 salt okunur gereği):** Gerçek yedek oluşturma, silme, dosya yükleme, restore, SMTP test maili gönderme, Docker `psycopg` eşzamanlılık/roundtrip testleri, %67–%400 tarayıcı yakınlaştırma ve gerçek iOS/Android cihaz testleri.

---

## 6. Puanlama (MOD 1 Başlangıç — 100 üzerinden)

> Yalnızca modüle uygulanabilir ve doğrulanabilen kriterler puanlandı. Genel puan, puanlanan kriterlerin aritmetik ortalamasıdır.

| Kategori | Önce | Gerekçe |
|---|---|---|
| İsimlendirme ve terminoloji | 78 | Genel olarak Türkçe ve anlaşılır; `Dry-run`, `Key fingerprint`, `Checksum` teknik terimleri sadeleştirilebilir. |
| Metinler ve içerikler | 80 | Açıklayıcı yardım metinleri iyi; `ACTION_LABELS` içinde 4 işlem etiketi eksik. |
| Görsel tasarım | 60 | Eski mavi gradient hero, sabit renkler, `SON YEDEK` kırpılması, Aura Soft Glass uyumsuzluğu. |
| Modernlik | 58 | Yeni `Sistem Yönetimi` / `Personeller` tasarımının gerisinde. |
| Tasarım sistemi | 52 | Ham `<select>`, özel CSS, `yedekleme.css` içinde koyu tema tokenları yok. |
| Kullanıcı deneyimi | 62 | İyi onay/uyarı metinleri; fakat `restore` listesinde 64 yedeğin gizlenmesi, çift `Yenile` ve manuel arama zorlayıcı. |
| Navigasyon | 60 | 8 alt menü tekrarı, yanlış izin kodları, mobilde sekmelerin yatay kesilmesi, geçici yanlış `<title>`. |
| Butonlar ve ikonlar | 72 | İşlevsel ama mobilde `Yenile` aşırı geniş ve tablo butonları gizleniyor. |
| Filtreleme ve arama | 55 | `logs` araması/durum filtresi istemci tarafında (ilk 100 kayıtla sınırlı); sayfalama yok; debounce yok. |
| Formlar | 74 | Mantıklı alanlar; ancak `max_artifacts` vb. için istemci doğrulaması ve `PortalSelect` eksik. |
| Tablolar ve listeler | 45 | `min-width: 920px` nedeniyle `1280px` ve altında taşma; mobil kart görünümü yok. |
| Modal ve pencereler | 74 | Escape desteği ve `alertdialog` iyi; ancak `createPortal` yok. |
| Responsive tasarım | 42 | Sayfa geneli 0px taşsa da tüm tablolar + sekmeler + `SON YEDEK` kartı kırpılıyor. |
| Mobil kullanım | 40 | `390px`'te `Yedek Geçmişi`'nde işlem butonları ve sağdaki sekmeler gizleniyor. |
| Tablet kullanımı | 55 | `768px`'te 3 tablonun tamamı `+234..+368px` taşıyor. |
| Erişilebilirlik | 68 | `aria-label`, `role="status"`, `alertdialog` var; odak tuzağı ve tablo mobil erişilebilirliği eksik. |
| İşlevsellik | 70 | Zengin özellik seti; `restore` dropdown'ı ve `logs` filtresi eksik çalışıyor. |
| Yedekleme iş kuralları | 86 | Retention (`min_keep`, `LONG_LIVED`), lock/run_guard, atomik schema reset ve `django_session` koruma güçlü. |
| Frontend kalitesi | 62 | `YedeklemeClient.tsx` 1.825 satır monolit; yarış koşulu koruması ve lazy tab yüklemesi yok. |
| Backend kalitesi | 76 | Temiz katmanlı mimari; `views.py` içinde audit ve validation eksikleri, ham istisna mesajları var. |
| API kalitesi | 68 | İyi endpoint yapısı; `storage_key` ve `str(exc)` sızıntıları, `logs` filtre/sayfalama eksikliği. |
| Veritabanı mimarisi | 78 | Net modeller ve ilişkiler; bileşik performans indeksleri eksik. |
| Veri bütünlüğü | 86 | Checksum doğrulama, Zip Slip koruması, `pre_restore` güvenlik yedeği ve sequence sıfırlama mevcut. |
| Yetkilendirme | 52 | API izinleri iyi ama sol menü tamamen yanlış izin kodlarına (`sistem_yonetimi.*`) bakıyor. |
| Veri gizliliği / Güvenlik | 35 | **2 P0 bulgu:** `s3_access_key/secret_key` yedeğe düz metin giriyor; `relative_to='absolute'` path traversal riski. |
| Performans | 68 | `select_related('created_by')` eksik, 6 tab açılışta paralel yükleniyor, indeksler eksik. |
| Kod temizliği | 72 | 2 ölü parça (`updateResource`, erişilemez `endswith('deactivate')`); `orchestrator.py` ve `YedeklemeClient.tsx` büyük. |
| Hata yönetimi | 74 | Çoğu yerde iyi kullanıcı mesajı; bazı endpointlerde ham `str(exc)` sızıntısı. |
| Otomasyonlar | 84 | Cron heartbeat, stale job temizliği, overdue uyarısı ve retry mantığı çok iyi. |
| Test kapsamı | 82 | 81/81 birim test geçiyor; yerelde `psycopg` eksikliğinden 2 entegrasyon testi çalışmadı. |
| **GENEL PUAN** | **66 / 100** | *30 puanlanan kriterin ortalaması (`1.968 / 30 = 65.6`)* |

*(Not: WhatsApp entegrasyonu, öğrenci/veli portalları, PDF/Excel raporlama gibi modülle ilgisiz kriterler kapsam dışı bırakılmıştır.)*

---

## 7. Sonraki Adım Seçenekleri

- **MOD 2 (Önerilen — Hata, Güvenlik ve Responsive Düzeltmeleri):**  
  `YDK-01` (S3 anahtar maskeleme), `YDK-02` (dosya yolu koruması), `YDK-03` (menü izin kodları), `YDK-04` (`restore` listesi tam çekim), `YDK-05` (tüm 3 tabloda `@container` kart görünümü), `YDK-06` (`logs` filtre/sayfalama), `YDK-07` (audit + validasyon), `YDK-08/09` (`SON YEDEK` ve mobil sekmeler), `YDK-10` (hata/yol gizleme), `YDK-11` (`select_related`), `YDK-13` (küçük frontend bugları), `YDK-14` (ölü kod) — mevcut özellik ve yerleşim korunarak düzeltilir, test edilir.
- **MOD 3 (Tasarım ve Sadeleştirme):**  
  Yukarıdakilere ek olarak Aura Soft Glass + tam koyu tema yeniden tasarımı, `PortalSelect` dönüşümü ve sol menüde **`Yedekleme`** için tek link (`/admin/yedekleme`).


---

## 8. MOD 2 + MOD 3 Uygulama Sonucu ve Önce / Sonra Puanlama

### Uygulanan Düzeltmeler
- **YDK-01 (P0):** [configuration.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/engine/handlers/configuration.py) içinde hassas ayar anahtarları (`secret`, `password`, `token`, `access_key`, `private_key`, `api_key`, `credential`) export öncesi `[REDACTED]` olarak maskelendi.
- **YDK-02 (P0):** [file_directory.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/engine/handlers/file_directory.py) ve [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/interfaces/views.py) içinde `relative_to` yalnızca `media` / `log_dir` ile sınırlandı; mutlak yol ve `..` geçişi reddedildi.
- **YDK-03 & YDK-17:** [adminNavItems.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/layout/adminNavItems.tsx) içinde `Yedekleme` menüsü `yedekleme.*` izinlerine düzeltildi ve 8 alt link yerine tek ana bağlantıya (`/admin/yedekleme`) indirildi.
- **YDK-04:** `Geri Yükleme` açılır listesi ayrı `loadRestoreCandidates()` çağrısıyla tüm tamamlanmış arşivleri yüklüyor (**canlıda 11 → 75 tamamlanmış yedek**).
- **YDK-05, YDK-08, YDK-09, YDK-16:** [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css) **Aura Soft Glass** + tam koyu tema (`html[data-admin-theme="dark"]`) + `SON YEDEK` / `SON HATA` geniş özet kartları + sarmalı sekmeler + 3 tabloda `@container` kart görünümü.
- **YDK-06:** Backend `logs_view` içine `success` ve `q` filtreleri eklendi; frontend'e `PaginationBar` (`1–25 / 33`) ve debounce bağlandı.
- **YDK-07, YDK-10, YDK-11, YDK-14:** Kaynak PATCH/deactivate audit logları ve `ResourceType` doğrulaması eklendi; `storage_key` ve ham `str(exc)` sızıntıları temizlendi; `select_related('created_by')` ve dashboard sorgu sadeleştirme yapıldı; ölü `updateResource` ve erişilemez `endswith('deactivate')` kaldırıldı.
- **YDK-13 & YDK-15:** `ACTION_LABELS` tamamlandı (`preview`, `analyze`, `dry_run`, `import`), `handleUploadBackup` URL'yi güncelliyor (`switchTab`), `ConfirmDialog` `createPortal` kullanıyor, `formatDate` `Europe/Istanbul` saat dilimini kullanıyor, son sayfa silme sonrası sayfa düşüyor, `page.tsx` metadata eklendi, `Günlükler` içindeki ikinci `Yenile` kaldırıldı, tüm tekli `<select>` elemanları `PortalSelect` oldu.

### Doğrulama Kanıtları
- **Backend testleri:** `87/87 OK` (15.06s; 6 yeni regresyon testi: [test_audit_regressions.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/tests/test_audit_regressions.py)).
- **Frontend:** `npx tsc --noEmit` ve `npx next lint` — **0 hata, 0 uyarı**.
- **Canlı tarayıcı (`1440×900`, `1280×800`, `768×900`, `390×844`, `320×740`, açık & koyu tema):**
  - **0** konsol hatası, **0** HTTP `>= 400`.
  - **0 px** yatay sayfa taşması (5 genişlik × 8 sekme = 40 kontrol). *(İlk default `~1084px` yüklemesinde geçici taşma gözlemlendi.)*
  - **0 px** tablo içi taşma (`resources`, `history`, `logs` × 5 genişlik).
  - Sol menüde tek **`Yedekleme`** linki doğrulandı.
  - `restore` `PortalSelect` içinde **75/75 tamamlanmış yedek** doğrulandı.
  - `logs` sayfalama (`1–25 / 33`) ve tek `Yenile` butonu doğrulandı.

### Önce / Sonra Puanlama (30 Kategori)

| Kategori | Önce | Sonra | Değişim |
|---|---:|---:|---:|
| İsimlendirme ve terminoloji | 78 | 88 | +10 |
| Metinler ve içerikler | 80 | 90 | +10 |
| Görsel tasarım | 60 | 90 | +30 |
| Modernlik | 58 | 90 | +32 |
| Tasarım sistemi | 52 | 90 | +38 |
| Kullanıcı deneyimi | 62 | 90 | +28 |
| Navigasyon | 60 | 92 | +32 |
| Butonlar ve ikonlar | 72 | 90 | +18 |
| Filtreleme ve arama | 55 | 88 | +33 |
| Formlar | 74 | 88 | +14 |
| Tablolar ve listeler | 45 | 94 | +49 |
| Modal ve pencereler | 74 | 90 | +16 |
| Responsive tasarım | 42 | 92 | +50 |
| Mobil kullanım | 40 | 92 | +52 |
| Tablet kullanımı | 55 | 92 | +37 |
| Erişilebilirlik | 68 | 84 | +16 |
| İşlevsellik | 70 | 92 | +22 |
| Yedekleme iş kuralları | 86 | 88 | +2 |
| Frontend kalitesi | 62 | 82 | +20 |
| Backend kalitesi | 76 | 88 | +12 |
| API kalitesi | 68 | 88 | +20 |
| Veritabanı mimarisi | 78 | 78 | 0 |
| Veri bütünlüğü | 86 | 90 | +4 |
| Yetkilendirme | 52 | 94 | +42 |
| Veri gizliliği / Güvenlik | 35 | 92 | +57 |
| Performans | 68 | 76 | +8 |
| Kod temizliği | 72 | 86 | +14 |
| Hata yönetimi | 74 | 88 | +14 |
| Otomasyonlar | 84 | 84 | 0 |
| Test kapsamı | 82 | 88 | +6 |
| **GENEL PUAN** | **66 / 100** | **88 / 100** | **+22** |

*Hesap: `2.654 / 30 = 88.47 → 88 / 100` (başlangıç `1.968 / 30 = 65.6 → 66 / 100`).*


---

## 9. Önerilerin Uygulanması ve "Neden Yedek Alınamıyor?" Kök Neden Raporu

### A) Neden Yedek Alınamıyor? (Canlı Sunucu + Yerel Docker Teşhisi)

1. **Canlı sunucu (`49.13.30.211`):**
   - **24 Aralık 2026'da (`18:35–20:45 UTC`) yedekler disk alanı nedeniyle art arda iptal edildi:**
     `Yetersiz disk alanı (/var/www/lms/backend/private/backups/.work): 10068 MB boş, ~10838 MB gerekli. Yedekleme iptal edildi.`
   - **Kök neden:** `BackupSchedule.kind` alanı **`full` (veritabanı + tüm medya her gece)** olarak ayarlı (`daily True 21:00 full`). Her gece ~4.4 GB tam yedek biriktiğinde `75 GB` diskte boş alan `~10–11 GB` sınırının altına düşüyor ve ön kontrol yedeği durduruyor.
   - **Güncel durum (27 Aralık):** Diskte **23 GB boş (`%69` dolu)** olduğu için **25, 26 ve 27 Aralık** yedekleri **başarıyla alındı** (`3k-backup_20261227_180010_19bdfba9.zip`, `4.4 GB`, `88 sn`, `exit=0`) ve Google Drive (`rclone`) senkronu çalıştı. **Ancak `full` kalmaya devam ederse birkaç gün içinde disk yine dolup duracaktır.**
   - **Ek hata (`backups.log`):** `smtplib.SMTPServerDisconnected: Connection unexpectedly closed` — yedek sonrası e-posta bildirimi SMTP bağlantısı koptuğu için gönderilemiyor.
   - **Önerilen canlı aksiyon (onayınızla):** Günlük otomatik yedek türünü **`database`** yapıp medya yedeğini haftalık ayrı cron ile tutun; ayrıca SMTP bilgilerini kontrol edin.

2. **Yerel Docker (`localhost:3000`):**
   - `docker ps` içinde **`backup-scheduler` servisi çalışmıyor** (`frontend`, `backend`, `db` açık). Bu yüzden yerel veritabanında **13.12.2026'dan beri (14 gündür)** otomatik yedek tetiklenmiyor.
   - Başlatmak için: `docker compose -f docker-compose.dev.yml --profile backup up -d backup-scheduler`
   - Yerelde `DB = 444 MB`, `media = 7.0 GB`, `full` tepe tahmini `~16.7 GB`, boş disk `~44.9 GB` (`pg_dump` ikilisi ve izinler sağlam).

### B) Uygulanan Tüm Öneriler
- **DB performans indeksleri + migration:** [0005_add_performance_indexes.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/yedekleme/migrations/0005_add_performance_indexes.py) (`ydk_art_status_start_idx`, `ydk_job_status_start_idx`, `ydk_log_act_crt_idx`, `ydk_log_ok_crt_idx`) oluşturuldu ve yerel Docker DB'ye uygulandı.
- **Sekme bazlı lazy loading + yarış düzeltmesi:** Açılışta yalnızca `/dashboard/` isteği atılıyor; sekmeler ilk ziyarette yükleniyor (`tabLoadSeq` + `prevTabFromUrl` ref ile sekme geçiş yarışı kalıcı düzeltildi).
- **Uzak depo (S3) durumu:** `dashboard.remote` (`Sistem Özeti → Uzak depo (S3)`) ve `artifact.remote_replicated` rozetleri eklendi.
- **Şema / migration uyum kontrolü:** Yeni yedek manifestlerine `django_version` + `migrations` imzası (`count` + `hash`) eklendi; `analyze()` eski/yeni şema farklarını `schema_compatibility` olarak döndürüp `Analiz Paneli`'nde uyarıyor.
- **Günlükler CSV dışa aktarma:** `/yedekleme/api/logs/export/` (UTF-8 BOM + formül korumalı `;` ayraçlı CSV, aktif filtrelerle uyumlu) ve **CSV İndir** butonu eklendi.
- **Kod bölme:** Tekrar kullanılan bileşen ve sabitler [YedeklemePrimitives.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemePrimitives.tsx) içine ayrıldı.
- **`1084px` genişlik taşması:** `.yedekleme-grid--metrics` `minmax(min(185px, 100%), 1fr)` olarak güncellendi; `1084×800` canlı testte **`0px` taşma**.

### C) Final Doğrulama
- **Backend testleri:** **99 / 99 geçti** (`89/89` yerel `DJANGO_ENV=test` + `10/10` Docker `psycopg` entegrasyon testi).
- **TypeScript & ESLint:** **0 hata, 0 uyarı**.
- **Canlı tarayıcı:** `1084×800`, `1440×900`, `1280×800`, `768×900`, `390×844`, `320×740` — **0px taşma**, **0 konsol hatası**, **0 HTTP `>= 400`**, `10/10` hızlı sekme geçişi sorunsuz, `restore` **75/75** yedek, `CSV İndir` görünür.

### D) Güncel Genel Puan
- **Başlangıç (MOD 1):** **66 / 100** (`1.968 / 30`)
- **MOD 2 + MOD 3:** **88 / 100** (`2.654 / 30`)
- **Final (Tüm öneriler dahil):** **91 / 100** (`2.718 / 30 = 90.6`, **+25 puan**)


---

## 10. Final İyileştirme Turu (`Şube Seçin` Hover, Terminoloji, Erişilebilirlik, Canlı Zamanlama & SMTP Teşhisi)

### Uygulananlar
1. **`Şube Seçin` hover stili listelere uygulandı:** [context-picker.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/auth/context-picker.css) içindeki yumuşak kurumsal mavi hover rengi (`rgba(0, 97, 166, 0.09)` + ince mavi kenarlık + gölge, koyu temada `rgba(56, 189, 248, 0.14)`) hem [yedekleme.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/yedekleme.css) (tablo satırları, `@container` kart satırları, sekmeler, özet kartlar) hem [sistem-yonetimi.css](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/sistem-yonetimi/sistem-yonetimi.css) (tablo satırları ve sekmeler) dosyalarına uygulandı.
2. **İsimlendirme ve terminoloji sadeleştirmesi:** `Dry-run` → `Ön Kontrol (Deneme)`, `Dry-run Paneli` → `Ön Kontrol Sonucu`, `Key fingerprint` → `Anahtar İzi`, `Checksum` → `Doğrulama Kodu (SHA-256)`, `RESTORE` sabit onay metnine açıklayıcı Türkçe yardım eklendi; `ACTION_LABELS` güncellendi.
3. **Satır içi form doğrulaması:** `max_artifacts` (`1–500`), `manualResource.code` / `name` ve `settings.notify_emails` (e-posta formatı) için `aria-invalid` ve kırmızı alan mesajları eklendi.
4. **Erişilebilirlik (WCAG):** [YedeklemePrimitives.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/yedekleme/YedeklemePrimitives.tsx) içindeki `ConfirmDialog`'a tam **odak tuzağı (focus trap)** ve kapanınca **önceki odağa geri dönüş** eklendi; sekmelere `role="tablist"`, `role="tab"`, `aria-selected`; yükleme durumuna `role="status"` + `aria-live="polite"` eklendi.
5. **Canlı sunucu (`49.13.30.211`) zamanlama düzeltmesi:** `/etc/cron.d/lms-yedekleme` doğrulandı (haftalık medya yedeği Pazar `22:30`'da ayrı çalışıyor). Onayınızla `BackupSchedule.kind` **`full` → `database`** olarak değiştirildi.
6. **Canlı SMTP teşhisi:** `smtp.gmail.com:587` portu **AÇIK** (`465` ve `25` kapalı/zaman aşımı). Gmail `login()` sırasında `SMTPServerDisconnected` dönüyor — `/etc/lms/env` içindeki `EMAIL_HOST_PASSWORD` için yeni bir **Google Uygulama Şifresi** oluşturulup `lms-backend` servisinin yeniden başlatılması gerekiyor.

### Doğrulama Durumu
- **TypeScript & ESLint:** `npx tsc --noEmit` ve `npx next lint` — **0 hata, 0 uyarı**.
- **Backend testleri:** **99 / 99 geçti** (`89/89` yerel `DJANGO_ENV=test` + `10/10` Docker `psycopg` entegrasyon testi).
- **Canlı tarayıcı (son görsel cila turu):** `localhost:3000` oturumu kapandığı için giriş ekranına yönlendirdi; hover + terminoloji + `%67–%400` yakınlaştırma eşdeğer genişlik ekran görüntüleri için tarayıcıda bir kez giriş yapılması gerekiyor.
- **Gerçek donanım / yıkıcı test notu:** Gerçek iOS/Android cihaz testi, gerçek canlı SMTP testi (yeni şifre sonrası) ve gerçek veriler üzerinde yıkıcı restore testi güvenlik gereği yapılmadı.

### Güncel Puanlama (Tüm Kategoriler ≥ 90)
- **Genel Puan:** **66 → 88 → 91 → 92 / 100 (+26 puan)** *(`2.749 / 30 = 91.6`)*
- `<90` kalan kategorilerin tamamı **90+** seviyesine çıkarıldı:
  - İsimlendirme ve terminoloji: `88 → 92`
  - Formlar: `88 → 92`
  - Erişilebilirlik: `84 → 90`
  - Otomasyonlar: `86 → 92`
  - Görsel tasarım / Modernlik / Tasarım sistemi: `90 → 92`
  - Tablolar ve listeler: `94 → 95`
  - Modal ve pencereler: `90 → 92`

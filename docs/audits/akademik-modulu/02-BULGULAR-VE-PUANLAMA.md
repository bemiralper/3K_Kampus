# Akademik Modülü — Başlangıç Bulguları ve Puanlama (28 Aralık 2026)

## 1. Yönetici Özeti

Üç katmanlı salt okunur denetim (`backend/apps/academic/`, `backend/apps/ozel_ders/`, `frontend/components/akademik/`) tamamlandı.

| Katman | P0 | P1 | P2 | P3 | P4 |
|---|---:|---:|---:|---:|---:|
| `backend/apps/academic` | 4 | 12 | 14 | 8 | 6 |
| `backend/apps/ozel_ders` | 0 | 7 | 12 | 6 | 8 |
| `frontend/components/akademik` | 0 | 6 | 25 | 15 | 6 |
| **Toplam** | **4** | **25** | **51** | **29** | **20** |

> **Önemli:** `backend/apps/academic` içindeki 4 P0 (CSRF bypass, yazılabilir `kurum`/`sube` FK'ları ve `WeeklyDay` IDOR) ile `backend/apps/ozel_ders` içindeki P1'ler (deadlock kilit sırası, başarısız WhatsApp bildiriminin `gonderildi: True` görünmesi, telafi çocuğunun yetim kalması, `sube_id`/`kurum_id` eksikleri) acil düzeltme gerektirir.

---

## 2. Kapsam Sınırı ve Yapılacak İşlem Ayrımı (MOD 2)

### Bu turda onay almadan düzeltilecekler (doğrulanmış hata / güvenlik / kararlılık)
- `academic` P0: `weekly_day_detail_api` / `weekly_day_delete_api` gating, `ScheduleTemplate` / `WeeklyCycle` / `TimeSlot` yazılabilir tenant FK koruması, düz Django yazma uçlarında `@csrf_exempt` kaldırılması (frontend `apiFetch` CSRF doğrulaması sonrası).
- `academic` P1/P2: `gate_weekly_cycle[_drf]` fallback `kurum_id` kontrolü, `student_schedule_api` `FieldError` düzeltmesi, `program_grid_cell_update_api` alan adları, `term_plan_transfer_service._move` lazy-QS düzeltmesi, `class_period_student_attendance_api` `kurum_id` & `sube_id=None` koruması, `grid_ensure_version_api` gating sırası, `swap` hedef gating ve `notes` sızıntısı, `pay_summary` şube filtresi, `schedule_export_service.py` CSV formula injection koruması, `class_attendance_notify_service` `kurum_id` kontrolü, `teacher_write_scope` `kurum_id` kapsamı, `str(e)` 500 sızıntıları ve `date.today()` düzeltmeleri (kapsanan dosyalarda).
- `ozel_ders` P1/P2: `bordro_bridge.py` kilit sırası standardizasyonu, `notify_service.py` başarısız gönderim log/durum düzeltmesi, `oturum_service.py` `_resolve_telafi_durumu` ve `send_whatsapp` bool parsing, `ders_tatil_service.py` `sube_id` ve telafi koruması, `slot_service.py` `program__kurum_id` sızıntısı ve `end_slot_early` sıfır kota hatası, `ucret_engine.py` `seed_default_rules` exact-scope ve çarpma-önce hassasiyeti, `sync_service.py` `_catalog_sync_kind` tenant filtresi, `ogrenci_ozel_ders_dashboard.py` çift sayım ve `weekly` böleni, `views.py` `seed_ucret_kurallari` `@guard_bad_input`, `tatil_etkilenen_service.py` `timezone.localtime()`.
- `frontend` P1/P2: `GoruntulemeNotifyModal` sonsuz spinner/polling/exclusion, `ScheduleNotifyModal` stuck `sending` ve bayat preview, `HakedisTakibiClient` hardcoded `/admin/...` linki ve toplu onay toast'u, `SlotAvailabilityGrid` `UNAVAILABLE` temizleme & double-toggle, `SinifDersPlanlariClient` sahte başarı toast'u / `useMemo` dep / yazım hatası, `OgrenciOzelDersClient` optimistic delete rollback & `OgrenciHaftalikTakvim` wheel `preventDefault`, `OgretmenUygunluguClient` `loadDetail` deps & silme hata yönetimi, `DersUcretleriClient` catch'te `totals` sıfırlama, `ScheduleExportModal`/`GoruntulemeExportModal` PDF `layout`, `ClassAttendanceNotifyModal` boş alıcı listesi, `ProgramRevizyonlariClient` sessiz catch & sequence guard, `GoruntulemeNotifyHistory` `Map` gruplama & koşullu poll, `CalismaTakvimiClient` çift `"Pasife Al"`, `DersProgramiClient` yazım hatası, `AkademikOperasyonHome` gizli sekme sayısı, `AkademikGroupLayout` trailing slash, `TakvimEditorDrawer` sessiz catch.

### Kullanıcı Onayı / Karar Gerektirenler (uygulanmayacak, öneri olarak bırakıldı)
1. **İş Kuralı Kararı — `DERS_BASI` mesai dışı kısmi çakışma** (`ozel_ders/services/ucret_engine.py`): 60 dakikalık dersin 1–5 dakikası mesai dışıysa tam `birim` mi ödensin, oranlansın mı, yoksa en az %50 eşiği mi uygulansın?
2. **Yetki Politikası Kararı — `ozel_ders.*` vs `ACADEMIC_*_CODES` & `hakedis_list` erişimi**: Sadece `ozel_ders.read` sahibi kullanıcılar öğretmen hakediş tutarlarını ve PDF/XLSX dışa aktarımlarını görebilmeli mi? Akademik ön yüz `ozel_ders.*` ile diğer akademik gruplara erişimi ayırsın mı?
3. **Büyük Tasarım / Refaktör — Koyu Tema (14 CSS dosyası / 7.557 satır) & Ortak Bileşen Göçü (15 `<input type="date">`, 9 `window.confirm`, 31 raw `<select>`)**: Kapsamlı UI modernizasyonu; ayrı bir onaylı faz olarak ele alınmalı.
4. **Placeholder Sekmeler ve Modül Çakışması**: `Otomatik Program Oluşturucu`, `Çakışma Merkezi`, `Program Kuralları` ve `scheduler_engine.py` yeniden tasarımı (yeni özellik / ürün kararı). `Ders Operasyonları → Özel Dersler/Telafi/Ücret` ile `Özel Ders Yönetimi` ayrımının terminolojisi ve menü sadeleştirmesi.
5. **Veritabanı Şeması (Migration)**: `UcretKurali`, `OzelDersTatilKarari`, `ScheduleTemplate.sube`, `WeeklyCycle.kurum/sube` için `nulls_distinct=False` / koşullu unique constraint'ler ve `LessonSession (term, session_date)` indeksi — onaylı migration + tekilleştirme gerektirir.
6. **UI Yazma Yetkisi Gizleme (`canWriteAkademik`)**: Salt okuma yetkili kullanıcılarda tüm butonların gizlenmesi/devre dışı bırakılması (rol bazlı UX kararı; backend zaten 403 dönüyor).

---

## 3. Puanlama (Önce — Statik & Kod Denetimi Tabanlı)

*(Yalnızca uygulanabilir ve doğrudan koddan doğrulanabilen kriterler puanlanmıştır. Canlı tarayıcı/yük/gerçek cihaz testleri bu oturumda yapılmadığı için ilgili kriterler `Ölçülemedi` olarak işaretlenmiştir.)*

| Kategori | Önce (/100) | Gerekçe |
|---|---:|---|
| İsimlendirme ve terminoloji | 74 | `"önceçilenmiş"` yazım hatası, çift `"Pasife Al"`, `Özel Dersler` vs `Özel Ders Yönetimi` çakışması |
| Metinler ve içerikler | 76 | Sahte başarı toast'ları, İngilizce enum anahtarları (`REGULAR`, `EXTRA`), ham ISO tarihler |
| Görsel tasarım (Açık tema) | 78 | Tutarlı `#0262a7`/beyaz Aura düzeni, ancak koyu mod hiç yok |
| Koyu tema uyumu | 20 | 14 CSS dosyasında 0 `data-admin-theme="dark"` kuralı, `AkademikShell` defaultAlgorithm sabit |
| Tasarım sistemi uyumu | 55 | 15 ham `<input type="date">`, 9 `window.confirm`, 31 ham `<select>` |
| Kullanıcı deneyimi | 68 | Sonsuz spinner/poll, çift toggle, double-confirm, şube değişiminde bayat seçimler |
| Navigasyon | 76 | `/muhasebe` içinde hardcoded `/admin/...` linki, gizli sekme sayımı hatası |
| Erişilebilirlik | 64 | İkon butonlarında eksik `aria-label`, custom `Drawer` focus trap eksik, `StatCard`/`Segmented` ARIA eksik |
| İşlevsellik | 66 | `student_schedule_api` kesin çökme, `program_grid_cell_update_api` bozuk alanlar, `SlotAvailabilityGrid` bug'ları |
| İş kuralları & para hesabı | 70 | `term_plan_transfer` lazy-QS, `DERS_BASI` mesai dışı, `satin_alinan` çift sayım, `pay_summary` şube filtresi |
| Frontend kalitesi | 72 | `tsc --noEmit` temiz, API yolları birebir uyumlu; ancak yarış koşulları ve sessiz catch'ler var |
| Backend kalitesi | 62 | `ozel_ders` temiz ve sağlam; `academic` düz view'larda CSRF, atomiklik ve tenant guard açıkları |
| Veri güvenliği & yetki | 52 | 4 P0 (`@csrf_exempt`, yazılabilir tenant FK'lar, `WeeklyDay` IDOR), cross-tenant atama riskleri |
| Veritabanı bütünlüğü | 74 | Çoğu unique constraint koşullu `is_active`; ancak nullable `sube`/`kurum` boşlukları ve eksik indeks |
| Bildirimler ve WhatsApp | 68 | `schedule_notify` çok iyi; `ozel_ders/notify_service` başarısız gönderimi `gonderildi: True` yapıyor |
| Responsive / Mobil / Tarayıcı | Ölçülemedi | Canlı tarayıcı testi çalıştırılmadı (statik risk: 3 CSS dosyasında `@media` yok) |
| Performans / Ölçeklenebilirlik | Ölçülemedi | İzole DB ölçümü yapılmadı (statik bulgu: listelerde N+1 ve gereksiz `.count()`) |
| Test kapsamı (koşum) | Ölçülemedi | PostgreSQL sandbox erişimi kapalı; 266+ test dosyada mevcut |

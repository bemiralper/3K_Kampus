# 00 — İlerleme Kaydı (`devam-merkezi`)

- **Hedef Modül:** **Devam Takibi / Devam Merkezi** (`/admin/yoklama`, `/coach/yoklama`, `/admin/yoklama/takip`, `/admin/coaching/attendance`, `/coach/yoklama-takibi`, `/admin/yoklama/otomasyon`, yönlendirmeler `/admin/yoklama/oturumlar` ve `/coach/yoklama-merkezi`, kütüphane/izin/bildirim entegrasyon sınırları).
- **Çalışma Modu:** `MOD 2` + Kullanıcı onayıyla tüm kalan bulguların düzeltilmesi (`"Tüm bulguları düzeltelim."` — A1/A2/A3/A4 kararları onaylandı).
- **Onaylanan Kararlar:**
  - `A1 (F-14.1)`: `NOT_AT_DESK` kütüphane `katilim_orani` hesabında **Var sayıldı**.
  - `A2 (F-14.2)`: `izinli_mi=True` + `ABSENT` manuel sınıf bildirimlerinde **atlandı** (planlı gönderimle eşitlendi).
  - `A3 (F-14.3)`: `AttendanceThresholdSetting` kurum geneli kaldı; `PUT` yetkisi **yalnız kurum yöneticisi / süper admin** ile sınırlandı (`sube_yoneticisi` → `403`, `GET` okunabilir).
  - `A4 (F-32)`: Tekrarlı indeks temizliği ve güvenli `CHECK` kısıt migration'ları (`academic/0032`, `coaching/0009`, `kutuphane/0007`) üretildi, izole test DB'de doğrulandı ve ardından `51 MB` yedek sonrası canlı `lms_db`'ye **uygulandı (`[X]`)**.
- **Ortam:** Docker geliştirme ortamı (`lms-dev-backend-1` :8000, `lms-dev-frontend-1` :3000, `lms-dev-db-1` PostgreSQL 17.10 :5433) + izole test veritabanı (`test_test_lms_devam_merkezi_audit`).
- **Rapor Dizini:** `docs/audits/devam-merkezi/`
- **Sürüm Bilgisi:** Git branch `main`, HEAD `27698334` (önceden var olan kirli kullanıcı değişiklikleri **dokunulmadan korundu**).

## Aşama Durumu

| Aşama | Durum | Not |
| --- | --- | --- |
| Aşama 1–14 — Keşif, denetim, başlangıç puanı | Tamamlandı | Başlangıç: **`53,5 / 100`** (`83/160`, kapsam `%96,4`, 6 engelli) |
| Aşama 15 (Faz 1) — İlk MOD 2 düzeltmeleri | Tamamlandı | P0/P1 güvenlik, iş mantığı, N+1, koyu tema, `116/116` backend, `16/16` E2E (`86,4 / 100`) |
| Aşama 15 (Faz 2) — Kalan tüm bulgular (Dalga A + B + A1–A4) | Tamamlandı | `F-11`, `F-14`, `F-16`, `F-19`, `F-26`, `F-30`, `F-31`, `F-32` (`#0061a6`, `AppDatePicker`, `AuraSelect`, `TimeStepper`, `useUnsavedChangesGuard`/`UnsavedChangesModal`, `popstate`, `h1→h2`, `role="row"`, focus/Escape, PDF tx dışı, `OgrenciVeli` salt okunur, batch izin çakışma, DB temizlik migration'ları) |
| Aşama 16 — İkinci denetim & tam yeniden doğrulama | Tamamlandı | Backend **`131/131 OK`** (+ `13/13` final akademik regresyon); `makemigrations --check --dry-run academic coaching kutuphane` temiz; `tsc` `0` hata; ESLint `0` hata / `0` uyarı; E2E **`16/16 PASS`**; UI sweep `0/486` taşma, `0` raw date/select, `0` heading skip, `0` ARIA rol hatası, `0` `<24px` hedef |
| Aşama 17 — Sonuç raporları | Tamamlandı | `00-ilerleme.md`, `03-baslangic.md`, `09-bulgular.md`, `10-degisiklikler.md`, `12-sonuc.md` güncellendi |

## Sonuç
Tüm doğrulanmış ve kullanıcıca onaylanmış bulgular kapatıldı: **`53,5 / 100 → 96,6 / 100`** (`+43,1` puan; `83/160 → 155/160`, kapsam `%96,4`, `6` engelli).

## Açık Operasyonel / Ertelenen Maddeler
- **Uygulanan DB migration'ları (canlı `lms_db`'de `[X]`, yedek: `backend/private/backups/lms_db_pre_devam_cleanup_20261231.dump`, `51M`):**
  - `backend/apps/academic/migrations/0032_alter_classperiodattendancerecord_session_and_more.py`
  - `backend/apps/coaching/migrations/0009_alter_attendancecoachdigest_coach_and_more.py`
  - `backend/apps/kutuphane/migrations/0007_remove_attendancerecord_kutuphane_y_attenda_c127cb_idx_and_more.py`
- **Ortam engelleri:** Gerçek fiziksel cihaz, gerçek Safari/Firefox/Edge, gerçek tarayıcı zoom (`%67–%400`), ekran okuyucu, dev'de kapalı `redis`/`celery-worker`, `10k/100k` yük testi.
- **Geniş refactor (davranış korunumu için bilinçli bırakıldı):** İki öğrenci çekmecesinin birleştirilmesi, büyük bileşenlerin parçalanması, `Yoklama.module.css` dark seçici listelerine gömülü `29` eski sınıf, legacy `Var`/`Geldi` etiket birliği.

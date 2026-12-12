# Yedekleme ve Geri Yükleme (v2)

> **Format:** Manifest `2.0` (ZIP + opsiyonel AES-256-GCM).  
> **Eski sistem:** Manifest `1.0` / `.tar.gz` yedekleri **desteklenmez** (UI’da listelenmez / geri yüklenmez).

## Mimari

Sistem üç katmanlıdır ve **modül bilmez**:

1. **Backup Engine** (`apps.yedekleme.engine`) — export/ZIP/şifreleme/SHA-256/restore/dry-run/job log
2. **Resource Registry** (`BackupResource` + `register_resources`) — yedeklenebilir kaynak kataloğu
3. **Modules** — yalnızca `backup_resources.py` ile kaynak tanımlar; yedekleme kodu içermez

```
Modül AppConfig.ready
    → register_resources(label, RESOURCES)
    → sync_backup_resources / API sync
    → BackupResource satırları
    → Engine yalnızca registry okur
```

## Yedek türleri

| Tür | Anlamı |
|-----|--------|
| `full` | Varsayılan (`is_default`) aktif kaynaklar |
| `database` | DB kaynakları; `system.database` (pg_dump -Fc) varsa onu tercih eder |
| `files` | Medya / dosya / log / cache |
| `settings` | Configuration kaynakları |
| `selected` | İstekte verilen `resource_codes` |

## Kurulum

```bash
cd backend
python manage.py migrate yedekleme
python manage.py sync_backup_resources
```

### Şifreleme (AES-256-GCM)

```bash
# 32 byte önerilir (base64 veya passphrase; passphrase SHA-256 ile türetilir)
export BACKUP_ENCRYPTION_KEY="$(openssl rand -base64 32)"
```

Anahtar yokken `encrypt=true` yedek isteği hata verir.

### Depolama

`BACKUP_LOCAL_ROOT` (varsayılan: `backend/private/backups`).

## Cron (canlı — zorunlu)

UI’da “Günlük 03:00” ayarı **tek başına yedek almaz**. Canlıda cron kurulmalıdır.

### Hızlı kurulum (önerilen)

Sunucuda, repo kökünden **root** olarak:

```bash
cd /var/www/lms
sudo ./backend/scripts/install-backup-cron.sh
```

Bu işlem `/etc/cron.d/lms-yedekleme` dosyasını yazar:

- Her 5 dakika → `backup-cron-tick.sh` (paneldeki saat gelmeden Django açılmaz; saat geçtiyse ve bugün alınmadıysa `run_scheduled_backups`)
- Pazar 22:30 → yalnızca `system.media` (iletişim PDF’leri dahil). Günlük `last_run` kaydını ezmez.
- Her gün 04:00 → `purge_expired_backups`

### Doğrulama

```bash
# Cron dosyası
sudo cat /etc/cron.d/lms-yedekleme

# Hemen bir yedek dene
sudo -u lms bash -lc 'cd /var/www/lms/backend && set -a && . /etc/lms/env && set +a && /var/www/lms/venv/bin/python manage.py run_scheduled_backups --force'

# Log
sudo tail -f /var/log/lms/backups.log
```

UI: **Yedekleme → Otomatik Yedekleme** → sıklık (Günlük/Haftalık/Aylık) + saat/dakika → Kaydet.  
İsterseniz **Şimdi Çalıştır** ile cron beklemeden test edin.

### Manuel crontab (alternatif)

```cron
*/5 * * * * /var/www/lms/backend/scripts/backup-cron-tick.sh >> /var/log/lms/backups.log 2>&1
30 22 * * 0 cd /var/www/lms/backend && set -a && . /etc/lms/env && set +a && /var/www/lms/venv/bin/python manage.py run_scheduled_backups --kind selected --resources system.media --trigger weekly --skip-schedule-record >> /var/log/lms/backups.log 2>&1
0 4 * * * cd /var/www/lms/backend && set -a && . /etc/lms/env && set +a && /var/www/lms/venv/bin/python manage.py purge_expired_backups >> /var/log/lms/backups.log 2>&1
```

Docker production: `communication-cron` servisi `deploy/cron/lms-yedekleme` şablonunu da
çalıştırır (ek kurulum gerekmez). Arşivler `backups_prod` volume'ünde kalıcıdır; kilit
`lock_prod` volume'ünde backend ile paylaşılır.

Docker development (opsiyonel, cron yok):

```bash
docker compose -f docker-compose.dev.yml --env-file .env.docker --profile backup up -d backup-scheduler
```

`backup-scheduler` 5 dakikada bir `backup-cron-tick.sh` çalıştırır. Haftalık medya yedeği yalnız
sunucu cron'undadır.

### Zamanlayıcı sağlığı

Tick her çalıştığında `private/backups/.scheduler_heartbeat` dosyasını günceller. Panel bu dosyaya
bakar: 15 dakikadır sinyal yoksa veya beklenen günlük yedek (dönem + 2 saat) alınmadıysa
**Yedekleme → Genel Bakış** uyarı gösterir. Ayarı "Günlük" yapmak tek başına yeterli değildir.

### Kilit

Tick ve `cron-flock.sh` kilidi fd 9'da tutup `LMS_BACKUP_LOCK_FD=9` ile Django'ya devreder.
Django aynı dosyayı ayrıca açıp kilitlemeye çalışmaz (önceden kendi kilidine takılıp
"Zaten devam eden bir yedekleme var" hatası veriyordu).

### Saklama

- `BACKUP_MAX_AGE_DAYS` (5): günlük ve manuel yedeklerin yaş sınırı; haftalık medya en fazla 21 gün.
- `BACKUP_RETENTION_MIN_KEEP` (3): yedekler art arda başarısız olsa da en yeni N başarılı
  veritabanı yedeği silinmez.
- `BACKUP_RETENTION_MEDIA_KEEP` (2): tutulacak haftalık medya yedeği sayısı.
- Kayıtsız arşivler (ör. tam geri yüklemeden önce alınmış yeni yedekler) silinmeden önce
  `manifest.json` okunarak geçmişe geri kaydedilir.

Manuel test / hemen çalıştır:

```bash
python manage.py run_scheduled_backups --force
# veya UI: Otomatik Yedekleme → Şimdi Çalıştır
# veya API: POST /yedekleme/api/schedule/run/
```

Otomatik ayarlar: Kapalı / Günlük / Haftalık / Aylık, saat-dakika, max yedek, eskiyi sil.

## İndirilen yedeği tekrar yükleme

1. UI → **Geri Yükleme** → “İndirilmiş yedeği yükle” (`.zip` / `.zip.enc`, format v2)
2. Dosya sisteme kaydolur (geçmiş listesine düşer)
3. Analiz → Dry-run → `RESTORE` yazarak geri yükle

API: `POST /yedekleme/api/backups/upload/` (multipart `file`)

## Google Drive yedekleme

Uygulama şu an yedekleri **yerel diske** yazar (`BACKUP_LOCAL_ROOT`). Google Drive için önerilen yol: sunucuda **rclone** ile klasörü Drive’a senkronlamak (motor değiştirilmez).

```bash
# 1) rclone kurulumu + remote (ör. gdrive)
rclone config

# 2) Yedek klasörünü Drive'a kopyala (cron, yedekten ~10 dk sonra)
# Production örnek:
# Hazır şablon: deploy/cron/lms-backup-gdrive (install-lms-cron.sh kurar)
15 3 * * * rclone copy /var/www/lms/backend/private/backups gdrive:3k-kampus-backups --include '**/*.zip' --include '**/*.zip.enc' --max-age 7d && rclone delete gdrive:3k-kampus-backups --min-age 30d --include '**/*.zip' --include '**/*.zip.enc'

# Docker volume yolu genelde:
# rclone copy /var/lib/docker/volumes/.../backups gdrive:3k-kampus-backups ...
```

Notlar:
- Şifreli yedek (`.zip.enc`) tercih edin; Drive’da da `BACKUP_ENCRYPTION_KEY` olmadan açılamaz.
- Şablondaki `rclone delete --min-age 30d` Drive'da 30 günden eski arşivleri siler; yerel saklama kuralından bağımsızdır.
- Native “Drive’a doğrudan API upload” provider henüz yok; ihtiyaç halinde ayrı faz olarak eklenebilir.

## E-posta bildirimleri

Panel: **Yedekleme → Ayarlar** — bildirimleri açın, adresleri girin, **Başarılı yedekte bildir** işaretleyin, **Test maili gönder** ile doğrulayın.

Sunucuda SMTP (`/etc/lms/env`):

```bash
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_HOST_USER=your@gmail.com
EMAIL_HOST_PASSWORD=uygulama-sifresi
DEFAULT_FROM_EMAIL=your@gmail.com
```

Değişiklikten sonra: `sudo systemctl restart lms-backend`

Otomatik ve manuel yedekler tamamlandığında (veya hata olduğunda) ayarlara göre mail gider.

## API

Base: `/yedekleme/api/`

| Endpoint | Yetki |
|----------|-------|
| `GET dashboard/` | read |
| `GET/POST resources/`, `PATCH resources/<id>/`, `POST .../deactivate/`, `POST resources/sync/` | read / manage |
| `GET/POST backups/`, `POST backups/upload/` | read / create (+restore upload) |
| `.../preview/`, `.../download/` | read |
| `.../verify/`, `.../analyze/`, `.../dry-run/`, `.../restore/` | restore |
| `DELETE .../delete/`, `GET/PUT schedule/`, `POST schedule/run/`, `GET/PUT settings/`, `POST settings/test-email/`, `POST purge/` | manage / create |
| `GET logs/`, `GET jobs/<id>/` | read |

İzin kodları: `yedekleme.read`, `yedekleme.create`, `yedekleme.restore`, `yedekleme.manage`.

## UI

`/admin/yedekleme` — sekmeler: Genel Durum, Manuel Yedek, Otomatik, Kaynaklar, Geçmiş, Geri Yükleme, Günlükler, Ayarlar.

## Yeni modül ekleme

1. `apps/<modül>/backup_resources.py` içinde `RESOURCES = [ResourceSpec(...)]`
2. `AppConfig.ready` içinde `register_resources(self.label, RESOURCES)`
3. `python manage.py sync_backup_resources`

Motor koduna dokunulmaz.

## Geri yükleme akışı

1. Önizle / Doğrula (SHA-256)
2. Analiz (kaynaklar, ETA, eksik, uyumsuzluk, çakışma)
3. Dry-run (satır/dosya simülasyonu; yan etki yok)
4. `confirm: "RESTORE"` ile geri yükleme

`system.database` tam dump restore: `pg_restore --clean --if-exists` (yıkıcı).

## Geçiş notu

Eski `.tar.gz` artifact kayıtları DB’de kalsa bile v2 motoru onları açmaz. Diskteki eski dosyalar manuel silinebilir.

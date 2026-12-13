## Özet
- Bu değişiklik ne yapıyor?

## Test Kontrol Listesi
- [ ] Docker (`./scripts/docker-dev.sh`) üzerinde test edildi
- [ ] Backend testleri geçti (`DJANGO_ENV=test python manage.py test ...`)
- [ ] Frontend build / TypeScript kontrolü temiz (`npm run build` / `npx tsc --noEmit`)
- [ ] Yeni model değişikliği varsa migration üretildi (`makemigrations`)

## Canlıya Aktarım Notları
- Migration, yeni ortam değişkeni (`.env` / `/etc/lms/env`) veya cron değişikliği gerektiriyor mu?

#!/usr/bin/env bash
# Cron'u olmayan ortamlar (Docker dev) için otomatik yedek zamanlayıcısı.
# Her turda backup-cron-tick.sh çalışır: panelde ayarlanan saat gelmemişse
# Django açılmaz, gelmişse günlük yedeği bir kez alır ve saklama kuralını uygular.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INTERVAL="${BACKUP_SCHEDULER_INTERVAL:-300}"
WAIT_URL="${BACKUP_SCHEDULER_WAIT_URL:-}"

if [[ -n "$WAIT_URL" ]]; then
  echo "[backup-scheduler] backend bekleniyor: $WAIT_URL"
  until curl --silent --output /dev/null --max-time 3 "$WAIT_URL"; do
    sleep 3
  done
fi

echo "[backup-scheduler] basladi; kontrol araligi ${INTERVAL}s"
trap 'echo "[backup-scheduler] durduruldu"; exit 0' TERM INT

while true; do
  # Container ortamı zaten yüklü; sunucu ortam dosyası aranmasın.
  LMS_ENV_FILE="${LMS_ENV_FILE:-/nonexistent}" bash "$SCRIPT_DIR/backup-cron-tick.sh"
  sleep "$INTERVAL" &
  wait $!
done

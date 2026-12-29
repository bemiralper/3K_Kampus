#!/usr/bin/env bash
# Atomic Next.js .next swap with previous static chunk preservation & auto-rollback.
# Usage (run on production server as root after staging build into .next-new/):
#   ./backend/scripts/deploy-frontend-atomic.sh [--port 3000] [--service lms-frontend]
set -euo pipefail

FRONTEND_DIR="${LMS_FRONTEND_DIR:-/var/www/lms/frontend}"
STAGE_DIR="${LMS_NEXT_STAGE_DIR:-$FRONTEND_DIR/.next-new}"
LIVE_DIR="$FRONTEND_DIR/.next"
BACKUP_DIR="$FRONTEND_DIR/.next-old"
PREV_STATIC_DIR="$FRONTEND_DIR/.next-prev-static"
SERVICE="${LMS_FRONTEND_SERVICE:-lms-frontend}"
PORT="${LMS_FRONTEND_PORT:-3000}"
RUN_USER="${LMS_RUN_USER:-lms}"
RUN_GROUP="${LMS_RUN_GROUP:-www-data}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:?}"; shift ;;
    --service) SERVICE="${2:?}"; shift ;;
    --stage) STAGE_DIR="${2:?}"; shift ;;
    --frontend-dir) FRONTEND_DIR="${2:?}"; LIVE_DIR="$FRONTEND_DIR/.next"; BACKUP_DIR="$FRONTEND_DIR/.next-old"; PREV_STATIC_DIR="$FRONTEND_DIR/.next-prev-static"; shift ;;
    *) echo "Bilinmeyen argüman: $1" >&2; exit 1 ;;
  esac
  shift
done

log() { printf '[atomic-frontend] %s\n' "$*"; }

if [[ ! -d "$STAGE_DIR" || ! -f "$STAGE_DIR/BUILD_ID" ]]; then
  echo "[atomic-frontend] HATA: geçerli staging build yok: $STAGE_DIR" >&2
  exit 1
fi

BUILD_ID="$(cat "$STAGE_DIR/BUILD_ID")"
if [[ ! -f "$STAGE_DIR/static/${BUILD_ID}/_buildManifest.js" ]]; then
  echo "[atomic-frontend] HATA: _buildManifest.js eksik (BUILD_ID=${BUILD_ID})" >&2
  exit 1
fi

# Açık sekmelerin eski hash'li JS/CSS dosyalarını 404 almadan yükleyebilmesi için
# önceki 1 sürümün static dosyalarını ezmeden koru.
if [[ -d "$LIVE_DIR/static" ]]; then
  log "Önceki sürüm static chunk'ları korunuyor (yalnız eksik dosyalar)"
  rm -rf "$PREV_STATIC_DIR"
  cp -al "$LIVE_DIR/static" "$PREV_STATIC_DIR" 2>/dev/null || cp -r "$LIVE_DIR/static" "$PREV_STATIC_DIR"
  cp -rn "$LIVE_DIR/static/." "$STAGE_DIR/static/" 2>/dev/null || true
fi

if [[ "$(id -u)" -eq 0 ]] && id "$RUN_USER" &>/dev/null 2>&1; then
  chown -R "${RUN_USER}:${RUN_GROUP}" "$STAGE_DIR"
fi

log "Atomik geçiş: BUILD_ID=${BUILD_ID}"
rm -rf "$BACKUP_DIR"
if [[ -d "$LIVE_DIR" ]]; then
  mv "$LIVE_DIR" "$BACKUP_DIR"
fi
mv "$STAGE_DIR" "$LIVE_DIR"

rollback() {
  echo "[atomic-frontend] Sağlık kontrolü başarısız — önceki .next geri yükleniyor!" >&2
  if [[ -d "$BACKUP_DIR" ]]; then
    rm -rf "${LIVE_DIR}.broken"
    [[ -d "$LIVE_DIR" ]] && mv "$LIVE_DIR" "${LIVE_DIR}.broken"
    mv "$BACKUP_DIR" "$LIVE_DIR"
    systemctl restart "$SERVICE" || true
  fi
  exit 1
}

log "Servis yeniden başlatılıyor: $SERVICE"
if ! systemctl restart "$SERVICE"; then
  rollback
fi

waited=0
until curl -fsS --max-time 4 "http://127.0.0.1:${PORT}/version" | grep -q "\"${BUILD_ID}\""; do
  sleep 2
  waited=$((waited + 2))
  if (( waited >= 45 )); then
    # Eski sürüm /version endpoint'i yoksa sadece 200 OK kontrol et
    if curl -fsS -o /dev/null --max-time 4 "http://127.0.0.1:${PORT}/"; then
      log "Uyarı: /version BUILD_ID eşleşmesi doğrulanamadı ama / 200 döndü."
      break
    fi
    rollback
  fi
done

rm -rf "$BACKUP_DIR" "$PREV_STATIC_DIR" "${LIVE_DIR}.broken"
log "Tamamlandı: BUILD_ID=${BUILD_ID} canlıda (eski static chunk'lar korundu)."

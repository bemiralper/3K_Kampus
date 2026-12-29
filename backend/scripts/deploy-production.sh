#!/usr/bin/env bash
# Canlı deploy: git pull → pip (opsiyonel) → migrate → collectstatic → frontend build → servis restart
#
# Kullanım (sunucuda, repo kökünden veya backend/scripts/):
#   export LMS_APP_ROOT=/var/www/lms
#   export LMS_BACKEND_SERVICE=lms-backend
#   export LMS_FRONTEND_SERVICE=lms-frontend
#   ./backend/scripts/deploy-production.sh
#
# Bayraklar:
#   --no-git        git pull atla (kod zaten güncellendi)
#   --no-frontend   npm build atla
#   --no-restart    systemctl restart atla
#   --no-pip        requirements.txt kurulumunu atla
#   --branch main   çekilecek dal
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${LMS_BACKEND_DIR:-$(dirname "$SCRIPT_DIR")}"
APP_ROOT="${LMS_APP_ROOT:-$(dirname "$BACKEND_DIR")}"
FRONTEND_DIR="${LMS_FRONTEND_DIR:-$APP_ROOT/frontend}"
REQUIREMENTS="${LMS_REQUIREMENTS:-$APP_ROOT/requirements.txt}"

if [[ -n "${LMS_VENV:-}" ]]; then
  PYTHON="$LMS_VENV"
elif [[ -x "$APP_ROOT/venv/bin/python" ]]; then
  PYTHON="$APP_ROOT/venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON="$(command -v python3)"
else
  echo "Python bulunamadı. LMS_VENV veya $APP_ROOT/venv/bin/python ayarlayın." >&2
  exit 1
fi

PIP="${LMS_PIP:-${PYTHON%python}pip}"
if [[ ! -x "$PIP" ]]; then
  PIP="$PYTHON -m pip"
fi

export DJANGO_ENV=production

SKIP_GIT=false
SKIP_FRONTEND=false
SKIP_RESTART=false
SKIP_PIP=false
GIT_BRANCH="${LMS_GIT_BRANCH:-main}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-git) SKIP_GIT=true ;;
    --no-frontend) SKIP_FRONTEND=true ;;
    --no-restart) SKIP_RESTART=true ;;
    --no-pip) SKIP_PIP=true ;;
    --branch)
      GIT_BRANCH="${2:?--branch için dal adı gerekli}"
      shift
      ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *)
      echo "Bilinmeyen argüman: $1 (--help)" >&2
      exit 1
      ;;
  esac
  shift
done

log() { printf '[deploy] %s\n' "$*"; }

MAINTENANCE_FLAG="${LMS_MAINTENANCE_FLAG:-/var/lib/3k/maintenance.enable}"

maintenance_on() {
  mkdir -p "$(dirname "$MAINTENANCE_FLAG")"
  touch "$MAINTENANCE_FLAG"
  log "Bakım modu AÇIK (kullanıcılar bilgilendirme sayfası görür): $MAINTENANCE_FLAG"
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
    systemctl reload nginx 2>/dev/null || true
  fi
}

maintenance_off() {
  rm -f "$MAINTENANCE_FLAG"
  log "Bakım modu KAPALI"
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
    systemctl reload nginx 2>/dev/null || true
  fi
}

deploy_cleanup() {
  maintenance_off
}
trap deploy_cleanup EXIT

# systemd User=lms ile çalışır; root olarak npm build .next'i root sahipli bırakır → EACCES
run_as_app_user() {
  if [[ "$(id -u)" -eq 0 ]] && id "$LMS_RUN_USER" &>/dev/null 2>&1; then
    sudo -u "$LMS_RUN_USER" "$@"
  else
    "$@"
  fi
}

fix_frontend_tree_permissions() {
  [[ -d "$FRONTEND_DIR" ]] || return 0
  if [[ "$(id -u)" -ne 0 ]]; then
    return 0
  fi
  if ! id "$LMS_RUN_USER" &>/dev/null 2>&1; then
    log "Uyarı: $LMS_RUN_USER yok — frontend sahipliği düzeltilmedi"
    return 0
  fi
  log "frontend sahipliği: ${LMS_RUN_USER}:${LMS_RUN_GROUP} (.next, node_modules)"
  chown -R "$LMS_RUN_USER:$LMS_RUN_GROUP" "$FRONTEND_DIR/.next" 2>/dev/null || true
  chown -R "$LMS_RUN_USER:$LMS_RUN_GROUP" "$FRONTEND_DIR/node_modules" 2>/dev/null || true
}

resolve_backend_runtime_user() {
  local user="$LMS_RUN_USER"
  if [[ -n "${LMS_BACKEND_SERVICE:-}" ]] && command -v systemctl >/dev/null 2>&1; then
    local unit_user
    unit_user="$(systemctl show "$LMS_BACKEND_SERVICE" -p User --value 2>/dev/null || true)"
    if [[ -n "$unit_user" && "$unit_user" != "root" ]]; then
      user="$unit_user"
    fi
  fi
  printf '%s' "$user"
}

ensure_var_lib_3k_permissions() {
  local state_dir backend_user
  state_dir="$(dirname "$MAINTENANCE_FLAG")"
  backend_user="$(resolve_backend_runtime_user)"
  mkdir -p "$state_dir"
  if [[ "$(id -u)" -ne 0 ]]; then
    return 0
  fi
  if ! id "$backend_user" &>/dev/null 2>&1; then
    log "Uyarı: $backend_user yok — $state_dir sahipliği düzeltilmedi"
    return 0
  fi
  chown "$backend_user:$LMS_RUN_GROUP" "$state_dir"
  chmod 775 "$state_dir"
  if [[ -f "$MAINTENANCE_FLAG" ]]; then
    chown "$backend_user:$LMS_RUN_GROUP" "$MAINTENANCE_FLAG" 2>/dev/null || true
  fi
  log "State/bakım dizini: $state_dir ($backend_user:$LMS_RUN_GROUP, 775)"
}

# systemd EnvironmentFile gibi: set -a ile tüm değişkenleri export et
LMS_ENV_FILE="${LMS_ENV_FILE:-/etc/lms/env}"
LMS_RUN_USER="${LMS_RUN_USER:-lms}"
LMS_RUN_GROUP="${LMS_RUN_GROUP:-www-data}"
if [[ -f "$LMS_ENV_FILE" ]]; then
  log "Ortam dosyası yükleniyor: $LMS_ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  source "$LMS_ENV_FILE"
  set +a
else
  log "Uyarı: $LMS_ENV_FILE bulunamadı"
fi

if [[ -z "${ALLOWED_HOSTS:-}" ]]; then
  cat >&2 <<EOF
[deploy] HATA: ALLOWED_HOSTS tanımlı değil.

Deploy öncesi ortam dosyasını yükleyin:
  set -a && source /etc/lms/env && set +a

Dosyada örnek satır:
  ALLOWED_HOSTS=www.3kkampus.com,3kkampus.com,127.0.0.1,localhost

Sonra tekrar:
  ./backend/scripts/deploy-production.sh --no-git
EOF
  exit 1
fi

log "APP_ROOT=$APP_ROOT"
log "BACKEND=$BACKEND_DIR"
log "PYTHON=$PYTHON"
log "DJANGO_ENV=$DJANGO_ENV"

log "aktif yedek kontrolü (bakım, cron ve yeniden başlatmadan önce)"
cd "$BACKEND_DIR"
set +e
"$PYTHON" manage.py check_backup_idle
idle_code=$?
set -e
if [[ "$idle_code" -ne 0 ]]; then
  echo "[deploy] Aktif veya sahibi belirsiz yedek var. Bakım açılmadı, cron yazılmadı, servis yeniden başlatılmadı." >&2
  exit "$idle_code"
fi
cd "$APP_ROOT"

ensure_var_lib_3k_permissions

maintenance_on

cd "$APP_ROOT"

ROLLBACK_FILE="${LMS_ROLLBACK_FILE:-/var/lib/3k/last-deploy-sha}"
PRE_DEPLOY_SHA=""
PRE_DEPLOY_TAG=""

if [[ "$SKIP_GIT" != true ]]; then
  if [[ -d .git ]]; then
    PRE_DEPLOY_SHA="$(git rev-parse HEAD)"
    PRE_DEPLOY_TAG="deploy-backup-$(date +%Y%m%d-%H%M%S)"
    log "Geri alma noktası: $PRE_DEPLOY_TAG ($PRE_DEPLOY_SHA)"
    git tag "$PRE_DEPLOY_TAG" "$PRE_DEPLOY_SHA" 2>/dev/null || log "Uyarı: etiket oluşturulamadı (yetki?)"
    mkdir -p "$(dirname "$ROLLBACK_FILE")" 2>/dev/null || true
    if { echo "$PRE_DEPLOY_SHA"; echo "$PRE_DEPLOY_TAG"; } > "$ROLLBACK_FILE" 2>/dev/null; then
      log "Rollback kaydı: $ROLLBACK_FILE"
    elif { echo "$PRE_DEPLOY_SHA"; echo "$PRE_DEPLOY_TAG"; } > "$APP_ROOT/.last-deploy-sha" 2>/dev/null; then
      ROLLBACK_FILE="$APP_ROOT/.last-deploy-sha"
      log "Rollback kaydı: $ROLLBACK_FILE"
    fi
    log "Git: fetch + checkout $GIT_BRANCH + pull"
    git fetch origin
    git checkout "$GIT_BRANCH"
    git pull --ff-only origin "$GIT_BRANCH"
  else
    log "Git repo yok — pull atlandı"
  fi
else
  log "Git pull atlandı (--no-git)"
fi

if [[ "$SKIP_PIP" != true && -f "$REQUIREMENTS" ]]; then
  log "Python bağımlılıkları: $REQUIREMENTS"
  if [[ "$PIP" == *"-m pip"* ]]; then
    $PYTHON -m pip install -r "$REQUIREMENTS"
  else
    "$PIP" install -r "$REQUIREMENTS"
  fi
else
  log "pip kurulumu atlandı"
fi

# PDF raporları (Gelir/Gider, Cari, Gün Sonu) — Playwright Chromium
log "Playwright Chromium (PDF dışa aktarma)"
if [[ "$PIP" == *"-m pip"* ]]; then
  $PYTHON -m playwright install chromium
else
  "$PYTHON" -m playwright install chromium
fi
if [[ "$(id -u)" -eq 0 ]]; then
  $PYTHON -m playwright install-deps chromium 2>/dev/null || log "Uyarı: playwright install-deps başarısız"
else
  $PYTHON -m playwright install-deps chromium 2>/dev/null || log "Not: playwright sistem paketleri için root gerekebilir (install-deps)"
fi

cd "$BACKEND_DIR"

log "migrate"
"$PYTHON" manage.py migrate --noinput

log "collectstatic"
"$PYTHON" manage.py collectstatic --noinput

MEDIA_DIR="$BACKEND_DIR/media"
log "media dizini hazırlanıyor: $MEDIA_DIR"
mkdir -p "$MEDIA_DIR"
if [[ "$(id -u)" -eq 0 ]] && id "$LMS_RUN_USER" &>/dev/null 2>&1; then
  chown -R "$LMS_RUN_USER:$LMS_RUN_GROUP" "$MEDIA_DIR"
  chmod -R u+rwX,g+rwX,o+rX "$MEDIA_DIR"
fi
media_files="$(find "$MEDIA_DIR" -type f 2>/dev/null | wc -l | tr -d ' ')"
log "media dosya sayısı: ${media_files:-0}"
if [[ "${media_files:-0}" -eq 0 ]]; then
  log "Uyarı: backend/media boş — nginx /media/ 404 verebilir; verify-production-media.sh ile kontrol edin"
fi

BACKUP_DIR="${BACKUP_LOCAL_ROOT:-/var/lib/3k/backups}"
log "yedek depo dizini hazırlanıyor: $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"
if [[ "$(id -u)" -eq 0 ]] && id "$LMS_RUN_USER" &>/dev/null 2>&1; then
  chown -R "$LMS_RUN_USER:$LMS_RUN_GROUP" "$BACKUP_DIR"
  chmod -R u+rwX,g+rwX "$BACKUP_DIR"
fi

log "setup_roles (izin seed — idempotent)"
"$PYTHON" manage.py setup_roles

if [[ "$SKIP_FRONTEND" != true && -d "$FRONTEND_DIR" ]]; then
  LMS_NODE_OPTIONS="${LMS_NODE_OPTIONS:---max-old-space-size=3072}"
  log "frontend build: $FRONTEND_DIR (user: ${LMS_RUN_USER}, NODE_OPTIONS=${LMS_NODE_OPTIONS})"
  cd "$FRONTEND_DIR"
  if [[ -f package-lock.json ]]; then
    run_as_app_user npm ci
  else
    run_as_app_user npm install
  fi
  log "frontend: mevcut .next yedekleniyor (build düşerse geri dönülecek)"
  rm -rf "$FRONTEND_DIR/.next.prev"
  if [[ -d "$FRONTEND_DIR/.next" ]]; then
    mv "$FRONTEND_DIR/.next" "$FRONTEND_DIR/.next.prev"
  fi
  if [[ "$(id -u)" -eq 0 ]] && id "$LMS_RUN_USER" &>/dev/null 2>&1; then
    chown "$LMS_RUN_USER:$LMS_RUN_GROUP" "$FRONTEND_DIR"
  fi
  if ! run_as_app_user env NODE_OPTIONS="$LMS_NODE_OPTIONS" npm run build; then
    echo "[deploy] HATA: frontend build başarısız — önceki .next geri yükleniyor." >&2
    rm -rf "$FRONTEND_DIR/.next"
    if [[ -d "$FRONTEND_DIR/.next.prev" ]]; then
      mv "$FRONTEND_DIR/.next.prev" "$FRONTEND_DIR/.next"
    fi
    exit 1
  fi
  webpack_file="$(run_as_app_user bash -c 'ls -1 .next/static/chunks/webpack-*.js 2>/dev/null | head -1')"
  if [[ -z "$webpack_file" || ! -f "$webpack_file" ]]; then
    echo "[deploy] HATA: webpack chunk oluşmadı — önceki .next geri yükleniyor." >&2
    rm -rf "$FRONTEND_DIR/.next"
    if [[ -d "$FRONTEND_DIR/.next.prev" ]]; then
      mv "$FRONTEND_DIR/.next.prev" "$FRONTEND_DIR/.next"
    fi
    exit 1
  fi
  build_id="$(run_as_app_user cat .next/BUILD_ID)"
  if [[ ! -f ".next/static/${build_id}/_buildManifest.js" ]]; then
    echo "[deploy] HATA: _buildManifest.js yok (BUILD_ID=${build_id}) — önceki .next geri yükleniyor." >&2
    rm -rf "$FRONTEND_DIR/.next"
    if [[ -d "$FRONTEND_DIR/.next.prev" ]]; then
      mv "$FRONTEND_DIR/.next.prev" "$FRONTEND_DIR/.next"
    fi
    exit 1
  fi
  if [[ -d "$FRONTEND_DIR/.next.prev/static" ]]; then
    log "önceki sürüm static chunk'ları korunuyor (açık sekmeler 404 almasın)"
    run_as_app_user cp -rn "$FRONTEND_DIR/.next.prev/static/." "$FRONTEND_DIR/.next/static/" 2>/dev/null || true
  fi
  rm -rf "$FRONTEND_DIR/.next.prev"
  log "frontend build OK: $(basename "$webpack_file"), BUILD_ID=${build_id}"
  fix_frontend_tree_permissions
else
  log "frontend build atlandı"
fi

log "cron kilit şablonları kuruluyor"
if [[ "$(id -u)" -eq 0 ]]; then
  "$SCRIPT_DIR/install-lms-cron.sh"
else
  sudo "$SCRIPT_DIR/install-lms-cron.sh"
fi

if [[ "$SKIP_RESTART" != true ]]; then
  restarted=false
  if [[ -z "${LMS_BACKEND_SERVICE:-}" ]]; then
    for svc in lms-backend lms-gunicorn gunicorn-lms; do
      if systemctl list-unit-files "${svc}.service" 2>/dev/null | grep -qE 'enabled|disabled'; then
        LMS_BACKEND_SERVICE=$svc
        break
      fi
    done
  fi
  if [[ -z "${LMS_FRONTEND_SERVICE:-}" ]]; then
    for svc in lms-frontend lms-next; do
      if systemctl list-unit-files "${svc}.service" 2>/dev/null | grep -qE 'enabled|disabled'; then
        LMS_FRONTEND_SERVICE=$svc
        break
      fi
    done
  fi
  if [[ -n "${LMS_BACKEND_SERVICE:-}" ]]; then
    log "restart backend: $LMS_BACKEND_SERVICE"
    sudo systemctl restart "$LMS_BACKEND_SERVICE"
    restarted=true
    # SSE (iletişim canlı dinleme) sync worker'da worker'ı bloklar → 503 / WORKER TIMEOUT
    if ! systemctl cat "$LMS_BACKEND_SERVICE" 2>/dev/null | grep -q -- '--worker-class[= ]gthread'; then
      log "UYARI: $LMS_BACKEND_SERVICE gthread worker kullanmıyor."
      log "       ExecStart satırına '--worker-class gthread --threads 8' ekleyin"
      log "       (bkz. docs/deployment/production-deploy.md)."
    fi
  fi
  if [[ -n "${LMS_FRONTEND_SERVICE:-}" ]]; then
    log "restart frontend: $LMS_FRONTEND_SERVICE"
    sudo systemctl restart "$LMS_FRONTEND_SERVICE"
    restarted=true
    frontend_restarted=true
  fi
  if [[ -n "${LMS_PM2_APP:-}" ]]; then
    log "pm2 reload: $LMS_PM2_APP"
    pm2 reload "$LMS_PM2_APP"
    restarted=true
    frontend_restarted=true
  fi
  if [[ "$restarted" != true ]]; then
    log "Servis restart atlandı — LMS_BACKEND_SERVICE, LMS_FRONTEND_SERVICE veya LMS_PM2_APP tanımlayın"
  fi
  # Yeni build üretildi ama frontend süreci yenilenmediyse eski arayüz sunulmaya
  # devam eder ve bu sessizce fark edilmez. Bu durumu hata olarak bildir.
  if [[ -n "${build_id:-}" && "${frontend_restarted:-false}" != true ]]; then
    echo "[deploy] HATA: frontend build üretildi (BUILD_ID=${build_id}) ama frontend süreci" >&2
    echo "         yeniden başlatılmadı — canlı hâlâ ESKİ arayüzü sunuyor." >&2
    echo "         LMS_FRONTEND_SERVICE (veya LMS_PM2_APP) tanımlayıp tekrar deneyin." >&2
    exit 1
  fi
else
  log "Servis restart atlandı (--no-restart)"
fi

verify_frontend_serves_new_build() {
  local build_file="$FRONTEND_DIR/.next/BUILD_ID"
  [[ -f "$build_file" ]] || return 0
  local port="${LMS_FRONTEND_PORT:-3000}"

  local waited=0
  until curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:${port}/"; do
    (( waited += 3 ))
    if (( waited > 90 )); then
      echo "[deploy] HATA: frontend ${port} portunda 90 sn içinde yanıt vermedi." >&2
      exit 1
    fi
    sleep 3
  done

  # Süreç build'den önce başladıysa bellekteki eski manifest'i sunuyor demektir.
  if [[ -n "${LMS_FRONTEND_SERVICE:-}" ]]; then
    local started build_time
    started="$(systemctl show "$LMS_FRONTEND_SERVICE" -p ActiveEnterTimestamp --value 2>/dev/null || true)"
    if [[ -n "$started" ]]; then
      started="$(date -d "$started" +%s 2>/dev/null || echo 0)"
      build_time="$(stat -c %Y "$build_file" 2>/dev/null || echo 0)"
      if (( started > 0 && build_time > 0 && started < build_time )); then
        echo "[deploy] HATA: $LMS_FRONTEND_SERVICE build'den ÖNCE başlatılmış —" >&2
        echo "         canlı eski arayüzü sunuyor. Çözüm:" >&2
        echo "         sudo systemctl restart $LMS_FRONTEND_SERVICE" >&2
        exit 1
      fi
    fi
  fi
  log "frontend doğrulandı: yeni build sunuluyor (BUILD_ID=$(cat "$build_file"))"
}

if [[ "$SKIP_FRONTEND" != true && "$SKIP_RESTART" != true ]]; then
  verify_frontend_serves_new_build
fi

log "Deploy tamamlandı."
if [[ -n "${PRE_DEPLOY_SHA:-}" ]]; then
  log "Geri alma: git checkout $PRE_DEPLOY_SHA && ./backend/scripts/deploy-production.sh --no-git"
  log "veya etiket: git checkout $PRE_DEPLOY_TAG"
fi

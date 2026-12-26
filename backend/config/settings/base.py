"""
Django Base Settings
Enterprise-level multi-tenant architecture
"""
import os
from pathlib import Path

# Build paths
BASE_DIR = Path(__file__).resolve().parent.parent.parent
ROOT_DIR = BASE_DIR.parent

# SECURITY WARNING: keep the secret key used in production secret!
SECRET_KEY = os.environ.get('SECRET_KEY', 'django-insecure-dev-key-change-in-production')

# Application definition
INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'django.contrib.humanize',
    'rest_framework',
    'corsheaders',
    
    # Local apps
    'apps.kurum',
    'apps.sube',
    'apps.egitim_yili',
    'apps.egitim_tanimlari',
    'apps.okul',
    'apps.egitim_paketleri',
    'apps.kimlik',  # Kimlik birleştirme (Kisi) — ogrenci/personel'den önce
    'apps.ogrenci',
    'apps.ogrenci_kayit',  # Yeni wizard sistemi
    'apps.oda',  # Fiziksel mekan yönetimi
    'apps.sinif',
    'apps.personel',
    'apps.finans',
    'apps.rapor',
    'apps.auth_custom',
    'apps.roller',  # Rol Yönetimi - Birimlerden bağımsız yetki sistemi
    'apps.term',   # Eğitim Dönemleri
    'apps.academic',  # Akademik Planlama - Zaman Şablonları ve Ders Saatleri
    'apps.ozel_ders',  # Özel Ders / Premium birebir operasyon
    'apps.coaching',  # Koçluk Yönetimi - Öğrenci koçluk ve mentörlük sistemi
    'apps.coaching.assignment_manual',  # Manuel Ödev Atama - Koç tarafından manuel ödev atama
    'apps.coaching.study_program',  # Çalışma Programı - Haftalık çalışma planlaması
    'apps.coaching.olcme_degerlendirme',  # Ölçme ve Değerlendirme - Sınav yönetimi ve analiz
    'apps.resources',  # Kaynak Kütüphanesi - Kitap bazlı içerik yönetimi
    'apps.student_resources',  # Öğrenci Kaynak Havuzu - Kaynak atama yönetimi
    'apps.kutuphane',  # Kütüphane Yönetimi - Etüt salonu ve koltuk yönetimi
    'apps.etut_merkezi.apps.EtutMerkeziConfig',  # Etüt Merkezi v2 (paralel yeni modül)
    'apps.odeme_takip',  # Ödeme Takip - Sözleşme, taksit, tahsilat yönetimi
    'apps.takvim',  # Takvim - Merkezi etkinlik ve takvim yönetimi
    'apps.gorev',  # Görev Yönetimi - Görev, hatırlatma, planlama
    'apps.communication',  # İletişim Merkezi - WhatsApp / SMS / Email
    'apps.website',  # Kurumsal web sitesi / landing page CMS
    'apps.yedekleme',  # Platform geneli yedekleme ve geri yükleme
    'apps.sistem_yonetimi.apps.SistemYonetimiConfig',  # Sistem Yönetimi (System Center)
    'apps.dashboard.apps.DashboardConfig',
    'apps.mobile_identity.apps.MobileIdentityConfig',
    'apps.student_portal.apps.StudentPortalConfig',
]

# WhatsApp Business Cloud API (dev: empty defaults)
# Enable only after assignment_manual.0022 and the PDF job worker/cron are ready.
ASSIGNMENT_OPERATION_LEDGER_ENABLED = os.environ.get('ASSIGNMENT_OPERATION_LEDGER_ENABLED', 'False').lower() == 'true'

WHATSAPP_PHONE_NUMBER_ID = os.environ.get('WHATSAPP_PHONE_NUMBER_ID', '')
WHATSAPP_WABA_ID = os.environ.get('WHATSAPP_WABA_ID', '')
WHATSAPP_ACCESS_TOKEN = os.environ.get('WHATSAPP_ACCESS_TOKEN', '')
WHATSAPP_VERIFY_TOKEN = os.environ.get('WHATSAPP_VERIFY_TOKEN', '')
WHATSAPP_APP_SECRET = os.environ.get('WHATSAPP_APP_SECRET', '')
# Şablon header örneği (resumable upload) için Meta App ID — boşsa token'dan çözülür.
WHATSAPP_APP_ID = os.environ.get('WHATSAPP_APP_ID', '')
COMM_QUEUE_BATCH_SIZE = int(os.environ.get('COMM_QUEUE_BATCH_SIZE', '20'))
COMMUNICATION_QUEUE_BATCH_SIZE = int(
    os.environ.get('COMMUNICATION_QUEUE_BATCH_SIZE', str(COMM_QUEUE_BATCH_SIZE))
)
COMMUNICATION_QUEUE_THROTTLE_MS = int(os.environ.get('COMMUNICATION_QUEUE_THROTTLE_MS', '200'))
# Toplu gönderim. Meta varsayılan tavanı yaklaşık 80 mesaj/sn (gelen+giden).
# Tavan süreç başınadır; 3 gunicorn işçisi × 20 = 60, gelen mesaja pay kalır.
# Aynı numaraya 6 sn ara (131056). Tek işçi eski seri beklemeyi kullanır.
COMMUNICATION_QUEUE_WORKERS = int(os.environ.get('COMMUNICATION_QUEUE_WORKERS', '8'))
COMMUNICATION_QUEUE_MAX_PER_SECOND = int(os.environ.get('COMMUNICATION_QUEUE_MAX_PER_SECOND', '20'))
COMMUNICATION_QUEUE_PAIR_GAP_SECONDS = float(os.environ.get('COMMUNICATION_QUEUE_PAIR_GAP_SECONDS', '6'))

# WhatsApp Graph API sürümü (v21.0 21.01.2027'de sona erer; v22.0 Mayıs 2027'ye kadar aktif)
WHATSAPP_GRAPH_API_VERSION = os.environ.get('WHATSAPP_GRAPH_API_VERSION', 'v22.0')

# Celery + Redis (opsiyonel — boş bırakılırsa cron/management command kullanılır)
CELERY_BROKER_URL = os.environ.get('CELERY_BROKER_URL', '')
CELERY_RESULT_BACKEND = os.environ.get('CELERY_RESULT_BACKEND', CELERY_BROKER_URL)
CELERY_ACCEPT_CONTENT = ['json']
CELERY_TASK_SERIALIZER = 'json'
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = 'Europe/Istanbul'
CELERY_TASK_TRACK_STARTED = True
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_SOFT_TIME_LIMIT = int(os.environ.get('CELERY_TASK_SOFT_TIME_LIMIT', '120'))
CELERY_TASK_TIME_LIMIT = int(os.environ.get('CELERY_TASK_TIME_LIMIT', '180'))
CELERY_BROKER_TRANSPORT_OPTIONS = {
    'socket_timeout': 5,
    'socket_connect_timeout': 5,
    'retry_on_timeout': False,
}
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True

# Ortam tanımı (demo / development / production / test)
LMS_ENVIRONMENT = os.environ.get('LMS_ENVIRONMENT', 'development')
# Demo veri seed/purge yalnızca demo ortamında (veya DEMO_DATABASE_ALLOWED=1 ile)
DEMO_DATABASE_ALLOWED = os.environ.get('DEMO_DATABASE_ALLOWED', '').lower() in ('1', 'true', 'yes')
ENVIRONMENT_LABEL = os.environ.get('ENVIRONMENT_LABEL', LMS_ENVIRONMENT.title())

# SSE: 0 = sınırsız (Gunicorn sync worker + --timeout ile çakışır → WORKER TIMEOUT).
# Varsayılan ~90 sn (18×5s heartbeat); istemci yeniden bağlanır. Env ile değiştirilebilir.
# Sync gunicorn (3 worker): uzun SSE bağlantısı API'yi kilitlemesin.
# ~45 sn sonra client reconnect; poll 8 sn.
COMMUNICATION_SSE_MAX_ITERATIONS = int(os.environ.get('COMMUNICATION_SSE_MAX_ITERATIONS', '6'))
COMMUNICATION_SSE_POLL_SECONDS = float(os.environ.get('COMMUNICATION_SSE_POLL_SECONDS', '8'))
# Worker başına eşzamanlı SSE bağlantısı. Açık her stream bir thread/worker tutar;
# gthread (--threads 8) altında yarısını normal isteklere ayırıyoruz. Sınır dolunca
# istemci "fallback" olayı alıp yoklamaya geçer.
COMMUNICATION_SSE_MAX_STREAMS = int(os.environ.get('COMMUNICATION_SSE_MAX_STREAMS', '4'))
COMMUNICATION_TICKET_ROUTING = os.environ.get('COMMUNICATION_TICKET_ROUTING', 'True').lower() in (
    '1', 'true', 'yes', 'on',
)
COMMUNICATION_SLA_MINUTES = int(os.environ.get('COMMUNICATION_SLA_MINUTES', '30'))
# Sahipsiz (koçsuz / üstlenilmemiş) koçluk sohbetleri de SLA süresi sonunda
# "Destek Gerekiyor" kuyruğuna düşsün (F-05). Kapatmak için 'False'.
COMMUNICATION_SLA_INCLUDE_UNASSIGNED = os.environ.get(
    'COMMUNICATION_SLA_INCLUDE_UNASSIGNED', 'True',
).lower() in ('1', 'true', 'yes', 'on')
# Otomatik/kampanya mesajları sohbeti "cevaplandı" saymaz; yalnız kişinin
# yazdığı cevap SLA sayacını sıfırlar (M-01). Eski davranış için 'True'.
COMMUNICATION_SYSTEM_MESSAGES_COUNT_AS_REPLY = os.environ.get(
    'COMMUNICATION_SYSTEM_MESSAGES_COUNT_AS_REPLY', 'False',
).lower() in ('1', 'true', 'yes', 'on')
# Kuyruk kilidi bu süre sonra bayat sayılır (deploy/timeout ile yarıda kalan işleyici)
COMMUNICATION_QUEUE_LOCK_TIMEOUT_SECONDS = int(
    os.environ.get('COMMUNICATION_QUEUE_LOCK_TIMEOUT_SECONDS', '600'),
)
# Webhook imzası hat bazlı app secret ile doğrulanır; kapatılırsa yalnız global secret
COMMUNICATION_WEBHOOK_ACCOUNT_SECRET = os.environ.get(
    'COMMUNICATION_WEBHOOK_ACCOUNT_SECRET', 'True',
).lower() in ('1', 'true', 'yes', 'on')
# Kimlik bilgisi eksik hatta "stub" gönderim başarılı sayılmaz (M-11); test ortamı açar
COMMUNICATION_ALLOW_STUB_SEND = os.environ.get(
    'COMMUNICATION_ALLOW_STUB_SEND', 'False',
).lower() in ('1', 'true', 'yes', 'on')

COMMUNICATION_WHATSAPP_COST_USD = os.environ.get('COMMUNICATION_WHATSAPP_COST_USD', '0.0009')
COMMUNICATION_ATTACHMENT_MAX_BYTES = int(
    os.environ.get('COMMUNICATION_ATTACHMENT_MAX_BYTES', str(16 * 1024 * 1024)),
)
COMMUNICATION_TOKEN_ENCRYPTION_KEY = os.environ.get('COMMUNICATION_TOKEN_ENCRYPTION_KEY', '')
# Google Kişiler — People API. Boşsa entegrasyon kapalıdır; kurum ayarlarından bağlanır.
GOOGLE_CONTACTS_CLIENT_ID = os.environ.get('GOOGLE_CONTACTS_CLIENT_ID', '')
GOOGLE_CONTACTS_CLIENT_SECRET = os.environ.get('GOOGLE_CONTACTS_CLIENT_SECRET', '')
# Doluysa OAuth dönüş adresi budur (Google Cloud ile birebir aynı olmalı).
GOOGLE_CONTACTS_REDIRECT_URI = os.environ.get('GOOGLE_CONTACTS_REDIRECT_URI', '')
GOOGLE_CONTACTS_AUTO_SYNC = os.environ.get(
    'GOOGLE_CONTACTS_AUTO_SYNC', 'True',
).lower() in ('1', 'true', 'yes', 'on')
COMMUNICATION_MEDIA_STORAGE = os.environ.get('COMMUNICATION_MEDIA_STORAGE', 'local')
COMMUNICATION_MEDIA_PUBLIC_BASE_URL = os.environ.get('COMMUNICATION_MEDIA_PUBLIC_BASE_URL', '')
SITE_URL = os.environ.get('SITE_URL', '')
AWS_S3_BUCKET = os.environ.get('AWS_S3_BUCKET', '')
AWS_S3_REGION = os.environ.get('AWS_S3_REGION', 'auto')
AWS_S3_ENDPOINT_URL = os.environ.get('AWS_S3_ENDPOINT_URL', '')
AWS_S3_PUBLIC_URL_BASE = os.environ.get('AWS_S3_PUBLIC_URL_BASE', '')
AWS_ACCESS_KEY_ID = os.environ.get('AWS_ACCESS_KEY_ID', '')
AWS_SECRET_ACCESS_KEY = os.environ.get('AWS_SECRET_ACCESS_KEY', '')

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'shared.maintenance_middleware.MaintenanceMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'shared.middleware.restore_session_guard.RestoreSessionGuardMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'shared.middleware.session_idle_timeout.SessionIdleTimeoutMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
    
    # Custom middleware - MUST be after SessionMiddleware and AuthenticationMiddleware
    'shared.middleware.active_context.ActiveContextMiddleware',
    'apps.sistem_yonetimi.middleware.SystemErrorMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [
            BASE_DIR / 'templates',
        ],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
                
                # Custom context processor
                'shared.context.active_context_processor',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]

# Internationalization
LANGUAGE_CODE = 'tr-tr'
TIME_ZONE = 'Europe/Istanbul'
USE_I18N = True
USE_TZ = True

# Frontend base URL (tarayıcı yönlendirmeleri / CSRF)
FRONTEND_URL = os.environ.get('FRONTEND_URL', 'http://localhost:3000')

# Playwright PDF — backend'in print sayfasına erişeceği adres.
# Docker'da FRONTEND_URL=localhost:3000 host içindir; container içinden
# PDF_RENDER_BASE_URL=http://frontend:3000 kullanılmalı.
PDF_RENDER_BASE_URL = (
    os.environ.get('PDF_RENDER_BASE_URL')
    or os.environ.get('INTERNAL_FRONTEND_URL')
    or FRONTEND_URL
)

# REST Framework
REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework.authentication.SessionAuthentication',
        'rest_framework.authentication.BasicAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'EXCEPTION_HANDLER': 'shared.drf_exception_handler.api_exception_handler',
}

# Mobil kimlik. Varsayılan kapalı. Web SessionAuthentication buna bağlanmaz.
# Açmak: MOBILE_IDENTITY_ENABLED=1. Geliştirme ve test ayarları ayrıca açar.
MOBILE_IDENTITY_ENABLED = os.environ.get('MOBILE_IDENTITY_ENABLED', '0').lower() in (
    '1', 'true', 'yes',
)

# Öğrenci portalı izole API bayrağı. STUDENT_PORTAL_ENABLED=0 ile anında kapatılabilir.
STUDENT_PORTAL_ENABLED = os.environ.get('STUDENT_PORTAL_ENABLED', '1').lower() not in (
    '0', 'false', 'no',
)

# Öğrenci odak oturumu ve izole XP defteri. Kontrollü yayın için varsayılan kapalıdır.
STUDENT_GAMIFICATION_V2_ENABLED = os.environ.get(
    'STUDENT_GAMIFICATION_V2_ENABLED', '0',
).lower() in ('1', 'true', 'yes')

# Bordro ve avans ödemelerinin Model A ile doğrudan finans bakiyesinden düşülmesi.
# Canlıda kontrollü yayın için varsayılan kapalıdır; PERSONEL_BORDRO_FINANS_MODELA_ENABLED=1 ile açılır.
PERSONEL_BORDRO_FINANS_MODELA_ENABLED = os.environ.get(
    'PERSONEL_BORDRO_FINANS_MODELA_ENABLED', '0',
).lower() in ('1', 'true', 'yes')

# Önizleme ve PDF varsayılan olarak aynı HTML belgesini kullanır.
# Eski ReportLab çıktısına ihtiyaç duyulursa OLCME_KARNE_HTML=0 ile kapatılabilir.
OLCME_KARNE_HTML = os.environ.get('OLCME_KARNE_HTML', '1').lower() in ('1', 'true', 'yes')

# Ders notu dosyası kurumun Google Drive ortak sürücüsünde durur. Anahtar repoda yoktur.
GOOGLE_DRIVE_CREDENTIALS_FILE = os.environ.get('GOOGLE_DRIVE_CREDENTIALS_FILE', '')
GOOGLE_DRIVE_SHARED_DRIVE_ID = os.environ.get('GOOGLE_DRIVE_SHARED_DRIVE_ID', '')

# CORS (Frontend ile entegrasyon)
CORS_ALLOW_ALL_ORIGINS = True
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://localhost:3002",
]
CORS_ALLOW_HEADERS = [
    "accept",
    "accept-encoding",
    "authorization",
    "content-type",
    "dnt",
    "origin",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
    "x-kurum-id",
    "x-sube-id",
    "x-egitimyili-id",
    "x-portal",
    "idempotency-key",
]

# Static files (CSS, JavaScript, Images)
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_DIRS = []

# Media files
MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

# Platform geneli yedekleme (super admin / yedekleme.* izinleri)
# Yedekleme v2 — Resource Registry + AES-256-GCM (BACKUP_ENCRYPTION_KEY)
BACKUP_ENCRYPTION_KEY = os.environ.get('BACKUP_ENCRYPTION_KEY', '')
_backup_work_root = (os.environ.get('BACKUP_WORK_ROOT') or '').strip()
BACKUP_CONFIG = {
    'local_root': Path(os.environ.get('BACKUP_LOCAL_ROOT', str(BASE_DIR / 'private' / 'backups'))),
    'work_root': Path(_backup_work_root) if _backup_work_root else None,
    'file_roots': [MEDIA_ROOT],
    'exclude_patterns': ['__pycache__', '*.pyc', '.DS_Store', 'Thumbs.db'],
    'remote_provider': os.environ.get('BACKUP_REMOTE_PROVIDER', 'local'),
    'encryption_provider': os.environ.get('BACKUP_ENCRYPTION_PROVIDER', 'aes256'),
    # Off-site (S3 uyumlu) replikasyon — remote_provider='s3' ve s3_bucket dolu ise etkin.
    's3_bucket': os.environ.get('BACKUP_S3_BUCKET', ''),
    's3_prefix': os.environ.get('BACKUP_S3_PREFIX', ''),
    's3_region': os.environ.get('BACKUP_S3_REGION', ''),
    's3_endpoint_url': os.environ.get('BACKUP_S3_ENDPOINT_URL', ''),
    's3_access_key': os.environ.get('BACKUP_S3_ACCESS_KEY', ''),
    's3_secret_key': os.environ.get('BACKUP_S3_SECRET_KEY', ''),
    'retention': {
        'daily': int(os.environ.get('BACKUP_RETENTION_DAILY', '7')),
        'weekly': int(os.environ.get('BACKUP_RETENTION_WEEKLY', '4')),
        'monthly': int(os.environ.get('BACKUP_RETENTION_MONTHLY', '12')),
        'manual': int(os.environ.get('BACKUP_RETENTION_MANUAL', '30')),
        'pre_restore': int(os.environ.get('BACKUP_RETENTION_PRE_RESTORE', '5')),
        # 0 = yaş sınırı yok. Günlük ve manuel yedek 5 günde silinir.
        # Haftalık ve dosya yedeği bu tavana girmez: son 2 kopya, en fazla 21 gün.
        'max_age_days': int(os.environ.get('BACKUP_MAX_AGE_DAYS', '5')) or None,
        # Yaş/sayı kuralından bağımsız korunan son başarılı veritabanı yedeği sayısı.
        'min_keep': int(os.environ.get('BACKUP_RETENTION_MIN_KEEP', '3')),
        'media_keep': int(os.environ.get('BACKUP_RETENTION_MEDIA_KEEP', '2')),
    },
    # pg_dump / pg_restore / psql üst süresi (saniye).
    'command_timeout_seconds': int(os.environ.get('BACKUP_COMMAND_TIMEOUT_SECONDS', str(4 * 3600))),
    # Panelden başlatılan yedek bu süre içinde biterse yanıt 201 ile döner;
    # bitmezse 202 + iş kaydı döner ve yedek arka planda sürer (Gunicorn timeout).
    'http_wait_seconds': int(os.environ.get('BACKUP_HTTP_WAIT_SECONDS', '20')),
    # Tam yedek (veritabanı + medya) birkaç GB olur. 2 GB sınır yüklemeyi daha
    # Django'ya varmadan kesiyordu; üst sınır ortam değişkeniyle daraltılabilir.
    'upload_max_bytes': int(os.environ.get('BACKUP_UPLOAD_MAX_BYTES', str(16 * 1024 ** 3))),
    'min_free_bytes': int(os.environ.get('BACKUP_MIN_FREE_BYTES', str(256 * 1024 * 1024))),
    'max_job_age_hours': int(os.environ.get('BACKUP_MAX_JOB_AGE_HOURS', '3')),
}

# Operasyon artığı: yedek temizliğiyle aynı gece işinde silinir.
# Sohbet eki dosyası mesajdan daha kısa ömürlüdür; metin ve dosya adı kalır.
DATA_RETENTION = {
    'metric_days': int(os.environ.get('RETENTION_METRIC_DAYS', '30')),
    'error_days': int(os.environ.get('RETENTION_ERROR_DAYS', '30')),
    'timeline_days': int(os.environ.get('RETENTION_TIMELINE_DAYS', '30')),
    'job_run_days': int(os.environ.get('RETENTION_JOB_RUN_DAYS', '30')),
    'audit_days': int(os.environ.get('RETENTION_AUDIT_DAYS', '90')),
    'backup_log_days': int(os.environ.get('RETENTION_BACKUP_LOG_DAYS', '30')),
    'communication_log_days': int(os.environ.get('RETENTION_COMM_LOG_DAYS', '30')),
    'chat_attachment_days': int(os.environ.get('RETENTION_CHAT_ATTACHMENT_DAYS', '30')),
}

# Sistem Yönetimi (System Center)
SISTEM_YONETIMI = {
    'ops_enabled': os.environ.get('SISTEM_OPS_ENABLED', '1') not in ('0', 'false', 'False'),
    'docker_mode': os.environ.get('SISTEM_DOCKER_MODE', '') in ('1', 'true', 'True')
        or os.path.exists('/.dockerenv'),
    'helper_path': os.environ.get('SISTEM_SYSTEMCTL_HELPER', '/usr/local/sbin/lms-systemctl-helper'),
    'log_dir': os.environ.get('SISTEM_LOG_DIR', '/var/log/lms'),
}

# Default primary key field type
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Upload limits — OMR taramaları ve yedekler için büyük gövdeye izin ver
DATA_UPLOAD_MAX_MEMORY_SIZE = 600 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

# Session configuration
SESSION_ENGINE = 'django.contrib.sessions.backends.db'
SESSION_COOKIE_AGE = 86400 * 7  # 7 days (personel / yönetici)
STUDENT_SESSION_COOKIE_AGE = int(os.environ.get('STUDENT_SESSION_COOKIE_AGE', str(86400 * 180)))  # 180 gün (öğrenci PWA)
SESSION_SAVE_EVERY_REQUEST = True  # Refresh session on every request
SESSION_COOKIE_NAME = 'lms_sessionid'
SESSION_IDLE_TIMEOUT_SECONDS = int(os.environ.get('SESSION_IDLE_TIMEOUT_SECONDS', '1800'))  # 30 dk (personel / yönetici)

# CSRF — frontend JS reads this cookie for X-CSRFToken (must match getCsrfToken in frontend)
CSRF_COOKIE_NAME = 'lms_csrftoken'
CSRF_COOKIE_HTTPONLY = False

# Multi-tenant configuration
TENANT_SESSION_KEYS = {
    'kurum': 'active_kurum_id',
    'sube': 'active_sube_id',
    'egitim_yili': 'active_egitim_yili_id',
}

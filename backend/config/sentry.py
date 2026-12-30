"""
Sentry SDK initialization helper for 3K Kampüs LMS backend.

Called from development/demo/production settings (intentionally omitted from test.py).
"""
import os

DEFAULT_SENTRY_DSN = (
    'https://c7a07a225beffe16692cc13bc7c7afc0'
    '@o4512658475778048.ingest.de.sentry.io/4512658520801360'
)


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in ('1', 'true', 'yes', 'on')


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def init_sentry(*, environment: str, is_production: bool = False) -> None:
    if (
        environment == 'test'
        or os.environ.get('DJANGO_ENV') == 'test'
        or os.environ.get('DJANGO_SETTINGS_MODULE', '').endswith('.test')
    ):
        return

    # Geliştirmede varsayılan kapalı (SENTRY_ENABLED=1 ile açılır); canlıda varsayılan açık.
    if not _env_bool('SENTRY_ENABLED', is_production):
        return

    if 'SENTRY_DSN' in os.environ:
        dsn = os.environ['SENTRY_DSN'].strip()
    else:
        dsn = DEFAULT_SENTRY_DSN

    if not dsn:
        return

    import sentry_sdk

    default_sample = 0.1 if is_production else 1.0
    traces_sample_rate = _env_float('SENTRY_TRACES_SAMPLE_RATE', default_sample)
    profile_session_sample_rate = _env_float(
        'SENTRY_PROFILE_SESSION_SAMPLE_RATE',
        0.1 if is_production else 0.0,
    )
    release = (os.environ.get('SENTRY_RELEASE') or '').strip() or None

    init_kwargs = {
        'dsn': dsn,
        'environment': os.environ.get('SENTRY_ENVIRONMENT', environment),
        'data_collection': {
            # KVKK uyumu için varsayılan kapalı; gerekirse SENTRY_SEND_PII=1 ile açılır.
            'user_info': _env_bool('SENTRY_SEND_PII', False),
        },
        'traces_sample_rate': traces_sample_rate,
        'profile_session_sample_rate': profile_session_sample_rate,
        'profile_lifecycle': 'trace',
    }
    if release:
        init_kwargs['release'] = release

    sentry_sdk.init(**init_kwargs)

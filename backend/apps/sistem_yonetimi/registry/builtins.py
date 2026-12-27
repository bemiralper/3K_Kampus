"""Builtin registry registrations for services, logs, health, jobs."""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse

from apps.sistem_yonetimi.collectors.logs import file_mtime_iso
from apps.sistem_yonetimi.collectors.postgres import postgres_status
from apps.sistem_yonetimi.collectors.systemd import http_probe, tcp_probe, unit_status
from apps.sistem_yonetimi.config import get_config
from apps.sistem_yonetimi.registry.specs import (
    HealthCheckSpec,
    JobSpec,
    LogSourceSpec,
    ServiceSpec,
    register_health_check,
    register_job,
    register_log_source,
    register_service,
)


def _register_services():
    cfg = get_config()
    for item in cfg.get('services') or []:
        register_service(ServiceSpec(
            code=item['code'],
            label=item.get('label') or item['code'],
            unit=item.get('unit') or item['code'],
            description=item.get('description') or '',
        ))


def postgres_log_path(folder: Path | None = None) -> str:
    """Sunucudaki küme sürümüne göre postgresql-*-main.log seç."""
    root = folder or Path('/var/log/postgresql')
    if root.is_dir():
        logs = [p for p in root.glob('postgresql-*-main.log') if p.is_file()]
        if logs:
            return str(max(logs, key=lambda p: p.stat().st_mtime))
    return '/var/log/postgresql/postgresql-16-main.log'


def _log_file(log_dir: Path, *names: str) -> str:
    for name in names:
        path = log_dir / name
        if path.is_file():
            return str(path)
    return str(log_dir / names[0])


def _register_logs():
    cfg = get_config()
    log_dir = Path(cfg['log_dir'])
    sources = [
        ('django', 'Django / Gunicorn error', str(log_dir / 'backend-error.log'), 'django'),
        ('gunicorn', 'Gunicorn access', str(log_dir / 'backend-access.log'), 'gunicorn'),
        ('nginx', 'Nginx error', '/var/log/nginx/error.log', 'nginx'),
        ('backup', 'Backup cron', str(log_dir / 'backups.log'), 'backup'),
        ('scheduler', 'Ödeme hatırlatma', _log_file(log_dir, 'comm_payment_reminders.log', 'payment_reminders.log'), 'scheduler'),
        ('whatsapp', 'İletişim kuyruğu', str(log_dir / 'comm_queue.log'), 'whatsapp'),
        ('sms', 'Kampanya', _log_file(log_dir, 'comm_campaigns.log', 'campaigns.log'), 'sms'),
        ('mail', 'Takvim hatırlatmaları', _log_file(log_dir, 'reminders.log'), 'mail'),
        ('sla', 'Sohbet SLA', str(log_dir / 'comm_sla.log'), 'whatsapp'),
        ('olcme', 'Sınav yayın', str(log_dir / 'olcme_publish.log'), 'scheduler'),
        ('metrics', 'Sistem metrik', str(log_dir / 'sistem_metrics.log'), 'system'),
        ('purge', 'İletişim temizlik', str(log_dir / 'comm_purge.log'), 'system'),
        ('archive', 'Kampanya arşiv', str(log_dir / 'comm_archive.log'), 'system'),
        ('api', 'API access log (HTTP 200=OK; ERROR=5xx)', str(log_dir / 'backend-access.log'), 'api'),
        ('security', 'Gunicorn error (security)', str(log_dir / 'backend-error.log'), 'security'),
        ('postgres', 'PostgreSQL (varsa)', postgres_log_path(), 'postgres'),
    ]
    for code, label, path, category in sources:
        register_log_source(LogSourceSpec(code=code, label=label, path=path, category=category))


def probe_target(env_name: str, default_url: str) -> tuple[str, int, str]:
    """Gunicorn ve Next yoklamasının adresi. Varsayılan üretim portudur.

    LMS_HEALTH_URL ve LMS_FRONTEND_HEALTH_URL hem HTTP hem TCP hedefini belirler.
    """
    url = (os.environ.get(env_name) or default_url).strip() or default_url
    parsed = urlparse(url)
    host = parsed.hostname or '127.0.0.1'
    if parsed.port:
        port = parsed.port
    elif parsed.scheme == 'https':
        port = 443
    else:
        port = 80
    return host, int(port), url


def _health_unit(code: str, label: str, unit: str):
    def _check():
        st = unit_status(unit)
        if code == 'frontend':
            host, port, url = probe_target('LMS_FRONTEND_HEALTH_URL', 'http://127.0.0.1:3000/')
        elif code in ('gunicorn', 'lms-backend'):
            host, port, url = probe_target('LMS_HEALTH_URL', 'http://127.0.0.1:8000/api/legacy/index/')
        else:
            host, port, url = '', 0, ''
        if not st.get('available'):
            # Fallback TCP probes for common services in docker/dev
            if code == 'postgresql':
                ok = tcp_probe('127.0.0.1', 5432) or tcp_probe('db', 5432)
                return {'status': 'up' if ok else 'warn', 'message': 'systemctl yok; TCP probe', 'detail': st}
            if code == 'nginx':
                ok = tcp_probe('127.0.0.1', 80) or tcp_probe('127.0.0.1', 443) or tcp_probe('nginx', 80)
                return {'status': 'up' if ok else 'stopped', 'message': 'systemctl yok; TCP probe', 'detail': st}
            if code == 'frontend':
                has_env = bool((os.environ.get('LMS_FRONTEND_HEALTH_URL') or '').strip())
                ok = tcp_probe(host, port, timeout=1.5) or (not has_env and tcp_probe('frontend', 3000, timeout=1.5))
                target = url if has_env else f'{host}:{port} / frontend:3000'
                return {
                    'status': 'up' if ok else 'down',
                    'message': f'systemctl yok; {target} probe',
                    'detail': {**st, 'url': url, 'port': port},
                }
            if code in ('gunicorn', 'lms-backend'):
                ok = tcp_probe(host, port, timeout=1.5)
                return {
                    'status': 'up' if ok else 'down',
                    'message': f'systemctl yok; {host}:{port} probe',
                    'detail': {**st, 'url': url, 'port': port},
                }
            return {'status': 'unknown', 'message': st.get('message') or 'systemctl yok', 'detail': st}
        active = st.get('active_state') == 'active'
        if active and code in ('gunicorn', 'lms-backend', 'frontend'):
            tcp_ok = tcp_probe(host, port, timeout=1.5)
            ok, detail = http_probe(url, timeout=2.0)
            if not ok or not tcp_ok:
                return {
                    'status': 'down',
                    'message': f'servis active ama uygulama yanıt vermiyor ({detail})',
                    'detail': {**st, 'http': detail, 'tcp': tcp_ok, 'url': url, 'port': port},
                }
        return {'status': st.get('status') or 'unknown', 'message': st.get('active_state', ''), 'detail': st}
    return _check


def _register_health():
    register_health_check(HealthCheckSpec(
        code='postgresql',
        label='PostgreSQL',
        category='database',
        check=lambda: {
            **postgres_status(),
            'detail': postgres_status(),
        },
    ))
    register_health_check(HealthCheckSpec(code='gunicorn', label='Gunicorn', check=_health_unit('gunicorn', 'Gunicorn', 'lms-backend')))
    register_health_check(HealthCheckSpec(code='nginx', label='Nginx', check=_health_unit('nginx', 'Nginx', 'nginx')))
    register_health_check(HealthCheckSpec(code='frontend', label='Next.js', check=_health_unit('frontend', 'Next.js', 'lms-frontend')))

    def scheduler_check():
        cfg = get_config()
        path = Path(cfg['log_dir']) / 'backups.log'
        mtime = file_mtime_iso(path)
        cron = Path('/etc/cron.d/lms-yedekleme')
        if cron.exists() or path.exists():
            return {'status': 'up', 'message': 'Cron / log mevcut', 'detail': {'log_mtime': mtime, 'cron': cron.exists()}}
        return {'status': 'warn', 'message': 'Scheduler cron dosyası görülmedi', 'detail': {'log_mtime': mtime}}

    def backup_check():
        try:
            from apps.yedekleme.domain.models import BackupSchedule, BackupArtifact, BackupStatus
            schedule = BackupSchedule.get_singleton()
            last = BackupArtifact.objects.filter(status=BackupStatus.COMPLETED).order_by('-started_at').first()
            if schedule.last_run_status == 'failed':
                return {'status': 'down', 'message': schedule.last_run_message or 'Son yedek başarısız'}
            if last:
                return {'status': 'up', 'message': last.filename, 'detail': {'last_run_at': schedule.last_run_at.isoformat() if schedule.last_run_at else None}}
            return {'status': 'warn', 'message': 'Henüz tamamlanmış yedek yok'}
        except Exception as exc:  # noqa: BLE001
            return {'status': 'warn', 'message': str(exc)}

    def queue_check(channel: str, name: str):
        def _inner():
            try:
                from apps.communication.domain.enums import MessageStatus
                from apps.communication.domain.models import OutboundQueueItem

                base = OutboundQueueItem.objects.filter(
                    message__conversation__channel=channel,
                )
                from datetime import timedelta

                from django.utils import timezone

                pending_qs = base.filter(
                    message__status__in=[MessageStatus.PENDING, MessageStatus.SENDING],
                )
                pending = pending_qs.count()
                failed = base.filter(message__status=MessageStatus.FAILED).count()
                stale_before = timezone.now() - timedelta(minutes=10)
                locked_before = timezone.now() - timedelta(minutes=15)
                stale = pending_qs.filter(next_attempt_at__lt=stale_before).count()
                locked = pending_qs.filter(locked_at__isnull=False, locked_at__lt=locked_before).count()
                status = 'up'
                if failed > 0 or pending > 500 or stale or locked:
                    status = 'warn'
                message = f'Bekleyen {pending}, başarısız {failed}'
                if stale or locked:
                    message += f', gecikmiş {stale}, kilitli {locked}'
                return {
                    'status': status,
                    'message': message,
                    'detail': {
                        'pending': pending,
                        'failed': failed,
                        'stale': stale,
                        'locked': locked,
                        'channel': channel,
                    },
                }
            except Exception as exc:  # noqa: BLE001
                return {'status': 'unknown', 'message': f'{name} kuyruk kontrolü başarısız: {exc}'}
        return _inner

    def cron_lock_check():
        from apps.sistem_yonetimi.services.cron_health import cron_lock_health
        return cron_lock_health()

    register_health_check(HealthCheckSpec(
        code='cron_locks',
        label='Cron kilitleri',
        check=cron_lock_check,
        category='scheduler',
    ))
    register_health_check(HealthCheckSpec(code='scheduler', label='Scheduler', check=scheduler_check, category='scheduler'))
    register_health_check(HealthCheckSpec(code='backup', label='Backup', check=backup_check, category='backup'))
    register_health_check(HealthCheckSpec(
        code='whatsapp',
        label='WhatsApp',
        check=queue_check('WHATSAPP', 'WhatsApp'),
        category='comm',
    ))
    register_health_check(HealthCheckSpec(
        code='sms',
        label='SMS',
        check=queue_check('SMS', 'SMS'),
        category='comm',
    ))
    def mail_check():
        from django.conf import settings
        backend = getattr(settings, 'EMAIL_BACKEND', '') or ''
        host = (getattr(settings, 'EMAIL_HOST', '') or '').strip()
        if any(token in backend for token in ('console', 'dummy', 'locmem')):
            return {'status': 'warn', 'message': 'E-posta konsola yazılıyor, SMTP yok'}
        if host:
            return {'status': 'up', 'message': f'SMTP ayarlı ({host})'}
        return {'status': 'unknown', 'message': 'SMTP sunucusu tanımlı değil'}

    register_health_check(HealthCheckSpec(
        code='mail',
        label='Mail',
        category='comm',
        check=mail_check,
    ))


def _register_jobs():
    jobs = [
        JobSpec('backup_run', 'Otomatik yedek çalıştır', 'run_scheduled_backups', 'Zamanlanmış yedeği hemen çalıştırır', '* * * * *', 'backup', {'force': True}),
        JobSpec('backup_purge', 'Eski yedek temizliği', 'purge_expired_backups', 'Saklama politikasına göre siler', '0 4 * * *', 'backup'),
        JobSpec('comm_queue', 'İletişim kuyruğu', 'process_communication_queue', 'WhatsApp/SMS gönderim kuyruğu', '* * * * *', 'comm'),
        JobSpec('olcme_publish', 'Sınav yayın gönderimi', 'process_olcme_publish', 'Zamanlı karne ve cevap anahtarı', '* * * * *', 'comm'),
        JobSpec('campaigns', 'Zamanlanmış kampanyalar', 'process_scheduled_campaigns', 'Kampanya onay/kuyruk', '* * * * *', 'comm'),
        JobSpec('birthday_wishes', 'Doğum günü mesajları', 'send_birthday_wishes', 'İstanbul saatiyle günlük doğum günü gönderimi', '1 0 * * *', 'comm'),
        JobSpec('gun_sonu_reports', 'Gün Sonu raporları', 'send_gun_sonu_reports', 'Saati gelen WhatsApp raporları', '*/5 * * * *', 'comm'),
        JobSpec('attendance_automation', 'Yoklama bildirim ve raporları', 'send_period_attendance_plans', 'Planlı veli bildirimleri, devam raporları', '* * * * *', 'comm'),
        JobSpec('reminders', 'Takvim hatırlatmaları', 'process_reminders', 'Takvim bildirimleri', '* * * * *', 'system'),
        JobSpec('collect_metrics', 'Sistem metrik toplama', 'collect_system_metrics', 'CPU/RAM/disk örnekleri', '* * * * *', 'system'),
    ]
    for job in jobs:
        register_job(job)


_register_services()
_register_logs()
_register_health()
_register_jobs()

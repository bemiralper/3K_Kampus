"""Yedekleme API — Resource Registry + Backup Engine."""

from __future__ import annotations

import json
import logging
import threading

from django.conf import settings
from django.db.models import Q, Sum
from django.http import FileResponse, JsonResponse
from django.views.decorators.http import require_http_methods

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupJob,
    BackupKind,
    BackupOperationAction,
    BackupOperationLog,
    BackupResource,
    BackupSchedule,
    BackupSettings,
    BackupStatus,
    JobPhase,
    ResourceType,
    ScheduleFrequency,
)
from apps.yedekleme.engine import BackupEngine, RetentionService
from apps.yedekleme.engine import encryption as enc
from apps.yedekleme.engine.notifications import (
    default_from_email,
    friendly_smtp_error,
    parse_recipients,
    send_backup_notification,
    smtp_configured,
)
from apps.yedekleme.engine.storage import fetch_file, local_root, make_work_dir
from apps.yedekleme.engine.handlers.file_directory import validate_file_directory_config
from apps.yedekleme.registry import sync_registered_resources
from shared.permissions import api_permission_required

logger = logging.getLogger(__name__)


def _client_ip(request):
    xff = request.META.get('HTTP_X_FORWARDED_FOR')
    if xff:
        return xff.split(',')[0].strip()
    return request.META.get('REMOTE_ADDR')


def _restore_worker(*, artifact_id: int, job_id: int, user_id: int | None, ip_address: str | None, confirm: str) -> None:
    """Uzun süren restore işini HTTP yanıtından bağımsız çalıştırır."""
    import logging

    from django.contrib.auth import get_user_model
    from django.db import connection

    logger = logging.getLogger(__name__)
    connection.close()
    try:
        User = get_user_model()
        user = User.objects.filter(pk=user_id).first() if user_id else None
        artifact = BackupArtifact.objects.get(pk=artifact_id)
        job = BackupJob.objects.get(pk=job_id)
        BackupEngine(user=user, ip_address=ip_address).restore(artifact, confirm=confirm, job=job)
        logger.info('restore_worker.done artifact_id=%s job_id=%s', artifact_id, job_id)
    except Exception as exc:  # noqa: BLE001
        logger.exception('restore_worker.failed artifact_id=%s job_id=%s: %s', artifact_id, job_id, exc)
        try:
            connection.close()
            job = BackupJob.objects.filter(pk=job_id).first()
            if job and job.status == BackupStatus.RUNNING:
                job.status = BackupStatus.FAILED
                job.phase = JobPhase.ERROR
                job.progress = 100
                job.error_message = str(exc)[:2000]
                job.message = 'Geri yükleme başarısız'
                job.save(update_fields=['status', 'phase', 'progress', 'error_message', 'message'])
        except Exception:  # noqa: BLE001
            logger.exception('restore_worker.status_update_failed job_id=%s', job_id)
    finally:
        connection.close()


def _engine(request) -> BackupEngine:
    return BackupEngine(user=request.user if request.user.is_authenticated else None, ip_address=_client_ip(request))


def _body(request) -> dict | None:
    """JSON gövde. Bozuk JSON veya nesne olmayan gövde için None (400 dönülür)."""
    if not request.body:
        return {}
    try:
        data = json.loads(request.body.decode('utf-8'))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _bad_json() -> JsonResponse:
    return JsonResponse({'error': 'Geçersiz JSON gövdesi'}, status=400)


def _int_field(data: dict, key: str, *, low: int, high: int, label: str) -> tuple[int | None, str | None]:
    try:
        value = int(data[key])
    except (TypeError, ValueError):
        return None, f'{label} sayı olmalı'
    if value < low or value > high:
        return None, f'{label} {low}–{high} aralığında olmalı'
    return value, None


def _start_backup(run) -> tuple[BackupArtifact | None, BackupJob | None, str | None, bool]:
    """Yedeği başlatır: (artifact, job, hata, bitti_mi).

    Kısa süren yedek eskisi gibi yanıt içinde biter. Uzun süren yedek arka
    planda sürer, yanıt iş kaydıyla döner; Gunicorn timeout'u yedeği öldürmez.
    """
    if not getattr(settings, 'BACKUP_HTTP_ASYNC', True):
        try:
            artifact, job = run(None)
        except Exception as exc:  # noqa: BLE001
            return None, None, str(exc), True
        return artifact, job, None, True

    import logging

    from django.db import connection

    logger = logging.getLogger(__name__)
    created = threading.Event()
    done = threading.Event()
    box: dict = {}

    def on_created(artifact, job):
        box['artifact_id'] = artifact.id
        box['job_id'] = job.id
        created.set()

    def worker():
        try:
            run(on_created)
        except Exception as exc:  # noqa: BLE001
            box['error'] = str(exc)
            logger.warning('backup_worker.failed: %s', exc)
        finally:
            created.set()
            done.set()
            connection.close()

    threading.Thread(target=worker, name='backup-http', daemon=True).start()
    cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
    wait_seconds = max(1, int(cfg.get('http_wait_seconds') or 20))
    finished = done.wait(wait_seconds)
    if not finished:
        created.wait(30)
    artifact = BackupArtifact.objects.filter(pk=box.get('artifact_id')).first() if box.get('artifact_id') else None
    job = BackupJob.objects.filter(pk=box.get('job_id')).first() if box.get('job_id') else None
    return artifact, job, box.get('error'), finished


def _backup_start_response(artifact, job, error, finished, *, extra: dict | None = None) -> JsonResponse:
    extra = extra or {}
    if error:
        body = {'error': error, **extra}
        if job is not None:
            body['job'] = _job_json(job)
        return JsonResponse(body, status=400)
    if job is None:
        return JsonResponse({'error': 'Yedek başlatılamadı', **extra}, status=400)
    body = {'artifact': _artifact_json(artifact) if artifact else None, 'job': _job_json(job), **extra}
    if finished:
        return JsonResponse(body, status=201)
    body.update({
        'accepted': True,
        'message': 'Yedek arka planda sürüyor. İlerleme iş kartında görünür.',
    })
    return JsonResponse(body, status=202)


def _get_artifact_or_error(artifact_id):
    """Artifact'ı getirir; yoksa (None, 404 JsonResponse) döner (get-or-404 tekrarını önler)."""
    art = BackupArtifact.objects.filter(pk=artifact_id).first()
    if art is None:
        return None, JsonResponse({'error': 'Yedek bulunamadı'}, status=404)
    return art, None


def _artifact_json(art: BackupArtifact) -> dict:
    created_by_name = None
    if art.created_by_id and art.created_by is not None:
        full = ''
        if hasattr(art.created_by, 'get_full_name'):
            full = (art.created_by.get_full_name() or '').strip()
        created_by_name = full or getattr(art.created_by, 'username', None)

    return {
        'id': art.id,
        'filename': art.filename,
        'size_bytes': art.size_bytes,
        'checksum': art.checksum,
        'status': art.status,
        'kind': art.kind,
        'trigger': art.trigger,
        'resource_codes': art.resource_codes or [],
        'encrypted': art.encrypted,
        'remote_replicated': (art.manifest or {}).get('remote_replicated') if isinstance(art.manifest, dict) else None,
        'format_version': art.format_version,
        'manifest': art.manifest or {},
        'started_at': art.started_at.isoformat() if art.started_at else None,
        'finished_at': art.finished_at.isoformat() if art.finished_at else None,
        'duration_ms': art.duration_ms,
        'created_by': art.created_by_id,
        'created_by_name': created_by_name,
        'error_message': art.error_message,
    }


def _resource_json(r: BackupResource) -> dict:
    return {
        'id': r.id,
        'code': r.code,
        'name': r.name,
        'resource_type': r.resource_type,
        'description': r.description,
        'handler_key': r.handler_key,
        'config': r.config or {},
        'is_active': r.is_active,
        'is_default': r.is_default,
        'encrypt': r.encrypt,
        'compress': r.compress,
        'priority': r.priority,
        'is_restorable': r.is_restorable,
        'source_app': r.source_app,
        'is_system': r.is_system,
        'updated_at': r.updated_at.isoformat() if r.updated_at else None,
    }


def _job_json(job: BackupJob) -> dict:
    return {
        'id': job.id,
        'artifact_id': job.artifact_id,
        'action': job.action,
        'status': job.status,
        'phase': job.phase,
        'progress': job.progress,
        'message': job.message,
        'result': job.result or {},
        'error_message': job.error_message,
        'started_at': job.started_at.isoformat() if job.started_at else None,
        'finished_at': job.finished_at.isoformat() if job.finished_at else None,
    }


def _schedule_json(schedule: BackupSchedule) -> dict:
    art = schedule.last_run_artifact
    return {
        'frequency': schedule.frequency,
        'hour': schedule.hour,
        'minute': schedule.minute,
        'enabled': schedule.enabled and schedule.frequency != ScheduleFrequency.OFF,
        'kind': schedule.kind,
        'resource_codes': schedule.resource_codes or [],
        'max_artifacts': schedule.max_artifacts,
        'max_age_days': int(
            ((getattr(settings, 'BACKUP_CONFIG', {}) or {}).get('retention') or {}).get('max_age_days') or 0
        ),
        'chat_attachment_days': int(
            (getattr(settings, 'DATA_RETENTION', {}) or {}).get('chat_attachment_days') or 30
        ),
        'auto_delete_old': schedule.auto_delete_old,
        'encrypt': schedule.encrypt,
        'last_run_at': schedule.last_run_at.isoformat() if schedule.last_run_at else None,
        'last_run_status': schedule.last_run_status or None,
        'last_run_message': schedule.last_run_message or None,
        'last_run_artifact': _artifact_json(art) if art else None,
    }


SCHEDULER_STALE_SECONDS = 15 * 60
_PERIOD_HOURS = {
    ScheduleFrequency.DAILY: 24,
    ScheduleFrequency.WEEKLY: 24 * 7,
    ScheduleFrequency.MONTHLY: 24 * 31,
}


def _disk_info() -> dict | None:
    import shutil

    try:
        usage = shutil.disk_usage(str(local_root()))
    except OSError:
        return None
    return {'total_bytes': usage.total, 'used_bytes': usage.used, 'free_bytes': usage.free}


def _next_run_at(schedule: BackupSchedule):
    from datetime import timedelta

    from django.utils import timezone

    if not schedule.enabled or schedule.frequency == ScheduleFrequency.OFF:
        return None
    now = timezone.localtime()
    candidate = now.replace(hour=schedule.hour, minute=schedule.minute, second=0, microsecond=0)
    last = timezone.localtime(schedule.last_run_at) if schedule.last_run_at else None
    ran_ok = last is not None and schedule.last_run_status != BackupStatus.FAILED
    if schedule.frequency == ScheduleFrequency.DAILY:
        if candidate <= now and ran_ok and last.date() == now.date():
            candidate += timedelta(days=1)
        elif candidate <= now:
            return now  # bugün henüz başarılı çalışmadı: ilk cron turunda
    elif schedule.frequency == ScheduleFrequency.WEEKLY:
        if ran_ok and last.isocalendar()[:2] == now.isocalendar()[:2]:
            candidate += timedelta(days=7 - now.weekday())
        elif candidate <= now:
            return now
    elif schedule.frequency == ScheduleFrequency.MONTHLY:
        if ran_ok and (last.year, last.month) == (now.year, now.month):
            year, month = (now.year + 1, 1) if now.month == 12 else (now.year, now.month + 1)
            candidate = candidate.replace(year=year, month=month, day=1)
        elif candidate <= now:
            return now
    return candidate


def _automation_health(schedule: BackupSchedule) -> dict:
    """Otomatik yedeğin gerçekten çalışıp çalışmadığı (yalnız ayara değil kanıta bakar)."""
    import time
    from datetime import datetime, timedelta

    from django.utils import timezone

    from apps.yedekleme.domain.models import BackupTrigger
    from apps.yedekleme.engine.storage import read_scheduler_heartbeat

    enabled = schedule.enabled and schedule.frequency != ScheduleFrequency.OFF
    beat = read_scheduler_heartbeat()
    beat_age = int(time.time() - beat) if beat else None
    last_auto = (
        BackupArtifact.objects.filter(
            status=BackupStatus.COMPLETED,
            trigger__in=[BackupTrigger.DAILY, BackupTrigger.WEEKLY, BackupTrigger.MONTHLY],
        )
        .order_by('-started_at')
        .first()
    )
    warnings: list[str] = []
    overdue = False
    if enabled:
        if beat_age is None:
            warnings.append(
                'Zamanlayıcıdan hiç sinyal yok. Sunucuda yedek cron’u (backup-cron-tick) '
                'veya Docker backup-scheduler servisi çalışmıyorsa otomatik yedek alınmaz.'
            )
        elif beat_age > SCHEDULER_STALE_SECONDS:
            warnings.append(
                f'Zamanlayıcı {beat_age // 60} dakikadır kontrol yapmadı. Cron servisi durmuş olabilir.'
            )
        period = _PERIOD_HOURS.get(schedule.frequency)
        if period:
            grace = timedelta(hours=period + 2)
            reference = last_auto.started_at if last_auto else schedule.updated_at
            if reference and timezone.now() - reference > grace:
                overdue = True
                warnings.append(
                    'Beklenen otomatik yedek alınmadı. Son başarılı otomatik yedek: '
                    + (timezone.localtime(last_auto.started_at).strftime('%d.%m.%Y %H:%M') if last_auto else 'yok')
                )
        if schedule.last_run_status == BackupStatus.FAILED and schedule.last_run_message:
            warnings.append(f'Son otomatik deneme başarısız: {schedule.last_run_message}')
    next_run = _next_run_at(schedule)
    return {
        'enabled': enabled,
        'scheduler_last_seen_at': (
            datetime.fromtimestamp(beat, tz=timezone.get_current_timezone()).isoformat()
            if beat else None
        ),
        'scheduler_age_seconds': beat_age,
        'scheduler_ok': beat_age is not None and beat_age <= SCHEDULER_STALE_SECONDS,
        'last_auto_backup_at': last_auto.started_at.isoformat() if last_auto else None,
        'next_run_at': next_run.isoformat() if next_run else None,
        'overdue': overdue,
        'warnings': warnings,
    }


def _ensure_registry():
    if not BackupResource.objects.exists():
        sync_registered_resources()


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def dashboard_view(request):
    _ensure_registry()
    try:
        BackupEngine().fail_stale_running_jobs(max_age_minutes=15)
    except Exception:
        pass
    latest_qs = BackupArtifact.objects.filter(status=BackupStatus.COMPLETED)
    latest = latest_qs.select_related('created_by').first()
    schedule = BackupSchedule.get_singleton()
    agg = latest_qs.aggregate(total=Sum('size_bytes'))
    total_backups = latest_qs.count()
    last_ok = BackupOperationLog.objects.filter(success=True).first()
    last_err = BackupOperationLog.objects.filter(success=False).first()
    active_jobs = BackupJob.objects.filter(status=BackupStatus.RUNNING).order_by('-started_at')[:8]
    return JsonResponse({
        'latest_backup': _artifact_json(latest) if latest else None,
        'total_backups': total_backups,
        'total_size_bytes': agg['total'] or 0,
        'active_jobs': [_job_json(j) for j in active_jobs],
        'schedule': _schedule_json(schedule),
        'last_success': {
            'action': last_ok.action if last_ok else None,
            'step': last_ok.step if last_ok else None,
            'created_at': last_ok.created_at.isoformat() if last_ok else None,
        },
        'last_error': {
            'action': last_err.action if last_err else None,
            'step': last_err.step if last_err else None,
            'error_message': last_err.error_message if last_err else None,
            'created_at': last_err.created_at.isoformat() if last_err else None,
            # Aynı türde daha yeni başarılı işlem varsa hata giderilmiş sayılır.
            'resolved': bool(
                last_err and BackupOperationLog.objects.filter(
                    success=True,
                    action=last_err.action,
                    created_at__gt=last_err.created_at,
                ).exclude(
                    step__in=['Yedek başladı', 'Restore öncesi güvenlik yedeği alındı'],
                ).exists()
            ),
        },
        'disk': _disk_info(),
        'automation': _automation_health(schedule),
        'retention': {
            'min_keep': int(
                ((getattr(settings, 'BACKUP_CONFIG', {}) or {}).get('retention') or {}).get('min_keep') or 0
            ),
        },
        'resources': {
            'total': BackupResource.objects.count(),
            'active': BackupResource.objects.filter(is_active=True).count(),
        },
        'config': {
            'local_root': str(local_root()),
            'encryption_key_available': enc.encryption_key_available(),
            'key_fingerprint': enc.key_fingerprint(),
            'format_version': '2.0',
        },
        'remote': _remote_status(),
    })


def _remote_status() -> dict:
    from apps.yedekleme.engine import remote as remote_store

    cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
    enabled = remote_store.remote_enabled()
    return {
        'enabled': enabled,
        'provider': 's3' if enabled else 'local',
        'bucket': (cfg.get('s3_bucket') or None) if enabled else None,
    }


@require_http_methods(['GET', 'POST'])
@api_permission_required('yedekleme.read', 'yedekleme.manage', write_codes=['yedekleme.manage'])
def resources_view(request):
    _ensure_registry()
    if request.method == 'GET':
        qs = BackupResource.objects.all()
        q = (request.GET.get('q') or '').strip()
        rtype = (request.GET.get('type') or '').strip()
        active = request.GET.get('active')
        if q:
            qs = qs.filter(Q(code__icontains=q) | Q(name__icontains=q) | Q(description__icontains=q))
        if rtype:
            qs = qs.filter(resource_type=rtype)
        if active in ('1', 'true', 'True'):
            qs = qs.filter(is_active=True)
        elif active in ('0', 'false', 'False'):
            qs = qs.filter(is_active=False)
        ordering = request.GET.get('ordering') or 'priority'
        allowed = {'priority', '-priority', 'code', '-code', 'name', '-name', 'resource_type', '-resource_type'}
        if ordering in allowed:
            qs = qs.order_by(ordering, 'code')
        try:
            page = max(1, int(request.GET.get('page') or 1))
            page_size = min(200, max(1, int(request.GET.get('page_size') or 50)))
        except ValueError:
            page, page_size = 1, 50
        total = qs.count()
        start = (page - 1) * page_size
        items = [_resource_json(r) for r in qs[start:start + page_size]]
        return JsonResponse({
            'results': items,
            'count': total,
            'page': page,
            'page_size': page_size,
            'resource_types': [{'value': c.value, 'label': c.label} for c in ResourceType],
        })

    data = _body(request)
    if data is None:
        return _bad_json()
    code = (data.get('code') or '').strip()
    name = (data.get('name') or '').strip()
    if not code or not name:
        return JsonResponse({'error': 'code ve name zorunlu'}, status=400)
    priority = 100
    if data.get('priority') not in (None, ''):
        priority, err = _int_field(data, 'priority', low=0, high=10000, label='Öncelik')
        if err:
            return JsonResponse({'error': err}, status=400)
    resource_type = data.get('resource_type') or ResourceType.OTHER
    if resource_type not in {c.value for c in ResourceType}:
        return JsonResponse({'error': 'Geçersiz kaynak türü'}, status=400)
    handler_key = data.get('handler_key') or 'other'
    config = data.get('config') or {}
    if not isinstance(config, dict):
        return JsonResponse({'error': 'config nesne olmalı'}, status=400)
    if handler_key == 'file_directory':
        cfg_err = validate_file_directory_config(config)
        if cfg_err:
            return JsonResponse({'error': cfg_err}, status=400)
    if BackupResource.objects.filter(code=code).exists():
        return JsonResponse({'error': 'Bu kod zaten kayıtlı'}, status=400)
    r = BackupResource.objects.create(
        code=code,
        name=name,
        resource_type=resource_type,
        description=data.get('description') or '',
        handler_key=handler_key,
        config=config,
        is_active=bool(data.get('is_active', True)),
        is_default=bool(data.get('is_default', False)),
        encrypt=bool(data.get('encrypt', False)),
        compress=bool(data.get('compress', True)),
        priority=priority,
        is_restorable=bool(data.get('is_restorable', True)),
        source_app=data.get('source_app') or 'manual',
        is_system=False,
    )
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.RESOURCE_UPDATE,
        step='Kaynak oluşturuldu',
        metadata={'code': r.code},
    )
    return JsonResponse({'resource': _resource_json(r)}, status=201)


@require_http_methods(['PATCH', 'POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def resource_detail_view(request, resource_id: int):
    try:
        r = BackupResource.objects.get(pk=resource_id)
    except BackupResource.DoesNotExist:
        return JsonResponse({'error': 'Kaynak bulunamadı'}, status=404)

    data = _body(request)
    if data is None:
        return _bad_json()
    if 'resource_type' in data and data['resource_type'] not in {c.value for c in ResourceType}:
        return JsonResponse({'error': 'Geçersiz kaynak türü'}, status=400)
    next_handler = data.get('handler_key', r.handler_key)
    next_config = data.get('config', r.config) if 'config' in data else r.config
    if 'config' in data and not isinstance(data['config'], dict):
        return JsonResponse({'error': 'config nesne olmalı'}, status=400)
    if next_handler == 'file_directory':
        cfg_err = validate_file_directory_config(next_config)
        if cfg_err:
            return JsonResponse({'error': cfg_err}, status=400)
    for field in ('name', 'description', 'handler_key'):
        if field in data:
            setattr(r, field, data[field])
    if 'resource_type' in data:
        r.resource_type = data['resource_type']
    if 'config' in data and isinstance(data['config'], dict):
        r.config = data['config']
    for flag in ('is_active', 'is_default', 'encrypt', 'compress', 'is_restorable'):
        if flag in data:
            setattr(r, flag, bool(data[flag]))
    if 'priority' in data:
        priority, err = _int_field(data, 'priority', low=0, high=10000, label='Öncelik')
        if err:
            return JsonResponse({'error': err}, status=400)
        r.priority = priority
    r.save()
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.RESOURCE_UPDATE,
        step='Kaynak güncellendi',
        metadata={'code': r.code},
    )
    return JsonResponse({'resource': _resource_json(r)})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def resource_deactivate_view(request, resource_id: int):
    try:
        r = BackupResource.objects.get(pk=resource_id)
    except BackupResource.DoesNotExist:
        return JsonResponse({'error': 'Kaynak bulunamadı'}, status=404)
    r.is_active = False
    r.save(update_fields=['is_active', 'updated_at'])
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.RESOURCE_UPDATE,
        step='Kaynak pasifleştirildi',
        metadata={'code': r.code},
    )
    return JsonResponse({'resource': _resource_json(r)})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def resources_sync_view(request):
    data = _body(request)
    if data is None:
        return _bad_json()
    result = sync_registered_resources(deactivate_missing=bool(data.get('deactivate_missing')))
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.RESOURCE_SYNC,
        step='Kaynak sync',
        metadata=result,
    )
    return JsonResponse(result)


@require_http_methods(['GET', 'POST'])
@api_permission_required('yedekleme.read', 'yedekleme.manage', write_codes=['yedekleme.create', 'yedekleme.manage'])
def backups_view(request):
    if request.method == 'GET':
        qs = BackupArtifact.objects.select_related('created_by').all()
        kind = request.GET.get('kind')
        status = request.GET.get('status')
        q = (request.GET.get('q') or '').strip()
        if kind:
            qs = qs.filter(kind=kind)
        if status:
            qs = qs.filter(status=status)
        if q:
            qs = qs.filter(Q(filename__icontains=q) | Q(checksum__icontains=q))
        try:
            page = max(1, int(request.GET.get('page') or 1))
            page_size = min(100, max(1, int(request.GET.get('page_size') or 25)))
        except ValueError:
            page, page_size = 1, 25
        total = qs.count()
        start = (page - 1) * page_size
        items = [_artifact_json(a) for a in qs[start:start + page_size]]
        return JsonResponse({'results': items, 'count': total, 'page': page, 'page_size': page_size})

    _ensure_registry()
    data = _body(request)
    if data is None:
        return _bad_json()
    kind = data.get('kind') or BackupKind.FULL
    if kind not in {c.value for c in BackupKind}:
        return JsonResponse({'error': 'Geçersiz kind'}, status=400)
    resource_codes = data.get('resource_codes')
    if resource_codes is not None and (
        not isinstance(resource_codes, list) or not all(isinstance(c, str) for c in resource_codes)
    ):
        return JsonResponse({'error': 'resource_codes metin listesi olmalı'}, status=400)
    encrypt = data.get('encrypt')
    if encrypt is not None:
        encrypt = bool(encrypt)
    if encrypt and not BackupSettings.get_singleton().encryption_enabled:
        return JsonResponse({'error': 'Şifreleme Ayarlar sekmesinde kapalı.'}, status=400)
    compress = data.get('compress')
    if compress is not None:
        compress = bool(compress)

    # Opsiyonel kurum/şube/eğitim-yılı kapsamı (multi-tenant yedek).
    tenant = None
    raw_tenant = data.get('tenant') if isinstance(data.get('tenant'), dict) else {
        'kurum_id': data.get('kurum_id'),
        'sube_id': data.get('sube_id'),
        'egitim_yili_id': data.get('egitim_yili_id'),
    }
    tenant = {}
    for key in ('kurum_id', 'sube_id', 'egitim_yili_id'):
        val = raw_tenant.get(key)
        if val in (None, '', 0):
            continue
        try:
            tenant[key] = int(val)
        except (TypeError, ValueError):
            return JsonResponse({'error': f'Geçersiz {key}'}, status=400)
    tenant = tenant or None

    engine = _engine(request)

    def run(on_job_created):
        return engine.create_backup(
            kind=kind,
            resource_codes=resource_codes,
            encrypt=encrypt,
            compress=compress,
            tenant=tenant,
            on_job_created=on_job_created,
        )

    return _backup_start_response(*_start_backup(run))


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def backup_detail_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    return JsonResponse({'artifact': _artifact_json(art)})


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def backup_preview_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    try:
        return JsonResponse(_engine(request).preview(art))
    except FileNotFoundError:
        return JsonResponse({'error': 'Yedek dosyası bulunamadı.'}, status=404)
    except (ValueError, RuntimeError) as exc:
        return JsonResponse({'error': str(exc)}, status=400)
    except Exception:  # noqa: BLE001
        logger.exception('backup_preview_view.failed artifact_id=%s', artifact_id)
        return JsonResponse({'error': 'Yedek ön izlemesi alınamadı.'}, status=400)


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def backup_download_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    if art.status != BackupStatus.COMPLETED:
        return JsonResponse({'error': 'Yalnızca tamamlanmış yedek indirilebilir'}, status=409)
    try:
        path = fetch_file(art.storage_key)
    except FileNotFoundError:
        return JsonResponse({'error': 'Dosya bulunamadı'}, status=404)
    if request.GET.get('probe') == '1':
        # İstemci indirmeden önce yoklar; günlüğe yalnızca gerçek indirme yazılır.
        return JsonResponse({'ok': True, 'filename': art.filename, 'size_bytes': path.stat().st_size})
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.DOWNLOAD,
        artifact=art,
        step='İndirme',
    )
    return FileResponse(path.open('rb'), as_attachment=True, filename=art.filename)


@require_http_methods(['POST'])
@api_permission_required('yedekleme.restore', 'yedekleme.manage', write_codes=['yedekleme.restore', 'yedekleme.manage'])
def backup_verify_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    try:
        return JsonResponse(_engine(request).verify(art))
    except FileNotFoundError:
        return JsonResponse({'error': 'Yedek dosyası bulunamadı.', 'valid': False}, status=404)
    except Exception:  # noqa: BLE001
        logger.exception('backup_verify_view.failed artifact_id=%s', artifact_id)
        return JsonResponse({'error': 'Yedek doğrulanamadı.', 'valid': False}, status=400)


@require_http_methods(['POST'])
@api_permission_required('yedekleme.restore', 'yedekleme.manage', write_codes=['yedekleme.restore', 'yedekleme.manage'])
def backup_analyze_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    try:
        return JsonResponse(_engine(request).analyze(art))
    except FileNotFoundError:
        return JsonResponse({'error': 'Yedek dosyası bulunamadı.'}, status=404)
    except Exception:  # noqa: BLE001
        logger.exception('backup_analyze_view.failed artifact_id=%s', artifact_id)
        return JsonResponse({'error': 'Yedek analizi yapılamadı.'}, status=400)


@require_http_methods(['POST'])
@api_permission_required('yedekleme.restore', 'yedekleme.manage', write_codes=['yedekleme.restore', 'yedekleme.manage'])
def backup_dry_run_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    try:
        return JsonResponse(_engine(request).dry_run(art))
    except FileNotFoundError:
        return JsonResponse({'error': 'Yedek dosyası bulunamadı.'}, status=404)
    except Exception:  # noqa: BLE001
        logger.exception('backup_dry_run_view.failed artifact_id=%s', artifact_id)
        return JsonResponse({'error': 'Deneme geri yükleme çalıştırılamadı.'}, status=400)


@require_http_methods(['POST'])
@api_permission_required('yedekleme.restore', 'yedekleme.manage', write_codes=['yedekleme.restore', 'yedekleme.manage'])
def backup_restore_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    data = _body(request)
    if data is None:
        return _bad_json()
    confirm = data.get('confirm') or ''
    if confirm != 'RESTORE':
        return JsonResponse({'error': 'confirm alanı "RESTORE" olmalıdır'}, status=400)
    if art.status != BackupStatus.COMPLETED:
        return JsonResponse({'error': 'Yalnızca tamamlanmış yedek geri yüklenebilir'}, status=400)

    engine = _engine(request)
    try:
        job = engine.create_restore_job(art)
    except RuntimeError as exc:
        return JsonResponse({'error': str(exc)}, status=409)
    threading.Thread(
        target=_restore_worker,
        kwargs={
            'artifact_id': art.id,
            'job_id': job.id,
            'user_id': request.user.id if request.user.is_authenticated else None,
            'ip_address': _client_ip(request),
            'confirm': confirm,
        },
        daemon=True,
    ).start()
    return JsonResponse(
        {
            'accepted': True,
            'job': _job_json(job),
            'message': 'Geri yükleme arka planda başlatıldı. İlerlemeyi iş kartından takip edin.',
        },
        status=202,
    )


@require_http_methods(['DELETE'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def backup_delete_view(request, artifact_id: int):
    art, _art_err = _get_artifact_or_error(artifact_id)
    if _art_err:
        return _art_err
    _engine(request).delete_artifact(art)
    return JsonResponse({'deleted': True})


@require_http_methods(['GET', 'PUT'])
@api_permission_required('yedekleme.read', 'yedekleme.manage', write_codes=['yedekleme.manage'])
def schedule_view(request):
    schedule = BackupSchedule.get_singleton()
    if request.method == 'GET':
        return JsonResponse(_schedule_json(schedule))
    data = _body(request)
    if data is None:
        return _bad_json()
    errors: dict[str, str] = {}
    if 'frequency' in data and data['frequency'] not in {c.value for c in ScheduleFrequency}:
        errors['frequency'] = 'Geçersiz sıklık'
    if 'kind' in data and data['kind'] not in {c.value for c in BackupKind}:
        errors['kind'] = 'Geçersiz yedek türü'
    limits = {'hour': (0, 23, 'Saat'), 'minute': (0, 59, 'Dakika'), 'max_artifacts': (1, 500, 'En fazla arşiv')}
    parsed: dict[str, int] = {}
    for field, (low, high, label) in limits.items():
        if field in data:
            value, err = _int_field(data, field, low=low, high=high, label=label)
            if err:
                errors[field] = err
            else:
                parsed[field] = value
    resource_codes = data.get('resource_codes', schedule.resource_codes or [])
    if resource_codes is None:
        resource_codes = []
    if not isinstance(resource_codes, list) or not all(isinstance(c, str) for c in resource_codes):
        errors['resource_codes'] = 'Kaynak listesi geçersiz'
    target_kind = data.get('kind', schedule.kind)
    if target_kind == BackupKind.SELECTED and not errors.get('resource_codes') and not resource_codes:
        errors['resource_codes'] = 'Seçili kaynak türü için en az bir kaynak seçin'
    if errors:
        return JsonResponse({'error': next(iter(errors.values())), 'errors': errors}, status=400)

    if 'frequency' in data:
        schedule.frequency = data['frequency']
        schedule.enabled = data['frequency'] != ScheduleFrequency.OFF and bool(data.get('enabled', True))
    if 'enabled' in data:
        schedule.enabled = bool(data['enabled'])
        if not schedule.enabled:
            schedule.frequency = ScheduleFrequency.OFF
    for field, value in parsed.items():
        setattr(schedule, field, value)
    if 'kind' in data:
        schedule.kind = data['kind']
    if 'resource_codes' in data:
        schedule.resource_codes = resource_codes
    if 'auto_delete_old' in data:
        schedule.auto_delete_old = bool(data['auto_delete_old'])
    if 'encrypt' in data:
        schedule.encrypt = (
            bool(data['encrypt'])
            and enc.encryption_key_available()
            and BackupSettings.get_singleton().encryption_enabled
        )
    schedule.save()
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.SCHEDULE_UPDATE,
        step='Zamanlama güncellendi',
        metadata={'frequency': schedule.frequency, 'enabled': schedule.enabled},
    )
    return JsonResponse({'updated': True, 'schedule': _schedule_json(schedule)})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.create', 'yedekleme.manage', write_codes=['yedekleme.create', 'yedekleme.manage'])
def schedule_run_now_view(request):
    """Zamanlanmış ayarlarla hemen yedek alır (cron beklemeden)."""
    _ensure_registry()
    engine = _engine(request)
    result = _start_backup(lambda on_job_created: engine.run_scheduled_now(on_job_created=on_job_created))
    return _backup_start_response(
        *result,
        extra={'schedule': _schedule_json(BackupSchedule.get_singleton())},
    )


@require_http_methods(['POST'])
@api_permission_required('yedekleme.create', 'yedekleme.restore', 'yedekleme.manage', write_codes=['yedekleme.create', 'yedekleme.restore', 'yedekleme.manage'])
def backup_upload_view(request):
    """İndirilmiş v2 yedek dosyasını (.zip / .zip.enc) sisteme kaydeder."""
    uploaded = request.FILES.get('file')
    if not uploaded:
        return JsonResponse({'error': 'file alanı zorunlu (multipart)'}, status=400)

    max_bytes = int((getattr(settings, 'BACKUP_CONFIG', {}) or {}).get('upload_max_bytes') or (16 * 1024 ** 3))
    if uploaded.size and uploaded.size > max_bytes:
        limit_gb = max_bytes / (1024 ** 3)
        limit_label = f'{limit_gb:.0f} GB' if limit_gb >= 1 else f'{max_bytes // (1024 ** 2)} MB'
        return JsonResponse({'error': f'Dosya çok büyük (en fazla {limit_label})'}, status=400)

    from apps.yedekleme.engine.storage import safe_backup_filename
    try:
        name = safe_backup_filename(uploaded.name or 'backup.zip')
    except ValueError:
        return JsonResponse({'error': 'Sadece .zip veya .zip.enc (yedekleme v2) yüklenebilir'}, status=400)

    tmp = make_work_dir('backup_upload_') / name
    try:
        with tmp.open('wb') as fh:
            for chunk in uploaded.chunks():
                fh.write(chunk)
        artifact, info = _engine(request).import_backup_file(tmp, original_filename=name)
    except Exception as exc:  # noqa: BLE001
        return JsonResponse({'error': str(exc)}, status=400)
    finally:
        import shutil
        shutil.rmtree(tmp.parent, ignore_errors=True)

    return JsonResponse({'artifact': _artifact_json(artifact), 'import': info}, status=201)


@require_http_methods(['GET', 'PUT'])
@api_permission_required('yedekleme.read', 'yedekleme.manage', write_codes=['yedekleme.manage'])
def settings_view(request):
    s = BackupSettings.get_singleton()
    if request.method == 'GET':
        return JsonResponse({
            'encryption_enabled': s.encryption_enabled,
            'default_encrypt': s.default_encrypt,
            'default_compress': s.default_compress,
            'notify_enabled': s.notify_enabled,
            'notify_emails': s.notify_emails,
            'notify_on_success': s.notify_on_success,
            'notify_on_failure': s.notify_on_failure,
            'notes': s.notes,
            'encryption_key_available': enc.encryption_key_available(),
            'key_fingerprint': enc.key_fingerprint(),
            'local_root': str(local_root()),
            'format_version': '2.0',
            'legacy_format_supported': False,
            'email_configured': smtp_configured(),
            'default_from_email': default_from_email(),
        })
    data = _body(request)
    if data is None:
        return _bad_json()
    for field in ('encryption_enabled', 'default_encrypt', 'default_compress',
                  'notify_enabled', 'notify_on_success', 'notify_on_failure'):
        if field in data:
            setattr(s, field, bool(data[field]))
    if 'notify_emails' in data:
        s.notify_emails = (data['notify_emails'] or '')[:512]
    if 'notes' in data:
        s.notes = data['notes'] or ''
    if not s.encryption_enabled:
        s.default_encrypt = False
    s.save()
    if not s.encryption_enabled:
        BackupSchedule.objects.filter(pk=1, encrypt=True).update(encrypt=False)
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.SETTINGS_UPDATE,
        step='Ayarlar güncellendi',
    )
    return JsonResponse({'updated': True})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def settings_test_email_view(request):
    """Bildirim ayarlarındaki adreslere test maili gönderir."""
    s = BackupSettings.get_singleton()
    data = _body(request)
    if data is None:
        return _bad_json()
    recipients = parse_recipients(data.get('recipients') or s.notify_emails)
    if not recipients:
        return JsonResponse(
            {'error': 'Bildirim e-postası tanımlı değil. Ayarlara en az bir adres girin.'},
            status=400,
        )
    if not smtp_configured():
        return JsonResponse(
            {
                'error': 'SMTP yapılandırılmadı. Sunucuda EMAIL_HOST ve EMAIL_HOST_USER tanımlayın (/etc/lms/env).',
                'email_configured': False,
            },
            status=400,
        )
    try:
        sent = send_backup_notification(
            subject='[3K Yedekleme] Test bildirimi',
            body=(
                'Bu bir test e-postasıdır.\n'
                'Yedekleme bildirimleri bu kanaldan gönderilecektir.\n'
                f'Gönderen: {default_from_email()}'
            ),
            recipients=recipients,
            fail_silently=False,
        )
    except Exception as exc:  # noqa: BLE001
        return JsonResponse({'error': friendly_smtp_error(exc), 'email_configured': True}, status=502)
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.SETTINGS_UPDATE,
        step='Test bildirim maili gönderildi',
        metadata={'recipients': recipients},
    )
    return JsonResponse({'sent': True, 'count': sent, 'recipients': recipients})


def _filtered_logs_queryset(request):
    qs = BackupOperationLog.objects.select_related('user', 'artifact').all()
    action = (request.GET.get('action') or '').strip()
    success_param = (request.GET.get('success') or '').strip().lower()
    q = (request.GET.get('q') or '').strip()
    if action:
        qs = qs.filter(action=action)
    if success_param in ('1', 'true', 'success'):
        qs = qs.filter(success=True)
    elif success_param in ('0', 'false', 'error'):
        qs = qs.filter(success=False)
    if q:
        qs = qs.filter(
            Q(step__icontains=q)
            | Q(error_message__icontains=q)
            | Q(action__icontains=q)
            | Q(artifact__filename__icontains=q)
            | Q(ip_address__icontains=q)
        )
    return qs


def _csv_safe(val) -> str:
    text = '' if val is None else str(val)
    if text and text[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + text
    return text


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def logs_view(request):
    try:
        qs = _filtered_logs_queryset(request)
        try:
            page = max(1, int(request.GET.get('page') or 1))
            page_size = min(200, max(1, int(request.GET.get('page_size') or 25)))
        except ValueError:
            page, page_size = 1, 25
        total = qs.count()
        start = (page - 1) * page_size
        results = []
        for log in qs[start:start + page_size]:
            meta = log.metadata if isinstance(log.metadata, dict) else {}
            results.append({
                'id': log.id,
                'action': log.action,
                'step': log.step or '',
                'success': log.success,
                'error_message': log.error_message or '',
                'metadata': meta,
                'duration_ms': log.duration_ms,
                'artifact_id': log.artifact_id,
                'job_id': log.job_id,
                'user_id': log.user_id,
                'ip_address': str(log.ip_address) if log.ip_address else None,
                'created_at': log.created_at.isoformat() if log.created_at else None,
            })
        return JsonResponse({
            'results': results,
            'count': total,
            'page': page,
            'page_size': page_size,
        })
    except Exception:  # noqa: BLE001
        logger.exception('logs_view.failed')
        return JsonResponse(
            {'error': 'Günlükler okunamadı.', 'results': [], 'count': 0},
            status=500,
        )


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def logs_export_view(request):
    """Filtrelenmiş yedekleme günlüklerini UTF-8 BOM'lu güvenli CSV olarak indirir."""
    import csv
    import io

    from django.http import HttpResponse
    from django.utils import timezone

    qs = _filtered_logs_queryset(request)[:5000]
    buf = io.StringIO()
    buf.write('\ufeff')
    writer = csv.writer(buf, delimiter=';')
    writer.writerow(['Tarih', 'İşlem', 'Adım', 'Sonuç', 'Süre (ms)', 'IP', 'Dosya', 'Hata'])
    for log in qs:
        ts = timezone.localtime(log.created_at).strftime('%d.%m.%Y %H:%M:%S') if log.created_at else ''
        writer.writerow([
            _csv_safe(ts),
            _csv_safe(log.action),
            _csv_safe(log.step),
            'Başarılı' if log.success else 'Hatalı',
            '' if log.duration_ms is None else str(log.duration_ms),
            _csv_safe(log.ip_address or ''),
            _csv_safe(log.artifact.filename if log.artifact_id and log.artifact else ''),
            _csv_safe(log.error_message),
        ])
    resp = HttpResponse(buf.getvalue(), content_type='text/csv; charset=utf-8')
    resp['Content-Disposition'] = 'attachment; filename="yedekleme-gunlukleri.csv"'
    return resp


@require_http_methods(['GET'])
@api_permission_required('yedekleme.read', 'yedekleme.manage')
def job_detail_view(request, job_id: int):
    try:
        job = BackupJob.objects.get(pk=job_id)
    except BackupJob.DoesNotExist:
        return JsonResponse({'error': 'İş bulunamadı'}, status=404)
    return JsonResponse({'job': _job_json(job)})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def jobs_cleanup_stale_view(request):
    data = _body(request)
    if data is None:
        return _bad_json()
    try:
        if data.get('minutes') is not None:
            max_age_minutes = max(5, int(data['minutes']))
        else:
            hours = max(1, int(data.get('hours') or 1))
            max_age_minutes = hours * 60
    except (TypeError, ValueError):
        max_age_minutes = 15
    cleaned = _engine(request).fail_stale_running_jobs(max_age_minutes=max_age_minutes)
    _engine(request)._log(  # noqa: SLF001
        action=BackupOperationAction.PURGE,
        step='Takılı job temizliği',
        metadata={'cleaned_jobs': cleaned, 'max_age_minutes': max_age_minutes},
    )
    return JsonResponse({'cleaned_jobs': cleaned, 'max_age_minutes': max_age_minutes})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def job_cancel_view(request, job_id: int):
    try:
        job = BackupJob.objects.get(pk=job_id)
    except BackupJob.DoesNotExist:
        return JsonResponse({'error': 'İş bulunamadı'}, status=404)
    data = _body(request)
    if data is None:
        return _bad_json()
    reason = (str(data.get('reason') or 'Manuel iptal')).strip()[:500]
    result = _engine(request).cancel_job(job, reason=reason or 'Manuel iptal')
    return JsonResponse({'job': _job_json(BackupJob.objects.get(pk=job_id)), **result})


@require_http_methods(['POST'])
@api_permission_required('yedekleme.manage', write_codes=['yedekleme.manage'])
def purge_view(request):
    result = RetentionService().purge()
    _engine(request)._log(action=BackupOperationAction.PURGE, step='Temizlik', metadata=result)
    return JsonResponse(result)

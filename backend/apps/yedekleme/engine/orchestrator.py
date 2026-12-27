"""Backup / restore orchestrator — modül bilmez, yalnızca Resource Registry okur."""

from __future__ import annotations

import json
import os
import shutil
import socket
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import django
from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone as dj_tz

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupJob,
    BackupKind,
    BackupOperationAction,
    BackupOperationLog,
    BackupStatus,
    BackupTrigger,
    JobPhase,
)
from apps.yedekleme.engine import encryption as enc
from apps.yedekleme.engine.archive import (
    create_zip,
    extract_zip,
    read_zip_json,
    sha256_file,
    verify_zip_checksums,
    write_checksums,
)
from apps.yedekleme.engine.handlers import get_handler
from apps.yedekleme.engine.run_guard import (
    BackupRunGuard,
    backup_owner_alive,
    foreign_heartbeat_alive,
    owner_alive,
    owner_pid_from_result,
)
from apps.yedekleme.engine.handlers.base import DryRunReport, JobLog, RestoreAnalysis
from apps.yedekleme.engine.plan import (
    entry_priority,
    filter_restore_entries,
    manifest_has_full_database,
    order_restore_entries,
)
from apps.yedekleme.engine.selection import resolve_resources
from apps.yedekleme.engine.storage import (
    cleanup_stale_work_dirs,
    delete_file,
    fetch_file,
    make_work_dir,
    replicate_file,
    store_file,
)


MANIFEST_VERSION = '2.0'
# Tam restore yedekleme tablolarını yedek anına döndürür; bu kadar günlük geri yazılır.
RESTORE_LOG_SNAPSHOT_LIMIT = 5000


def _now():
    return dj_tz.now()


def _migration_signature() -> dict | None:
    """Mevcut DB'deki uygulanmış migration sayısını ve özet hash'ini döndürür."""
    import hashlib

    try:
        from django.db import connection as dj_conn

        with dj_conn.cursor() as cur:
            cur.execute('SELECT app, name FROM django_migrations ORDER BY app, name')
            rows = cur.fetchall()
        digest = hashlib.sha256('\n'.join(f'{a}:{n}' for a, n in rows).encode('utf-8')).hexdigest()[:12]
        return {'count': len(rows), 'hash': digest}
    except Exception:  # noqa: BLE001
        return None


def _owner_meta() -> dict:
    return {'owner': {'pid': os.getpid(), 'host': socket.gethostname()}}


def _sanitize_foreign_keys(instance) -> None:
    """Geri yazılacak satırın işaret ettiği kayıt artık yoksa FK boşaltılır."""
    for field in instance._meta.concrete_fields:  # noqa: SLF001
        if not field.is_relation or not field.many_to_one:
            continue
        value = getattr(instance, field.attname)
        if value is None:
            continue
        if not field.related_model._default_manager.filter(pk=value).exists():  # noqa: SLF001
            if field.null:
                setattr(instance, field.attname, None)


def _upsert(instance) -> None:
    model = type(instance)
    _sanitize_foreign_keys(instance)
    # auto_now / auto_now_add kaydetmede "şimdi" yazar; özgün zamanı geri koy.
    stamps = {
        f.attname: getattr(instance, f.attname)
        for f in instance._meta.concrete_fields  # noqa: SLF001
        if getattr(f, 'auto_now', False) or getattr(f, 'auto_now_add', False)
    }
    with transaction.atomic():
        if model.objects.filter(pk=instance.pk).exists():
            instance.save(force_update=True)
        else:
            instance.save(force_insert=True)
        stamps = {k: v for k, v in stamps.items() if v is not None}
        if stamps:
            model.objects.filter(pk=instance.pk).update(**stamps)


class BackupEngine:
    def __init__(self, user=None, ip_address=None):
        self.user = user
        self.ip_address = ip_address

    def _log(self, *, action, artifact=None, job=None, step='', success=True, error_message='', metadata=None, duration_ms=None):
        fields = dict(
            ip_address=self.ip_address,
            action=action,
            artifact=artifact,
            job=job,
            step=step,
            success=success,
            error_message=error_message or '',
            metadata=metadata or {},
            duration_ms=duration_ms,
        )
        try:
            with transaction.atomic():
                BackupOperationLog.objects.create(user=self.user, **fields)
        except IntegrityError:
            # Tam restore sonrası kullanıcı/kayıt yedek anında olmayabilir.
            fields['artifact'] = artifact if artifact is not None and artifact.pk and type(artifact).objects.filter(pk=artifact.pk).exists() else None
            fields['job'] = job if job is not None and job.pk and type(job).objects.filter(pk=job.pk).exists() else None
            BackupOperationLog.objects.create(user=None, **fields)
        try:
            from apps.sistem_yonetimi.services.audit import write_audit, write_timeline
            write_audit(
                user=self.user,
                module='yedekleme',
                action=str(action),
                description=step or str(action),
                ip_address=self.ip_address,
                metadata={'success': success, **(metadata or {})},
            )
            if action in ('create', 'restore', 'purge') and step:
                write_timeline(
                    category='backup',
                    title=step,
                    detail=error_message or '',
                    level='success' if success else 'error',
                    metadata={'action': str(action)},
                )
        except Exception:
            pass

    @staticmethod
    def _directory_size(path: Path) -> int:
        total = 0
        if not path.exists():
            return 0
        for child in path.rglob('*'):
            try:
                if child.is_file():
                    total += child.stat().st_size
            except OSError:
                continue
        return total

    def _estimate_required_bytes(self, resources=None, kind: str | None = None) -> int:
        """Yedek sırasında peak disk ihtiyacı (ham dump + ZIP).

        Yalnızca seçilen kaynaklar hesaba katılır: veritabanı yedeği medya
        boyutu kadar alan istemez. Depoya taşıma aynı diskte kopya üretmez.
        """
        cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
        min_free = int(cfg.get('min_free_bytes') or (256 * 1024 * 1024))
        handler_keys = {getattr(r, 'handler_key', '') for r in (resources or [])}
        wants_db = not resources or bool(handler_keys & {'database_full', 'database_table'})

        db_size = 0
        if wants_db:
            try:
                from django.db import connection as dj_conn
                with dj_conn.cursor() as cur:
                    cur.execute('SELECT pg_database_size(current_database())')
                    db_size = int(cur.fetchone()[0] or 0)
            except Exception:  # noqa: BLE001
                pass

        file_size = 0
        try:
            if resources:
                from apps.yedekleme.engine.handlers.file_directory import _resolve_source_path

                for resource in resources:
                    if getattr(resource, 'handler_key', '') != 'file_directory':
                        continue
                    path = _resolve_source_path(resource.config or {})
                    if path is not None:
                        file_size += self._directory_size(path)
            else:
                roots = cfg.get('file_roots') or [getattr(settings, 'MEDIA_ROOT', None)]
                for raw in roots:
                    if raw:
                        file_size += self._directory_size(Path(raw))
        except Exception:  # noqa: BLE001
            pass

        last_size = 0
        try:
            qs = BackupArtifact.objects.filter(status=BackupStatus.COMPLETED, size_bytes__gt=0)
            if kind:
                qs = qs.filter(kind=kind)
            last = qs.order_by('-started_at').values_list('size_bytes', flat=True).first()
            last_size = int(last or 0)
        except Exception:  # noqa: BLE001
            pass

        payload = db_size + file_size
        # Ham dump/dosya kopyası + ZIP aynı diskte durur.
        from_payload = int(payload * 2.2) if payload else 0
        from_last = int(last_size * 2.2) if last_size else 0
        return max(min_free, from_payload, from_last)

    def _preflight_disk_check(self, resources=None, kind: str | None = None) -> str | None:
        """Yedek / geçici dizinde yeterli boş alan var mı?

        Herhangi bir hata olursa (ör. disk_usage başarısız) kontrol atlanır (None).
        """
        try:
            from apps.yedekleme.engine.storage import local_root, work_root

            required = self._estimate_required_bytes(resources, kind)
            seen_devs: set[int] = set()
            for path in (work_root(), local_root()):
                try:
                    dev = path.resolve().stat().st_dev
                except OSError:
                    dev = id(path)
                if dev in seen_devs:
                    continue
                seen_devs.add(dev)
                usage = shutil.disk_usage(str(path))
                if usage.free < required:
                    free_mb = usage.free // (1024 * 1024)
                    req_mb = required // (1024 * 1024)
                    return (
                        f'Yetersiz disk alanı ({path}): {free_mb} MB boş, '
                        f'~{req_mb} MB gerekli. Yedekleme iptal edildi.'
                    )
        except Exception:  # noqa: BLE001
            return None
        return None

    def _notify(self, *, event: str, success: bool, subject: str, body: str) -> None:
        """Opt-in bildirim (e-posta). BackupSettings ile kapalıysa hiçbir şey yapmaz.

        Tüm hatalar yutulur — bildirim, yedek/restore akışını asla bozmamalı.
        """
        try:
            from apps.yedekleme.domain.models import BackupSettings

            s = BackupSettings.get_singleton()
            if not s.notify_enabled:
                return
            if success and not s.notify_on_success:
                return
            if not success and not s.notify_on_failure:
                return
            recipients = [e.strip() for e in (s.notify_emails or '').replace(';', ',').split(',') if e.strip()]
            if not recipients:
                return
            from apps.yedekleme.engine.notifications import send_backup_notification

            send_backup_notification(
                subject=subject,
                body=body,
                recipients=recipients,
                fail_silently=True,
            )
        except Exception:  # noqa: BLE001
            pass

    def _update_job(self, job: BackupJob, *, phase=None, progress=None, message=None, status=None, result=None, error=None):
        if phase is not None:
            job.phase = phase
        if progress is not None:
            job.progress = progress
        if message is not None:
            job.message = message
        if status is not None:
            job.status = status
        if result is not None:
            job.result = result
        if error is not None:
            job.error_message = error
        if status in (BackupStatus.COMPLETED, BackupStatus.FAILED, BackupStatus.CANCELLED):
            job.finished_at = _now()
        job.save()

    def fail_stale_running_jobs(self, *, max_age_minutes: int | None = None) -> int:
        """Kilit veya nabız hâlâ canlıysa hiçbir RUNNING kaydı kapatmaz.

        Yaş tek başına yeterli değildir. Süreç kilidi tutuyorsa veya nabız
        pid'i yaşıyorsa kayıt olduğu gibi kalır.
        """
        from datetime import timedelta as _timedelta

        if backup_owner_alive():
            return 0
        cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
        minutes = max_age_minutes if max_age_minutes is not None else int(cfg.get('stale_job_minutes') or 30)
        cutoff = _now() - _timedelta(minutes=max(1, minutes))
        msg = f'Önceki süreç çalışmıyor (>{minutes} dk, kilit ve nabız yok)'

        doomed = []
        doomed_artifacts = []
        for job in BackupJob.objects.filter(status=BackupStatus.RUNNING, started_at__lt=cutoff):
            # Sahibi yazılmamış kayıt eski koddan kalmıştır. Süreç hâlâ
            # çalışıyor olabilir; yaş bunu kanıtlamaz. Restore bu sürecin
            # thread'inde koşabilir; kendi pid'imiz canlı sayılır.
            alive = owner_alive(
                job.result,
                self_alive=job.action == BackupOperationAction.RESTORE,
            )
            if alive is None or alive:
                continue
            doomed.append(job.pk)
            if job.artifact_id:
                doomed_artifacts.append(job.artifact_id)
        if not doomed:
            return 0
        BackupJob.objects.filter(pk__in=doomed).update(
            status=BackupStatus.FAILED,
            phase=JobPhase.ERROR,
            progress=100,
            error_message=msg,
            finished_at=_now(),
            message='Zaman aşımı / süreç kesildi',
        )
        if doomed_artifacts:
            BackupArtifact.objects.filter(
                pk__in=doomed_artifacts,
                status=BackupStatus.RUNNING,
            ).update(
                status=BackupStatus.FAILED,
                error_message=msg,
                finished_at=_now(),
            )
        return len(doomed)

    def _refuse_unresolved_creates(self) -> None:
        """Sahibi belirsiz veya hâlâ yaşayan CREATE kaydında yeni yedek açmaz.

        Yalnızca kayıtlı pid'i ölmüş işler kapatılır. Eski kodun sahibi
        yazmadığı satır belirsizdir; yaş veya boş kilit bunu kanıtlamaz.
        """
        running = list(
            BackupJob.objects.filter(
                action=BackupOperationAction.CREATE,
                status=BackupStatus.RUNNING,
            )
        )
        if any(owner_pid_from_result(job.result) is None for job in running):
            raise RuntimeError(
                'Sahibi bilinmeyen çalışan yedek var. Tamamlanması bekleniyor; otomatik kapatılmaz.'
            )
        if any(owner_alive(job.result) for job in running):
            raise RuntimeError(
                'Zaten devam eden bir yedekleme işi var. Lütfen tamamlanmasını bekleyin.'
            )
        self._fail_abandoned_create_jobs()

    def _fail_abandoned_create_jobs(self) -> int:
        """Kilit bizde ve yabancı nabız yokken, kayıtlı pid'i ölmüş CREATE işlerini kapatır."""
        jobs = list(
            BackupJob.objects.filter(
                action=BackupOperationAction.CREATE,
                status=BackupStatus.RUNNING,
            )
        )
        ids = []
        artifact_ids = []
        for job in jobs:
            alive = owner_alive(job.result)
            if alive is None or alive:
                continue
            ids.append(job.pk)
            if job.artifact_id:
                artifact_ids.append(job.artifact_id)
        if not ids:
            return 0
        msg = 'Önceki yedek süreci çalışmıyor; kilit boş ve nabız yok'
        BackupJob.objects.filter(pk__in=ids).update(
            status=BackupStatus.FAILED,
            phase=JobPhase.ERROR,
            progress=100,
            error_message=msg,
            finished_at=_now(),
            message='Süreç yok',
        )
        if artifact_ids:
            BackupArtifact.objects.filter(pk__in=artifact_ids, status=BackupStatus.RUNNING).update(
                status=BackupStatus.FAILED,
                error_message=msg,
                finished_at=_now(),
            )
        return len(ids)

    def cancel_job(self, job: BackupJob, *, reason: str = 'Manuel iptal') -> dict:
        """Takılı veya istenmeyen RUNNING işi iptal eder (artifact dahil)."""
        if job.status != BackupStatus.RUNNING:
            return {'cancelled': False, 'message': 'İş zaten bitmiş', 'job_id': job.id}

        now = _now()
        job.status = BackupStatus.CANCELLED
        job.phase = JobPhase.ERROR
        job.progress = 100
        job.error_message = reason
        job.message = 'İptal edildi'
        job.finished_at = now
        job.save(
            update_fields=['status', 'phase', 'progress', 'error_message', 'message', 'finished_at'],
        )
        if job.artifact_id:
            BackupArtifact.objects.filter(pk=job.artifact_id, status=BackupStatus.RUNNING).update(
                status=BackupStatus.FAILED,
                error_message=reason,
                finished_at=now,
            )
        self._log(
            action=BackupOperationAction.PURGE,
            artifact=job.artifact,
            job=job,
            step='İş iptal edildi',
            success=False,
            error_message=reason,
            metadata={'job_id': job.id},
        )
        return {'cancelled': True, 'job_id': job.id, 'message': reason}

    def _reinstate_after_full_restore(self, *instances) -> None:
        """Tam DB restore, restore'un kendi iz kayıtlarını (artifact/job) DROP edip
        yedek anındaki haline döndürebilir — ya satır tamamen kaybolur ya da (pg_dump
        bu satırı henüz 'running' iken yakaladığı için) yanlış/eski durumla geri
        gelir. Her iki durumda da bildiğimiz doğru (bellekteki) hale geri yazar."""
        for instance in instances:
            if instance is None or instance.pk is None:
                continue
            try:
                model = type(instance)
                if not model.objects.filter(pk=instance.pk).exists():
                    instance.save(force_insert=True)
                else:
                    instance.save(force_update=True)
            except Exception:  # noqa: BLE001
                pass

    def _snapshot_backup_state(self, artifact: BackupArtifact) -> dict:
        """Tam restore öncesi yedekleme tablolarının güncel hali.

        Restore bu tabloları da yedek anına döndürür. Sonradan alınan yedeklerin
        kaydı kaybolursa dosyaları sahipsiz kalır ve temizlikte silinir; zamanlama
        eski haline dönerse otomatik yedek sessizce kapanabilir.
        """
        from apps.yedekleme.domain.models import BackupSchedule, BackupSettings

        since = artifact.started_at
        manifest_created = (artifact.manifest or {}).get('created_at')
        if isinstance(manifest_created, str):
            try:
                parsed = datetime.fromisoformat(manifest_created)
                since = parsed if not dj_tz.is_naive(parsed) else dj_tz.make_aware(parsed, timezone.utc)
            except ValueError:
                pass
        logs = BackupOperationLog.objects.all()
        if since:
            logs = logs.filter(created_at__gte=since)
        return {
            'artifacts': list(BackupArtifact.objects.all()),
            'schedule': BackupSchedule.objects.filter(pk=1).first(),
            'settings': BackupSettings.objects.filter(pk=1).first(),
            'logs': list(logs.order_by('-created_at')[:RESTORE_LOG_SNAPSHOT_LIMIT]),
        }

    def _restore_backup_state(self, state: dict | None) -> dict:
        """_snapshot_backup_state ile alınan kayıtları geri yazar. Hata restore'u bozmaz."""
        summary = {'artifacts': 0, 'removed': 0, 'logs': 0, 'adopted': 0}
        if not state:
            return summary
        known_ids = {a.pk for a in state.get('artifacts') or []}
        for art in state.get('artifacts') or []:
            try:
                _upsert(art)
                summary['artifacts'] += 1
            except Exception:  # noqa: BLE001
                continue
        # Yedek anında olup sonra silinmiş kayıtların dosyası yoktur.
        for art in BackupArtifact.objects.exclude(pk__in=known_ids):
            try:
                from apps.yedekleme.engine.storage import resolve_storage_path
                if art.storage_key and resolve_storage_path(art.storage_key).exists():
                    continue
                art.delete()
                summary['removed'] += 1
            except Exception:  # noqa: BLE001
                continue
        for key in ('settings', 'schedule'):
            obj = state.get(key)
            if obj is None:
                continue
            try:
                _upsert(obj)
            except Exception:  # noqa: BLE001
                pass
        existing_logs = set(
            BackupOperationLog.objects.filter(
                pk__in=[log.pk for log in state.get('logs') or []],
            ).values_list('pk', flat=True)
        )
        for log in reversed(state.get('logs') or []):
            if log.pk in existing_logs:
                continue
            try:
                _upsert(log)
                summary['logs'] += 1
            except Exception:  # noqa: BLE001
                continue
        try:
            from apps.yedekleme.engine.adoption import adopt_orphan_backups
            summary['adopted'] = adopt_orphan_backups(min_age_seconds=0)
        except Exception:  # noqa: BLE001
            pass
        return summary

    def _clear_stale_running_snapshot(self, *, keep_job_ids: set | None = None, keep_artifact_ids: set | None = None) -> None:
        """pg_dump, kendi create job kaydını her zaman 'running' halde yakalar
        (dump işi bitmeden alınan bir anlık görüntü olduğu için). Bu yedek daha
        sonra restore edilince o 'running' satır geri gelir ve gerçekte bitmiş
        bir işi hâlâ çalışıyormuş gibi gösterip yeni yedeklemeleri bloke eder.
        Restore sonrası bu tür tutarsız RUNNING kayıtları temizler.

        keep_job_ids / keep_artifact_ids: bu restore'un kendi bilinen-doğru
        kayıtları (restore job'u, restore edilen artifact, güvenlik yedeği) —
        bunlar zaten _reinstate_after_full_restore ile doğru duruma yazıldı,
        burada FAILED'e çevrilmemeli.
        """
        from apps.yedekleme.domain.models import BackupArtifact as _Artifact

        keep_job_ids = keep_job_ids or set()
        keep_artifact_ids = keep_artifact_ids or set()

        qs = BackupJob.objects.filter(status=BackupStatus.RUNNING).exclude(pk__in=keep_job_ids)
        stale_ids = list(qs.values_list('id', 'artifact_id'))
        if stale_ids:
            msg = 'Restore edilen yedek anlık görüntüsünde tutarsız iş kaydı (otomatik temizlendi)'
            qs.update(status=BackupStatus.FAILED, phase=JobPhase.ERROR, progress=100, error_message=msg, finished_at=_now())
            artifact_ids = [aid for _, aid in stale_ids if aid and aid not in keep_artifact_ids]
            if artifact_ids:
                _Artifact.objects.filter(pk__in=artifact_ids, status=BackupStatus.RUNNING).update(
                    status=BackupStatus.FAILED, error_message=msg, finished_at=_now(),
                )
        # Kendi bilinen-doğru artifact'leri hariç, snapshot'tan gelen diğer
        # RUNNING artifact'leri de temizle (örn. job satırı zaten silinmiş olabilir).
        _Artifact.objects.filter(status=BackupStatus.RUNNING).exclude(pk__in=keep_artifact_ids).update(
            status=BackupStatus.FAILED,
            error_message='Restore edilen yedek anlık görüntüsünde tutarsız kayıt (otomatik temizlendi)',
            finished_at=_now(),
        )

    def running_restore_job(self) -> BackupJob | None:
        """Sahibi yaşayan (veya sahibi yazılmamış ama taze) RUNNING restore işi."""
        from datetime import timedelta as _timedelta

        cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
        max_age = _timedelta(hours=int(cfg.get('max_job_age_hours') or 3))
        for job in BackupJob.objects.filter(
            action=BackupOperationAction.RESTORE,
            status=BackupStatus.RUNNING,
        ).order_by('-started_at'):
            alive = owner_alive(job.result, self_alive=True)
            if alive or (alive is None and job.started_at and _now() - job.started_at < max_age):
                return job
        return None

    def create_restore_job(self, artifact: BackupArtifact) -> BackupJob:
        self.fail_stale_running_jobs()
        # Kontrol ve kayıt aynı satır kilidinde: iki istek aynı anda iki restore açmasın.
        with transaction.atomic():
            from apps.yedekleme.domain.models import BackupSchedule
            BackupSchedule.objects.select_for_update().get_or_create(pk=1)
            if self.running_restore_job() is not None:
                raise RuntimeError(
                    'Zaten devam eden bir geri yükleme var. Bitmesini bekleyin veya iş kartından iptal edin.'
                )
            if backup_owner_alive():
                raise RuntimeError(
                    'Devam eden bir yedekleme var. Geri yükleme yedek bitince başlatılabilir.'
                )
            return BackupJob.objects.create(
                artifact=artifact,
                action=BackupOperationAction.RESTORE,
                status=BackupStatus.RUNNING,
                phase=JobPhase.RESTORING,
                progress=2,
                message='Geri yükleme kuyruğa alındı',
                created_by=self.user,
                result=_owner_meta(),
            )

    @staticmethod
    def _settings_defaults() -> tuple[bool, bool, bool]:
        """(şifreleme açık mı, varsayılan şifrele, varsayılan sıkıştır)."""
        try:
            from apps.yedekleme.domain.models import BackupSettings
            s = BackupSettings.get_singleton()
            return bool(s.encryption_enabled), bool(s.default_encrypt), bool(s.default_compress)
        except Exception:  # noqa: BLE001
            return False, False, True

    def create_backup(
        self,
        *,
        kind: str = BackupKind.FULL,
        resource_codes: list[str] | None = None,
        trigger: str = BackupTrigger.MANUAL,
        encrypt: bool | None = None,
        compress: bool | None = True,
        tenant: dict | None = None,
        on_job_created=None,
    ) -> tuple[BackupArtifact, BackupJob]:
        # Süreç yaşıyorsa yeni yedek yok. Yaş tek başına RUNNING kaydı kapatmaz.
        cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
        max_age_hours = int(cfg.get('max_job_age_hours') or 3)
        if trigger != BackupTrigger.PRE_RESTORE and backup_owner_alive():
            raise RuntimeError(
                'Zaten devam eden bir yedekleme işi var. Lütfen tamamlanmasını bekleyin.'
            )
        if trigger != BackupTrigger.PRE_RESTORE and self.running_restore_job() is not None:
            raise RuntimeError(
                'Geri yükleme sürüyor. Yedek, geri yükleme bittikten sonra alınabilir.'
            )
        if encrypt is None or compress is None:
            enc_enabled, default_encrypt, default_compress = self._settings_defaults()
            if encrypt is None:
                encrypt = enc_enabled and default_encrypt and enc.encryption_key_available()
            if compress is None:
                compress = default_compress
        guard = BackupRunGuard()
        if not guard.try_acquire():
            if trigger == BackupTrigger.PRE_RESTORE:
                raise RuntimeError('Yedek kilidi tutuluyor; ikinci yedek açılmaz.')
            raise RuntimeError(
                'Zaten devam eden bir yedekleme işi var. Lütfen tamamlanmasını bekleyin.'
            )
        try:
            return self._create_backup_holding_lock(
                guard,
                kind=kind,
                resource_codes=resource_codes,
                trigger=trigger,
                encrypt=encrypt,
                compress=bool(compress),
                tenant=tenant,
                max_age_hours=max_age_hours,
                on_job_created=on_job_created,
            )
        finally:
            guard.release()

    def _create_backup_holding_lock(
        self,
        guard: BackupRunGuard,
        *,
        kind: str,
        resource_codes: list[str] | None,
        trigger: str,
        encrypt: bool | None,
        compress: bool,
        tenant: dict | None,
        max_age_hours: int,
        on_job_created=None,
    ) -> tuple[BackupArtifact, BackupJob]:
        if trigger != BackupTrigger.PRE_RESTORE and foreign_heartbeat_alive():
            raise RuntimeError(
                'Zaten devam eden bir yedekleme işi var. Lütfen tamamlanmasını bekleyin.'
            )
        guard.start_heartbeat()
        if trigger != BackupTrigger.PRE_RESTORE:
            cleanup_stale_work_dirs(max_age_hours=max_age_hours)
            self._refuse_unresolved_creates()

        tenant = {k: v for k, v in (tenant or {}).items() if v is not None} or None
        if tenant:
            # Kurum/şube kapsamlı yedek yalnızca tablo-seviye export ile mümkün
            # (pg_dump tenant'a göre filtrelenemez). Full dump / dosya kaynakları hariç.
            from apps.yedekleme.domain.models import BackupResource, ResourceType

            q = BackupResource.objects.filter(is_active=True, resource_type=ResourceType.DATABASE_TABLE)
            if resource_codes:
                q = q.filter(code__in=resource_codes)
            resources = list(q.order_by('priority', 'code'))
            if not resources:
                raise ValueError('Kurum kapsamlı yedek için tablo (database_table) kaynağı bulunamadı')
            for r in resources:
                r.config = {**(r.config or {}), '__tenant__': tenant}
        else:
            resources = resolve_resources(kind, resource_codes)
        codes = [r.code for r in resources]

        ts = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
        uid = uuid.uuid4().hex[:8]
        filename = f'3k-backup_{ts}_{uid}.zip'
        storage_key = f'{ts}_{uid}/{filename}'

        # Kontrol ve RUNNING kaydı aynı kilitte. Cron ile panel aynı anda iki yedek açamasın.
        with transaction.atomic():
            from apps.yedekleme.domain.models import BackupSchedule
            BackupSchedule.objects.select_for_update().get_or_create(pk=1)
            if trigger != BackupTrigger.PRE_RESTORE:
                self._refuse_unresolved_creates()
            artifact = BackupArtifact.objects.create(
                filename=filename,
                storage_key=storage_key,
                status=BackupStatus.RUNNING,
                kind=kind,
                trigger=trigger,
                resource_codes=codes,
                created_by=self.user,
                format_version=MANIFEST_VERSION,
            )
            job = BackupJob.objects.create(
                artifact=artifact,
                action=BackupOperationAction.CREATE,
                status=BackupStatus.RUNNING,
                phase=JobPhase.PREPARING,
                progress=5,
                message='Yedek başlıyor',
                created_by=self.user,
                result=_owner_meta(),
            )
            self._log(
                action=BackupOperationAction.CREATE,
                artifact=artifact,
                job=job,
                step='Yedek başladı',
                metadata={'kind': kind, 'resources': codes},
            )
        if on_job_created is not None:
            try:
                on_job_created(artifact, job)
            except Exception:  # noqa: BLE001
                pass

        do_encrypt = bool(encrypt) if encrypt is not None else False
        if do_encrypt and not enc.encryption_key_available():
            artifact.status = BackupStatus.FAILED
            artifact.error_message = 'Şifreleme istendi ancak BACKUP_ENCRYPTION_KEY yok'
            artifact.finished_at = _now()
            artifact.save()
            self._update_job(job, phase=JobPhase.ERROR, progress=100, status=BackupStatus.FAILED, error=artifact.error_message)
            raise RuntimeError(artifact.error_message)

        # M4: Yedek başlamadan disk alanı ön-kontrolü (doomed backup'ı erkenden durdur).
        disk_error = self._preflight_disk_check(resources, kind)
        if disk_error:
            artifact.status = BackupStatus.FAILED
            artifact.error_message = disk_error
            artifact.finished_at = _now()
            artifact.save()
            self._update_job(job, phase=JobPhase.ERROR, progress=100, status=BackupStatus.FAILED, error=disk_error)
            self._log(action=BackupOperationAction.CREATE, artifact=artifact, job=job, step='Hata (disk)', success=False, error_message=disk_error)
            raise RuntimeError(disk_error)

        work = make_work_dir('backup_work_')
        out_dir = None
        started = _now()
        try:
            payload_root = work / 'payload'
            payload_root.mkdir(parents=True)
            resource_manifest = []
            total = len(resources) or 1

            def write_fn(**kwargs):
                self._log(
                    action=BackupOperationAction.CREATE,
                    artifact=artifact,
                    job=job,
                    step=kwargs.get('step', ''),
                    success=kwargs.get('success', True),
                    error_message=kwargs.get('error_message', ''),
                    metadata=kwargs.get('metadata') or {},
                )

            log = JobLog(write_fn)

            for idx, resource in enumerate(resources):
                self._update_job(
                    job,
                    phase=JobPhase.EXPORTING,
                    progress=10 + int(70 * idx / total),
                    message=f'Kaynak dışa aktarılıyor: {resource.code}',
                )
                log.info('Tablolar/dosyalar okunuyor', resource=resource.code)
                handler = get_handler(resource.handler_key)
                rdir = payload_root / resource.code.replace('/', '_')
                result = handler.export(resource, rdir, log)
                resource_manifest.append({
                    'code': resource.code,
                    'name': resource.name,
                    'type': resource.resource_type,
                    'handler': resource.handler_key,
                    'priority': resource.priority,
                    'config': dict(resource.config or {}),
                    'encrypt_flag': resource.encrypt,
                    'compress_flag': resource.compress,
                    'restorable': resource.is_restorable,
                    'files': result.files,
                    'meta': result.meta,
                    'bytes': result.bytes_written,
                })

            self._update_job(job, phase=JobPhase.COMPRESSING, progress=82, message='ZIP oluşturuluyor')
            log.info('Dosyalar sıkıştırılıyor')

            manifest = {
                'version': MANIFEST_VERSION,
                'backup_id': uid,
                'kind': kind,
                'created_at': started.isoformat(),
                'django_version': django.get_version(),
                'migrations': _migration_signature(),
                'resources': resource_manifest,
                'encrypted': bool(do_encrypt),
                'key_fingerprint': enc.key_fingerprint() if do_encrypt else None,
                'tenant': tenant,
            }
            (work / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding='utf-8')

            # checksums for payload + manifest
            files_for_hash = [work / 'manifest.json']
            for p in payload_root.rglob('*'):
                if p.is_file():
                    files_for_hash.append(p)
            write_checksums(work, files_for_hash)
            log.info('SHA oluşturuldu')

            out_dir = make_work_dir('backup_out_')
            zip_path = out_dir / filename
            create_zip(work, zip_path, compress=compress)
            log.info('ZIP oluşturuldu', path=str(zip_path))

            final_path = zip_path
            final_name = filename
            final_key = storage_key
            if do_encrypt:
                self._update_job(job, phase=JobPhase.ENCRYPTING, progress=90, message='AES-256 şifreleme')
                enc_name = filename + '.enc'
                enc_path = out_dir / enc_name
                enc.encrypt_file(zip_path, enc_path)
                final_path = enc_path
                final_name = enc_name
                final_key = f'{ts}_{uid}/{enc_name}'
                artifact.encrypted = True
                log.info('Şifreleme tamamlandı')

            self._update_job(job, phase=JobPhase.HASHING, progress=94, message='SHA-256 hesaplanıyor')
            checksum = sha256_file(final_path)
            size = final_path.stat().st_size

            self._update_job(job, phase=JobPhase.STORING, progress=97, message='Depolamaya yazılıyor')
            stored_path = store_file(final_path, final_key, move=True, replicate=False)
            remote_ok = replicate_file(final_key, stored_path)
            if remote_ok is not None:
                manifest['remote_replicated'] = bool(remote_ok)
            if remote_ok is False:
                self._log(
                    action=BackupOperationAction.CREATE,
                    artifact=artifact,
                    job=job,
                    step='Uzak kopya (S3) başarısız; yerel yedek tamam',
                    success=False,
                    error_message='Uzak depoya yükleme başarısız. Ayrıntı sunucu logunda (yedekleme.remote).',
                )

            finished = _now()
            duration = int((finished - started).total_seconds() * 1000)
            artifact.filename = final_name
            artifact.storage_key = final_key
            artifact.size_bytes = size
            artifact.checksum = checksum
            artifact.status = BackupStatus.COMPLETED
            artifact.manifest = manifest
            artifact.finished_at = finished
            artifact.duration_ms = duration
            artifact.save()

            self._update_job(
                job,
                phase=JobPhase.DONE,
                progress=100,
                status=BackupStatus.COMPLETED,
                message='Başarılı',
                result={'checksum': checksum, 'size_bytes': size},
            )
            self._log(
                action=BackupOperationAction.CREATE,
                artifact=artifact,
                job=job,
                step='Başarılı',
                duration_ms=duration,
                metadata={'checksum': checksum, 'size_bytes': size},
            )
            self._notify(
                event='create',
                success=True,
                subject=f'[3K Yedekleme] Başarılı: {final_name}',
                body=f'Yedek tamamlandı.\nDosya: {final_name}\nBoyut: {size} byte\nTür: {kind}\nSüre: {duration} ms',
            )
            return artifact, job
        except Exception as exc:  # noqa: BLE001
            artifact.status = BackupStatus.FAILED
            artifact.error_message = str(exc)
            artifact.finished_at = _now()
            artifact.save()
            self._update_job(
                job,
                phase=JobPhase.ERROR,
                progress=100,
                status=BackupStatus.FAILED,
                message='Hata',
                error=str(exc),
            )
            self._log(
                action=BackupOperationAction.CREATE,
                artifact=artifact,
                job=job,
                step='Hata',
                success=False,
                error_message=str(exc),
            )
            self._notify(
                event='create',
                success=False,
                subject=f'[3K Yedekleme] BAŞARISIZ: {filename}',
                body=f'Yedekleme başarısız oldu.\nTür: {kind}\nHata: {exc}',
            )
            raise
        finally:
            shutil.rmtree(work, ignore_errors=True)
            if out_dir is not None:
                shutil.rmtree(out_dir, ignore_errors=True)

    def _assert_encryption_key(self, fingerprint: str | None) -> None:
        if not fingerprint:
            return
        if not enc.encryption_key_available():
            raise enc.EncryptionError('Şifreli yedek için BACKUP_ENCRYPTION_KEY gerekli')
        current = enc.key_fingerprint()
        if current and fingerprint != current:
            raise enc.EncryptionError(
                f'Şifreleme anahtarı uyuşmuyor (yedek={fingerprint}, sunucu={current})'
            )

    def _artifact_zip(self, artifact: BackupArtifact, work: Path) -> Path:
        """Okunabilir zip yolu. Şifresiz arşiv yerinde okunur (kopya yok)."""
        src = fetch_file(artifact.storage_key)
        is_enc = artifact.encrypted or str(artifact.filename).endswith('.enc')
        if not is_enc:
            return src
        self._assert_encryption_key((artifact.manifest or {}).get('key_fingerprint'))
        if not enc.encryption_key_available():
            raise enc.EncryptionError('Şifreli yedek için BACKUP_ENCRYPTION_KEY gerekli')
        zip_path = work / 'backup.zip'
        enc.decrypt_file(src, zip_path)
        # Eski yedeklerde artifact.manifest boş olabilir; arşivdeki fingerprint esastır.
        try:
            m = read_zip_json(zip_path, 'manifest.json')
            self._assert_encryption_key(m.get('key_fingerprint'))
        except enc.EncryptionError:
            raise
        except Exception:  # noqa: BLE001
            pass
        return zip_path

    def _read_manifest(self, zip_path: Path) -> dict:
        try:
            manifest = read_zip_json(zip_path, 'manifest.json')
        except FileNotFoundError as exc:
            raise RuntimeError('manifest.json bulunamadı — bozuk veya uyumsuz yedek (v2 gerekli)') from exc
        if str(manifest.get('version')) != MANIFEST_VERSION:
            raise RuntimeError(f'Desteklenmeyen format: {manifest.get("version")} (beklenen {MANIFEST_VERSION})')
        return manifest

    def _extract_artifact(self, artifact: BackupArtifact, work: Path, *, verify: bool = False) -> Path:
        zip_path = self._artifact_zip(artifact, work)
        if verify:
            # Büyük/küçük harf duyarsız dosya sistemlerinde (macOS APFS, Docker bind-mount)
            # Linux kaynaklı büyük/küçük harf çakışmalı dosyalar diske açılırken birbirinin
            # üzerine yazılır; bütünlüğü açmadan önce doğrudan ZIP üzerinde doğrula.
            ok, errors = verify_zip_checksums(zip_path)
            if not ok:
                raise RuntimeError('Bozuk yedek: ' + '; '.join(errors[:5]))
        extract_dir = work / 'extracted'
        extract_zip(zip_path, extract_dir)
        if zip_path.parent == work:
            # Çözülmüş geçici zip artık gereksiz; disk yükünü düşür.
            zip_path.unlink(missing_ok=True)
        return extract_dir

    def verify(self, artifact: BackupArtifact) -> dict:
        work = make_work_dir('backup_verify_')
        job = BackupJob.objects.create(
            artifact=artifact,
            action=BackupOperationAction.VERIFY,
            status=BackupStatus.RUNNING,
            phase=JobPhase.ANALYZING,
            progress=10,
            created_by=self.user,
        )
        try:
            # Outer file checksum
            src = fetch_file(artifact.storage_key)
            actual = sha256_file(src)
            outer_ok = (not artifact.checksum) or actual == artifact.checksum
            zip_path = self._artifact_zip(artifact, work)
            manifest = self._read_manifest(zip_path)
            ok, errors = verify_zip_checksums(zip_path)
            result = {
                'valid': outer_ok and ok,
                'outer_checksum_ok': outer_ok,
                'payload_checksum_ok': ok,
                'errors': errors if not ok else [],
                'manifest': manifest,
            }
            self._update_job(job, phase=JobPhase.DONE, progress=100, status=BackupStatus.COMPLETED, result=result, message='Doğrulama tamam')
            self._log(action=BackupOperationAction.VERIFY, artifact=artifact, job=job, step='Doğrulama', metadata=result, success=result['valid'])
            return result
        except Exception as exc:  # noqa: BLE001
            self._update_job(job, phase=JobPhase.ERROR, progress=100, status=BackupStatus.FAILED, error=str(exc))
            self._log(action=BackupOperationAction.VERIFY, artifact=artifact, job=job, step='Hata', success=False, error_message=str(exc))
            raise
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def preview(self, artifact: BackupArtifact) -> dict:
        if artifact.status != BackupStatus.COMPLETED:
            raise RuntimeError('Yalnızca tamamlanmış yedeğin ön izlemesi alınabilir.')
        if artifact.manifest and artifact.manifest.get('resources') is not None:
            # Manifest kayıtta varsa arşive hiç dokunulmaz.
            fetch_file(artifact.storage_key)
            manifest = artifact.manifest
            self._log(action=BackupOperationAction.PREVIEW, artifact=artifact, step='Önizleme', metadata={'resources': len(manifest.get('resources') or [])})
            return {
                'artifact_id': artifact.id,
                'filename': artifact.filename,
                'kind': artifact.kind,
                'size_bytes': artifact.size_bytes,
                'checksum': artifact.checksum,
                'encrypted': artifact.encrypted,
                'manifest': manifest,
            }
        work = make_work_dir('backup_preview_')
        try:
            manifest = self._read_manifest(self._artifact_zip(artifact, work))
            self._log(action=BackupOperationAction.PREVIEW, artifact=artifact, step='Önizleme', metadata={'resources': len(manifest.get('resources') or [])})
            return {
                'artifact_id': artifact.id,
                'filename': artifact.filename,
                'kind': artifact.kind,
                'size_bytes': artifact.size_bytes,
                'checksum': artifact.checksum,
                'encrypted': artifact.encrypted,
                'manifest': manifest,
            }
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def analyze(self, artifact: BackupArtifact) -> dict:
        from apps.yedekleme.domain.models import BackupResource

        work = make_work_dir('backup_analyze_')
        job = BackupJob.objects.create(
            artifact=artifact,
            action=BackupOperationAction.ANALYZE,
            status=BackupStatus.RUNNING,
            phase=JobPhase.ANALYZING,
            created_by=self.user,
        )
        try:
            extract_dir = self._extract_artifact(artifact, work)
            manifest = json.loads((extract_dir / 'manifest.json').read_text(encoding='utf-8'))
            analyses: list[dict] = []
            total_eta = 0.0
            missing_all = []
            incompat_all = []
            conflicts_all = []
            payload = extract_dir / 'payload'
            for entry in manifest.get('resources') or []:
                code = entry['code']
                try:
                    resource = BackupResource.objects.get(code=code)
                except BackupResource.DoesNotExist:
                    analyses.append({'resource_code': code, 'present': False, 'missing_files': ['registry'], 'incompatibilities': ['Kaynak registryde yok']})
                    missing_all.append(code)
                    continue
                handler = get_handler(resource.handler_key)
                rdir = payload / code.replace('/', '_')
                analysis: RestoreAnalysis = handler.analyze_restore(resource, rdir)
                analyses.append(analysis.__dict__)
                total_eta += analysis.estimated_seconds
                missing_all.extend(analysis.missing_files)
                incompat_all.extend(analysis.incompatibilities)
                conflicts_all.extend(analysis.conflicts)

            schema_compat = {
                'status': 'unknown',
                'backup_django_version': manifest.get('django_version'),
                'current_django_version': django.get_version(),
                'backup_migrations': manifest.get('migrations'),
                'current_migrations': _migration_signature(),
                'warnings': [],
            }
            if schema_compat['backup_django_version'] and schema_compat['backup_django_version'] != schema_compat['current_django_version']:
                msg = (
                    f"Django sürüm farkı: yedek {schema_compat['backup_django_version']}, "
                    f"mevcut {schema_compat['current_django_version']}."
                )
                schema_compat['warnings'].append(msg)
                incompat_all.append(msg)
            bk_mig = schema_compat['backup_migrations']
            cur_mig = schema_compat['current_migrations']
            if isinstance(bk_mig, dict) and isinstance(cur_mig, dict):
                if bk_mig.get('hash') == cur_mig.get('hash'):
                    schema_compat['status'] = 'match'
                else:
                    schema_compat['status'] = 'mismatch'
                    msg = (
                        f"Veritabanı şema/migration farkı: yedekte {bk_mig.get('count')} migration, "
                        f"mevcut sistemde {cur_mig.get('count')} migration var. "
                        'Geri yükleme sonrası migrate çalıştırmanız gerekebilir.'
                    )
                    schema_compat['warnings'].append(msg)
                    incompat_all.append(msg)

            result = {
                'artifact_id': artifact.id,
                'resources': analyses,
                'estimated_seconds': round(total_eta, 1),
                'size_bytes': artifact.size_bytes,
                'missing_files': missing_all,
                'incompatibilities': incompat_all,
                'conflicts': conflicts_all,
                'schema_compatibility': schema_compat,
                'manifest': manifest,
            }
            self._update_job(job, phase=JobPhase.DONE, progress=100, status=BackupStatus.COMPLETED, result=result)
            self._log(action=BackupOperationAction.ANALYZE, artifact=artifact, job=job, step='Analiz', metadata={'eta': total_eta})
            return result
        except Exception as exc:  # noqa: BLE001
            self._update_job(job, phase=JobPhase.ERROR, status=BackupStatus.FAILED, error=str(exc), progress=100)
            raise
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def dry_run(self, artifact: BackupArtifact) -> dict:
        from apps.yedekleme.domain.models import BackupResource

        work = make_work_dir('backup_dry_')
        job = BackupJob.objects.create(
            artifact=artifact,
            action=BackupOperationAction.DRY_RUN,
            status=BackupStatus.RUNNING,
            phase=JobPhase.DRY_RUN,
            created_by=self.user,
        )
        try:
            extract_dir = self._extract_artifact(artifact, work)
            manifest = json.loads((extract_dir / 'manifest.json').read_text(encoding='utf-8'))
            payload = extract_dir / 'payload'
            full_db = manifest_has_full_database(manifest)
            reports = []
            agg = {
                'tables_changed': [],
                'rows_to_delete': 0,
                'rows_to_insert': 0,
                'rows_to_update': 0,
                'files_to_add': 0,
                'files_to_replace': 0,
                'files_to_delete': 0,
            }
            for entry in manifest.get('resources') or []:
                code = entry['code']
                resource = BackupResource.objects.filter(code=code).first()
                if not resource or not resource.is_restorable:
                    continue
                # Tam dump varken tablo dry-run yanıltıcı (gerçek restore atlar)
                if full_db and entry.get('handler') == 'database_table':
                    reports.append({
                        'resource_code': code,
                        'notes': ['Tam dump varken tablo restore atlanır'],
                        'skipped': True,
                    })
                    continue
                handler = get_handler(resource.handler_key)
                report: DryRunReport = handler.dry_run(resource, payload / code.replace('/', '_'))
                reports.append(report.__dict__)
                agg['tables_changed'].extend(report.tables_changed)
                agg['rows_to_delete'] += report.rows_to_delete
                agg['rows_to_insert'] += report.rows_to_insert
                agg['rows_to_update'] += report.rows_to_update
                agg['files_to_add'] += report.files_to_add
                agg['files_to_replace'] += report.files_to_replace
                agg['files_to_delete'] += report.files_to_delete

            result = {
                'summary': agg,
                'resources': reports,
                'side_effects': False,
                'full_database_present': full_db,
            }
            self._update_job(job, phase=JobPhase.DONE, progress=100, status=BackupStatus.COMPLETED, result=result, message='Dry-run tamam')
            self._log(action=BackupOperationAction.DRY_RUN, artifact=artifact, job=job, step='Dry-run', metadata=agg)
            return result
        except Exception as exc:  # noqa: BLE001
            self._update_job(job, phase=JobPhase.ERROR, status=BackupStatus.FAILED, error=str(exc), progress=100)
            raise
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def restore(self, artifact: BackupArtifact, *, confirm: str, job: BackupJob | None = None) -> dict:
        if confirm != 'RESTORE':
            raise ValueError('confirm alanı "RESTORE" olmalıdır')

        from apps.yedekleme.domain.models import BackupResource

        work = make_work_dir('backup_restore_')
        if job is None:
            job = self.create_restore_job(artifact)
        else:
            self._update_job(job, message='Geri yükleme başlatılıyor', progress=5)
        started = _now()
        full_db_restored = False
        try:
            self._update_job(job, message='Checksum doğrulanıyor', progress=10)
            extract_dir = self._extract_artifact(artifact, work, verify=True)
            self._update_job(job, message='Yedek arşivi açıldı', progress=14)
            manifest = json.loads((extract_dir / 'manifest.json').read_text(encoding='utf-8'))
            payload = extract_dir / 'payload'

            def _fallback_priority(entry: dict) -> int:
                resource = BackupResource.objects.filter(code=entry.get('code')).first()
                return resource.priority if resource else 100

            sorted_entries = sorted(
                manifest.get('resources') or [],
                key=lambda e: entry_priority(e, _fallback_priority),
            )
            entries, skipped_tables = filter_restore_entries(sorted_entries)
            entries = order_restore_entries(entries)
            full_db_restored = manifest_has_full_database(manifest)

            # C4: Tam DB restore yıkıcıdır (pg_restore --clean). Restore'a başlamadan
            # önce mevcut veritabanının otomatik güvenlik yedeğini al → rollback imkânı.
            safety_backup = None
            safety_art = None
            safety_job = None
            if full_db_restored:
                self._update_job(job, message='Güvenlik yedeği alınıyor (restore öncesi)', progress=8)
                try:
                    safety_engine = BackupEngine(user=self.user, ip_address=self.ip_address)
                    safety_art, safety_job = safety_engine.create_backup(
                        kind=BackupKind.DATABASE,
                        trigger=BackupTrigger.PRE_RESTORE,
                        encrypt=False,
                        compress=True,
                    )
                    safety_backup = {
                        'artifact_id': safety_art.id,
                        'filename': safety_art.filename,
                        'size_bytes': safety_art.size_bytes,
                    }
                    self._log(
                        action=BackupOperationAction.RESTORE,
                        artifact=artifact,
                        job=job,
                        step='Restore öncesi güvenlik yedeği alındı',
                        metadata=safety_backup,
                    )
                    self._update_job(job, message='Güvenlik yedeği alındı, geri yükleme başlıyor', progress=22)
                except Exception as exc:  # noqa: BLE001
                    # Güvenlik yedeği alınamıyorsa yıkıcı restore'a BAŞLAMA.
                    msg = f'Restore öncesi güvenlik yedeği alınamadı, işlem iptal edildi: {exc}'
                    self._update_job(job, phase=JobPhase.ERROR, status=BackupStatus.FAILED, error=msg, progress=100)
                    self._log(
                        action=BackupOperationAction.RESTORE,
                        artifact=artifact,
                        job=job,
                        step='Hata (güvenlik yedeği)',
                        success=False,
                        error_message=msg,
                    )
                    raise RuntimeError(msg) from exc

            # Yedekleme tabloları da yedek anına dönecek; güncel hallerini bellekte tut.
            backup_state = self._snapshot_backup_state(artifact) if full_db_restored else None

            results = []
            tables_restored = False
            session_table_excluded = False
            for skipped in skipped_tables:
                results.append({
                    'code': skipped.get('code'),
                    'ok': True,
                    'message': 'atlandı (tam dump varken tablo restore gereksiz/yıkıcı)',
                    'skipped': True,
                })

            for entry in entries:
                code = entry['code']
                handler_key = entry.get('handler')
                resource = BackupResource.objects.filter(code=code).first()
                if resource:
                    handler_key = resource.handler_key or handler_key
                    is_restorable = resource.is_restorable
                    target = resource
                else:
                    if not handler_key:
                        results.append({'code': code, 'ok': False, 'message': 'registryde yok'})
                        continue
                    is_restorable = bool(entry.get('restorable', True))

                    class _ManifestResource:
                        pass

                    target = _ManifestResource()
                    target.code = code
                    target.handler_key = handler_key
                    target.is_restorable = is_restorable
                    target.config = dict(entry.get('config') or {})

                if not is_restorable:
                    results.append({'code': code, 'ok': True, 'message': 'atlandı (restorable=false)'})
                    continue
                if not full_db_restored:
                    self._update_job(
                        job,
                        message=f'Geri yükleniyor: {code}',
                        progress=min(95, 10 + len(results) * 5),
                    )
                if handler_key == 'database_full':
                    self._update_job(job, message='Tam veritabanı geri yükleniyor (pg_restore)', progress=55)
                    session_table_excluded = bool((entry.get('meta') or {}).get('excludes_session_table'))
                handler = get_handler(handler_key)
                res = handler.restore(target, payload / code.replace('/', '_'), dry_run=False)
                results.append({'code': code, 'ok': res.ok, 'message': res.message, 'meta': res.meta})
                if not res.ok:
                    raise RuntimeError(f'{code}: {res.message}')
                if handler_key == 'database_table':
                    tables_restored = True
                if handler_key == 'database_full':
                    full_db_restored = True
                    # pg_restore (handler) bağlantıları kapatmış olabilir; yenile.
                    from django.db import connection as dj_conn
                    dj_conn.ensure_connection()
                    # yedekleme_artifact/yedekleme_job da 'public' şemasında olduğu için
                    # --clean bunları da DROP edip yedek anındaki haline döndürür. Bu
                    # restore'dan ÖNCE oluşmuş kayıtlar (restore edilen artifact, bu
                    # job'un kendisi, restore öncesi alınan güvenlik yedeği) dump anında
                    # henüz yoktu → restore sonrası kayıp olurlar. Var olan Python
                    # nesnelerini aynı PK ile geri yazarak iz kaybını önlüyoruz.
                    self._restore_backup_state(backup_state)
                    self._reinstate_after_full_restore(artifact, job, safety_art, safety_job)

                    def _real_pk(obj):
                        pk = getattr(obj, 'pk', None) if obj is not None else None
                        return pk if isinstance(pk, int) else None

                    keep_jobs = {p for p in (_real_pk(job), _real_pk(safety_job)) if p is not None}
                    keep_artifacts = {p for p in (_real_pk(artifact), _real_pk(safety_art)) if p is not None}
                    self._clear_stale_running_snapshot(keep_job_ids=keep_jobs, keep_artifact_ids=keep_artifacts)
                    # Reinstate adımı force_insert ile PK'yi elle yazdığı için sequence
                    # bundan habersiz kalır (nextval hâlâ eski/düşük değerde) — restore
                    # akışının SON adımı olarak sequence'leri bir kez daha senkronize et.
                    from apps.yedekleme.engine.handlers.database_full import reset_all_sequences
                    reset_all_sequences()

            if tables_restored and not full_db_restored:
                # Tablo restore id'leri elle yazar; sequence geride kalırsa sonraki
                # kayıt "duplicate key" verir.
                from apps.yedekleme.engine.handlers.database_full import reset_all_sequences
                seq_error = reset_all_sequences()
                if seq_error:
                    results.append({'code': 'sequences', 'ok': False, 'message': seq_error})

            duration = int((_now() - started).total_seconds() * 1000)
            result = {
                'restored': True,
                'job_id': job.id,
                'results': results,
                'duration_ms': duration,
                'full_database_restored': full_db_restored,
                'skipped_table_resources': [s.get('code') for s in skipped_tables],
                # Eski (v2 öncesi düzeltme) yedekler django_session'ı da içerir; bunlarda
                # --clean tüm aktif oturumları siler ve relogin gerekir. Yeni yedekler
                # django_session'ı dump dışı bıraktığı için (bkz. database_full.export)
                # aktif oturumlar restore'dan etkilenmez, relogin gerekmez.
                'relogin_required': full_db_restored and not session_table_excluded,
                'safety_backup': safety_backup,
            }
            try:
                self._update_job(
                    job,
                    phase=JobPhase.DONE,
                    progress=100,
                    status=BackupStatus.COMPLETED,
                    result=result,
                    message='Geri yükleme tamam',
                )
            except Exception:
                pass
            self._log(
                action=BackupOperationAction.RESTORE,
                artifact=artifact,
                job=job,
                step='Başarılı',
                duration_ms=duration,
                metadata=result,
            )
            self._notify(
                event='restore',
                success=True,
                subject=f'[3K Yedekleme] Geri yükleme tamamlandı: {artifact.filename}',
                body=(
                    f'Geri yükleme tamamlandı.\nYedek: {artifact.filename}\n'
                    f'Tam veritabanı: {"evet" if full_db_restored else "hayır"}\nSüre: {duration} ms'
                ),
            )
            return result
        except Exception as exc:  # noqa: BLE001
            if not full_db_restored:
                try:
                    self._update_job(
                        job,
                        phase=JobPhase.ERROR,
                        status=BackupStatus.FAILED,
                        error=str(exc),
                        progress=100,
                    )
                    self._log(
                        action=BackupOperationAction.RESTORE,
                        artifact=artifact,
                        job=job,
                        step='Hata',
                        success=False,
                        error_message=str(exc),
                    )
                except Exception:
                    pass
            self._notify(
                event='restore',
                success=False,
                subject=f'[3K Yedekleme] Geri yükleme BAŞARISIZ: {artifact.filename}',
                body=f'Geri yükleme başarısız.\nYedek: {artifact.filename}\nHata: {exc}',
            )
            raise
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def delete_artifact(self, artifact: BackupArtifact) -> None:
        delete_file(artifact.storage_key)
        aid = artifact.id
        artifact.delete()
        self._log(action=BackupOperationAction.DELETE, step='Silindi', metadata={'artifact_id': aid})

    def import_backup_file(self, src_path: Path, *, original_filename: str) -> tuple[BackupArtifact, dict]:
        """İndirilmiş .zip / .zip.enc dosyasını sisteme kaydeder (manifest v2 doğrular)."""
        from apps.yedekleme.engine.storage import safe_backup_filename
        name = safe_backup_filename(original_filename or src_path.name)
        encrypted = name.endswith('.enc') or False
        ts = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
        uid = uuid.uuid4().hex[:8]
        storage_key = f'import_{ts}_{uid}/{name}'

        work = make_work_dir('backup_import_')
        try:
            # Önce doğrula, sonra depoya taşı: bozuk dosya depoya hiç girmez.
            checksum = sha256_file(src_path)
            size = src_path.stat().st_size
            if encrypted:
                if not enc.encryption_key_available():
                    raise enc.EncryptionError('Şifreli yedek için BACKUP_ENCRYPTION_KEY gerekli')
                zip_path = work / 'backup.zip'
                enc.decrypt_file(src_path, zip_path)
            else:
                zip_path = src_path
            try:
                manifest = read_zip_json(zip_path, 'manifest.json')
            except FileNotFoundError as exc:
                raise RuntimeError('manifest.json yok — yalnızca yedekleme v2 (.zip) desteklenir') from exc
            except zipfile.BadZipFile as exc:
                raise RuntimeError('Dosya geçerli bir zip yedeği değil') from exc
            if str(manifest.get('version')) != MANIFEST_VERSION:
                raise RuntimeError(
                    f'Desteklenmeyen format: {manifest.get("version")} (beklenen {MANIFEST_VERSION})'
                )
            # Manifest encrypted bayrağı veya fingerprint varsa doğrula
            manifest_encrypted = bool(manifest.get('encrypted')) or encrypted
            if manifest_encrypted:
                self._assert_encryption_key(manifest.get('key_fingerprint'))
            ok, errors = verify_zip_checksums(zip_path)
            if not ok:
                raise RuntimeError('Bozuk yedek: ' + '; '.join(errors[:5]))
            store_file(src_path, storage_key, move=True)

            artifact = BackupArtifact.objects.create(
                filename=name,
                storage_key=storage_key,
                size_bytes=size,
                checksum=checksum,
                status=BackupStatus.COMPLETED,
                kind=manifest.get('kind') or BackupKind.FULL,
                trigger=BackupTrigger.MANUAL,
                resource_codes=[r.get('code') for r in (manifest.get('resources') or []) if r.get('code')],
                manifest=manifest,
                encrypted=manifest_encrypted,
                format_version=MANIFEST_VERSION,
                created_by=self.user,
                finished_at=_now(),
                duration_ms=0,
            )
            info = {
                'valid': True,
                'resources': len(manifest.get('resources') or []),
                'kind': artifact.kind,
            }
            self._log(
                action=BackupOperationAction.IMPORT,
                artifact=artifact,
                step='İçe aktarıldı',
                metadata=info,
            )
            return artifact, info
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def run_scheduled_now(self, *, on_job_created=None) -> tuple[BackupArtifact, BackupJob]:
        """UI / API'den zamanlanmış yedeği hemen çalıştırır."""
        from apps.yedekleme.domain.models import BackupSchedule

        schedule = BackupSchedule.get_singleton()
        try:
            artifact, job = self.create_backup(
                kind=schedule.kind or BackupKind.FULL,
                resource_codes=schedule.resource_codes or None,
                trigger=schedule.effective_trigger(),
                encrypt=bool(schedule.encrypt),
                on_job_created=on_job_created,
            )
        except Exception as exc:  # noqa: BLE001
            schedule.record_run(status=BackupStatus.FAILED, message=str(exc)[:512])
            raise
        schedule.record_run(
            artifact=artifact,
            status=job.status,
            message=job.error_message or job.message or artifact.filename,
        )
        try:
            from apps.yedekleme.engine.housekeeping import run_housekeeping
            run_housekeeping()
        except Exception:  # noqa: BLE001
            pass
        return artifact, job

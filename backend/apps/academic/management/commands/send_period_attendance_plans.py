import logging

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from apps.academic.application.attendance_automation import run_automation
from apps.academic.application.period_notification_plan import run_due_plan
from apps.academic.domain.class_period_attendance import AttendanceAutomationSetting, PeriodAttendanceNotificationPlan


logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = 'Saati gelen sınıf periyodu veli devamsızlık bildirimlerini kuyruğa alır.'

    def handle(self, *args, **options):
        from django.db import connection

        locked = False
        if connection.vendor == 'postgresql':
            with connection.cursor() as cur:
                cur.execute("SELECT pg_try_advisory_lock(hashtext('send_period_attendance_plans'))")
                locked = bool(cur.fetchone()[0])
            if not locked:
                self.stdout.write('Başka bir yoklama planı çalıştırıcısı aktif; atlandı.')
                return
        try:
            now = timezone.now()
            sessions = list(PeriodAttendanceNotificationPlan.objects.filter(
                finished_at__isnull=True, scheduled_for__lte=now,
            ).order_by('scheduled_for').values_list('session_id', flat=True))
            failed = 0
            for session_id in sessions:
                try:
                    run_due_plan(session_id, now=now)
                except Exception:
                    failed += 1
                    logger.exception('Yoklama planı işlenemedi. Oturum %s', session_id)
            for setting_id in list(AttendanceAutomationSetting.objects.filter(
                sube__aktif_mi=True,
            ).values_list('pk', flat=True)):
                try:
                    run_automation(setting_id, now=now)
                except Exception:
                    failed += 1
                    logger.exception('Yoklama otomasyonu işlenemedi. Ayar %s', setting_id)
            if failed:
                raise CommandError(f'{failed} yoklama planı sonraki çalışmada tekrar denenecek.')
        finally:
            if locked:
                with connection.cursor() as cur:
                    cur.execute("SELECT pg_advisory_unlock(hashtext('send_period_attendance_plans'))")

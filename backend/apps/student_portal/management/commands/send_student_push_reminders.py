"""
Akşam Seri Koruma Web Push hatırlatma komutu (önerilen cron: her gün 20:15).

Kullanım:
  python manage.py send_student_push_reminders --dry-run
  python manage.py send_student_push_reminders
"""
from __future__ import annotations

from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.coaching.study_program.models import ProgramDay
from apps.ogrenci.domain.models import OgrenciKayit
from apps.student_portal.auth import ISTANBUL
from apps.student_portal.models import StudentPushSubscription
from apps.student_portal.services.push_service import (
    _resolve_push_categories,
    dispatch_push_to_student,
)
from apps.student_portal.services.study_service import _compute_global_streak


class Command(BaseCommand):
    help = 'Çalışma serisi kırılma riskinde olan ve Web Push aboneliği aktif öğrencilere hatırlatma gönderir.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Bildirim göndermeden etkilenecek öğrencileri listeler.',
        )

    def handle(self, *args, **options):
        dry_run = bool(options.get('dry_run'))
        today = timezone.localtime(timezone.now(), ISTANBUL).date()
        weekday = today.weekday()

        active_sub_accounts = (
            StudentPushSubscription.objects.filter(is_active=True, account__is_enabled=True)
            .select_related('account', 'student')
            .order_by('account_id')
            .distinct('account_id')
        )

        sent = 0
        skipped_rest = 0
        skipped_done = 0

        for sub in active_sub_accounts:
            account = sub.account
            student = sub.student
            cats = _resolve_push_categories(account)
            if not cats.get('streak_reminder', True):
                continue

            kayit = (
                OgrenciKayit.objects.select_related('sube')
                .filter(ogrenci_id=student.id, aktif_mi=True)
                .order_by('-egitim_yili__baslangic_yil', '-id')
                .first()
            )
            rest_weekday = getattr(getattr(kayit, 'sube', None), 'haftalik_tatil_gunu', 0)
            if not isinstance(rest_weekday, int) or not (0 <= rest_weekday <= 6):
                rest_weekday = 0
            if weekday == rest_weekday:
                skipped_rest += 1
                continue

            today_day = (
                ProgramDay.objects.filter(
                    program__student_id=student.id,
                    program__is_template=False,
                    day_date=today,
                    total_block_count__gt=0,
                )
                .first()
            )
            if today_day is None or today_day.completion_percent >= 100:
                skipped_done += 1
                continue

            streak = _compute_global_streak(student.id, today, rest_weekday=rest_weekday)
            remaining = max(1, today_day.total_block_count - today_day.blocks.filter(is_completed=True).count())
            title = (
                f'🔥 {streak} Günlük Serini Koru!'
                if streak >= 2
                else '⏱ Bugünkü Planını Tamamlamaya Yakınsın'
            )
            body = f'Bugün kalan {remaining} çalışma bloğunu bitirerek gününü %100 kapatabilirsin.'

            if dry_run:
                self.stdout.write(f'[DRY-RUN] student={student.id} ({student.ad}) streak={streak} remaining={remaining}')
                sent += 1
                continue

            results = dispatch_push_to_student(
                student.id,
                category='streak_reminder',
                title=title,
                body=body,
                url='/ogrenci/calisma',
                tag=f'3k-streak-{today.isoformat()}',
                async_dispatch=False,
            )
            if any(r.get('ok') for r in results):
                sent += 1

        self.stdout.write(
            self.style.SUCCESS(
                f'Web Push seri hatırlatması tamamlandı: gönderilen={sent}, tatil_atlanan={skipped_rest}, tamamlanan_atlanan={skipped_done}'
            )
        )

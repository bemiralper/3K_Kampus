"""
Zamanı gelmiş ve kuyruğu henüz üretilmemiş kampanyaları işler.

Cron önerisi: her 1 dakika
  python manage.py process_scheduled_campaigns
"""
from django.core.management.base import BaseCommand
from django.db.models import Q
from django.utils import timezone

from apps.communication.application.campaign_service import CampaignService
from apps.communication.domain.enums import CampaignStatus
from apps.communication.domain.models import OutboundCampaign


class Command(BaseCommand):
    help = (
        'Zamanı gelmiş taslak/onaylı kampanyaları ve kuyruğu henüz '
        'üretilmemiş anlık CONFIRMED kampanyaları işler'
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Kampanyaları listele, onaylama',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        now = timezone.now()

        from datetime import timedelta

        due_scheduled = Q(scheduled_at__isnull=False, scheduled_at__lte=now)
        # Anlık kampanya CONFIRMED'de takılmış: 2 dk'dan eskiyse devral (yeni olanı
        # arka plan thread'i üretiyor olabilir; advisory lock ikinci savunma)
        stuck_immediate = Q(
            scheduled_at__isnull=True,
            status=CampaignStatus.CONFIRMED,
            updated_at__lt=now - timedelta(minutes=2),
        )
        qs = OutboundCampaign.objects.filter(
            status__in=[CampaignStatus.DRAFT, CampaignStatus.CONFIRMED],
        ).filter(due_scheduled | stuck_immediate).filter(
            Q(send_options_json__isnull=True)
            | ~Q(send_options_json__contains={'draft_only': True})
        ).order_by('scheduled_at', 'created_at')

        campaigns = [
            c for c in qs
            if not (isinstance(c.send_options_json, dict) and c.send_options_json.get('draft_only'))
        ]
        count = len(campaigns)
        if count == 0:
            self.stdout.write('Zamanlanmış kampanya yok.')
            return

        self.stdout.write(f'{count} zamanlanmış kampanya bulundu.')

        service = CampaignService()
        processed = 0

        for campaign in campaigns:
            if dry_run:
                self.stdout.write(f'  [dry-run] {campaign.id} — {campaign.title}')
                continue

            try:
                if campaign.status in (CampaignStatus.DRAFT, CampaignStatus.CONFIRMED):
                    service.confirm(campaign, sender_user_id=campaign.created_by_id)
                processed += 1
                self.stdout.write(self.style.SUCCESS(f'  Onaylandı: {campaign.id}'))
            except Exception as exc:
                self.stdout.write(self.style.ERROR(f'  Hata ({campaign.id}): {exc}'))

        if not dry_run:
            # Uzun süredir SENDING kalan aktif kampanya mesajlarını arka planda kurtar
            from apps.communication.infrastructure.repository import OutboundQueueRepository
            active_ids = list(
                OutboundCampaign.objects.filter(
                    status__in=[CampaignStatus.QUEUED, CampaignStatus.PROCESSING],
                ).values_list('id', flat=True)[:200]
            )
            released = 0
            for cid in active_ids:
                released += OutboundQueueRepository.release_stale_sending_for_campaign(cid)
            if released:
                self.stdout.write(f'{released} askıda kalmış gönderim kaydı kurtarıldı.')
            self.stdout.write(self.style.SUCCESS(f'{processed} kampanya işlendi.'))

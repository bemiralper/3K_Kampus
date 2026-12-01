from datetime import date

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.personel.domain.sozlesme_models import PersonelSozlesme, SozlesmeDurumu
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository


class Command(BaseCommand):
    help = 'Bitiş tarihi geçen aktif personel sözleşmelerini idempotent biçimde süresi doldu yapar.'

    def add_arguments(self, parser):
        parser.add_argument('--date', dest='target_date')
        parser.add_argument('--kurum-id', type=int)
        parser.add_argument('--sube-id', type=int)
        parser.add_argument('--apply', action='store_true')

    @transaction.atomic
    def handle(self, *args, **options):
        target = date.fromisoformat(options['target_date']) if options['target_date'] else date.today()
        qs = PersonelSozlesme.objects.filter(
            durum=SozlesmeDurumu.AKTIF,
            bitis_tarihi__lt=target,
        ).select_related('personel').order_by('pk')
        if options['kurum_id']:
            qs = qs.filter(kurum_id=options['kurum_id'])
        if options['sube_id']:
            qs = qs.filter(sube_id=options['sube_id'])

        rows = list(qs)
        for contract in rows:
            self.stdout.write(
                f'#{contract.pk} {contract.sozlesme_no} {contract.personel.tam_ad} '
                f'bitis={contract.bitis_tarihi}'
            )

        if not options['apply']:
            self.stdout.write(self.style.WARNING(f'Dry-run: {len(rows)} sözleşme, veri değiştirilmedi.'))
            return

        repo = HakedisRepository()
        for contract in rows:
            locked = PersonelSozlesme.objects.select_for_update().get(pk=contract.pk)
            if locked.durum != SozlesmeDurumu.AKTIF or locked.bitis_tarihi >= target:
                continue
            locked.durum = SozlesmeDurumu.SURESI_DOLMU
            locked.auto_save_rev += 1
            locked.save(update_fields=['durum', 'auto_save_rev', 'updated_at'])
            repo.reconcile_open_payrolls(locked)
        self.stdout.write(self.style.SUCCESS(f'{len(rows)} sözleşme süresi doldu olarak kapatıldı.'))

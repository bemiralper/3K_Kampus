"""Finans bağlantısı olmayan eski bordro ve avansları seçilen kasa/bankaya bağlar."""
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.personel.application.payroll_finance_service import (
    apply_historical_payroll_reconciliation,
    preview_historical_payroll_reconciliation,
)


class Command(BaseCommand):
    help = 'Eski ödenmiş bordroları ve avansları seçilen kasa/bankadan düşer. Varsayılan önizlemedir.'

    def add_arguments(self, parser):
        parser.add_argument('--kurum-id', type=int, required=True)
        parser.add_argument('--sube-id', type=int, required=True)
        parser.add_argument('--mali-hesap-id', type=int)
        parser.add_argument('--yil', type=int)
        parser.add_argument('--ay', type=int)
        parser.add_argument(
            '--bordro-only',
            action='store_true',
            help='Yalnız bordroları bağlar; avans kayıtlarına dokunmaz.',
        )
        parser.add_argument(
            '--apply',
            action='store_true',
            help='Önizlemeyi seçilen kasa/banka hesabına kaydeder. Verilmezse veri değişmez.',
        )

    def handle(self, *args, **options):
        try:
            scope = dict(
                yil=options.get('yil'),
                ay=options.get('ay'),
                include_advances=not options['bordro_only'],
            )
            preview = preview_historical_payroll_reconciliation(
                options['kurum_id'],
                options['sube_id'],
                options.get('mali_hesap_id'),
                **scope,
            )
        except ValueError as exc:
            raise CommandError(str(exc)) from exc

        self.stdout.write(
            f"Hesap: {preview['mali_hesap_ad']} (#{preview['mali_hesap_id']}) "
            f"/ {preview['odeme_yontemi_ad']}"
        )
        self.stdout.write(
            f"Bordro: {preview['bordro_adet']} kayıt, {self._money(preview['bordro_toplam'])}"
        )
        self.stdout.write(
            f"Avans: {preview['avans_adet']} kayıt, {self._money(preview['avans_toplam'])}"
        )
        self.stdout.write(f"Toplam düşülecek: {self._money(preview['toplam'])}")
        self.stdout.write(
            f"Bakiye: {self._money(preview['bakiye'])} → {self._money(preview['sonraki_bakiye'])}"
        )
        for row in preview['bordrolar']:
            self.stdout.write(
                f"  Bordro #{row['id']} {row['personel']} {row['donem']} "
                f"{row['tarih']} {self._money(row['tutar'])}"
            )
        for row in preview['avanslar']:
            self.stdout.write(
                f"  Avans #{row['id']} {row['personel']} {row['tarih']} {self._money(row['tutar'])}"
            )

        if not options['apply']:
            self.stdout.write(self.style.WARNING('Önizleme tamam. Kayıt için --apply ekleyin.'))
            return

        if preview['toplam'] <= 0:
            self.stdout.write(self.style.SUCCESS('Bağlanacak kayıt yok.'))
            return

        try:
            with transaction.atomic():
                result = apply_historical_payroll_reconciliation(
                    options['kurum_id'],
                    options['sube_id'],
                    options.get('mali_hesap_id'),
                    **scope,
                )
        except ValueError as exc:
            raise CommandError(str(exc)) from exc

        self.stdout.write(self.style.SUCCESS(
            f"Mutabakat yazıldı. Bordro {result['bordro_adet']}, avans {result['avans_adet']}. "
            f"Hesap bakiyesi: {self._money(result['bakiye'])}"
        ))

    @staticmethod
    def _money(value: Decimal) -> str:
        return f'{Decimal(value):,.2f} TL'

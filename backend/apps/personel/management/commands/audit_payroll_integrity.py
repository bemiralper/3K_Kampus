import calendar
import json
from datetime import date
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.personel.domain.sozlesme_models import AylikHakedis, AvansKaydi, PersonelSozlesme
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository
from apps.finans.domain.gider_odeme import GiderOdeme


class Command(BaseCommand):
    help = 'Sözleşme-bordro-avans bütünlüğünü denetler; güvenli taslakları isteğe bağlı temizler.'

    def add_arguments(self, parser):
        parser.add_argument('--kurum-id', type=int)
        parser.add_argument('--sube-id', type=int)
        parser.add_argument('--apply', action='store_true')
        parser.add_argument('--backup-json')

    @transaction.atomic
    def handle(self, *args, **options):
        qs = AylikHakedis.objects.select_related(
            'sozlesme', 'sozlesme__personel',
        ).order_by('yil', 'ay', 'pk')
        if options['kurum_id']:
            qs = qs.filter(sozlesme__kurum_id=options['kurum_id'])
        if options['sube_id']:
            qs = qs.filter(sozlesme__sube_id=options['sube_id'])

        safe_delete = []
        protected = []
        advance_mismatch = []
        locked_salary_mismatch = []
        future_payment_dates = []
        paid_without_finance = []
        negative_net = []
        invalid_payment_accounts = []
        repo = HakedisRepository()

        for row in qs:
            outside = self._is_outside(row)
            if outside:
                target = safe_delete if repo.is_safe_empty_draft(row) else protected
                target.append(self._row(row))

            avans_total = (
                AvansKaydi.objects.filter(
                    sozlesme_id=row.sozlesme_id,
                    mahsup_yil=row.yil,
                    mahsup_ay=row.ay,
                ).aggregate(total=Sum('tutar'))['total']
                or Decimal('0')
            )
            if row.avans != avans_total:
                advance_mismatch.append({
                    **self._row(row),
                    'bordro_avans': str(row.avans),
                    'kayit_avans': str(avans_total),
                })

            if row.durum in ('ONAYLANDI', 'ODENDI'):
                expected = repo._get_donemsel_maas(row.sozlesme, row.yil, row.ay)
                if row.sabit_maas != expected:
                    locked_salary_mismatch.append({
                        **self._row(row),
                        'bordro_maas': str(row.sabit_maas),
                        'guncel_plan_maas': str(expected),
                    })
            if row.odeme_tarihi and row.odeme_tarihi > timezone.localdate():
                future_payment_dates.append(self._row(row))
            if row.durum == 'ODENDI' and row.net_hakedis > 0 and not row.finans_gider_id:
                paid_without_finance.append(self._row(row))
            if row.net_hakedis < 0:
                negative_net.append(self._row(row))
            if row.finans_gider_id:
                for payment in GiderOdeme.objects.filter(
                    gider_kaydi_id=row.finans_gider_id,
                    durum='tamamlandi',
                ).select_related('mali_hesap', 'odeme_yontemi'):
                    expected_method = {
                        'kasa': 'nakit',
                        'banka': 'havale_eft',
                        'pos': 'pos',
                    }.get(payment.mali_hesap.tip)
                    if not expected_method or payment.odeme_yontemi.tip != expected_method:
                        invalid_payment_accounts.append({
                            **self._row(row),
                            'odeme_id': payment.pk,
                            'hesap': payment.mali_hesap.ad,
                            'hesap_turu': payment.mali_hesap.tip,
                            'yontem': payment.odeme_yontemi.ad,
                            'yontem_turu': payment.odeme_yontemi.tip,
                            'tutar': str(payment.tutar),
                        })

        future_avans_qs = AvansKaydi.objects.select_related('sozlesme__personel').filter(
            tarih__gt=timezone.localdate(),
        )
        if options['kurum_id']:
            future_avans_qs = future_avans_qs.filter(sozlesme__kurum_id=options['kurum_id'])
        if options['sube_id']:
            future_avans_qs = future_avans_qs.filter(sozlesme__sube_id=options['sube_id'])

        report = {
            'guvenli_silinebilir': safe_delete,
            'korunan_donem_disi': protected,
            'avans_farki': advance_mismatch,
            'kilitli_maas_farki': locked_salary_mismatch,
            'gelecek_odeme_tarihi': future_payment_dates,
            'odendi_finanssiz': paid_without_finance,
            'negatif_net': negative_net,
            'gecersiz_odeme_hesabi': invalid_payment_accounts,
            'gelecek_avans_tarihi': [
                {
                    'id': avans.pk,
                    'sozlesme_id': avans.sozlesme_id,
                    'personel': avans.sozlesme.personel.tam_ad,
                    'tarih': avans.tarih.isoformat(),
                    'tutar': str(avans.tutar),
                    'finans_gider_id': avans.finans_gider_id,
                }
                for avans in future_avans_qs
            ],
        }
        self.stdout.write(json.dumps(report, ensure_ascii=False, indent=2))

        if options['backup_json']:
            with open(options['backup_json'], 'w', encoding='utf-8') as handle:
                json.dump(report, handle, ensure_ascii=False, indent=2)
            self.stdout.write(self.style.SUCCESS(f"Yedek yazıldı: {options['backup_json']}"))

        if options['apply']:
            if not options['backup_json']:
                raise CommandError('--apply için --backup-json zorunludur.')
            ids = [row['id'] for row in safe_delete]
            contract_ids = list(
                AylikHakedis.objects.filter(pk__in=ids)
                .order_by('sozlesme_id')
                .values_list('sozlesme_id', flat=True)
                .distinct()
            )
            list(
                PersonelSozlesme.objects.select_for_update()
                .filter(pk__in=contract_ids)
                .order_by('pk')
                .values_list('pk', flat=True)
            )
            locked = list(
                AylikHakedis.objects.select_for_update()
                .filter(pk__in=ids)
                .select_related('sozlesme', 'sozlesme__personel')
                .order_by('pk')
            )
            for row in locked:
                if not self._is_outside(row) or not repo.is_safe_empty_draft(row):
                    raise CommandError(f'#{row.pk} artık güvenli değil; işlem geri alındı.')
            deleted, _ = AylikHakedis.objects.filter(pk__in=[row.pk for row in locked]).delete()
            self.stdout.write(self.style.SUCCESS(f'{deleted} güvenli taslak bordro silindi.'))
        else:
            self.stdout.write(self.style.WARNING('Dry-run: veri değiştirilmedi.'))

    @staticmethod
    def _row(row):
        return {
            'id': row.pk,
            'sozlesme_id': row.sozlesme_id,
            'sozlesme_no': row.sozlesme.sozlesme_no,
            'personel': row.sozlesme.personel.tam_ad,
            'donem': f'{row.ay:02d}/{row.yil}',
            'durum': row.durum,
            'net_hakedis': str(row.net_hakedis),
            'finans_gider_id': row.finans_gider_id,
        }

    @staticmethod
    def _is_outside(row):
        month_start = date(row.yil, row.ay, 1)
        month_end = date(row.yil, row.ay, calendar.monthrange(row.yil, row.ay)[1])
        return (
            row.sozlesme.baslangic_tarihi > month_end
            or row.sozlesme.bitis_tarihi < month_start
            or row.sozlesme.durum != 'AKTIF'
            or not row.sozlesme.personel.aktif_mi
        )

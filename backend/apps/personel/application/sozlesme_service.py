"""
Personel Sözleşmeleri — Application Service
DDD Pattern — Application Layer
"""
from django.db import transaction
from django.utils import timezone
from decimal import Decimal, ROUND_DOWN
from datetime import date
import calendar
import uuid

from apps.personel.application.contract_calc_service import resolve_nominal_monthly_salary
from apps.personel.infrastructure.sozlesme_repository import (
    SozlesmeRepository, HakedisRepository, AvansRepository,
)
from apps.personel.domain.sozlesme_models import (
    SozlesmeDurumu, HakedisDurumu, AylikHakedis, PersonelSozlesme, AvansKaydi,
)


class ContractRevisionConflict(ValueError):
    """İstemci eski sözleşme revizyonunu kaydetmeye çalıştı."""


_KILITLI_ALAN = {
    'baslangic_tarihi': 'başlangıç tarihi',
    'sozlesme_turu': 'sözleşme türü',
    'ders_birim_ucret': 'ders birim ücreti',
    'brut_maas': 'brüt maaş',
    'net_maas': 'net maaş',
}


class SozlesmeService:
    """Sözleşme iş mantığı katmanı"""

    def __init__(self):
        self.repo = SozlesmeRepository()

    def list(self, kurum_id, egitim_yili_id=None, filters=None, *, summary=False):
        return self.repo.get_all(kurum_id, egitim_yili_id, filters, summary=summary)

    def get(self, pk):
        return self.repo.get_by_id(pk)

    @staticmethod
    def _sync_personel_iban(personel, iban_payload):
        if not iban_payload or not personel:
            return
        from apps.personel.application.iban import apply_iban_fields

        merged = {
            'iban': iban_payload.get('iban', personel.iban or ''),
            'iban_ad': iban_payload.get('iban_ad', personel.iban_ad or ''),
            'iban_soyad': iban_payload.get('iban_soyad', personel.iban_soyad or ''),
        }
        apply_iban_fields(merged, ad=personel.ad or '', soyad=personel.soyad or '')
        personel.iban = merged['iban']
        personel.iban_ad = merged['iban_ad']
        personel.iban_soyad = merged['iban_soyad']
        personel.save(update_fields=['iban', 'iban_ad', 'iban_soyad', 'updated_at'])

    @transaction.atomic
    def create(self, data):
        requested_status = data.get('durum', SozlesmeDurumu.TASLAK)
        if requested_status != SozlesmeDurumu.TASLAK:
            raise ValueError('Yeni sözleşme yalnız Taslak olarak oluşturulabilir.')
        data['durum'] = SozlesmeDurumu.TASLAK
        iban_payload = data.pop('personel_iban_payload', None)
        created = self.repo.create(data)
        self._sync_personel_iban(created.personel, iban_payload)
        return self.repo.get_by_id(created.pk)

    @transaction.atomic
    def update(self, pk, data):
        contract = (
            PersonelSozlesme.objects.select_for_update()
            .prefetch_related('maas_plani', 'ucret_donemleri', 'ders_ucretleri')
            .filter(pk=pk)
            .first()
        )
        if not contract:
            return None
        expected_revision = data.pop('auto_save_rev', None)
        if expected_revision is not None and int(expected_revision) != contract.auto_save_rev:
            raise ContractRevisionConflict(
                'Sözleşme başka bir işlemde güncellendi. Sayfayı yenileyip değişiklikleri tekrar uygulayın.'
            )
        iban_payload = data.pop('personel_iban_payload', None)
        # Düzenleme ekranı brüt/net'i maaş planının en uzun ayına eşitler.
        # Plan aynıysa bu yankı maaş değişikliği değildir; IBAN kaydı kilide takılmasın.
        self._drop_echoed_nominal_salary(contract, data)
        self._validate_date_bounds(contract, data)
        self._validate_locked_history(contract, data)
        updated = self.repo.update(pk, data)
        self._sync_personel_iban(updated.personel, iban_payload)
        HakedisRepository().reconcile_open_payrolls(updated)
        return self.repo.get_by_id(pk)

    def _validate_date_bounds(self, contract, data):
        eff_start = self._as_date(data.get('baslangic_tarihi', contract.baslangic_tarihi))
        eff_end = self._as_date(data.get('bitis_tarihi', contract.bitis_tarihi))
        if eff_start and eff_end and eff_start > eff_end:
            raise ValueError('Sözleşme başlangıç tarihi bitiş tarihinden sonra olamaz.')
        if 'maas_plani' in data:
            for idx, row in enumerate(data.get('maas_plani') or [], start=1):
                r_start = self._as_date(row.get('baslangic_tarihi'))
                r_end = self._as_date(row.get('bitis_tarihi'))
                if r_start and r_end and r_end < r_start:
                    raise ValueError(f'{idx}. maaş planı satırının bitiş tarihi başlangıç tarihinden önce olamaz.')

    @staticmethod
    def _as_date(value):
        if value in (None, ''):
            return None
        if isinstance(value, date):
            return value
        return date.fromisoformat(str(value)[:10])

    @staticmethod
    def _money(value):
        if value in (None, ''):
            return Decimal('0.00')
        return Decimal(str(value)).quantize(Decimal('0.01'))

    def _plan_signature(self, rows):
        signature = []
        for row in rows:
            if isinstance(row, dict):
                sira = int(row.get('sira_no') or 0)
                start = self._as_date(row.get('baslangic_tarihi'))
                end = self._as_date(row.get('bitis_tarihi'))
                amount = self._money(row.get('maas', 0))
            else:
                sira = int(row.sira_no)
                start = self._as_date(row.baslangic_tarihi)
                end = self._as_date(row.bitis_tarihi)
                amount = self._money(row.maas)
            signature.append((sira, start, end, amount))
        return signature

    def _drop_echoed_nominal_salary(self, contract, data):
        if 'maas_plani' not in data:
            return
        locked = AylikHakedis.objects.filter(
            sozlesme=contract,
            durum__in=[HakedisDurumu.ONAYLANDI, HakedisDurumu.ODENDI],
        ).exists()
        if not locked:
            return
        if self._plan_signature(contract.maas_plani.all()) != self._plan_signature(data['maas_plani']):
            return
        nominal = self._money(resolve_nominal_monthly_salary(data['maas_plani']))
        for field in ('brut_maas', 'net_maas'):
            if field not in data:
                continue
            incoming = self._money(data[field])
            stored = self._money(getattr(contract, field))
            if incoming != stored and incoming == nominal:
                data.pop(field)

    def _validate_locked_history(self, contract, data):
        """Kilitli bordro aylarına ait sözleşme geçmişinin yeniden yazılmasını engelle."""
        locked = (
            AylikHakedis.objects.filter(
                sozlesme=contract,
                durum__in=[HakedisDurumu.ONAYLANDI, HakedisDurumu.ODENDI],
            )
            .order_by('-yil', '-ay')
            .first()
        )
        if not locked:
            return
        locked_end = date(locked.yil, locked.ay, calendar.monthrange(locked.yil, locked.ay)[1])
        for field in (
            'baslangic_tarihi', 'sozlesme_turu', 'ders_birim_ucret',
            'brut_maas', 'net_maas',
        ):
            if field in data:
                new_value = data[field]
                old_value = getattr(contract, field)
                if field.endswith('_tarihi'):
                    new_value = self._as_date(new_value)
                elif field in ('ders_birim_ucret', 'brut_maas', 'net_maas'):
                    new_value = Decimal(str(new_value))
                if new_value != old_value:
                    label = _KILITLI_ALAN.get(field, field)
                    raise ValueError(
                        f'Ödenmiş/onaylanmış bordro geçmişi bulunduğu için {label} değiştirilemez. '
                        'Geçiş yapmak için mevcut sözleşmeyi geçiş tarihinden önceki güne feshedip yeni sözleşme oluşturun; ödenmiş aylar korunur.'
                    )
        if 'bitis_tarihi' in data:
            new_end = self._as_date(data['bitis_tarihi'])
            if new_end != contract.bitis_tarihi and new_end <= locked_end:
                raise ValueError(
                    f'Sözleşme bitişi kilitli bordro dönemi olan {locked.ay:02d}/{locked.yil} '
                    'veya öncesine çekilemez.'
                )

        if 'ucret_donemleri' in data:
            old_periods = [
                (r.baslangic_ay, r.bitis_ay, r.brut_maas, r.net_maas, r.aciklama)
                for r in contract.ucret_donemleri.all()
            ]
            new_periods = [
                (
                    int(r.get('baslangic_ay', 1)),
                    int(r.get('bitis_ay', 0)),
                    Decimal(str(r.get('brut_maas', 0))),
                    Decimal(str(r.get('net_maas', 0))),
                    r.get('aciklama', ''),
                )
                for r in data['ucret_donemleri']
            ]
            if old_periods != new_periods:
                raise ValueError(
                    'Kilitli bordro geçmişi bulunan sözleşmenin ücret dönemleri değiştirilemez.'
                )

        if 'ders_ucretleri' in data:
            old_lesson_rates = [
                (
                    r.brans_id, r.ucret_tipi, r.birim_ucret, r.haftalik_saat,
                    r.min_saat, r.max_saat, r.notlar,
                )
                for r in contract.ders_ucretleri.all()
            ]
            new_lesson_rates = [
                (
                    r.get('brans_id'), r.get('ucret_tipi'),
                    Decimal(str(r.get('birim_ucret', 0))),
                    Decimal(str(r.get('haftalik_saat', 0))),
                    Decimal(str(r['min_saat'])) if r.get('min_saat') is not None else None,
                    Decimal(str(r['max_saat'])) if r.get('max_saat') is not None else None,
                    r.get('notlar', ''),
                )
                for r in data['ders_ucretleri']
            ]
            if old_lesson_rates != new_lesson_rates:
                raise ValueError(
                    'Kilitli bordro geçmişi bulunan sözleşmenin ders ücretleri değiştirilemez.'
                )

        if 'maas_plani' in data:
            def past_rows(rows):
                result = []
                for row in rows:
                    start = self._as_date(
                        row.baslangic_tarihi if hasattr(row, 'baslangic_tarihi')
                        else row.get('baslangic_tarihi')
                    )
                    if start and start <= locked_end:
                        result.append((
                            int(row.sira_no if hasattr(row, 'sira_no') else row.get('sira_no')),
                            start,
                            self._as_date(
                                row.bitis_tarihi if hasattr(row, 'bitis_tarihi')
                                else row.get('bitis_tarihi')
                            ),
                            Decimal(str(row.maas if hasattr(row, 'maas') else row.get('maas', 0))),
                        ))
                return result

            if past_rows(contract.maas_plani.all()) != past_rows(data['maas_plani']):
                raise ValueError(
                    f'{locked.ay:02d}/{locked.yil} ve öncesindeki maaş planı kilitlidir. '
                    'Yalnız gelecek ayların planı değiştirilebilir.'
                )

    @transaction.atomic
    def delete(self, pk):
        contract=PersonelSozlesme.objects.select_for_update().filter(pk=pk).first()
        if contract and (AylikHakedis.objects.filter(sozlesme=contract).exists() or AvansKaydi.objects.filter(sozlesme=contract).exists()):
            raise ValueError('Bordro veya avans geçmişi olan sözleşme silinemez; pasifleştirin veya feshedin.')
        return self.repo.delete(pk)

    @transaction.atomic
    def durum_degistir(self, pk, yeni_durum, fesih_sebebi='', fesih_tarihi=None):
        """Sözleşme durumunu değiştir (iş kuralları ile)."""
        sozlesme = PersonelSozlesme.objects.select_for_update().filter(pk=pk).first()
        if not sozlesme:
            return None, 'Sözleşme bulunamadı.'

        gecerli_gecisler = {
            SozlesmeDurumu.TASLAK: [SozlesmeDurumu.AKTIF, SozlesmeDurumu.FESHEDILDI],
            SozlesmeDurumu.AKTIF: [SozlesmeDurumu.PASIF, SozlesmeDurumu.SURESI_DOLMU, SozlesmeDurumu.FESHEDILDI],
            SozlesmeDurumu.PASIF: [SozlesmeDurumu.AKTIF, SozlesmeDurumu.FESHEDILDI],
            # Geriye uyumluluk
            SozlesmeDurumu.ASKIDA: [SozlesmeDurumu.AKTIF, SozlesmeDurumu.FESHEDILDI],
            SozlesmeDurumu.SONA_ERDI: [],
        }

        izin_verilen = gecerli_gecisler.get(sozlesme.durum, [])
        if yeni_durum not in izin_verilen:
            return None, f'"{sozlesme.get_durum_display()}" durumundan "{yeni_durum}" durumuna geçilemez.'

        update_data = {'durum': yeni_durum}

        # Fesih durumunda fesih bilgilerini kaydet
        if yeni_durum == SozlesmeDurumu.FESHEDILDI:
            if not str(fesih_sebebi or '').strip():
                return None, 'Fesih sebebi zorunludur.'
            if not fesih_tarihi:
                return None, 'Fesih tarihi zorunludur.'
            try:
                termination_date = self._as_date(fesih_tarihi)
            except (TypeError, ValueError):
                return None, 'Fesih tarihi geçerli bir tarih olmalıdır.'
            if termination_date < sozlesme.baslangic_tarihi:
                return None, 'Fesih tarihi sözleşme başlangıcından önce olamaz.'
            if termination_date > sozlesme.bitis_tarihi:
                return None, 'Fesih tarihi sözleşme bitişinden sonra olamaz.'
            if termination_date > timezone.localdate():
                return None, 'Fesih tarihi gelecekte olamaz.'
            last_locked = (
                AylikHakedis.objects.filter(
                    sozlesme=sozlesme,
                    durum__in=[HakedisDurumu.ONAYLANDI, HakedisDurumu.ODENDI],
                )
                .order_by('-yil', '-ay')
                .first()
            )
            if last_locked:
                locked_month_start = date(last_locked.yil, last_locked.ay, 1)
                if termination_date < locked_month_start:
                    return None, (
                        f'Fesih tarihi {last_locked.ay:02d}/{last_locked.yil} '
                        'kilitli bordro ayından önce olamaz.'
                    )
            update_data['fesih_sebebi'] = str(fesih_sebebi).strip()
            update_data['fesih_tarihi'] = termination_date

        updated = self.repo.update(pk, update_data)
        HakedisRepository().reconcile_open_payrolls(updated)
        return self.repo.get_by_id(pk), None

    def _matching_active_assignments(self, sozlesme):
        from apps.personel.domain.models import PersonelGorevlendirme

        if sozlesme.gorevlendirme_id:
            linked = PersonelGorevlendirme.objects.filter(
                pk=sozlesme.gorevlendirme_id,
                personel_id=sozlesme.personel_id,
                aktif_mi=True,
            ).select_related('rol', 'brans', 'gorev_sube')
            if linked.exists():
                return linked
        qs = PersonelGorevlendirme.objects.filter(
            personel_id=sozlesme.personel_id,
            kurum_id=sozlesme.kurum_id,
            egitim_yili_id=sozlesme.egitim_yili_id,
            aktif_mi=True,
        ).select_related('rol', 'brans', 'gorev_sube')
        if sozlesme.sube_id:
            qs = qs.filter(gorev_sube_id=sozlesme.sube_id)
        return qs

    def fesih_etkisi(self, pk):
        """Fesih öncesi ilgili görevlendirme, diğer aktif kayıtlar ve ders planı etkisini döndürür."""
        from apps.academic.domain.class_lesson_plan import ClassLessonPlan
        from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
        from apps.personel.domain.models import PersonelGorevlendirme

        sozlesme = (
            PersonelSozlesme.objects.select_related('personel', 'sube', 'egitim_yili')
            .filter(pk=pk)
            .first()
        )
        if not sozlesme:
            return None

        matching_qs = self._matching_active_assignments(sozlesme)
        matching_rows = list(matching_qs)
        matching_ids = [g.id for g in matching_rows]

        other_active_contracts = (
            PersonelSozlesme.objects.filter(
                personel_id=sozlesme.personel_id,
                durum=SozlesmeDurumu.AKTIF,
            )
            .exclude(pk=sozlesme.pk)
            .count()
        )
        other_active_assignments = (
            PersonelGorevlendirme.objects.filter(
                personel_id=sozlesme.personel_id,
                aktif_mi=True,
            )
            .exclude(id__in=matching_ids)
            .count()
        )

        plans_qs = ClassLessonPlan.objects.filter(
            ogretmen_id=sozlesme.personel_id,
            egitim_yili_id=sozlesme.egitim_yili_id,
            sinif__kurum_id=sozlesme.kurum_id,
            is_active=True,
        ).select_related('sinif', 'ders')
        grid_qs = ProgramGridCell.objects.filter(
            ogretmen_id=sozlesme.personel_id,
            sinif__kurum_id=sozlesme.kurum_id,
            is_active=True,
            status=CellStatus.FILLED,
            schedule_version__is_active=True,
            schedule_version__egitim_yili_id=sozlesme.egitim_yili_id,
        )
        if sozlesme.sube_id:
            plans_qs = plans_qs.filter(sinif__sube_id=sozlesme.sube_id)
            grid_qs = grid_qs.filter(sinif__sube_id=sozlesme.sube_id)

        plan_count = plans_qs.count()
        plan_samples = [
            {
                'id': pl.id,
                'sinif_ad': pl.sinif.ad,
                'ders_ad': pl.display_name,
                'weekly_hours': pl.weekly_hours,
            }
            for pl in plans_qs.order_by('sinif__ad', 'ders__ad')[:6]
        ]

        return {
            'sozlesme_id': sozlesme.id,
            'personel_id': sozlesme.personel_id,
            'personel_aktif_mi': bool(sozlesme.personel.aktif_mi),
            'has_user_account': bool(sozlesme.personel.user_id),
            'matching_assignments': [
                {
                    'id': g.id,
                    'rol_ad': g.rol.name if g.rol_id else '',
                    'brans_ad': g.brans.ad if g.brans_id else '',
                    'sube_ad': g.gorev_sube.ad if g.gorev_sube_id else '',
                }
                for g in matching_rows
            ],
            'other_active_contracts_count': other_active_contracts,
            'other_active_assignments_count': other_active_assignments,
            'can_deactivate_personel': bool(
                sozlesme.personel.aktif_mi
                and other_active_contracts == 0
                and other_active_assignments == 0
            ),
            'active_lesson_plans_count': plan_count,
            'active_lesson_plan_samples': plan_samples,
            'active_grid_cells_count': grid_qs.count(),
        }

    @transaction.atomic
    def feshet_kontrollu(
        self,
        pk,
        *,
        fesih_sebebi='',
        fesih_tarihi=None,
        gorevlendirmeyi_kapat=False,
        personeli_pasife_al=False,
    ):
        """Sözleşmeyi fesheder; isteğe bağlı olarak ilgili görevlendirmeyi kapatır ve personeli pasife alır."""
        from apps.personel.domain.models import Personel, PersonelGorevlendirme

        impact = self.fesih_etkisi(pk)
        if not impact:
            return None, None, 'Sözleşme bulunamadı.'

        updated, err = self.durum_degistir(
            pk,
            SozlesmeDurumu.FESHEDILDI,
            fesih_sebebi=fesih_sebebi,
            fesih_tarihi=fesih_tarihi,
        )
        if err:
            return None, None, err

        closed_assignment_count = 0
        if gorevlendirmeyi_kapat:
            matching_ids = [g['id'] for g in impact['matching_assignments']]
            if matching_ids:
                closed_assignment_count = PersonelGorevlendirme.objects.filter(
                    id__in=matching_ids,
                    aktif_mi=True,
                ).update(aktif_mi=False)

        deactivated_personel = False
        warning = None
        if personeli_pasife_al:
            personel = Personel.objects.select_for_update().filter(pk=updated.personel_id).first()
            if personel and personel.aktif_mi:
                remaining_contracts = PersonelSozlesme.objects.filter(
                    personel_id=personel.id,
                    durum=SozlesmeDurumu.AKTIF,
                ).exists()
                remaining_assignments = PersonelGorevlendirme.objects.filter(
                    personel_id=personel.id,
                    aktif_mi=True,
                ).exists()
                if remaining_contracts or remaining_assignments:
                    warning = (
                        'Sözleşme feshedildi; ancak başka aktif sözleşme veya görevlendirme '
                        'bulunduğu için personel aktif bırakıldı.'
                    )
                else:
                    personel.aktif_mi = False
                    personel.save()
                    deactivated_personel = True

        meta = {
            'kapatilan_gorevlendirme_sayisi': closed_assignment_count,
            'personel_pasife_alindi': deactivated_personel,
            'aktif_ders_plani_sayisi': impact['active_lesson_plans_count'],
            'aktif_program_hucresi_sayisi': impact['active_grid_cells_count'],
            'uyari': warning,
        }
        return updated, meta, None

    def stats(self, kurum_id, egitim_yili_id, sube_id=None):
        return self.repo.get_stats(kurum_id, egitim_yili_id, sube_id=sube_id)


class HakedisService:
    """Hakediş iş mantığı katmanı"""

    def __init__(self):
        self.repo = HakedisRepository()

    @staticmethod
    def _as_date(value):
        if value in (None, ''):
            return None
        if isinstance(value, date):
            return value
        return date.fromisoformat(str(value)[:10])

    def list(self, kurum_id, yil=None, ay=None, filters=None):
        return self.repo.get_all(kurum_id, yil, ay, filters)

    def get(self, pk):
        return self.repo.get_by_id(pk)

    @staticmethod
    def _validate_non_negative_fields(data):
        labels = {
            'toplam_ders_saati': 'Ders saati',
            'prim': 'Prim',
            'fazla_mesai': 'Fazla mesai',
            'ek_odeme': 'Ek ödeme',
            'kesintiler': 'Kesinti tutarı',
        }
        for key, label in labels.items():
            if key not in data or data[key] in (None, ''):
                continue
            val = Decimal(str(data[key]))
            if val < Decimal('0'):
                raise ValueError(f'{label} negatif olamaz.')

    @transaction.atomic
    def create(self, data, *, user=None):
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )

        contract = (
            PersonelSozlesme.objects.select_for_update()
            .select_related('personel')
            .get(pk=data['sozlesme_id'])
        )
        # Toplu hazırlıkla aynı kural: feshedilen / süresi dolan sözleşmenin son çalışılan ayları hazırlanabilir.
        hakedis, _ = self.repo.prepare_month(
            contract, int(data['yil']), int(data['ay']),
            allow_terminated_within_period=True, user=user,
        )
        manual_fields = {
            key: value
            for key, value in data.items()
            if key in {
                'toplam_ders_saati', 'prim', 'fazla_mesai',
                'ek_odeme', 'kesintiler', 'notlar',
            }
        }
        if manual_fields:
            # Kesinleşmiş (onaylı/ödenmiş) bordro tekil oluşturma isteğiyle ezilemez.
            if hakedis.durum != HakedisDurumu.HESAPLANDI:
                raise ValueError(
                    f'{hakedis.ay:02d}/{hakedis.yil} bordrosu {hakedis.get_durum_display().lower()}; '
                    'kalemleri değiştirmek için önce onayı geri alın.'
                )
            self._validate_non_negative_fields(manual_fields)
            once = snapshot(hakedis)
            hakedis = self.repo.update(hakedis.pk, manual_fields)
            log_bordro_islemi(hakedis, BordroIslemTuru.DUZELTME, once=once, user=user)
        return hakedis

    @transaction.atomic
    def update(self, pk, data, *, user=None, aciklama=''):
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )

        hakedis = self.repo.get_by_id(pk, lock=True)
        if not hakedis:
            return None, 'Hakediş bulunamadı.'
        if hakedis.durum in [HakedisDurumu.ONAYLANDI, HakedisDurumu.ODENDI]:
            return None, 'Onaylanmış veya ödenmiş hakediş düzenlenemez.'
        forbidden = {'sabit_maas', 'ders_basi_ucret', 'ders_ucreti_toplam', 'avans', 'odeme_tarihi'}
        if forbidden.intersection(data):
            return None, (
                'Maaş, ders birim ücreti, avans ve ödeme tarihi bordrodan doğrudan '
                'değiştirilemez; bağlı sözleşme/avans/ödeme akışını kullanın.'
            )
        try:
            self._validate_non_negative_fields(data)
        except ValueError as exc:
            return None, str(exc)
        once = snapshot(hakedis)
        updated = self.repo.update(pk, data)
        log_bordro_islemi(
            updated, BordroIslemTuru.DUZELTME, once=once, user=user,
            aciklama=str(aciklama or '').strip(),
        )
        return updated, None

    @staticmethod
    def _approval_blockers(hakedis):
        """Onay öncesi kesin engeller: bayat avans ve yoklamayla uyuşmayan ders adedi.

        Kesinleşen bordro sonradan kendiliğinden değişmediği için, onay anında
        bordro kaynak kayıtlarla (avans, işlenen yoklama) aynı olmalıdır.
        """
        from django.db.models import Sum as _Sum
        from apps.personel.infrastructure.sozlesme_repository import (
            _resolve_contract_lesson_rate, load_payable_attended_lesson_stats,
        )

        avans_toplam = (
            AvansKaydi.objects.filter(
                sozlesme_id=hakedis.sozlesme_id, mahsup_yil=hakedis.yil, mahsup_ay=hakedis.ay,
            ).aggregate(t=_Sum('tutar'))['t'] or Decimal('0')
        )
        if Decimal(hakedis.avans or 0) != Decimal(avans_toplam):
            return (
                f'Bordrodaki avans ({hakedis.avans:.2f} ₺) bu ayın avans kayıtlarıyla '
                f'({avans_toplam:.2f} ₺) uyuşmuyor. Bordroyu yeniden hesaplayın.'
            )
        if _resolve_contract_lesson_rate(hakedis.sozlesme) > 0:
            stat = load_payable_attended_lesson_stats([hakedis]).get(
                hakedis.pk, {'units': Decimal('0.0'), 'has_marked': False},
            )
            units = Decimal(stat['units'])
            if (units > 0 or stat['has_marked']) and units != Decimal(hakedis.toplam_ders_saati or 0):
                return (
                    f'Yoklamada {units.normalize():f} ücretli ders var, bordroda '
                    f'{Decimal(hakedis.toplam_ders_saati or 0).normalize():f}. '
                    'Bordroyu yeniden hesaplayın.'
                )
        return None

    @transaction.atomic
    def onayla(self, pk, *, user=None):
        hakedis = self.repo.get_by_id(pk, lock=True)
        if not hakedis:
            return None, 'Hakediş bulunamadı.'
        if hakedis.durum != HakedisDurumu.HESAPLANDI:
            return None, 'Sadece "Hesaplandı" durumundaki hakedişler onaylanabilir.'
        try:
            self.repo.validate_contract_month(
                hakedis.sozlesme, hakedis.yil, hakedis.ay, allow_terminated_within_period=True,
            )
        except ValueError as exc:
            return None, str(exc)
        if Decimal(hakedis.net_hakedis or 0) < Decimal('0'):
            return None, (
                f'Net hakediş negatif olamaz ({hakedis.net_hakedis} ₺). '
                'Avans ve kesintileri düzeltip bordroyu yeniden hesaplayın.'
            )
        blocker = self._approval_blockers(hakedis)
        if blocker:
            return None, blocker
        from apps.ozel_ders.domain.models import BirebirDersOturumu, HakedisDurumu as BirebirDurum
        from apps.ozel_ders.services.hakedis_service import get_hakedis_cutoff_date
        contract = hakedis.sozlesme
        eff_end = contract.fesih_tarihi or contract.bitis_tarihi
        sessions = BirebirDersOturumu.objects.filter(
            kurum_id=contract.kurum_id, sube_id=contract.sube_id,
            egitim_yili_id=contract.egitim_yili_id, ogretmen_id=contract.personel_id,
            session_date__year=hakedis.yil, session_date__month=hakedis.ay,
            session_date__range=(contract.baslangic_tarihi, eff_end),
            is_active=True, durum__in=('ISLENDI', 'ONLINE'),
        )
        cutoff = get_hakedis_cutoff_date(contract.kurum_id, contract.sube_id)
        if cutoff:
            sessions = sessions.filter(session_date__gte=cutoff)
        from django.db.models import Q, Sum
        pending = sessions.filter(
            Q(hakedis__isnull=True) | Q(hakedis__durum__in=(
                BirebirDurum.TASLAK, BirebirDurum.INCELEME, BirebirDurum.ONAYLANDI,
            )),
        )
        count = pending.count()
        if count:
            total = pending.aggregate(total=Sum('hakedis__tutar'))['total'] or Decimal('0')
            return None, (
                f'{contract.personel.tam_ad}: {count} özel ders hakedişi bekliyor '
                f'({total:.2f} ₺ bilinen tutar). Hakediş Takibi’nde inceleyin ve aktarın.'
            )
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )
        once = snapshot(hakedis)
        approved = self.repo.update(pk, {'durum': HakedisDurumu.ONAYLANDI})
        log_bordro_islemi(approved, BordroIslemTuru.ONAY, once=once, user=user, force=True)
        return approved, None

    @transaction.atomic
    def onay_geri_al(self, pk, *, user=None):
        """Onaylanmış ve henüz ödenmemiş bordroyu tekrar Hesaplandı yapar.

        Finans hareketi bu adımda yoktur. Ödenmiş kayıt önce ödeme iptaliyle
        Onaylandı durumuna dönmeli; bu metot kasayı terslemez.
        """
        hakedis = self.repo.get_by_id(pk, lock=True)
        if not hakedis:
            return None, 'Hakediş bulunamadı.'
        if hakedis.durum == HakedisDurumu.ODENDI:
            return None, 'Ödenmiş bordronun onayı doğrudan geri alınamaz. Önce ödemeyi iptal edin.'
        if hakedis.durum != HakedisDurumu.ONAYLANDI:
            return None, 'Yalnızca "Onaylandı" durumundaki bordronun onayı geri alınabilir.'
        if hakedis.finans_gider_id:
            return None, 'Finans kaydı bağlı bordronun onayı geri alınamaz. Önce ödemeyi iptal edin.'
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )
        once = snapshot(hakedis)
        reverted = self.repo.update(pk, {'durum': HakedisDurumu.HESAPLANDI})
        log_bordro_islemi(reverted, BordroIslemTuru.ONAY_GERI_AL, once=once, user=user, force=True)
        return reverted, None

    @transaction.atomic
    def odendi_isaretle(self, pk, odeme_tarihi, *, user=None):
        hakedis = self.repo.get_by_id(pk, lock=True)
        if not hakedis:
            return None, 'Hakediş bulunamadı.'
        if hakedis.durum != HakedisDurumu.ONAYLANDI:
            return None, 'Sadece "Onaylandı" durumundaki hakedişler ödendi olarak işaretlenebilir.'
        if Decimal(hakedis.net_hakedis or 0) < Decimal('0'):
            return None, 'Net hakedişi negatif olan bordro ödenemez.'
        try:
            parsed_date = self._as_date(odeme_tarihi)
        except (TypeError, ValueError):
            return None, 'Ödeme tarihi geçersiz.'
        if not parsed_date:
            return None, 'Ödeme tarihi zorunludur.'
        if parsed_date > timezone.localdate():
            return None, 'Ödeme tarihi gelecekte olamaz.'
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )
        once = snapshot(hakedis)
        paid = self.repo.update(pk, {
            'durum': HakedisDurumu.ODENDI,
            'odeme_tarihi': parsed_date,
        })
        log_bordro_islemi(
            paid, BordroIslemTuru.ODEME, once=once, user=user, force=True,
            aciklama='Ödendi olarak işaretlendi (finans entegrasyonu kapalı).',
        )
        return paid, None

    @transaction.atomic
    def toplu_olustur(self, kurum_id, egitim_yili_id, yil, ay, sube_id=None, *, user=None):
        """Belirtilen ay ve şube için aktif sözleşmelere hakediş oluştur."""
        created = self.repo.bulk_create_for_month(
            kurum_id, egitim_yili_id, yil, ay, sube_id=sube_id, user=user,
        )
        return created

    def stats(self, kurum_id, yil, ay, sube_id=None, egitim_yili_id=None):
        return self.repo.get_stats(
            kurum_id, yil, ay, sube_id=sube_id, egitim_yili_id=egitim_yili_id,
        )

    @transaction.atomic
    def delete(self, pk, *, user=None):
        hakedis = self.repo.get_by_id(pk, lock=True)
        if not hakedis:
            return False, 'Hakediş bulunamadı.'
        if hakedis.durum != HakedisDurumu.HESAPLANDI:
            return False, 'Yalnızca "Hesaplandı" durumundaki bordro silinebilir.'
        if hakedis.birebir_hakedisler.exists():
            return False, 'Özel ders hakedişi bağlı bordro doğrudan silinemez.'
        from apps.personel.application.payroll_audit import BordroIslemTuru, log_bordro_islemi
        log_bordro_islemi(
            hakedis, BordroIslemTuru.SILME, user=user,
            aciklama=f'Silinen bordro neti: {hakedis.net_hakedis} ₺',
        )
        return self.repo.delete(pk), None


class AvansService:
    """Avans kayıtları iş mantığı katmanı"""

    def __init__(self):
        self.repo = AvansRepository()
        self.hakedis_repo = HakedisRepository()

    def list_for_hakedis(self, sozlesme_id, yil, ay):
        return self.repo.get_all_for_hakedis(sozlesme_id, yil, ay)

    def list_for_sozlesme(self, sozlesme_id):
        return self.repo.get_all_for_sozlesme(sozlesme_id)

    def list_for_personel(self, personel_id, kurum_id=None):
        return self.repo.get_all_for_personel(personel_id, kurum_id)

    def get(self, pk):
        return self.repo.get_by_id(pk)

    @transaction.atomic
    def create(self, data):
        """Avans kaydı oluştur ve ilgili hakedişteki avans toplamını güncelle."""
        avans = self.repo.create(data)
        self._sync_hakedis_avans(avans.sozlesme_id, avans.mahsup_yil, avans.mahsup_ay, user=data.get('olusturan'))
        return avans

    @transaction.atomic
    def create_plan(self, data, taksit_sayisi=1):
        """
        Tutarı tek ayda veya eşit taksitlerle mahsup et.

        taksit_sayisi=1 ve mahsup ayı ileri bir ay ise tutarın tamamı o ayda düşer.
        taksit_sayisi>1 ise ilk mahsup ayından itibaren eşit bölünür; küsurat son aya yazılır.
        """
        try:
            taksit_sayisi = int(taksit_sayisi or 1)
        except (TypeError, ValueError) as exc:
            raise ValueError('Ay sayısı sayı olmalıdır.') from exc
        if taksit_sayisi < 1 or taksit_sayisi > 24:
            raise ValueError('Avans 1 ile 24 ay arasına bölünebilir.')

        try:
            mahsup_yil = int(data.get('mahsup_yil') or 0)
            mahsup_ay = int(data.get('mahsup_ay') or 0)
        except (TypeError, ValueError) as exc:
            raise ValueError('Mahsup ayı geçersiz.') from exc
        if mahsup_yil < 2020 or not (1 <= mahsup_ay <= 12):
            raise ValueError('İlk kesim ayı geçerli bir ay olmalıdır.')

        tutar = data.get('tutar')
        if not isinstance(tutar, Decimal):
            tutar = Decimal(str(tutar or '0'))
        tutar = tutar.quantize(Decimal('0.01'))
        if tutar <= 0:
            raise ValueError('Avans tutarı 0’dan büyük olmalıdır.')

        sozlesme_id = data.get('sozlesme_id')
        if not sozlesme_id:
            raise ValueError('Sözleşme seçilmelidir.')
        raw_grup_id = data.get('grup_id')
        try:
            grup_id = uuid.UUID(str(raw_grup_id)) if raw_grup_id else uuid.uuid4()
        except (TypeError, ValueError, AttributeError) as exc:
            raise ValueError('Avans grup kimliği geçersiz.') from exc

        months = []
        yil, ay = mahsup_yil, mahsup_ay
        for _ in range(taksit_sayisi):
            self._ensure_avans_month_open(sozlesme_id, yil, ay)
            months.append((yil, ay))
            yil, ay = _add_months(yil, ay, 1)

        amounts = _split_tutar(tutar, taksit_sayisi)
        aciklama = (data.get('aciklama') or '').strip()
        created = []
        for index, ((yil, ay), amount) in enumerate(zip(months, amounts), start=1):
            note = aciklama
            if taksit_sayisi > 1:
                suffix = f'({index}/{taksit_sayisi})'
                note = f'{aciklama} {suffix}'.strip() if aciklama else f'Taksit {suffix}'
            row = {
                'sozlesme_id': sozlesme_id,
                'grup_id': grup_id,
                'tarih': data.get('tarih'),
                'tutar': amount,
                'aciklama': note[:500],
                'mahsup_yil': yil,
                'mahsup_ay': ay,
            }
            if data.get('olusturan') is not None:
                row['olusturan'] = data['olusturan']
            avans = self.repo.create(row)
            self._sync_hakedis_avans(sozlesme_id, yil, ay, user=data.get('olusturan'))
            created.append(avans)
        return created

    @transaction.atomic
    def update(self, pk, data, *, user=None):
        """Avans kaydını güncelle ve hakediş avans toplamını senkronize et."""
        avans = self.repo.get_by_id(pk)
        if not avans:
            return None, 'Avans kaydı bulunamadı.'
        if avans.finans_gider_id and ('tutar' in data or 'tarih' in data):
            return None, 'Finans kaydına bağlı avansın tutarı veya tarihi değiştirilemez. Önce avansı iptal edin.'
        try:
            # Kaynak ay yalnız kilit açısından kontrol edilir: fesih sonrasına düşmüş taksit son aya taşınabilsin.
            self._ensure_avans_month_open(avans.sozlesme_id,avans.mahsup_yil,avans.mahsup_ay, as_source=True)
            self._ensure_avans_month_open(data.get('sozlesme_id',avans.sozlesme_id),data.get('mahsup_yil',avans.mahsup_yil),data.get('mahsup_ay',avans.mahsup_ay))
            if 'tutar' in data and Decimal(str(data['tutar']))<=0:raise ValueError('Avans tutarı pozitif olmalıdır.')
            hedef_yil = int(data.get('mahsup_yil', avans.mahsup_yil))
            hedef_ay = int(data.get('mahsup_ay', avans.mahsup_ay))
            if (hedef_yil, hedef_ay) != (avans.mahsup_yil, avans.mahsup_ay) and AvansKaydi.objects.filter(
                grup_id=avans.grup_id, mahsup_yil=hedef_yil, mahsup_ay=hedef_ay,
            ).exclude(pk=avans.pk).exists():
                raise ValueError(
                    f'Bu avans planının {hedef_ay:02d}/{hedef_yil} döneminde zaten bir taksiti var. '
                    'Taksitleri birleştirmek için o taksitin tutarını artırıp bu taksiti silin.'
                )
        except (ValueError, TypeError) as exc:
            return None,str(exc)
        old_sozlesme_id = avans.sozlesme_id
        old_yil = avans.mahsup_yil
        old_ay = avans.mahsup_ay

        updated = self.repo.update(pk, data)

        # Eski ay'ı senkronize et
        self._sync_hakedis_avans(old_sozlesme_id, old_yil, old_ay, user=user)
        # Yeni ay farklıysa onu da senkronize et
        if updated.mahsup_yil != old_yil or updated.mahsup_ay != old_ay or updated.sozlesme_id != old_sozlesme_id:
            self._sync_hakedis_avans(updated.sozlesme_id, updated.mahsup_yil, updated.mahsup_ay, user=user)

        return updated, None

    @transaction.atomic
    def delete(self, pk, *, user=None):
        """Avans kaydını sil ve hakediş avans toplamını güncelle."""
        avans = self.repo.get_by_id(pk)
        if not avans:
            return False, 'Avans kaydı bulunamadı.'
        if avans.finans_gider_id:
            return False, 'Finans kaydına bağlı avans doğrudan silinemez; avans iptal işlemini kullanın.'
        try:
            self._ensure_avans_month_open(avans.sozlesme_id,avans.mahsup_yil,avans.mahsup_ay, as_source=True)
        except ValueError as exc:
            return False,str(exc)
        sozlesme_id = avans.sozlesme_id
        yil = avans.mahsup_yil
        ay = avans.mahsup_ay
        self.repo.delete(pk)
        self._sync_hakedis_avans(sozlesme_id, yil, ay, user=user)
        return True, None

    def _ensure_avans_month_open(self, sozlesme_id, yil, ay, *, as_source=False):
        """Avans ayının değiştirilebilir olduğunu doğrular.

        - Hedef ay (yeni kayıt / taşıma hedefi): sözleşme o ay geçerli olmalı. Feshedilen veya
          süresi dolan sözleşmenin son ayı da geçerlidir (son maaştan mahsup yapılabilsin).
        - Kaynak ay (silme / taşımanın çıkış ayı, as_source=True): yalnız bordro kilidi aranır;
          fesih sonrasına düşmüş taksitler böylece son aya taşınabilir veya silinebilir.
        """
        self.hakedis_repo.month_bounds(int(yil),int(ay))
        sozlesme = (
            PersonelSozlesme.objects.select_for_update()
            .select_related('personel')
            .get(pk=sozlesme_id)
        )
        if not as_source:
            self.hakedis_repo.validate_contract_month(
                sozlesme, int(yil), int(ay), allow_terminated_within_period=True,
            )
        hakedis = AylikHakedis.objects.select_for_update().filter(
            sozlesme_id=sozlesme_id, yil=yil, ay=ay,
        ).first()
        if hakedis and hakedis.durum != HakedisDurumu.HESAPLANDI:
            durum_label = hakedis.get_durum_display().lower()
            raise ValueError(
                f'{ay:02d}/{yil} bordrosu {durum_label} olduğu için bu ayın avans kayıtları değiştirilemez.'
            )

    def _sync_hakedis_avans(self, sozlesme_id, yil, ay, *, user=None):
        """
        Avans kayıtlarından toplam hesaplayıp hakediş kaydındaki avans alanını güncelle.
        Bordro satırı henüz yoksa kayıt durur; bordro oluşunca nete yansır.
        """
        PersonelSozlesme.objects.select_for_update().only('id').filter(pk=sozlesme_id).first()
        toplam = self.repo.toplam_avans(sozlesme_id, yil, ay)
        hakedis = AylikHakedis.objects.select_for_update().filter(
            sozlesme_id=sozlesme_id, yil=yil, ay=ay,
        ).first()
        if hakedis and hakedis.durum == HakedisDurumu.HESAPLANDI:
            from apps.personel.application.payroll_audit import (
                BordroIslemTuru, log_bordro_islemi, snapshot,
            )
            once = snapshot(hakedis)
            hakedis.avans = toplam
            hakedis.hesapla()
            hakedis.save()
            log_bordro_islemi(
                hakedis, BordroIslemTuru.AVANS, once=once, user=user,
                aciklama='Avans kayıtları değişti; bordro mahsubu güncellendi.',
            )


def _add_months(year: int, month: int, delta: int) -> tuple[int, int]:
    index = year * 12 + (month - 1) + delta
    return index // 12, index % 12 + 1


def _split_tutar(total: Decimal, parts: int) -> list[Decimal]:
    base = (total / parts).quantize(Decimal('0.01'), rounding=ROUND_DOWN)
    amounts = [base] * parts
    amounts[-1] = (total - base * (parts - 1)).quantize(Decimal('0.01'))
    return amounts

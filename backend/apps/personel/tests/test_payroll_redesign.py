"""Maaş Bordrosu yeniden tasarım — kapsamlı senaryo, hesaplama, denetim izi ve kontrol testleri.

Beklenen tutarlar her testte sistemden bağımsız olarak elle hesaplanır ve sistemin
ürettiği değerlerle karşılaştırılır. Gerçek ödeme / mesaj / canlı veri yoktur; tüm
kayıtlar izole test veritabanında oluşur.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, time
from decimal import Decimal
from io import BytesIO
from threading import Barrier
from unittest import mock
import uuid

from django.contrib.auth import get_user_model
from django.db import IntegrityError, close_old_connections, connections, transaction
from django.test import Client, TestCase, TransactionTestCase, override_settings
from openpyxl import load_workbook

from apps.academic.domain.lesson_session import (
    LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
)
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.finans.domain.cari_hesap import CariHesap
from apps.finans.domain.gider_kaydi import GiderKaydi
from apps.kurum.domain.models import Kurum
from apps.personel.application.payroll_checks import build_payroll_checks
from apps.personel.application.payroll_finance_service import (
    PERSONEL_MAAS_CARI_KODU,
    pay_hakedis_with_finance,
)
from apps.personel.application.sozlesme_service import AvansService, HakedisService, SozlesmeService
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.personel.domain.sozlesme_models import (
    AvansKaydi,
    AylikHakedis,
    BordroIslemKaydi,
    BordroIslemTuru,
    HakedisDurumu,
    MaasPlaniSatiri,
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository
from apps.personel.tests import test_payroll_finance_payment as finance_fixtures
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()
BASE = '/personel/api/sozlesmeler'
D = Decimal


def _money(value) -> Decimal:
    return D(str(value)).quantize(D('0.01'))


# ═══════════════════════════════════════════════════════════════════════
#  Ortak fikstür: tek şube, sabit maaşlı + ders ücretli + karma personel
# ═══════════════════════════════════════════════════════════════════════

class PayrollFixture(TestCase):
    """Aralık 2026 dönemi; tüm tutarlar bağımsız hesaplanabilir sabitlerdir."""

    YIL, AY = 2026, 12

    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Redesign Kurum', kod='RDK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='RDK-M')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='RDK-B')
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)

        self.user = User.objects.create_user('muhasebe_rd', 'rd@test.com', 'pass', first_name='Muhasebe', last_name='Sorumlusu')
        role, _ = Role.objects.get_or_create(
            code='bordro_redesign_role',
            defaults={'name': 'Bordro Redesign', 'level': 100, 'is_system_role': True},
        )
        perm, _ = Permission.objects.get_or_create(
            code='personel.manage',
            defaults={'name': 'personel.manage', 'module': 'personel', 'permission_type': 'manage'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.update_or_create(user=self.user, defaults={'role': role, 'kurum': self.kurum})
        actor = Personel.objects.create(user=self.user, kurum=self.kurum, sube=self.sube, ad='Muhasebe', soyad='Sorumlusu')
        PersonelGorevlendirme.objects.create(
            personel=actor, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey, aktif_mi=True,
        )

        self.rol_ogretmen, _ = Role.objects.get_or_create(
            code='ogretmen', defaults={'name': 'Öğretmen', 'level': 50, 'is_system_role': True},
        )
        # Sabit maaşlı idari personel — 30.000 ₺
        self.p_sabit = self._person('Selin', 'Sabit', iban='TR330006100519786457841326')
        self.c_sabit = self._contract(self.p_sabit, SozlesmeTuru.TAM_ZAMANLI, salary=D('30000.00'), gorev='Muhasebe Uzmanı')
        # Ders ücretli öğretmen — ders başı 450 ₺, maaş yok
        self.p_ders = self._person('Deniz', 'Dersli')
        self.c_ders = self._contract(
            self.p_ders, SozlesmeTuru.DERS_UCRETLI, salary=None, rate=D('450.00'), brans='Fizik',
        )
        # Karma — 20.000 ₺ maaş + mesai dışı ders 500 ₺
        self.p_karma = self._person('Kerem', 'Karma', iban='TR330006100519786457841326')
        self.c_karma = self._contract(self.p_karma, SozlesmeTuru.KARMA, salary=D('20000.00'), rate=D('500.00'))

        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.ey.pk),
        }
        self.client.force_login(self.user)

    # ── yardımcılar ──
    def _person(self, ad, soyad, iban=''):
        p = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad=ad, soyad=soyad, aktif_mi=True, iban=iban)
        p._gorev = PersonelGorevlendirme.objects.create(
            personel=p, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey,
            rol=self.rol_ogretmen, aktif_mi=True,
        )
        return p

    def _contract(self, personel, turu, *, salary=None, rate=D('0'), start=date(2026, 9, 1), end=date(2027, 6, 30),
                  brans='', gorev=''):
        c = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=personel,
            sozlesme_turu=turu, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=start, bitis_tarihi=end,
            net_maas=salary or D('0'), ders_birim_ucret=rate,
            ders_ucreti_aktif=rate > 0, brans_snapshot=brans, gorev_snapshot=gorev,
            gorevlendirme=getattr(personel, '_gorev', None),
        )
        if salary:
            # Her ay için plan satırı (Eylül–Haziran)
            y, m, sira = start.year, start.month, 1
            while (y, m) <= (end.year, end.month):
                import calendar
                first = max(date(y, m, 1), start)
                last = min(date(y, m, calendar.monthrange(y, m)[1]), end)
                MaasPlaniSatiri.objects.create(
                    sozlesme=c, sira_no=sira, baslangic_tarihi=first, bitis_tarihi=last,
                    calisilan_gun=(last - first).days + 1, maas=salary,
                )
                sira += 1
                m += 1
                if m == 13:
                    y, m = y + 1, 1
        return c

    def _lesson_infra(self):
        if hasattr(self, '_infra'):
            return self._infra
        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='9', sira=1)
        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Fizik', kod='fiz')
        sinif = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, ad='9/A', sinif_seviyesi=seviye, aktif_mi=True,
        )
        term = Term.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, name='Güz', code='GUZ',
            start_date=date(2026, 9, 1), end_date=date(2027, 1, 31), is_active=True,
        )
        tpl = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube, name='TPL')
        slot = TimeSlot.objects.create(
            schedule_template=tpl, slot_type=SlotType.LESSON, name='1', start_time=time(18, 0),
            end_time=time(18, 40), order=1,
        )
        self._infra = dict(egitim_yili=self.ey, term=term, timeslot=slot, sinif=sinif, ders=ders)
        return self._infra

    def _lesson(self, teacher, day, *, attendance=TeacherAttendanceStatus.PRESENT, status=SessionStatus.COMPLETED,
                kind=SessionKind.REGULAR, payable=True):
        return LessonSession.objects.create(
            **self._lesson_infra(), session_date=day, start_time=time(18, 0), end_time=time(18, 40),
            ogretmen=teacher, session_kind=kind, status=status, teacher_attendance=attendance, payable=payable,
        )

    def _prepare(self, contract, yil=None, ay=None):
        h, _ = HakedisRepository().prepare_month(contract, yil or self.YIL, ay or self.AY)
        h.refresh_from_db()
        return h

    def _recalc(self):
        return self.client.post(
            f'{BASE}/hakedis/toplu-olustur/', data={'yil': self.YIL, 'ay': self.AY},
            content_type='application/json', **self.headers,
        )


# ═══════════════════════════════════════════════════════════════════════
#  Hesaplama doğruluğu — çalışma modelleri
# ═══════════════════════════════════════════════════════════════════════

class PayrollCalculationTests(PayrollFixture):
    def test_salaried_lesson_paid_and_mixed_models_match_independent_calculation(self):
        # Ders ücretli: 3 işlenen ders; 1 gelmedi; 1 ücrete dahil değil → 3 × 450
        for d in (2, 3, 4):
            self._lesson(self.p_ders, date(2026, 12, d))
        self._lesson(self.p_ders, date(2026, 12, 7), attendance=TeacherAttendanceStatus.ABSENT, status=SessionStatus.NO_SHOW, payable=False)
        self._lesson(self.p_ders, date(2026, 12, 8), payable=False)
        # Karma: mesai tanımı yok → tüm dersler mesai dışı sayılır; 2 ders × 500
        self._lesson(self.p_karma, date(2026, 12, 9))
        self._lesson(self.p_karma, date(2026, 12, 10))

        resp = self._recalc()
        self.assertEqual(resp.status_code, 200, resp.content)
        sabit = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        ders = AylikHakedis.objects.get(sozlesme=self.c_ders, yil=2026, ay=12)
        karma = AylikHakedis.objects.get(sozlesme=self.c_karma, yil=2026, ay=12)

        self.assertEqual(sabit.brut_toplam, _money(30000))
        self.assertEqual(sabit.net_hakedis, _money(30000))
        self.assertEqual(ders.toplam_ders_saati, D('3'))
        self.assertEqual(ders.ders_ucreti_toplam, _money(3 * 450))
        self.assertEqual(ders.sabit_maas, _money(0))
        self.assertEqual(ders.net_hakedis, _money(1350))
        self.assertEqual(karma.ders_ucreti_toplam, _money(2 * 500))
        self.assertEqual(karma.net_hakedis, _money(20000 + 1000))

    def test_prim_overtime_extra_advance_and_deduction_formula(self):
        h = self._prepare(self.c_sabit)
        AvansService().create_plan({
            'sozlesme_id': self.c_sabit.pk, 'tarih': date(2026, 12, 5), 'tutar': D('2500.00'),
            'mahsup_yil': 2026, 'mahsup_ay': 12,
        })
        updated, err = HakedisService().update(h.pk, {
            'prim': D('1500.00'), 'fazla_mesai': D('750.50'), 'ek_odeme': D('300.00'), 'kesintiler': D('125.25'),
        }, user=self.user)
        self.assertIsNone(err)
        expected_brut = D('30000.00') + D('1500.00') + D('750.50') + D('300.00')
        expected_net = expected_brut - D('2500.00') - D('125.25')
        self.assertEqual(updated.brut_toplam, expected_brut)
        self.assertEqual(updated.net_hakedis, expected_net)

    def test_mid_month_hire_uses_partial_plan_row_and_ignores_lessons_before_start(self):
        p = self._person('Ayşe', 'Yeni')
        c = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=p,
            sozlesme_turu=SozlesmeTuru.KARMA, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 12, 16), bitis_tarihi=date(2027, 6, 30),
            ders_birim_ucret=D('400'), ders_ucreti_aktif=True,
        )
        # Kısmi ay tutarı kurum tarafından plan satırına yazılır (16 gün / 31 gün × 31.000 = 16.000)
        MaasPlaniSatiri.objects.create(
            sozlesme=c, sira_no=1, baslangic_tarihi=date(2026, 12, 16), bitis_tarihi=date(2026, 12, 31),
            calisilan_gun=16, maas=D('16000.00'),
        )
        self._lesson(p, date(2026, 12, 14))  # sözleşmeden önce → sayılmaz
        self._lesson(p, date(2026, 12, 17))
        h = self._prepare(c)
        self.assertEqual(h.sabit_maas, D('16000.00'))
        self.assertEqual(h.toplam_ders_saati, D('1'))
        self.assertEqual(h.net_hakedis, D('16000.00') + D('400.00'))
        checks = build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)
        kodlar = {k['kod'] for k in checks['kontroller']}
        self.assertIn('AY_ICI_HAREKET', kodlar)

    def test_mid_month_exit_counts_lessons_only_until_termination(self):
        self._lesson(self.p_ders, date(2026, 12, 3))
        self._lesson(self.p_ders, date(2026, 12, 20))
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            _, err = SozlesmeService().durum_degistir(
                self.c_ders.pk, SozlesmeDurumu.FESHEDILDI, fesih_sebebi='İstifa', fesih_tarihi=date(2026, 12, 10),
            )
        self.assertIsNone(err)
        # Dönem hesaplaması feshedilen sözleşmenin son ay bordrosunu da üretir
        self.assertEqual(self._recalc().status_code, 200)
        h = AylikHakedis.objects.get(sozlesme=self.c_ders, yil=2026, ay=12)
        self.assertEqual(h.toplam_ders_saati, D('1'))
        self.assertEqual(h.net_hakedis, D('450.00'))
        # Personel pasife alınsa da son ay bordrosu onaylanabilir (hak edilen ücret kilitlenmez)
        Personel.objects.filter(pk=self.p_ders.pk).update(aktif_mi=False)
        approved, err = HakedisService().onayla(h.pk, user=self.user)
        self.assertIsNone(err, err)
        self.assertEqual(approved.durum, HakedisDurumu.ONAYLANDI)

    def test_termination_mid_month_keeps_open_salaried_payroll(self):
        h = self._prepare(self.c_sabit)
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            _, err = SozlesmeService().durum_degistir(
                self.c_sabit.pk, SozlesmeDurumu.FESHEDILDI, fesih_sebebi='Ayrılış', fesih_tarihi=date(2026, 12, 15),
            )
        self.assertIsNone(err)
        self.assertTrue(AylikHakedis.objects.filter(pk=h.pk).exists())  # önceden siliniyordu
        self._recalc()
        h.refresh_from_db()
        self.assertEqual(h.sabit_maas, D('30000.00'))  # kısmi ay tutarı maaş planından gelir

    def test_terminated_contract_final_month_advance_can_be_settled(self):
        """Fesih sonrası: son ay avansı silinebilir/taşınabilir, sonraya düşen taksit son aya alınabilir."""
        self._prepare(self.c_sabit)
        created = AvansService().create_plan({
            'sozlesme_id': self.c_sabit.pk, 'tarih': date(2026, 12, 2), 'tutar': D('6000.00'),
            'mahsup_yil': 2026, 'mahsup_ay': 12,
        }, taksit_sayisi=2)  # Aralık 3.000 + Ocak 3.000
        [tekil] = AvansService().create_plan({
            'sozlesme_id': self.c_sabit.pk, 'tarih': date(2026, 12, 3), 'tutar': D('1000.00'),
            'mahsup_yil': 2027, 'mahsup_ay': 1,
        }, taksit_sayisi=1)
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            _, err = SozlesmeService().durum_degistir(
                self.c_sabit.pk, SozlesmeDurumu.FESHEDILDI, fesih_sebebi='Ayrılış', fesih_tarihi=date(2026, 12, 20),
            )
        self.assertIsNone(err)
        h = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        # Fesih sonrasına düşen tekil avans son aya taşınabilir
        _, err = AvansService().update(tekil.pk, {'mahsup_yil': 2026, 'mahsup_ay': 12})
        self.assertIsNone(err, err)
        h.refresh_from_db()
        self.assertEqual(h.avans, D('4000.00'))
        self.assertEqual(h.net_hakedis, D('30000.00') - D('4000.00'))
        # Aynı planın o ayda zaten taksiti varsa taşıma IntegrityError yerine açık mesajla reddedilir
        ocak = next(a for a in created if a.mahsup_ay == 1)
        aralik = next(a for a in created if a.mahsup_ay == 12)
        _, err = AvansService().update(ocak.pk, {'mahsup_yil': 2026, 'mahsup_ay': 12})
        self.assertIn('zaten bir taksiti var', err)
        # Sözleşme dışındaki aya yeni taşıma reddedilir
        _, err = AvansService().update(ocak.pk, {'mahsup_yil': 2027, 'mahsup_ay': 2})
        self.assertIn('aktif değil', err)
        # Önerilen birleştirme yolu: Aralık taksitini artır, Ocak taksitini sil
        _, err = AvansService().update(aralik.pk, {'tutar': D('6000.00')})
        self.assertIsNone(err, err)
        ok, err = AvansService().delete(ocak.pk)
        self.assertTrue(ok, err)
        h.refresh_from_db()
        self.assertEqual(h.avans, D('7000.00'))
        self.assertEqual(h.net_hakedis, D('30000.00') - D('7000.00'))
        ok, err = AvansService().delete(tekil.pk)
        self.assertTrue(ok, err)
        h.refresh_from_db()
        self.assertEqual(h.avans, D('6000.00'))
        # Son ay çıkışı toplu onaya girmez: uyarı + tek tek onay
        kontrol = {k['kod']: k for k in build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)['kontroller']}
        self.assertEqual(kontrol['AY_ICI_CIKIS']['seviye'], 'uyari')
        self.assertFalse(kontrol['AY_ICI_CIKIS']['onay_engeli'])

    def test_single_create_prepares_terminated_contract_final_month_only(self):
        """Tekil bordro oluşturma, toplu hazırlıkla aynı şekilde fesih ayını kabul eder; sonrasını reddeder."""
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            _, err = SozlesmeService().durum_degistir(
                self.c_sabit.pk, SozlesmeDurumu.FESHEDILDI, fesih_sebebi='Ayrılış', fesih_tarihi=date(2026, 12, 20),
            )
        self.assertIsNone(err)
        h = HakedisService().create({'sozlesme_id': self.c_sabit.pk, 'yil': 2026, 'ay': 12}, user=self.user)
        self.assertEqual((h.yil, h.ay), (2026, 12))
        with self.assertRaises(ValueError):
            HakedisService().create({'sozlesme_id': self.c_sabit.pk, 'yil': 2027, 'ay': 1}, user=self.user)
        self.assertFalse(AylikHakedis.objects.filter(sozlesme=self.c_sabit, yil=2027, ay=1).exists())

    def test_cancelled_lesson_is_not_paid_and_makeup_is_paid_once(self):
        self._lesson(self.p_ders, date(2026, 12, 2), attendance=TeacherAttendanceStatus.PENDING, status=SessionStatus.CANCELLED)
        self._lesson(self.p_ders, date(2026, 12, 9), kind=SessionKind.MAKEUP)
        h = self._prepare(self.c_ders)
        self.assertEqual(h.toplam_ders_saati, D('1'))
        self.assertEqual(h.ders_ucreti_toplam, D('450.00'))

    def test_lesson_rate_change_reprices_open_payroll_but_is_blocked_after_approval(self):
        for d in (2, 3):
            self._lesson(self.p_ders, date(2026, 12, d))
        h = self._prepare(self.c_ders)
        self.assertEqual(h.ders_ucreti_toplam, D('900.00'))
        SozlesmeService().update(self.c_ders.pk, {'ders_birim_ucret': D('500.00')})
        h.refresh_from_db()
        self.assertEqual(h.ders_basi_ucret, D('500.00'))
        self.assertEqual(h.ders_ucreti_toplam, D('1000.00'))  # 2 × 500

        approved, err = HakedisService().onayla(h.pk, user=self.user)
        self.assertIsNone(err, err)
        with self.assertRaisesMessage(ValueError, 'ders birim ücreti değiştirilemez'):
            SozlesmeService().update(self.c_ders.pk, {'ders_birim_ucret': D('600.00')})
        h.refresh_from_db()
        self.assertEqual(h.ders_ucreti_toplam, D('1000.00'))


# ═══════════════════════════════════════════════════════════════════════
#  Yaşam döngüsü ve bütünlük kuralları
# ═══════════════════════════════════════════════════════════════════════

class PayrollLifecycleTests(PayrollFixture):
    def test_duplicate_payroll_cannot_be_created(self):
        first = self._prepare(self.c_sabit)
        second = self._prepare(self.c_sabit)
        self.assertEqual(first.pk, second.pk)
        self._recalc()
        self._recalc()
        self.assertEqual(AylikHakedis.objects.filter(sozlesme=self.c_sabit, yil=2026, ay=12).count(), 1)
        with self.assertRaises(IntegrityError), transaction.atomic():
            AylikHakedis.objects.create(sozlesme=self.c_sabit, yil=2026, ay=12)

    def test_salary_change_after_approval_does_not_touch_locked_payroll(self):
        h = self._prepare(self.c_sabit)
        HakedisService().onayla(h.pk, user=self.user)
        plan = [
            {'sira_no': r.sira_no, 'baslangic_tarihi': r.baslangic_tarihi, 'bitis_tarihi': r.bitis_tarihi,
             'maas': D('35000.00') if (r.baslangic_tarihi.year, r.baslangic_tarihi.month) == (2026, 12) else r.maas}
            for r in self.c_sabit.maas_plani.order_by('sira_no')
        ]
        with self.assertRaisesMessage(ValueError, 'kilitlidir'):
            SozlesmeService().update(self.c_sabit.pk, {'maas_plani': plan})
        # Gelecek ay zammı serbesttir ve Aralık bordrosunu değiştirmez
        plan_future = [
            {**row, 'maas': D('35000.00') if (row['baslangic_tarihi'].year, row['baslangic_tarihi'].month) >= (2027, 1) else (
                D('30000.00'))}
            for row in plan
        ]
        SozlesmeService().update(self.c_sabit.pk, {'maas_plani': plan_future})
        self._recalc()
        h.refresh_from_db()
        self.assertEqual(h.sabit_maas, D('30000.00'))
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        jan = self._prepare(self.c_sabit, 2027, 1)
        self.assertEqual(jan.sabit_maas, D('35000.00'))

    def test_lesson_change_after_payment_never_changes_paid_payroll(self):
        self._lesson(self.p_ders, date(2026, 12, 2))
        h = self._prepare(self.c_ders)
        HakedisService().onayla(h.pk, user=self.user)
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            HakedisService().odendi_isaretle(h.pk, date(2026, 12, 31), user=self.user)
        self._lesson(self.p_ders, date(2026, 12, 3))  # ödeme sonrası yeni ders
        self._recalc()
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ODENDI)
        self.assertEqual(h.toplam_ders_saati, D('1'))
        self.assertEqual(h.net_hakedis, D('450.00'))
        kodlar = {k['kod'] for k in build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)['kontroller']}
        self.assertNotIn('YOKLAMA_FARKI', kodlar)

    def test_approval_is_blocked_when_attendance_changed_after_calculation(self):
        self._lesson(self.p_ders, date(2026, 12, 2))
        h = self._prepare(self.c_ders)
        self._lesson(self.p_ders, date(2026, 12, 3))
        approved, err = HakedisService().onayla(h.pk, user=self.user)
        self.assertIsNone(approved)
        self.assertIn('yeniden hesaplayın', err)
        checks = build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)
        drift = next(k for k in checks['kontroller'] if k['kod'] == 'YOKLAMA_FARKI')
        self.assertEqual(drift['seviye'], 'hata')
        self.assertEqual(drift['kayitlar'][0]['hakedis_id'], h.pk)
        self._recalc()
        approved, err = HakedisService().onayla(h.pk, user=self.user)
        self.assertIsNone(err)
        self.assertEqual(approved.net_hakedis, D('900.00'))

    def test_advance_is_deducted_once_and_stale_advance_is_cleared(self):
        h = self._prepare(self.c_sabit)
        grup = uuid.uuid4()
        AvansService().create_plan({
            'sozlesme_id': self.c_sabit.pk, 'grup_id': grup, 'tarih': date(2026, 12, 3),
            'tutar': D('5000.00'), 'mahsup_yil': 2026, 'mahsup_ay': 12,
        })
        for _ in range(3):
            self._recalc()
        h.refresh_from_db()
        self.assertEqual(h.avans, D('5000.00'))
        self.assertEqual(h.net_hakedis, D('25000.00'))
        # Aynı grup kimliğiyle ikinci istek yeni satır oluşturmaz
        with self.assertRaises(IntegrityError), transaction.atomic():
            AvansService().create_plan({
                'sozlesme_id': self.c_sabit.pk, 'grup_id': grup, 'tarih': date(2026, 12, 3),
                'tutar': D('5000.00'), 'mahsup_yil': 2026, 'mahsup_ay': 12,
            })
        self.assertEqual(AvansKaydi.objects.filter(grup_id=grup).count(), 1)
        # Kayıt dışı kalmış bayat avans: kontrol yakalar, onay engellenir, yeniden hesap düzeltir
        AylikHakedis.objects.filter(pk=h.pk).update(avans=D('7000.00'), net_hakedis=D('23000.00'))
        kodlar = {k['kod'] for k in build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)['kontroller']}
        self.assertIn('AVANS_TUTARSIZ', kodlar)
        _, err = HakedisService().onayla(h.pk)
        self.assertIn('avans', err.lower())
        self._recalc()
        h.refresh_from_db()
        self.assertEqual(h.avans, D('5000.00'))
        self.assertEqual(h.net_hakedis, D('25000.00'))

    def test_single_create_endpoint_cannot_overwrite_locked_or_reset_manual_items(self):
        h = self._prepare(self.c_sabit)
        HakedisService().update(h.pk, {'prim': D('800.00')})
        resp = self.client.post(
            f'{BASE}/hakedis/', data={'sozlesme_id': self.c_sabit.pk, 'yil': 2026, 'ay': 12},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(resp.status_code, 201, resp.content)
        h.refresh_from_db()
        self.assertEqual(h.prim, D('800.00'))  # gönderilmeyen kalem sıfırlanmadı
        HakedisService().onayla(h.pk)
        resp = self.client.post(
            f'{BASE}/hakedis/', data={'sozlesme_id': self.c_sabit.pk, 'yil': 2026, 'ay': 12, 'prim': 0},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        h.refresh_from_db()
        self.assertEqual(h.prim, D('800.00'))
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)

    def test_previous_period_debt_shows_as_carry_over_and_can_be_paid_now(self):
        nov = self._prepare(self.c_sabit, 2026, 11)
        HakedisService().onayla(nov.pk)
        dec = self._prepare(self.c_sabit)
        resp = self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        row = next(r for r in resp.json()['data'] if r['id'] == dec.pk)
        self.assertEqual(row['devreden_tutar'], 30000.0)
        self.assertEqual(row['devreden_adet'], 1)
        checks = build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)
        carry = next(k for k in checks['kontroller'] if k['kod'] == 'ONCEKI_DONEM_ACIK')
        self.assertEqual(carry['aksiyon'], {'tip': 'donem', 'yil': 2026, 'ay': 11})
        # Başka döneme ait satır kimliği bu dönemin listesini süzmez
        self.assertTrue(all(k['hakedis_id'] is None for k in carry['kayitlar']))
        # Kasım borcu Aralık tarihinde ödenir; bordro kendi döneminde kalır
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 20)):
            paid, err = HakedisService().odendi_isaretle(nov.pk, date(2026, 12, 20))
        self.assertIsNone(err)
        self.assertEqual((paid.yil, paid.ay, paid.odeme_tarihi), (2026, 11, date(2026, 12, 20)))
        resp = self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        row = next(r for r in resp.json()['data'] if r['id'] == dec.pk)
        self.assertEqual(row['devreden_tutar'], 0.0)

    def test_list_exposes_grouped_fields_and_independent_payment_status(self):
        self._recalc()
        resp = self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200)
        rows = {r['personel_ad']: r for r in resp.json()['data']}
        sabit = rows['Selin Sabit']
        self.assertEqual(sabit['gorev'], 'Muhasebe Uzmanı')
        self.assertEqual(rows['Deniz Dersli']['brans'], 'Fizik')
        self.assertEqual(rows['Kerem Karma']['gorev'], 'Öğretmen')  # görevlendirme rolünden
        self.assertEqual(sabit['odeme_durumu'], 'BEKLIYOR')
        self.assertEqual(sabit['kalan_tutar'], 30000.0)
        self.assertEqual(sabit['odenen_tutar'], 0.0)
        # Onay, ödeme durumunu değiştirmez
        HakedisService().onayla(sabit['id'])
        resp = self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        sabit = next(r for r in resp.json()['data'] if r['id'] == sabit['id'])
        self.assertEqual((sabit['durum'], sabit['odeme_durumu']), ('ONAYLANDI', 'BEKLIYOR'))
        # Net 0 satırın ödeme durumu "Ödeme yok"
        self.assertEqual(rows['Deniz Dersli']['odeme_durumu'], 'ODEME_YOK')

    def test_list_query_count_does_not_grow_with_rows(self):
        self._recalc()
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection) as small:
            self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        for i in range(6):
            p = self._person(f'Ek{i}', 'Personel')
            self._contract(p, SozlesmeTuru.TAM_ZAMANLI, salary=D('10000'))
        self._recalc()
        with CaptureQueriesContext(connection) as big:
            self.client.get(f'{BASE}/hakedis/', {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(AylikHakedis.objects.filter(yil=2026, ay=12).count(), 9)
        self.assertLessEqual(len(big.captured_queries), len(small.captured_queries) + 2)


# ═══════════════════════════════════════════════════════════════════════
#  Denetim izi
# ═══════════════════════════════════════════════════════════════════════

class PayrollAuditTrailTests(PayrollFixture):
    def test_every_change_is_recorded_with_diff_user_and_reason(self):
        self._recalc()
        h = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        resp = self.client.put(
            f'{BASE}/hakedis/{h.pk}/', data={'prim': '1200', 'duzeltme_nedeni': 'Ocak performans primi'},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        self.client.post(f'{BASE}/hakedis/{h.pk}/onayla/', content_type='application/json', **self.headers)
        self.client.post(f'{BASE}/hakedis/{h.pk}/onay-geri-al/', content_type='application/json', **self.headers)

        islemler = list(BordroIslemKaydi.objects.filter(hakedis=h).order_by('id').values_list('islem', flat=True))
        self.assertEqual(islemler, [
            BordroIslemTuru.OLUSTURMA, BordroIslemTuru.DUZELTME, BordroIslemTuru.ONAY, BordroIslemTuru.ONAY_GERI_AL,
        ])
        duzeltme = BordroIslemKaydi.objects.get(hakedis=h, islem=BordroIslemTuru.DUZELTME)
        self.assertEqual(duzeltme.kullanici, self.user)
        self.assertEqual(duzeltme.aciklama, 'Ocak performans primi')
        self.assertEqual(D(duzeltme.degisiklikler['prim'][1]), D('1200'))
        self.assertEqual(duzeltme.net_once, D('30000.00'))
        self.assertEqual(duzeltme.net_sonra, D('31200.00'))

        resp = self.client.get(f'{BASE}/hakedis/{h.pk}/gecmis/', **self.headers)
        data = resp.json()['data']
        self.assertEqual(data[0]['islem'], 'ONAY_GERI_AL')
        self.assertEqual(data[-1]['islem'], 'OLUSTURMA')
        prim = next(d for d in data if d['islem'] == 'DUZELTME')['degisiklikler']
        self.assertTrue(any(c['alan'] == 'prim' and c['etiket'] == 'Prim' for c in prim))
        self.assertEqual(data[0]['kullanici'], 'Muhasebe Sorumlusu')

    def test_no_op_recalculation_is_not_logged_and_deleted_payroll_history_survives(self):
        self._recalc()
        self._recalc()
        h = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        self.assertEqual(BordroIslemKaydi.objects.filter(hakedis=h).count(), 1)
        pk, sozlesme_id = h.pk, h.sozlesme_id
        resp = self.client.delete(f'{BASE}/hakedis/{pk}/', **self.headers)
        self.assertIn(resp.status_code, (200, 204))
        kayitlar = BordroIslemKaydi.objects.filter(sozlesme_id=sozlesme_id, yil=2026, ay=12)
        self.assertEqual(set(kayitlar.values_list('islem', flat=True)), {'OLUSTURMA', 'SILME'})
        self.assertTrue(all(k.hakedis_id is None for k in kayitlar))

    def test_history_endpoint_is_scoped_to_active_branch(self):
        p = Personel.objects.create(kurum=self.kurum, sube=self.sube_b, ad='Diğer', soyad='Şube')
        c = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube_b, egitim_yili=self.ey, personel=p,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30), net_maas=D('1000'),
        )
        other = AylikHakedis.objects.create(sozlesme=c, yil=2026, ay=12)
        resp = self.client.get(f'{BASE}/hakedis/{other.pk}/gecmis/', **self.headers)
        self.assertEqual(resp.status_code, 403)


# ═══════════════════════════════════════════════════════════════════════
#  Ön kontroller ve yetkilendirme
# ═══════════════════════════════════════════════════════════════════════

class PayrollChecksTests(PayrollFixture):
    def test_checks_detect_missing_salary_rate_payroll_negative_iban_and_anomaly(self):
        # Maaş planı olmayan tam zamanlı
        p = self._person('Maaşsız', 'Personel')
        c_no_salary = self._contract(p, SozlesmeTuru.TAM_ZAMANLI, salary=None)
        # Ücretsiz ders ücretli
        p2 = self._person('Ücretsiz', 'Öğretmen')
        c_no_rate = self._contract(p2, SozlesmeTuru.DERS_UCRETLI, salary=None, rate=D('0'))
        self._recalc()
        # IBAN'sız, pozitif netli personel
        p4 = self._person('Ibansız', 'Kişi')
        self._contract(p4, SozlesmeTuru.TAM_ZAMANLI, salary=D('8000'))
        self._recalc()
        # Bordrosu olmayan yeni sözleşme (hesaplamadan sonra)
        p3 = self._person('Bordrosuz', 'Kişi')
        self._contract(p3, SozlesmeTuru.TAM_ZAMANLI, salary=D('9000'))
        # Negatif net
        h_karma = AylikHakedis.objects.get(sozlesme=self.c_karma, yil=2026, ay=12)
        HakedisService().update(h_karma.pk, {'kesintiler': D('25000.00')})
        # Olağan dışı değişim: Kasım 30.000 → Aralık 30.000 + 15.000 prim
        nov = self._prepare(self.c_sabit, 2026, 11)
        HakedisService().onayla(nov.pk)
        h_sabit = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        HakedisService().update(h_sabit.pk, {'prim': D('15000.00')})

        resp = self.client.get(f'{BASE}/hakedis/kontroller/', {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()['data']
        by_kod = {k['kod']: k for k in data['kontroller']}
        self.assertEqual(by_kod['MAAS_TANIMSIZ']['seviye'], 'hata')
        self.assertEqual(by_kod['MAAS_TANIMSIZ']['kayitlar'][0]['sozlesme_id'], c_no_salary.pk)
        self.assertEqual(by_kod['DERS_UCRETI_TANIMSIZ']['kayitlar'][0]['sozlesme_id'], c_no_rate.pk)
        self.assertEqual(by_kod['BORDRO_EKSIK']['kayitlar'][0]['personel_ad'], 'Bordrosuz Kişi')
        self.assertEqual(by_kod['BORDRO_EKSIK']['aksiyon']['tip'], 'hesapla')
        self.assertEqual(by_kod['NEGATIF_NET']['kayitlar'][0]['hakedis_id'], h_karma.pk)
        self.assertIn('+50%', by_kod['OLAGANDISI_DEGISIM']['kayitlar'][0]['detay'])
        iban_people = {k['personel_ad'] for k in by_kod['IBAN_EKSIK']['kayitlar']}
        self.assertIn('Ibansız Kişi', iban_people)
        self.assertNotIn('Maaşsız Personel', iban_people)  # net 0 → ödeme yok
        self.assertNotIn('Selin Sabit', iban_people)
        # Önem sırası: hatalar önce
        seviyeler = [k['seviye'] for k in data['kontroller']]
        self.assertEqual(seviyeler, sorted(seviyeler, key={'hata': 0, 'uyari': 1, 'bilgi': 2}.get))
        self.assertTrue(any(b['kod'] == 'NEGATIF_NET' for b in data['satir_bulgulari'][str(h_karma.pk)]))
        self.assertTrue(by_kod['NEGATIF_NET']['onay_engeli'])
        self.assertFalse(by_kod['IBAN_EKSIK']['onay_engeli'])

    def test_missing_attendance_is_reported(self):
        self._recalc()
        self._lesson(self.p_ders, date(2026, 12, 2), attendance=TeacherAttendanceStatus.PENDING, status=SessionStatus.SCHEDULED)
        with mock.patch('apps.personel.application.payroll_checks.timezone.localdate', return_value=date(2026, 12, 31)):
            data = build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)
        eksik = next(k for k in data['kontroller'] if k['kod'] == 'YOKLAMA_EKSIK')
        self.assertIn('1 dersin', eksik['kayitlar'][0]['detay'])

    def test_payroll_endpoints_require_personel_manage(self):
        viewer = User.objects.create_user('izleyici_rd', 'iz@test.com', 'pass')
        role, _ = Role.objects.get_or_create(code='rd_viewer', defaults={'name': 'Viewer', 'level': 10, 'is_system_role': True})
        perm, _ = Permission.objects.get_or_create(
            code='personel.read', defaults={'name': 'personel.read', 'module': 'personel', 'permission_type': 'read'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.update_or_create(user=viewer, defaults={'role': role, 'kurum': self.kurum})
        self._recalc()
        h = AylikHakedis.objects.filter(yil=2026, ay=12).first()
        c = Client()
        c.force_login(viewer)
        for url in (
            f'{BASE}/hakedis/kontroller/?yil=2026&ay=12',
            f'{BASE}/hakedis/{h.pk}/gecmis/',
            f'{BASE}/hakedis/liste-excel/?yil=2026&ay=12',
        ):
            self.assertEqual(c.get(url, **self.headers).status_code, 403, url)
        self.assertEqual(
            c.post(f'{BASE}/hakedis/{h.pk}/onayla/', content_type='application/json', **self.headers).status_code, 403,
        )

    def test_list_excel_contains_all_rows_and_totals(self):
        self._recalc()
        c_iptal = self._contract(self._person('İptal', 'Kişi'), SozlesmeTuru.TAM_ZAMANLI, salary=D('5000'))
        AylikHakedis.objects.create(
            sozlesme=c_iptal, yil=2026, ay=12, sabit_maas=D('5000'),
            brut_toplam=D('5000'), net_hakedis=D('5000'), durum=HakedisDurumu.IPTAL,
        )
        resp = self.client.get(f'{BASE}/hakedis/liste-excel/', {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200, resp.content[:300])
        wb = load_workbook(BytesIO(resp.content))
        ws = wb.active
        text = ' '.join(str(c.value) for row in ws.iter_rows() for c in row if c.value is not None)
        for name in ('Selin Sabit', 'Deniz Dersli', 'Kerem Karma', 'Net Ödenecek', 'Önceki Dönem Açık'):
            self.assertIn(name, text)
        self.assertNotIn('İptal Kişi', text)

    def test_put_validation_rejects_invalid_money_and_allows_null_notes(self):
        self._recalc()
        h = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        for bad in ('abc', True, 'NaN', 'Infinity'):
            r = self.client.put(
                f'{BASE}/hakedis/{h.pk}/', data={'prim': bad},
                content_type='application/json', **self.headers,
            )
            self.assertEqual(r.status_code, 400, bad)
        ok = self.client.put(
            f'{BASE}/hakedis/{h.pk}/', data={'notlar': None, 'prim': '100'},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(ok.status_code, 200, ok.content)
        h.refresh_from_db()
        self.assertEqual((h.notlar, h.prim), ('', D('100.00')))

    def test_avans_update_and_delete_record_user_in_audit(self):
        self._recalc()
        h = AylikHakedis.objects.get(sozlesme=self.c_sabit, yil=2026, ay=12)
        [av] = AvansService().create_plan({
            'sozlesme_id': self.c_sabit.pk, 'tarih': date(2026, 12, 2),
            'tutar': D('1500.00'), 'mahsup_yil': 2026, 'mahsup_ay': 12,
        })
        r_put = self.client.put(
            f'{BASE}/avans/{av.pk}/', data={'tutar': '2000.00'},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(r_put.status_code, 200, r_put.content)
        r_del = self.client.delete(f'{BASE}/avans/{av.pk}/', **self.headers)
        self.assertEqual(r_del.status_code, 204)
        logs = list(BordroIslemKaydi.objects.filter(hakedis=h, islem=BordroIslemTuru.AVANS).order_by('id'))
        self.assertGreaterEqual(len(logs), 3)
        self.assertEqual(logs[-2].kullanici, self.user)
        self.assertEqual(logs[-1].kullanici, self.user)

    def test_checks_cover_terminated_without_date_and_multi_contract_private_lessons(self):
        p = self._person('Fesih', 'Tarihsiz')
        c_no_date = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=p,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.FESHEDILDI,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2026, 12, 20),
            fesih_tarihi=None, net_maas=D('5000'),
        )
        self._recalc()
        # İkinci sözleşme: önce ilk sözleşme feshedilir (Aralık 1-10), ardından yeni sözleşme başlar (Aralık 11-31)
        with mock.patch('apps.personel.application.sozlesme_service.timezone.localdate', return_value=date(2026, 12, 31)):
            _, err = SozlesmeService().durum_degistir(
                self.c_ders.pk, SozlesmeDurumu.FESHEDILDI, fesih_sebebi='Tarife geçişi', fesih_tarihi=date(2026, 12, 10),
            )
        self.assertIsNone(err)
        c_two = self._contract(self.p_ders, SozlesmeTuru.DERS_UCRETLI, salary=None, rate=D('500'))
        c_two.baslangic_tarihi = date(2026, 12, 11)
        c_two.save(update_fields=['baslangic_tarihi'])
        self._recalc()
        h1 = AylikHakedis.objects.get(sozlesme=self.c_ders, yil=2026, ay=12)
        h2 = AylikHakedis.objects.get(sozlesme=c_two, yil=2026, ay=12)

        from apps.ogrenci.domain.models import Ogrenci
        from apps.ozel_ders.domain.models import BirebirDersOturumu, BirebirHakedis, HakedisDurumu as BD
        ogrenci = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad='Test', soyad='Ogr', aktif_mi=True)
        ders_od = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Geometri', kod='geo')
        oturum = BirebirDersOturumu.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            ogrenci=ogrenci, ogretmen=self.p_ders, ders=ders_od,
            session_date=date(2026, 12, 15), start_time=time(16, 0), end_time=time(17, 0),
            durum='ISLENDI', is_active=True,
        )
        BirebirHakedis.objects.create(
            oturum=oturum, ogretmen=self.p_ders, ders=ders_od,
            tarih=date(2026, 12, 15), sure_dk=60, birim_ucret=D('500'),
            tutar=D('500'), durum=BD.ONAYLANDI, hesap_detayi={'sozlesme_id': c_two.pk},
        )
        # Tarihsiz feshi de kapsar; özel ders yalnız ikinci sözleşmeyi engeller
        c_no_date.refresh_from_db()
        AylikHakedis.objects.filter(sozlesme=c_no_date, yil=2026, ay=12).delete()
        data = build_payroll_checks(self.kurum.pk, self.sube.pk, self.ey.pk, 2026, 12)
        by_kod = {k['kod']: k for k in data['kontroller']}
        self.assertTrue(any(k['sozlesme_id'] == c_no_date.pk for k in by_kod['BORDRO_EKSIK']['kayitlar']))
        self.assertFalse(any(b['kod'] == 'OZEL_DERS_AKTARILMADI' for b in data['satir_bulgulari'].get(str(h1.pk), [])))
        self.assertTrue(any(b['kod'] == 'OZEL_DERS_AKTARILMADI' for b in data['satir_bulgulari'][str(h2.pk)]))


# ═══════════════════════════════════════════════════════════════════════
#  Finans entegrasyonu senaryoları (Model A)
# ═══════════════════════════════════════════════════════════════════════

class PayrollFinanceScenarioTests(TestCase):
    setUp = finance_fixtures.PayrollFinanceModelATest.setUp
    _contract = finance_fixtures.PayrollFinanceModelATest._contract
    _hakedis = finance_fixtures.PayrollFinanceModelATest._hakedis
    _bakiye = finance_fixtures.PayrollFinanceModelATest._bakiye

    def _pay(self, h, lines):
        return self.client.post(
            f'{BASE}/hakedis/{h.pk}/odendi/',
            data={'odeme_tarihi': '2025-09-30', 'gider_kategorisi_id': self.kategori.pk, 'odemeler': lines},
            content_type='application/json', **self.headers,
        )

    def _kasa(self, tutar):
        return [{'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': str(tutar)}]

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_same_payment_twice_and_partial_amount_are_rejected(self):
        h = self._hakedis(sabit_maas=D('40000.00'))
        self.assertEqual(self._pay(h, self._kasa('39999.99')).status_code, 400)  # kısmi ödeme yok
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(self._pay(h, self._kasa('40000.00')).status_code, 200)
        self.assertEqual(self._pay(h, self._kasa('40000.00')).status_code, 400)
        self.assertEqual(GiderKaydi.objects.count(), 1)
        self.assertEqual(self._bakiye(self.kasa.pk), D('-40000.00'))
        log = BordroIslemKaydi.objects.get(hakedis=h, islem=BordroIslemTuru.ODEME)
        self.assertEqual(log.net_sonra, D('40000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_recalculation_after_payment_keeps_payment_records(self):
        c = self._contract()
        h = self._hakedis(sozlesme=c, sabit_maas=D('30000.00'))
        self._pay(h, self._kasa('30000.00'))
        gider_id = AylikHakedis.objects.get(pk=h.pk).finans_gider_id
        resp = self.client.post(
            f'{BASE}/hakedis/toplu-olustur/', data={'yil': 2025, 'ay': 9},
            content_type='application/json', **self.headers,
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        h.refresh_from_db()
        self.assertEqual((h.durum, h.finans_gider_id, h.net_hakedis), (HakedisDurumu.ODENDI, gider_id, D('30000.00')))
        self.assertEqual(self._bakiye(self.kasa.pk), D('-30000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_payment_cancel_restores_balance_and_is_audited(self):
        h = self._hakedis(sabit_maas=D('12000.00'))
        self._pay(h, self._kasa('12000.00'))
        resp = self.client.post(f'{BASE}/hakedis/{h.pk}/odeme-iptal/', content_type='application/json', **self.headers)
        self.assertEqual(resp.status_code, 200, resp.content)
        h.refresh_from_db()
        self.assertEqual((h.durum, h.finans_gider_id), (HakedisDurumu.ONAYLANDI, None))
        self.assertEqual(self._bakiye(self.kasa.pk), D('0.00'))
        self.assertTrue(BordroIslemKaydi.objects.filter(hakedis=h, islem=BordroIslemTuru.ODEME_IPTAL).exists())
        # İptal sonrası yeniden ödeme tek kez düşer
        self.assertEqual(self._pay(h, self._kasa('12000.00')).status_code, 200)
        self.assertEqual(self._bakiye(self.kasa.pk), D('-12000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_bulk_payment_with_one_failing_row_changes_nothing(self):
        h1 = self._hakedis(sabit_maas=D('10000.00'))
        h2 = self._hakedis(sozlesme=self._contract(personel=self.personel_2), sabit_maas=D('20000.00'))
        resp = self.client.post(
            f'{BASE}/hakedis/toplu-odendi/',
            data={
                'odeme_tarihi': '2025-09-30', 'gider_kategorisi_id': self.kategori.pk,
                'items': [
                    {'hakedis_id': h1.pk, 'odemeler': self._kasa('10000.00')},
                    {'hakedis_id': h2.pk, 'odemeler': self._kasa('19000.00')},  # hatalı toplam
                ],
            },
            content_type='application/json', **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        for h in (h1, h2):
            h.refresh_from_db()
            self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(self._bakiye(self.kasa.pk), D('0.00'))
        self.assertFalse(BordroIslemKaydi.objects.filter(islem=BordroIslemTuru.ODEME).exists())

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_connection_drop_during_payment_rolls_back_and_retry_pays_once(self):
        h = self._hakedis(sabit_maas=D('15000.00'))
        from apps.finans.application.gider_odeme_service import GiderOdemeService
        original = GiderOdemeService.odeme_yap
        with mock.patch.object(GiderOdemeService, 'odeme_yap', side_effect=ConnectionError('bağlantı koptu')):
            with self.assertRaises(ConnectionError):
                with transaction.atomic():
                    pay_hakedis_with_finance(
                        {'kurum_id': self.kurum.pk, 'sube_id': self.sube_a.pk, 'egitim_yili_id': self.yil.pk},
                        h.pk,
                        {'odeme_tarihi': '2025-09-30', 'gider_kategorisi_id': self.kategori.pk, 'odemeler': self._kasa('15000.00')},
                        user=User.objects.get(pk=self.user.pk),
                    )
        h.refresh_from_db()
        self.assertEqual((h.durum, h.finans_gider_id), (HakedisDurumu.ONAYLANDI, None))
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(self._bakiye(self.kasa.pk), D('0.00'))
        self.assertIs(GiderOdemeService.odeme_yap, original)
        self.assertEqual(self._pay(h, self._kasa('15000.00')).status_code, 200)
        self.assertEqual(self._bakiye(self.kasa.pk), D('-15000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_payroll_cash_expense_and_report_totals_reconcile(self):
        h1 = self._hakedis(sabit_maas=D('18000.00'), kesintiler=D('500.00'))
        h2 = self._hakedis(sozlesme=self._contract(personel=self.personel_2), sabit_maas=D('22000.00'))
        self._pay(h1, self._kasa('17500.00'))
        self._pay(h2, [
            {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '12000.00'},
            {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '10000.00'},
        ])
        bordro_net = sum((h.net_hakedis for h in AylikHakedis.objects.filter(durum=HakedisDurumu.ODENDI)), D('0'))
        cari = CariHesap.objects.get(sube=self.sube_a, hesap_kodu=PERSONEL_MAAS_CARI_KODU)
        gider_net = sum((g.net_tutar for g in GiderKaydi.objects.filter(cari_hesap=cari)), D('0'))
        kasa_banka = -(self._bakiye(self.kasa.pk) + self._bakiye(self.banka.pk))
        rapor = self.client.get(f'{BASE}/rapor/yillik/', {'yil': 2025}, **self.headers).json()['data']
        eylul = next(a for a in rapor['aylik'] if a['ay'] == 9)
        expected = D('17500.00') + D('22000.00')
        self.assertEqual(bordro_net, expected)
        self.assertEqual(gider_net, expected)
        self.assertEqual(kasa_banka, expected)
        self.assertEqual(D(str(eylul['net_toplam'])), expected)
        # Tutarlılık kontrolü temiz: finans ve bordro aynı
        kodlar = {k['kod'] for k in build_payroll_checks(self.kurum.pk, self.sube_a.pk, self.yil.pk, 2025, 9)['kontroller']}
        self.assertNotIn('ODEME_TUTARSIZ', kodlar)
        self.assertNotIn('FINANS_BAGLANTISI_YOK', kodlar)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_checks_flag_paid_without_finance_and_cancelled_expense(self):
        unlinked = self._hakedis(sabit_maas=D('5000.00'), durum=HakedisDurumu.ODENDI)
        h = self._hakedis(sozlesme=self._contract(personel=self.personel_2), sabit_maas=D('7000.00'))
        self._pay(h, self._kasa('7000.00'))
        h.refresh_from_db()
        GiderKaydi.objects.filter(pk=h.finans_gider_id).update(durum='iptal')
        by_kod = {k['kod']: k for k in build_payroll_checks(self.kurum.pk, self.sube_a.pk, self.yil.pk, 2025, 9)['kontroller']}
        self.assertEqual(by_kod['FINANS_BAGLANTISI_YOK']['kayitlar'][0]['hakedis_id'], unlinked.pk)
        self.assertEqual(by_kod['ODEME_TUTARSIZ']['kayitlar'][0]['hakedis_id'], h.pk)
        self.assertEqual(by_kod['ODEME_TUTARSIZ']['seviye'], 'hata')


class PayrollConcurrentPaymentTest(TransactionTestCase):
    """İki yönetici aynı bordroyu aynı anda öder: yalnız biri başarılı olur, kasa bir kez düşer."""

    setUp = finance_fixtures.PayrollFinanceModelATest.setUp
    _contract = finance_fixtures.PayrollFinanceModelATest._contract
    _hakedis = finance_fixtures.PayrollFinanceModelATest._hakedis
    _bakiye = finance_fixtures.PayrollFinanceModelATest._bakiye

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_two_admins_paying_simultaneously(self):
        h = self._hakedis(sabit_maas=D('25000.00'))
        ctx = {'kurum_id': self.kurum.pk, 'sube_id': self.sube_a.pk, 'egitim_yili_id': self.yil.pk}
        body = {
            'odeme_tarihi': '2025-09-30', 'gider_kategorisi_id': self.kategori.pk,
            'odemeler': [{'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '25000.00'}],
        }
        barrier = Barrier(2)
        user_id = self.user.pk

        def pay():
            close_old_connections()
            try:
                with connections['default'].cursor() as cursor:
                    cursor.execute("SET statement_timeout = '15s'")
                user = User.objects.get(pk=user_id)
                barrier.wait(timeout=10)
                try:
                    pay_hakedis_with_finance(ctx, h.pk, body, user=user)
                    return 'ok'
                except ValueError as exc:
                    return f'err:{exc}'
            finally:
                connections['default'].close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: pay(), range(2)))
        self.assertEqual(results.count('ok'), 1, results)
        self.assertEqual(GiderKaydi.objects.count(), 1)
        self.assertEqual(self._bakiye(self.kasa.pk), D('-25000.00'))
        self.assertEqual(BordroIslemKaydi.objects.filter(hakedis_id=h.pk, islem=BordroIslemTuru.ODEME).count(), 1)


class PayrollFeedbackFollowupTests(TestCase):
    """Son kullanıcı geri bildirimlerinin backend güvenceleri: pasif hesaplar + ödeme geçmişi API/PDF."""

    setUp = finance_fixtures.PayrollFinanceModelATest.setUp
    _contract = finance_fixtures.PayrollFinanceModelATest._contract
    _hakedis = finance_fixtures.PayrollFinanceModelATest._hakedis
    _pay = PayrollFinanceScenarioTests._pay
    _kasa = PayrollFinanceScenarioTests._kasa

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_odeme_secenekleri_excludes_passive_deleted_and_unusable_accounts(self):
        from apps.finans.domain.financial_account import MaliHesap
        from apps.finans.domain.gider_kategorisi import GiderKategorisi
        from apps.finans.domain.payment_method import OdemeYontemi

        pasif_hesap = MaliHesap.objects.create(sube=self.sube_a, ad='Pasif Banka', tip='banka', aktif_mi=False)
        OdemeYontemi.objects.create(kurum=self.kurum, mali_hesap=pasif_hesap, ad='Pasif Havale', tip='havale_eft', aktif_mi=True)

        silinen_hesap = MaliHesap.objects.create(sube=self.sube_a, ad='Silinen Kasa', tip='kasa', aktif_mi=True, silindi_mi=True)
        OdemeYontemi.objects.create(kurum=self.kurum, mali_hesap=silinen_hesap, ad='Silinen Nakit', tip='nakit', aktif_mi=True)

        yontemsiz_hesap = MaliHesap.objects.create(sube=self.sube_a, ad='Yöntemi Pasif Banka', tip='banka', aktif_mi=True)
        OdemeYontemi.objects.create(kurum=self.kurum, mali_hesap=yontemsiz_hesap, ad='Kapalı Havale', tip='havale_eft', aktif_mi=False)

        pasif_kat = GiderKategorisi.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Pasif Kategori', aktif_mi=False)

        resp = self.client.get(f'{BASE}/finans/odeme-secenekleri/', **self.headers)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()['data']
        hesap_ids = {h['id'] for h in data['mali_hesaplar']}
        yontem_hesap_ids = {y['mali_hesap_id'] for y in data['odeme_yontemleri']}
        kat_ids = {k['id'] for k in data['gider_kategorileri']}

        self.assertEqual(hesap_ids, {self.kasa.pk, self.banka.pk})
        self.assertEqual(yontem_hesap_ids, {self.kasa.pk, self.banka.pk})
        self.assertNotIn(pasif_hesap.pk, hesap_ids)
        self.assertNotIn(silinen_hesap.pk, hesap_ids)
        self.assertNotIn(yontemsiz_hesap.pk, hesap_ids)
        self.assertNotIn(pasif_kat.pk, kat_ids)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_odeme_gecmisi_api_and_pdfs_include_summary_contract_and_accounts(self):
        from apps.personel.application.payroll_pdf_html import build_odeme_gecmisi_html
        from apps.personel.domain.models import Personel

        Personel.objects.filter(pk=self.personel_home_a.pk).update(
            iban='TR330006100519786457841326',
            iban_ad='Ayşe',
            iban_soyad='Demir',
        )
        contract = self._contract(brans_snapshot='Matematik', gorev_snapshot='Öğretmen')
        AvansKaydi.objects.create(
            sozlesme=contract,
            tarih=date(2025, 9, 5),
            tutar=D('2000.00'),
            aciklama='Eylül okul açılışı avansı',
            mahsup_yil=2025,
            mahsup_ay=9,
        )
        AvansKaydi.objects.create(
            sozlesme=contract,
            tarih=date(2025, 10, 2),
            tutar=D('1500.00'),
            aciklama='Kasım avansı',
            mahsup_yil=2025,
            mahsup_ay=11,
        )
        h_sep = self._hakedis(sozlesme=contract, sabit_maas=D('25000.00'), avans=D('2000.00'), yil=2025, ay=9)
        self._pay(h_sep, self._kasa('23000.00'))
        h_oct = self._hakedis(sozlesme=contract, sabit_maas=D('25000.00'), yil=2025, ay=10)

        api_resp = self.client.get(f'{BASE}/personel/{self.personel_home_a.pk}/odeme-gecmisi/', **self.headers)
        self.assertEqual(api_resp.status_code, 200)
        payload = api_resp.json()['data']
        self.assertEqual(payload['personel']['brans'], 'Matematik')
        self.assertEqual(payload['personel']['gorev'], 'Öğretmen')
        self.assertEqual(payload['personel']['iban'], 'TR33 0006 1005 1978 6457 8413 26')
        self.assertFalse(payload['personel']['eksik_iban'])
        self.assertEqual(len(payload['sozlesmeler']), 1)
        self.assertEqual(payload['sozlesmeler'][0]['id'], contract.pk)
        self.assertEqual(payload['ozet']['toplam_odenen'], 23000.0)
        self.assertEqual(payload['ozet']['toplam_odenecek'], 25000.0)
        self.assertEqual(payload['ozet']['toplam_sabit_maas'], 50000.0)
        self.assertEqual(payload['ozet']['kalan_avans'], 1500.0)
        self.assertEqual(payload['ozet']['bekleyen_ay'], 1)
        avans_sep = next(a for a in payload['avanslar'] if a['mahsup_ay'] == 9)
        self.assertEqual(avans_sep['mahsup_durum'], 'ODENDI')

        self.personel_home_a.refresh_from_db()
        h_sep.refresh_from_db()
        html_ozet = build_odeme_gecmisi_html(
            self.personel_home_a,
            self.yil,
            [h_oct, h_sep],
            list(AvansKaydi.objects.filter(sozlesme=contract).order_by('-tarih')),
            {h_sep.pk: [{'hesap_ad': 'Nakit Kasa', 'hesap_turu': 'kasa', 'hesap_turu_ad': 'Kasa', 'yontem_ad': 'Nakit', 'tutar': 23000.0}]},
            sozlesmeler=[contract],
            detailed=False,
        )
        self.assertIn('Personel Ödeme Geçmişi', html_ozet)
        self.assertIn('Matematik · Öğretmen', html_ozet)
        self.assertIn('Nakit Kasa', html_ozet)
        self.assertIn('TOPLAM (2 ay)', html_ozet)
        self.assertIn('Bekleyen avans', html_ozet)

        with mock.patch('shared.export.pdf_export_service.PdfExportService.render_bytes', return_value=b'%PDF-1.4\n%stub\n') as pdf_mock:
            ozet_pdf = self.client.get(f'{BASE}/personel/{self.personel_home_a.pk}/odeme-gecmisi/pdf/?rapor=ozet', **self.headers)
            detay_pdf = self.client.get(f'{BASE}/personel/{self.personel_home_a.pk}/odeme-gecmisi/pdf/?rapor=detay', **self.headers)
        self.assertEqual(ozet_pdf.status_code, 200)
        self.assertEqual(detay_pdf.status_code, 200)
        self.assertEqual(ozet_pdf['Content-Type'], 'application/pdf')
        self.assertTrue(ozet_pdf.content.startswith(b'%PDF-'))
        self.assertEqual(pdf_mock.call_count, 2)
        detay_html_arg = pdf_mock.call_args_list[1].args[0]
        self.assertIn('page-break', detay_html_arg)
        self.assertIn('Ödeme Geçmişi ve Bordro Dökümü', detay_html_arg)

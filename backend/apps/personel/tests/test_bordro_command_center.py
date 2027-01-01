"""Maaş Bordrosu Komuta Merkezi regresyon testleri."""
from datetime import date, time
from decimal import Decimal
from io import BytesIO

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.urls import reverse
from openpyxl import load_workbook

from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirHakedis,
    HakedisDurumu as BirebirDurum,
    OturumDurumu,
)
from apps.personel.application.sozlesme_service import HakedisService
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.personel.domain.sozlesme_models import (
    AylikHakedis,
    HakedisDurumu,
    MaasPlaniSatiri,
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class BordroCommandCenterTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Bordro Kurum', kod='BRK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='BRK-M')
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)

        self.user = User.objects.create_user('bordro_cmd', 'bordro_cmd@test.com', 'pass')
        role, _ = Role.objects.get_or_create(
            code='bordro_cmd_role',
            defaults={'name': 'Bordro Cmd Role', 'level': 100, 'is_system_role': True},
        )
        perm, _ = Permission.objects.get_or_create(
            code='personel.manage',
            defaults={'name': 'personel.manage', 'module': 'personel', 'permission_type': 'manage'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.update_or_create(user=self.user, defaults={'role': role, 'kurum': self.kurum})

        self.actor = Personel.objects.create(
            user=self.user, kurum=self.kurum, sube=self.sube, ad='Yetkili', soyad='Admin', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.actor, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey, aktif_mi=True,
        )

        self.p1 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayse', soyad='Bir',
            iban='TR330006100519786457841326', iban_ad='Ayse', iban_soyad='Bir', aktif_mi=True,
        )
        self.p2 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mehmet', soyad='Iki', aktif_mi=True,
        )
        self.p3 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Zeynep', soyad='Uc', aktif_mi=True,
        )
        for p in (self.p1, self.p2, self.p3):
            PersonelGorevlendirme.objects.create(
                personel=p, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey, aktif_mi=True,
            )

        self.c1 = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=self.p1,
            sozlesme_turu=SozlesmeTuru.KARMA, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 12, 10), bitis_tarihi=date(2027, 6, 30),
            net_maas=Decimal('20000.00'),
        )
        MaasPlaniSatiri.objects.create(
            sozlesme=self.c1, sira_no=1,
            baslangic_tarihi=date(2026, 12, 10), bitis_tarihi=date(2026, 12, 31),
            calisilan_gun=22, maas=Decimal('20000.00'),
        )
        self.c2 = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=self.p2,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30),
            net_maas=Decimal('10000.00'),
        )
        self.c3 = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, personel=self.p3,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30),
            net_maas=Decimal('15000.00'),
        )

        # Previous month payroll for MoM stats comparison
        AylikHakedis.objects.create(
            sozlesme=self.c2, yil=2026, ay=11,
            sabit_maas=Decimal('10000.00'), brut_toplam=Decimal('10000.00'), net_hakedis=Decimal('10000.00'),
            durum=HakedisDurumu.ODENDI, odeme_tarihi=date(2026, 11, 30),
        )

        self.h1 = AylikHakedis.objects.create(
            sozlesme=self.c1, yil=2026, ay=12,
            sabit_maas=Decimal('20000.00'), prim=Decimal('1000.00'), avans=Decimal('500.00'),
            kesintiler=Decimal('200.00'), brut_toplam=Decimal('21000.00'), net_hakedis=Decimal('20300.00'),
            durum=HakedisDurumu.HESAPLANDI,
        )
        self.h2 = AylikHakedis.objects.create(
            sozlesme=self.c2, yil=2026, ay=12,
            sabit_maas=Decimal('10000.00'), avans=Decimal('10000.00'),
            brut_toplam=Decimal('10000.00'), net_hakedis=Decimal('0.00'),
            durum=HakedisDurumu.HESAPLANDI,
        )
        self.h3 = AylikHakedis.objects.create(
            sozlesme=self.c3, yil=2026, ay=12,
            sabit_maas=Decimal('15000.00'), brut_toplam=Decimal('15000.00'), net_hakedis=Decimal('15000.00'),
            durum=HakedisDurumu.IPTAL,
        )

        # Schedule cell on Monday for p1 -> Dec 10..31, 2026 has 3 Mondays (14, 21, 28)
        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='11', sira=1)
        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Matematik', kod='mat')
        sinif = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, ad='11/A',
            sinif_seviyesi=seviye, aktif_mi=True,
        )
        term = Term.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            name='Güz', code='GUZ', start_date=date(2026, 9, 1), end_date=date(2027, 1, 31), is_active=True,
        )
        tpl = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube, name='TPL')
        cycle = WeeklyCycle.objects.create(kurum=self.kurum, sube=self.sube, schedule_template=tpl, name='CYC', is_active=True)
        wd = WeeklyDay.objects.create(
            weekly_cycle=cycle, schedule_template=tpl, day_of_week=DayOfWeek.MONDAY, name='Pazartesi', order=1,
        )
        slot = TimeSlot.objects.create(
            schedule_template=tpl, slot_type=SlotType.LESSON, name='1. Ders',
            start_time=time(9, 0), end_time=time(9, 40), order=1,
        )
        ver = ScheduleVersion.objects.create(
            egitim_yili=self.ey, term=term, schedule_template=tpl, weekly_cycle=cycle, name='V1', is_active=True,
        )
        ProgramGridCell.objects.create(
            schedule_template=tpl, weekly_cycle=cycle, schedule_version=ver,
            weekly_day=wd, timeslot=slot, sinif=sinif, ders=ders, ogretmen=self.p1,
            status=CellStatus.FILLED, is_active=True,
        )

        # Pending special lesson sessions for p1 in Dec 2026
        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube,
            ad='Test', soyad='Ogrenci', aktif_mi=True,
        )
        s_onayli = BirebirDersOturumu.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            session_date=date(2026, 12, 15), start_time=time(16, 0), end_time=time(17, 0),
            ogrenci=ogrenci, ders=ders, ogretmen=self.p1, durum=OturumDurumu.ISLENDI, is_active=True,
        )
        BirebirHakedis.objects.create(
            oturum=s_onayli, ogretmen=self.p1, ders=ders, tarih=date(2026, 12, 15),
            sure_dk=60, birim_ucret=Decimal('500.00'), tutar=Decimal('500.00'), durum=BirebirDurum.ONAYLANDI,
        )
        s_taslak = BirebirDersOturumu.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            session_date=date(2026, 12, 16), start_time=time(16, 0), end_time=time(17, 0),
            ogrenci=ogrenci, ders=ders, ogretmen=self.p1, durum=OturumDurumu.ISLENDI, is_active=True,
        )
        BirebirHakedis.objects.create(
            oturum=s_taslak, ogretmen=self.p1, ders=ders, tarih=date(2026, 12, 16),
            sure_dk=60, birim_ucret=Decimal('400.00'), tutar=Decimal('400.00'), durum=BirebirDurum.TASLAK,
        )
        # No BirebirHakedis row yet -> counts as inceleme_adet
        BirebirDersOturumu.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            session_date=date(2026, 12, 17), start_time=time(16, 0), end_time=time(17, 0),
            ogrenci=ogrenci, ders=ders, ogretmen=self.p1, durum=OturumDurumu.ONLINE, is_active=True,
        )

        self.client.force_login(self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.ey.id),
        }

    def test_hakedis_service_rejects_negative_fields(self):
        svc = HakedisService()
        for field in ('toplam_ders_saati', 'prim', 'fazla_mesai', 'ek_odeme', 'kesintiler'):
            updated, err = svc.update(self.h1.pk, {field: Decimal('-1.00')})
            self.assertIsNone(updated, msg=f'{field} accepted negative value on update')
            self.assertIn('negatif', err.lower())
            with self.assertRaises(ValueError):
                svc.create({
                    'sozlesme_id': self.c1.pk,
                    'yil': 2026,
                    'ay': 12,
                    field: Decimal('-5.00'),
                })

    def test_hakedis_list_enrichments_include_planned_hours_and_pending_ozel_ders(self):
        url = reverse('personel_sozlesme:hakedis_list_create')
        resp = self.client.get(url, {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200)
        by_id = {row['id']: row for row in resp.json()['data']}

        r1 = by_id[self.h1.pk]
        self.assertFalse(r1['eksik_iban'])
        self.assertTrue(r1['ay_ici_hareket'])
        # Dec 10..31 2026 contains 3 Mondays (14, 21, 28)
        self.assertEqual(r1['planlanan_ders_saati'], 3.0)
        self.assertEqual(r1['bekleyen_ozel_ders'], {
            'onayli_adet': 1,
            'onayli_tutar': 500.0,
            'taslak_adet': 1,
            'inceleme_adet': 1,
        })

        r2 = by_id[self.h2.pk]
        self.assertTrue(r2['eksik_iban'])
        self.assertFalse(r2['ay_ici_hareket'])
        self.assertEqual(r2['planlanan_ders_saati'], 0.0)
        self.assertEqual(r2['bekleyen_ozel_ders']['onayli_adet'], 0)

    def test_hakedis_stats_returns_preflight_and_previous_month(self):
        url = reverse('personel_sozlesme:hakedis_stats')
        resp = self.client.get(url, {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()['data']
        self.assertEqual(data['toplam_avans'], 10500.0)
        self.assertEqual(data['toplam_kesinti'], 200.0)
        self.assertEqual(data['sifir_net_sayisi'], 1)
        self.assertEqual(data['eksik_iban_sayisi'], 1)
        self.assertEqual(data['ay_ici_hareket_sayisi'], 1)
        self.assertEqual(data['bekleyen_ozel_ders'], {
            'onayli_adet': 1,
            'onayli_tutar': 500.0,
            'taslak_adet': 1,
            'inceleme_adet': 1,
        })
        self.assertEqual(data['onceki_ay']['yil'], 2026)
        self.assertEqual(data['onceki_ay']['ay'], 11)
        self.assertEqual(data['onceki_ay']['toplam_net'], 10000.0)

    def test_bordro_eft_excel_filters_payable_and_selected_ids(self):
        url = reverse('personel_sozlesme:bordro_eft_excel')

        bad = self.client.get(url, {'yil': 2026, 'ay': 12, 'ids': 'abc'}, **self.headers)
        self.assertEqual(bad.status_code, 400)
        empty_commas = self.client.get(url, {'yil': 2026, 'ay': 12, 'ids': ',,,'}, **self.headers)
        self.assertEqual(empty_commas.status_code, 400)

        # h2 has net=0, h3 is IPTAL -> only h1 should appear
        resp = self.client.get(url, {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200)
        self.assertIn('spreadsheetml', resp['Content-Type'])
        wb = load_workbook(BytesIO(resp.content))
        ws = wb.active
        all_values = [cell for row in ws.iter_rows(values_only=True) for cell in row if cell is not None]
        self.assertIn('Ayse Bir', all_values)
        self.assertNotIn('Mehmet Iki', all_values)
        self.assertNotIn('Zeynep Uc', all_values)
        self.assertIn('TR330006100519786457841326', all_values)

        # Filtering specifically to zero-net h2 yields 404
        empty_resp = self.client.get(url, {'yil': 2026, 'ay': 12, 'ids': str(self.h2.pk)}, **self.headers)
        self.assertEqual(empty_resp.status_code, 404)

    def test_prepare_month_autowrites_only_payable_attended_lesson_sessions(self):
        from apps.academic.domain.lesson_session import (
            LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
        )
        from apps.personel.infrastructure.sozlesme_repository import (
            HakedisRepository, load_payable_attended_lesson_counts,
        )

        # Give c1 a lesson rate so prepare_month syncs attended payable lesson hours
        self.c1.ders_birim_ucret = Decimal('500.00')
        self.c1.ders_ucreti_aktif = True
        self.c1.save(update_fields=['ders_birim_ucret', 'ders_ucreti_aktif'])
        # Give c2 a lesson rate to verify SUBSTITUTE credit goes to p2, not p1
        self.c2.sozlesme_turu = SozlesmeTuru.KARMA
        self.c2.ders_birim_ucret = Decimal('400.00')
        self.c2.ders_ucreti_aktif = True
        self.c2.save(update_fields=['sozlesme_turu', 'ders_birim_ucret', 'ders_ucreti_aktif'])

        term = Term.objects.filter(kurum=self.kurum).first()
        slot = TimeSlot.objects.filter(schedule_template__kurum=self.kurum).first()
        sinif = Sinif.objects.filter(kurum=self.kurum).first()
        ders = Ders.objects.filter(kurum=self.kurum).first()

        base = dict(
            egitim_yili=self.ey, term=term, timeslot=slot,
            start_time=time(9, 0), end_time=time(9, 40),
            sinif=sinif, ders=ders, ogretmen=self.p1,
        )
        # 1) Counted for p1: PRESENT + payable=True inside [Dec 10..31]
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 14),
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        # 2) Counted for p1: EXTRA + COMPLETED + payable=True
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 15),
            session_kind=SessionKind.EXTRA, status=SessionStatus.COMPLETED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        # 3) Ignored: payable=False
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 16),
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=False,
        )
        # 4) Ignored: teacher_attendance=PENDING (planned, not attended)
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 17),
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PENDING, payable=True,
        )
        # 5) Ignored: PRIVATE (handled by ozel_ders module)
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 18),
            session_kind=SessionKind.PRIVATE, status=SessionStatus.COMPLETED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        # 6) Ignored for p1 (before contract start Dec 10)
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 8),
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        # 7) SUBSTITUTE -> credited to p2 (NOT p1)
        LessonSession.objects.create(
            **base, session_date=date(2026, 12, 21),
            substitute_ogretmen=self.p2,
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.SUBSTITUTE, payable=True,
        )

        counts = load_payable_attended_lesson_counts([self.h1, self.h2])
        self.assertEqual(counts[self.h1.pk], 2)
        self.assertEqual(counts[self.h2.pk], 1)

        repo = HakedisRepository()
        h1_updated, changed1 = repo.prepare_month(self.c1, 2026, 12)
        h2_updated, changed2 = repo.prepare_month(self.c2, 2026, 12)
        self.assertTrue(changed1)
        self.assertTrue(changed2)
        self.assertEqual(h1_updated.toplam_ders_saati, Decimal('2.0'))
        self.assertEqual(h1_updated.ders_ucreti_toplam, Decimal('1000.00'))
        self.assertEqual(h2_updated.toplam_ders_saati, Decimal('1.0'))
        self.assertEqual(h2_updated.ders_ucreti_toplam, Decimal('400.00'))

        # API serialization exposes yoklama_ders_saati
        resp = self.client.get(reverse('personel_sozlesme:hakedis_list_create'), {'yil': 2026, 'ay': 12}, **self.headers)
        by_id = {row['id']: row for row in resp.json()['data']}
        self.assertEqual(by_id[self.h1.pk]['yoklama_ders_saati'], 2.0)
        self.assertEqual(by_id[self.h2.pk]['yoklama_ders_saati'], 1.0)

    def test_production_defaults_model_a_enabled(self):
        from pathlib import Path
        prod_text = (Path(__file__).resolve().parents[3] / 'config' / 'settings' / 'production.py').read_text()
        self.assertIn("'PERSONEL_BORDRO_FINANS_MODELA_ENABLED', '1'", prod_text)

    def test_hourly_lesson_pay_resets_when_revoked_and_ignores_inactive_rate(self):
        from apps.academic.domain.lesson_session import (
            LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
        )
        from apps.personel.domain.sozlesme_models import DersUcretTanim, DersUcretTipi
        from apps.personel.infrastructure.sozlesme_repository import HakedisRepository

        self.c1.ders_birim_ucret = Decimal('600.00')
        self.c1.ders_ucreti_aktif = True
        self.c1.ders_ucret_tipi = DersUcretTipi.SAAT_BASI
        self.c1.save(update_fields=['ders_birim_ucret', 'ders_ucreti_aktif', 'ders_ucret_tipi'])

        term = Term.objects.filter(kurum=self.kurum).first()
        slot = TimeSlot.objects.filter(schedule_template__kurum=self.kurum).first()
        sinif = Sinif.objects.filter(kurum=self.kurum).first()
        ders = Ders.objects.filter(kurum=self.kurum).first()

        # Legacy SAAT_BASI contract is now evaluated strictly as DERS_BASI (1 session = 1 ders)
        sess = LessonSession.objects.create(
            egitim_yili=self.ey, term=term, timeslot=slot,
            session_date=date(2026, 12, 14), start_time=time(9, 0), end_time=time(9, 40),
            sinif=sinif, ders=ders, ogretmen=self.p1,
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        repo = HakedisRepository()
        h1, _ = repo.prepare_month(self.c1, 2026, 12)
        self.assertEqual(h1.toplam_ders_saati, Decimal('1.0'))
        self.assertEqual(h1.ders_ucreti_toplam, Decimal('600.00'))

        # Flip to ABSENT / payable=False -> attended drops 1.0 -> 0.0 and MUST reset!
        sess.teacher_attendance = TeacherAttendanceStatus.ABSENT
        sess.status = SessionStatus.NO_SHOW
        sess.payable = False
        sess.save(update_fields=['teacher_attendance', 'status', 'payable'])
        h1, changed = repo.prepare_month(self.c1, 2026, 12)
        self.assertTrue(changed)
        self.assertEqual(h1.toplam_ders_saati, Decimal('0.0'))
        self.assertEqual(h1.ders_ucreti_toplam, Decimal('0.00'))

        # TAM_ZAMANLI with ders_ucreti_aktif=False ignores stale DersUcretTanim rows
        DersUcretTanim.objects.create(sozlesme=self.c2, birim_ucret=Decimal('500.00'))
        self.assertFalse(self.c2.ders_ucreti_aktif)
        h2, _ = repo.prepare_month(self.c2, 2026, 12)
        self.assertEqual(h2.ders_basi_ucret, Decimal('0.00'))

    def test_terminated_contract_lookup_and_taslak_recalculate(self):
        from apps.ozel_ders.services.bordro_bridge import apply_approved_to_bordro
        from apps.ozel_ders.services.hakedis_service import recalculate_for_session
        from apps.personel.application.lesson_pay_service import active_lesson_contract

        # p1 has pending TASLAK BirebirHakedis on Dec 16 with tutar=400
        self.c1.ders_birim_ucret = Decimal('750.00')
        self.c1.ders_ucreti_aktif = True
        self.c1.ders_ucret_tipi = 'SAAT_BASI'
        self.c1.save(update_fields=['ders_birim_ucret', 'ders_ucreti_aktif', 'ders_ucret_tipi'])
        taslak = BirebirHakedis.objects.get(durum=BirebirDurum.TASLAK)
        recalculated = recalculate_for_session(
            taslak.oturum_id, kurum_id=self.kurum.id, sube_id=self.sube.id, egitim_yili_id=self.ey.id,
        )
        self.assertEqual(recalculated.tutar, Decimal('750.00'))

        # Terminate c1 mid-month on Dec 20
        self.c1.durum = SozlesmeDurumu.FESHEDILDI
        self.c1.fesih_tarihi = date(2026, 12, 20)
        self.c1.fesih_sebebi = 'Karma gecis'
        self.c1.save(update_fields=['durum', 'fesih_tarihi', 'fesih_sebebi'])

        # Pre-termination lookup succeeds; post-termination returns None
        self.assertEqual(
            active_lesson_contract(self.p1.id, date(2026, 12, 15), self.kurum.id, self.sube.id, self.ey.id).pk,
            self.c1.pk,
        )
        self.assertIsNone(
            active_lesson_contract(self.p1.id, date(2026, 12, 21), self.kurum.id, self.sube.id, self.ey.id),
        )

        # Transfer pre-termination ONAYLANDI lesson (Dec 15) cleanly to final payroll
        res = apply_approved_to_bordro(
            kurum_id=self.kurum.id, sube_id=self.sube.id, yil=2026, ay=12,
            ogretmen_id=self.p1.id, egitim_yili_id=self.ey.id,
        )
        self.assertEqual(res['hakedis_linked'], 1)

    def test_karma_class_lessons_inside_mesai_are_excluded_outside_are_paid(self):
        from apps.academic.domain.lesson_session import (
            LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
        )
        from apps.personel.domain.sozlesme_models import SozlesmeMesaiSaati
        from apps.personel.infrastructure.sozlesme_repository import HakedisRepository

        self.c1.ders_birim_ucret = Decimal('550.00')
        self.c1.ders_ucreti_aktif = True
        self.c1.ders_ucret_tipi = 'DERS_BASI'
        self.c1.save(update_fields=['ders_birim_ucret', 'ders_ucreti_aktif', 'ders_ucret_tipi'])
        # Shift: Monday 09:00–17:00
        SozlesmeMesaiSaati.objects.create(
            sozlesme=self.c1, gun=1, baslangic=time(9, 0), bitis=time(17, 0), aktif=True,
        )

        # Pre-populate stale 3.0 hours to prove inside-shift lessons reset it
        self.h1.toplam_ders_saati = Decimal('3.0')
        self.h1.hesapla()
        self.h1.save()

        term = Term.objects.filter(kurum=self.kurum).first()
        slot = TimeSlot.objects.filter(schedule_template__kurum=self.kurum).first()
        sinif = Sinif.objects.filter(kurum=self.kurum).first()
        ders = Ders.objects.filter(kurum=self.kurum).first()

        # Inside shift (Mon Dec 14, 09:00–09:40) -> included in salary (0 extra)
        LessonSession.objects.create(
            egitim_yili=self.ey, term=term, timeslot=slot,
            session_date=date(2026, 12, 14), start_time=time(9, 0), end_time=time(9, 40),
            sinif=sinif, ders=ders, ogretmen=self.p1,
            session_kind=SessionKind.REGULAR, status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        repo = HakedisRepository()
        h1, changed = repo.prepare_month(self.c1, 2026, 12)
        self.assertTrue(changed)
        self.assertEqual(h1.toplam_ders_saati, Decimal('0.0'))
        self.assertEqual(h1.ders_ucreti_toplam, Decimal('0.00'))

        # Outside shift (Mon Dec 14, 17:30–18:10) -> paid (+1 lesson)
        LessonSession.objects.create(
            egitim_yili=self.ey, term=term, timeslot=slot,
            session_date=date(2026, 12, 14), start_time=time(17, 30), end_time=time(18, 10),
            sinif=sinif, ders=ders, ogretmen=self.p1,
            session_kind=SessionKind.EXTRA, status=SessionStatus.COMPLETED,
            teacher_attendance=TeacherAttendanceStatus.PRESENT, payable=True,
        )
        h1, changed = repo.prepare_month(self.c1, 2026, 12)
        self.assertTrue(changed)
        self.assertEqual(h1.toplam_ders_saati, Decimal('1.0'))
        self.assertEqual(h1.ders_ucreti_toplam, Decimal('550.00'))

    def test_bulk_recalculate_include_all_open_updates_draft_and_free_skips_approved(self):
        from apps.ozel_ders.services.hakedis_service import bulk_recalculate_month

        # Update c1 rate so TASLAK (400 -> 800) and missing row both resolve cleanly
        self.c1.ders_birim_ucret = Decimal('800.00')
        self.c1.ders_ucreti_aktif = True
        self.c1.ders_ucret_tipi = 'SAAT_BASI'
        self.c1.save(update_fields=['ders_birim_ucret', 'ders_ucreti_aktif', 'ders_ucret_tipi'])

        # Add a UCRETSIZ row that should also recalculate when include_all_open=True
        ders = Ders.objects.filter(kurum=self.kurum).first()
        ogrenci = Ogrenci.objects.filter(kurum=self.kurum).first()
        s_free = BirebirDersOturumu.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            session_date=date(2026, 12, 18), start_time=time(16, 0), end_time=time(17, 0),
            ogrenci=ogrenci, ders=ders, ogretmen=self.p1, durum=OturumDurumu.ISLENDI, is_active=True,
        )
        h_free = BirebirHakedis.objects.create(
            oturum=s_free, ogretmen=self.p1, ders=ders, tarih=date(2026, 12, 18),
            sure_dk=60, birim_ucret=Decimal('0.00'), tutar=Decimal('0.00'), durum=BirebirDurum.UCRETSIZ,
        )

        # Default (include_all_open=False) only touches missing + INCELEME -> leaves TASLAK=400 and UCRETSIZ untouched
        res_default = bulk_recalculate_month(
            kurum_id=self.kurum.id, sube_id=self.sube.id, yil=2026, ay=12, egitim_yili_id=self.ey.id,
        )
        self.assertEqual(res_default['total_checked'], 1)
        h_free.refresh_from_db()
        self.assertEqual(h_free.durum, BirebirDurum.UCRETSIZ)

        # include_all_open=True recalculates TASLAK + UCRETSIZ, while preserving ONAYLANDI (500.00)
        res_all = bulk_recalculate_month(
            kurum_id=self.kurum.id, sube_id=self.sube.id, yil=2026, ay=12,
            egitim_yili_id=self.ey.id, include_all_open=True,
        )
        self.assertEqual(res_all['resolved_count'], 3)
        h_free.refresh_from_db()
        self.assertEqual(h_free.durum, BirebirDurum.TASLAK)
        self.assertEqual(h_free.tutar, Decimal('800.00'))
        approved = BirebirHakedis.objects.get(durum=BirebirDurum.ONAYLANDI)
        self.assertEqual(approved.tutar, Decimal('500.00'))

    def test_izin_gunleri_and_mesai_sync_on_partial_update(self):
        from apps.personel.domain.sozlesme_models import SozlesmeMesaiSaati
        from apps.personel.infrastructure.sozlesme_repository import SozlesmeRepository

        repo = SozlesmeRepository()
        SozlesmeMesaiSaati.objects.filter(sozlesme=self.c1).delete()
        for gun in range(1, 8):
            SozlesmeMesaiSaati.objects.create(
                sozlesme=self.c1,
                gun=gun,
                baslangic=time(9, 0),
                bitis=time(18, 0),
                mola_dakika=0,
                aktif=True,
            )

        # Updating only haftalik_izin_gunleri turns off matching mesai rows.
        updated = repo.update(self.c1.pk, {'haftalik_izin_gunleri': [6, 7]})
        active_map = {m.gun: m.aktif for m in updated.mesai_saatleri.all()}
        self.assertFalse(active_map[6])
        self.assertFalse(active_map[7])
        self.assertTrue(active_map[1])

        # Updating only mesai_saatleri recomputes haftalik_izin_gunleri.
        updated2 = repo.update(self.c1.pk, {
            'mesai_saatleri': [
                {'gun': g, 'baslangic': '09:00', 'bitis': '18:00', 'mola_dakika': 0, 'aktif': g not in (3, 7)}
                for g in range(1, 8)
            ],
        })
        self.assertEqual(updated2.haftalik_izin_gunleri, [3, 7])

    def test_terminate_returns_400_on_blocked_open_payroll_and_avans_reports_lock(self):
        from apps.personel.domain.sozlesme_models import AvansKaydi

        # 1) Open 12/2026 payroll with manual ek_odeme blocks termination dated 2026-11-30 with 400 (not 500)
        self.c1.baslangic_tarihi = date(2026, 10, 1)
        self.c1.save(update_fields=['baslangic_tarihi'])
        self.h1.ek_odeme = Decimal('7000.00')
        self.h1.hesapla()
        self.h1.save()
        resp = self.client.post(
            reverse('personel_sozlesme:sozlesme_durum', args=[self.c1.pk]),
            data={
                'durum': 'FESHEDILDI',
                'fesih_tarihi': '2026-11-30',
                'fesih_sebebi': 'Tam zamanlıya geçti.',
                'gorevlendirmeyi_kapat': False,
                'personeli_pasife_al': False,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIn('12/2026 bordrosu', resp.json()['error'])

        # 2) Locked payroll marks matching advance group mahsup_kilitli=True
        self.h1.durum = HakedisDurumu.ODENDI
        self.h1.save(update_fields=['durum'])
        AvansKaydi.objects.create(
            sozlesme=self.c1,
            tarih=date(2026, 12, 5),
            tutar=Decimal('1000.00'),
            mahsup_yil=2026,
            mahsup_ay=12,
            aciklama='Test avans',
        )
        av_resp = self.client.get(
            reverse('personel_sozlesme:avans_list_create'),
            {'sozlesme_id': self.c1.pk},
            **self.headers,
        )
        self.assertEqual(av_resp.status_code, 200)
        row = av_resp.json()['data'][0]
        self.assertTrue(row['mahsup_kilitli'])
        self.assertEqual(row['mahsup_durum'], HakedisDurumu.ODENDI)

    def test_full_time_zero_planned_hours_and_future_avans_enrichment(self):
        from apps.personel.domain.sozlesme_models import AvansKaydi

        # Add a Monday ProgramGridCell for self.p2 (TAM_ZAMANLI, ders_ucreti_aktif=False)
        existing_cell = ProgramGridCell.objects.filter(ogretmen=self.p1, is_active=True).first()
        if existing_cell is not None:
            slot2 = TimeSlot.objects.create(
                schedule_template=existing_cell.schedule_template,
                slot_type=SlotType.LESSON,
                name='2. Ders',
                start_time=time(10, 0),
                end_time=time(10, 40),
                order=2,
            )
            ProgramGridCell.objects.create(
                schedule_template=existing_cell.schedule_template,
                weekly_cycle=existing_cell.weekly_cycle,
                schedule_version=existing_cell.schedule_version,
                sinif=existing_cell.sinif,
                weekly_day=existing_cell.weekly_day,
                timeslot=slot2,
                ders=existing_cell.ders,
                ogretmen=self.p2,
                status=CellStatus.FILLED,
                is_active=True,
            )

        # Past/current/future advances on c1 (viewing 2026-12 payroll)
        AvansKaydi.objects.create(
            sozlesme=self.c1, tarih=date(2026, 11, 20), tutar=Decimal('500.00'),
            mahsup_yil=2026, mahsup_ay=11, aciklama='Eski',
        )
        AvansKaydi.objects.create(
            sozlesme=self.c1, tarih=date(2026, 12, 12), tutar=Decimal('1000.00'),
            mahsup_yil=2026, mahsup_ay=12, aciklama='Bu ay',
        )
        AvansKaydi.objects.create(
            sozlesme=self.c1, tarih=date(2026, 12, 31), tutar=Decimal('7000.00'),
            mahsup_yil=2027, mahsup_ay=1, aciklama='Ocak mahsubu',
        )
        AvansKaydi.objects.create(
            sozlesme=self.c1, tarih=date(2026, 12, 31), tutar=Decimal('2000.00'),
            mahsup_yil=2027, mahsup_ay=2, aciklama='Subat mahsubu',
        )

        resp = self.client.get(reverse('personel_sozlesme:hakedis_list_create'), {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(resp.status_code, 200)
        by_id = {r['id']: r for r in resp.json()['data']}

        # TAM_ZAMANLI with ders_ucreti_aktif=False MUST return 0.0 planned hours
        self.assertEqual(by_id[self.h2.pk]['planlanan_ders_saati'], 0.0)

        # KARMA c1 keeps planned hours and exposes ONLY future advances (2027-01 & 2027-02)
        r1 = by_id[self.h1.pk]
        self.assertEqual(r1['gelecek_avans_toplam'], 9000.0)
        self.assertEqual(
            [(g['yil'], g['ay'], g['tutar'], g['adet']) for g in r1['gelecek_avans_ozet']],
            [(2027, 1, 7000.0, 1), (2027, 2, 2000.0, 1)],
        )
        # c2 has no future advances
        self.assertEqual(by_id[self.h2.pk]['gelecek_avans_toplam'], 0.0)
        self.assertEqual(by_id[self.h2.pk]['gelecek_avans_ozet'], [])

    def test_move_advance_month_syncs_payroll_and_keeps_finance_link(self):
        from apps.personel.domain.sozlesme_models import AvansKaydi

        # Ensure c1 covers Dec 2026 & Jan 2027
        self.c1.baslangic_tarihi = date(2026, 12, 1)
        self.c1.save(update_fields=['baslangic_tarihi'])
        self.h1.avans = Decimal('0.00')
        self.h1.hesapla()
        self.h1.save()
        h_jan = AylikHakedis.objects.create(
            sozlesme=self.c1, yil=2027, ay=1,
            sabit_maas=Decimal('20000.00'), avans=Decimal('7000.00'),
            brut_toplam=Decimal('20000.00'), net_hakedis=Decimal('13000.00'),
            durum=HakedisDurumu.HESAPLANDI,
        )
        av = AvansKaydi.objects.create(
            sozlesme=self.c1, tarih=date(2027, 1, 1), tutar=Decimal('7000.00'),
            mahsup_yil=2027, mahsup_ay=1, aciklama='Yanlis aya yazildi',
        )
        prev_net = self.h1.net_hakedis

        resp = self.client.put(
            reverse('personel_sozlesme:avans_detail', args=[av.pk]),
            data={'mahsup_yil': 2026, 'mahsup_ay': 12},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200)
        self.h1.refresh_from_db()
        h_jan.refresh_from_db()
        self.assertEqual(self.h1.avans, Decimal('7000.00'))
        self.assertEqual(self.h1.net_hakedis, prev_net - Decimal('7000.00'))
        self.assertEqual(h_jan.avans, Decimal('0.00'))
        self.assertEqual(h_jan.net_hakedis, Decimal('20000.00'))

        # Verify ozel_ders_adet and ozel_ders_birim_ucret enrichment (mixed vs uniform rates)
        BirebirHakedis.objects.filter(oturum__ogretmen=self.p1).update(
            durum=BirebirDurum.BORDOYA_ISLENDI,
            aylik_hakedis=self.h1,
            birim_ucret=Decimal('800.00'),
        )
        list_resp = self.client.get(reverse('personel_sozlesme:hakedis_list_create'), {'yil': 2026, 'ay': 12}, **self.headers)
        self.assertEqual(list_resp.status_code, 200)
        by_id = {r['id']: r for r in list_resp.json()['data']}
        self.assertEqual(by_id[self.h1.pk]['ozel_ders_adet'], 2)
        self.assertEqual(by_id[self.h1.pk]['ozel_ders_birim_ucret'], 800.0)
        self.assertEqual(by_id[self.h2.pk]['ozel_ders_adet'], 0)
        self.assertIsNone(by_id[self.h2.pk]['ozel_ders_birim_ucret'])

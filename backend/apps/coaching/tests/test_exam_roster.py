"""Sınav katılımcı çözümleme, salon kapasitesi ve oturma."""
from datetime import date, time

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    Exam, ExamAudience, ExamParticipant, ExamRoom, ExamSessionModel,
)
from apps.coaching.olcme_degerlendirme.views.roster_views import _hatirlatma_ctx
from apps.coaching.olcme_degerlendirme.services.exam_roster import (
    apply_seating,
    resolve_exam_candidates,
    seating_capacity_error,
)
from apps.coaching.olcme_degerlendirme.services.student_matching import exam_student_pool
from apps.egitim_paketleri.models import Deneme
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciEgitimPaketi, OgrenciKayit
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.coaching.tests.olcme_helpers import grant_olcme_write

User = get_user_model()
EXAMS_URL = '/api/coaching/olcme-degerlendirme/exams/'


class RosterFixtureMixin:
    def _setup_roster(self):
        self.kurum = Kurum.objects.create(ad='Roster Kurum', kod='RSTR')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='RSTR-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.sev12 = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='12. Sınıf', kod='12',
        )
        self.sev11 = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='11. Sınıf', kod='11',
        )
        self.sinif_a = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
            ad='12-A', kod='12A', sinif_seviyesi=self.sev12,
        )
        self.sinif_b = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
            ad='11-B', kod='11B', sinif_seviyesi=self.sev11,
        )
        self.paket = Deneme.objects.create(
            ad='Deneme Kulübü', kod='DK',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        self.paket.sinif_seviyeleri.add(self.sev12)

        self.in_class = self._ogr('Ayşe', 'Sınıflı', sinif=self.sinif_a)
        self.classless_12 = self._ogr('Arda', 'Yayla', seviye=self.sev12)
        self.packaged = self._ogr('Yazel', 'Korukçu')
        OgrenciEgitimPaketi.objects.create(
            ogrenci=self.packaged, paket_turu='deneme', paket_id=self.paket.id,
            paket_adi=self.paket.ad, aktif_mi=True,
        )
        self.packaged_and_12 = self._ogr('Elif', 'Coşkun', seviye=self.sev12)
        OgrenciEgitimPaketi.objects.create(
            ogrenci=self.packaged_and_12, paket_turu='deneme', paket_id=self.paket.id,
            paket_adi=self.paket.ad, aktif_mi=True,
        )
        self.other_class = self._ogr('Ali', 'Başka', sinif=self.sinif_b)
        self.outsider = self._ogr('Mert', 'Dışarı')

    def _ogr(self, ad, soyad, *, sinif=None, seviye=None):
        o = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad=ad, soyad=soyad)
        OgrenciKayit.objects.create(
            ogrenci=o, egitim_yili=self.yil, kurum=self.kurum, sube=self.sube,
            sinif=sinif, sinif_seviyesi=seviye, aktif_mi=True,
        )
        return o

    def _ids(self, recs):
        return {r.student_id for r in recs}


class ResolveCandidatesTest(RosterFixtureMixin, TestCase):
    def setUp(self):
        self._setup_roster()

    def _resolve(self, **kwargs):
        return resolve_exam_candidates(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.yil.id,
            **kwargs,
        )

    def test_class_only_includes_class_students(self):
        ids = self._ids(self._resolve(sinif_ids=[self.sinif_a.id]))
        self.assertIn(self.in_class.id, ids)
        self.assertNotIn(self.classless_12.id, ids)
        self.assertNotIn(self.other_class.id, ids)

    def test_seviye_only_includes_classless(self):
        ids = self._ids(self._resolve(seviye_ids=[self.sev12.id]))
        self.assertIn(self.in_class.id, ids)
        self.assertIn(self.classless_12.id, ids)
        self.assertIn(self.packaged_and_12.id, ids)
        self.assertNotIn(self.other_class.id, ids)
        self.assertNotIn(self.packaged.id, ids)

    def test_seviye_and_package_is_intersection(self):
        ids = self._ids(self._resolve(
            seviye_ids=[self.sev12.id], paket_ids=[self.paket.id],
        ))
        self.assertIn(self.packaged_and_12.id, ids)
        self.assertIn(self.packaged.id, ids)  # sınıfsız + paket seviyesi 12
        self.assertNotIn(self.in_class.id, ids)
        self.assertNotIn(self.classless_12.id, ids)

    def test_package_only_all_holders(self):
        ids = self._ids(self._resolve(paket_ids=[self.paket.id]))
        self.assertIn(self.packaged.id, ids)
        self.assertIn(self.packaged_and_12.id, ids)
        self.assertNotIn(self.in_class.id, ids)

    def test_union_class_and_seviye_no_duplicate(self):
        recs = self._resolve(sinif_ids=[self.sinif_a.id], seviye_ids=[self.sev12.id])
        ids = [r.student_id for r in recs]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertIn(self.in_class.id, ids)
        self.assertIn(self.classless_12.id, ids)

    def test_empty_criteria_returns_empty(self):
        self.assertEqual(self._resolve(), [])


class SeatingCapacityTest(TestCase):
    def test_capacity_400_needs_more_seats(self):
        rooms = [
            ExamRoom(name='A', capacity=100),
            ExamRoom(name='B', capacity=100),
            ExamRoom(name='C', capacity=100),
        ]
        err = seating_capacity_error(400, rooms)
        self.assertIsNotNone(err)
        self.assertIn('400', err)
        self.assertIn('100', err)

    def test_enough_capacity_is_ok(self):
        rooms = [ExamRoom(name='A', capacity=30), ExamRoom(name='B', capacity=20)]
        self.assertIsNone(seating_capacity_error(50, rooms))

    def test_inactive_seats_reduce_usable_capacity(self):
        room = ExamRoom(name='A', capacity=10, inactive_seats=[2, 5, 9])
        self.assertEqual(room.seat_numbers(), [1, 3, 4, 6, 7, 8, 10])
        self.assertIsNotNone(seating_capacity_error(8, [room]))
        self.assertIsNone(seating_capacity_error(7, [room]))


class SeatingUniqueTest(RosterFixtureMixin, TestCase):
    def setUp(self):
        self._setup_roster()
        self.exam = Exam.objects.create(
            name='Oturma', exam_type='YKS_TYT',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        for o in (self.in_class, self.classless_12, self.packaged):
            ExamParticipant.objects.create(exam=self.exam, student=o)
        self.r1 = ExamRoom.objects.create(exam=self.exam, name='Salon 1', capacity=2, order=0)
        self.r2 = ExamRoom.objects.create(exam=self.exam, name='Salon 2', capacity=2, order=1)

    def test_seats_unique_after_shuffle(self):
        result = apply_seating(self.exam, mode='shuffle')
        self.assertTrue(result['ok'])
        seats = list(
            ExamParticipant.objects.filter(exam=self.exam)
            .values_list('room_id', 'seat_no')
        )
        self.assertEqual(len(seats), 3)
        self.assertEqual(len(seats), len(set(seats)))
        self.assertTrue(all(room and seat for room, seat in seats))

    def test_explicit_assignments_keep_preview_order(self):
        from apps.coaching.olcme_degerlendirme.services.exam_roster import apply_explicit_seating
        apply_explicit_seating(self.exam, [
            {'student_id': self.packaged.id, 'room_name': 'Salon 1', 'seat_no': 2},
            {'student_id': self.in_class.id, 'room_name': 'Salon 1', 'seat_no': 1},
        ])
        p = ExamParticipant.objects.get(exam=self.exam, student=self.in_class)
        self.assertEqual(p.room_id, self.r1.id)
        self.assertEqual(p.seat_no, 1)

    def test_session_rooms_do_not_share_students(self):
        ExamRoom.objects.filter(exam=self.exam).delete()
        ExamParticipant.objects.filter(exam=self.exam).delete()
        ici = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta içi', order=0, schedule_preference='HAFTA_ICI',
        )
        sonu = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta sonu', order=1, schedule_preference='HAFTA_SONU',
        )
        weekday = ExamRoom.objects.create(
            exam=self.exam, name='Hafta içi salon', capacity=10, order=0, exam_session=ici,
        )
        weekend = ExamRoom.objects.create(
            exam=self.exam, name='Hafta sonu salon', capacity=10, order=1, exam_session=sonu,
        )
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class, exam_session=ici)
        ExamParticipant.objects.create(exam=self.exam, student=self.classless_12, exam_session=ici)
        ExamParticipant.objects.create(exam=self.exam, student=self.packaged, exam_session=sonu)
        result = apply_seating(self.exam, mode='sequential')
        self.assertTrue(result['ok'], result)
        self.assertEqual(
            ExamParticipant.objects.get(exam=self.exam, student=self.in_class).room_id,
            weekday.id,
        )
        self.assertEqual(
            ExamParticipant.objects.get(exam=self.exam, student=self.classless_12).room_id,
            weekday.id,
        )
        self.assertEqual(
            ExamParticipant.objects.get(exam=self.exam, student=self.packaged).room_id,
            weekend.id,
        )

    def test_inactive_seats_are_skipped(self):
        ExamRoom.objects.filter(exam=self.exam).delete()
        ExamRoom.objects.create(
            exam=self.exam, name='A', capacity=8, inactive_seats=[2, 5], order=0,
        )
        result = apply_seating(self.exam, mode='sequential')
        self.assertTrue(result['ok'], result)
        seats = sorted(
            ExamParticipant.objects.filter(exam=self.exam).values_list('seat_no', flat=True)
        )
        self.assertEqual(seats, [1, 3, 4])

    def test_start_and_gap_control_seat_numbers(self):
        ExamRoom.objects.filter(exam=self.exam).delete()
        ExamRoom.objects.create(
            exam=self.exam, name='Büyük', capacity=7, seat_start=51, seat_gap=2, order=0,
        )
        result = apply_seating(self.exam, mode='sequential')
        self.assertTrue(result['ok'], result)
        seats = sorted(
            ExamParticipant.objects.filter(exam=self.exam).values_list('seat_no', flat=True)
        )
        self.assertEqual(seats, [51, 54, 57])

    def test_overflow_blocks_seating(self):
        ExamRoom.objects.filter(exam=self.exam).delete()
        ExamRoom.objects.create(exam=self.exam, name='Küçük', capacity=1, order=0)
        result = apply_seating(self.exam, mode='sequential')
        self.assertFalse(result['ok'])
        self.assertIn('kapasite', result['error'].lower())


class MatchingPoolPrefersParticipantsTest(RosterFixtureMixin, TestCase):
    def setUp(self):
        self._setup_roster()

    def test_pool_uses_participants_when_present(self):
        exam = Exam.objects.create(
            name='Havuz', exam_type='YKS_TYT',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        exam.siniflar.add(self.sinif_a)
        ExamParticipant.objects.create(exam=exam, student=self.packaged)
        ids = {rec.pk for rec in exam_student_pool(exam)}
        self.assertEqual(ids, {self.packaged.id})
        self.assertNotIn(self.in_class.id, ids)


class ExamRosterAPITest(RosterFixtureMixin, TestCase):
    def setUp(self):
        self._setup_roster()
        self.user = User.objects.create_user(username='roster', password='test')
        grant_olcme_write(self.user, self.kurum)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }
        self.exam = Exam.objects.create(
            name='API Sınav', exam_type='YKS_TYT',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )

    def test_missing_lists_audience_gap_and_add_skips_outsiders(self):
        ExamAudience.objects.create(exam=self.exam, sinif_seviyesi=self.sev12)
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        res = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/missing/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        ids = {row['student_id'] for row in res.json()['students']}
        self.assertIn(self.classless_12.id, ids)
        self.assertNotIn(self.in_class.id, ids)
        self.assertNotIn(self.outsider.id, ids)
        added = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/missing/',
            {'student_ids': [self.classless_12.id, self.outsider.id]},
            format='json', **self.headers,
        )
        self.assertEqual(added.status_code, 200, added.content[:300])
        self.assertEqual(added.json()['added'], 1)
        row = ExamParticipant.objects.get(exam=self.exam, student=self.classless_12)
        self.assertIsNone(row.room_id)
        self.assertFalse(ExamParticipant.objects.filter(exam=self.exam, student=self.outsider).exists())
        again = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/missing/',
            **self.headers,
        )
        left = {item['student_id'] for item in again.json()['students']}
        self.assertNotIn(self.classless_12.id, left)

    def test_preview_class_only(self):
        res = self.client.post(
            f'{EXAMS_URL}preview-participants/',
            {'sinif_ids': [self.sinif_a.id]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        ids = {r['student_id'] for r in res.json()['students']}
        self.assertIn(self.in_class.id, ids)
        self.assertNotIn(self.classless_12.id, ids)

    def test_create_with_rooms_overflow_rejected(self):
        res = self.client.post(
            EXAMS_URL,
            {
                'name': 'Kapasite Aşımı',
                'exam_type': 'YKS_TYT',
                'sinif_ids': [self.sinif_a.id],
                'sinif_seviyesi_ids': [self.sev12.id],
                'rooms': [{'name': 'Tek', 'capacity': 1}],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400, res.content[:400])
        self.assertFalse(Exam.objects.filter(name='Kapasite Aşımı').exists())

    def test_create_builds_participants(self):
        res = self.client.post(
            EXAMS_URL,
            {
                'name': 'TYT Liste',
                'exam_type': 'YKS_TYT',
                'sinif_ids': [self.sinif_a.id],
                'rooms': [{'name': 'A', 'capacity': 40}],
                'seating_mode': 'sequential',
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:400])
        exam = Exam.objects.get(id=res.json()['id'])
        self.assertTrue(exam.participants.filter(student=self.in_class).exists())
        p = exam.participants.get(student=self.in_class)
        self.assertEqual(p.seat_no, 1)

    def test_copy_keeps_class_and_manual_participants(self):
        res = self.client.post(
            EXAMS_URL,
            {
                'name': 'Kaynak Sınav',
                'exam_type': 'YKS_TYT',
                'sinif_ids': [self.sinif_a.id],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:400])
        source = Exam.objects.get(id=res.json()['id'])
        ExamParticipant.objects.create(
            exam=source,
            student=self.outsider,
            source=ExamParticipant.Source.MANUAL,
        )

        copied = self.client.post(
            f'{EXAMS_URL}{source.id}/copy/',
            {'name': 'Kaynak Sınav (Kopya)'},
            format='json', **self.headers,
        )
        self.assertEqual(copied.status_code, 201, copied.content[:400])
        body = copied.json()
        self.assertGreater(body['participant_count'], 0)
        clone = Exam.objects.get(id=body['id'])
        ids = set(clone.participants.values_list('student_id', flat=True))
        self.assertIn(self.in_class.id, ids)
        self.assertIn(self.outsider.id, ids)

    def test_save_fills_empty_roster_from_existing_audience(self):
        exam = Exam.objects.create(
            name='Boş Kopya', exam_type='YKS_TYT',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        exam.siniflar.add(self.sinif_a)
        res = self.client.patch(
            f'{EXAMS_URL}{exam.id}/',
            {'name': 'Boş Kopya'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        self.assertTrue(exam.participants.filter(student=self.in_class).exists())
        detail = self.client.get(f'{EXAMS_URL}{exam.id}/', **self.headers)
        self.assertEqual(detail.status_code, 200, detail.content[:400])
        self.assertGreater(detail.json()['participant_count'], 0)

    def test_create_multi_session_keeps_explicit_seating(self):
        res = self.client.post(
            EXAMS_URL,
            {
                'name': 'Çift Oturum',
                'exam_type': 'YKS_TYT',
                'sinif_ids': [self.sinif_a.id],
                'rooms': [{'name': 'A', 'capacity': 40}],
                'seating_mode': 'shuffle',
                'seat_assignments': [
                    {
                        'student_id': self.in_class.id,
                        'room_name': 'A',
                        'room_index': 0,
                        'seat_no': 7,
                    },
                ],
                'sessions': [
                    {'name': '1. Oturum', 'order': 0, 'schedule_preference': 'FARKETMEZ'},
                    {'name': '2. Oturum', 'order': 1, 'schedule_preference': 'FARKETMEZ'},
                ],
            },
            format='json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:400])
        exam = Exam.objects.get(id=res.json()['id'])
        self.assertEqual(exam.exam_sessions.count(), 2)
        seats = list(
            exam.participants.filter(student=self.in_class)
            .values_list('exam_session_id', 'seat_no')
        )
        self.assertEqual(len(seats), 2)
        self.assertTrue(all(seat == 7 for _sid, seat in seats))

    def test_manual_add_rejects_duplicate(self):
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.in_class.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_remove_then_readd_as_manual(self):
        p = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, source=ExamParticipant.Source.AUTO,
        )
        del_res = self.client.delete(
            f'{EXAMS_URL}{self.exam.id}/participants/{p.id}/',
            **self.headers,
        )
        self.assertEqual(del_res.status_code, 204)
        add = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.in_class.id},
            format='json', **self.headers,
        )
        self.assertEqual(add.status_code, 201, add.content[:300])
        self.assertEqual(add.json()['source'], 'manual')

    def test_participants_include_contact_fields(self):
        self.in_class.telefon = '05321234567'
        self.in_class.tc_kimlik_no = '12345678901'
        self.in_class.save(update_fields=['telefon', 'tc_kimlik_no'])
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        res = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content[:300])
        row = next(r for r in res.json()['participants'] if r['student_id'] == self.in_class.id)
        self.assertEqual(row['telefon'], '05321234567')
        self.assertEqual(row['tc_kimlik_no'], '12345678901')
        self.assertIn('veli_telefon', row)

    def test_add_auto_places_in_free_seat(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=2, order=0)
        seated = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        self.assertEqual(seated.seat_no, 1)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.classless_12.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:300])
        body = res.json()
        self.assertEqual(body['room_id'], room.id)
        self.assertEqual(body['seat_no'], 2)

    def test_place_unassigned_keeps_existing_seats(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=5, order=0)
        seated = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/seating/',
            {'only_unassigned': True},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        seated.refresh_from_db()
        self.assertEqual(seated.seat_no, 1)
        other = ExamParticipant.objects.get(exam=self.exam, student=self.classless_12)
        self.assertEqual(other.room_id, room.id)
        self.assertEqual(other.seat_no, 2)

    def test_patch_room_assigns_next_seat(self):
        room = ExamRoom.objects.create(exam=self.exam, name='B', capacity=3, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        p = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        res = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/participants/{p.id}/',
            {'room_id': room.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        self.assertEqual(res.json()['seat_no'], 2)

    def test_rooms_put_keeps_start_and_gap(self):
        res = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {'rooms': [{'name': 'Salon A', 'capacity': 40, 'seat_start': 51, 'seat_gap': 2}]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        room = res.json()['rooms'][0]
        self.assertEqual(room['seat_start'], 51)
        self.assertEqual(room['seat_gap'], 2)
        saved = ExamRoom.objects.get(exam=self.exam, name='Salon A')
        self.assertEqual(saved.seat_numbers()[:3], [51, 54, 57])

    def test_same_salon_reused_on_different_days(self):
        thursday = ExamSessionModel.objects.create(
            exam=self.exam, name='1.Oturum/Perşembe', order=0,
            session_date=date(2026, 10, 15), start_time=time(10, 0), end_time=time(12, 45),
        )
        saturday = ExamSessionModel.objects.create(
            exam=self.exam, name='2. Oturum/Cumartesi', order=1,
            session_date=date(2026, 10, 17), start_time=time(10, 0), end_time=time(12, 45),
        )
        res = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {'rooms': [
                {'name': '3K Vizyon', 'capacity': 130, 'exam_session_id': thursday.id},
                {'name': '3K Vizyon', 'capacity': 130, 'exam_session_id': saturday.id},
            ]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        names = list(ExamRoom.objects.filter(exam=self.exam).values_list('name', 'exam_session_id'))
        self.assertEqual(names, [('3K Vizyon', thursday.id), ('3K Vizyon', saturday.id)])

    def test_same_salon_rejected_when_clocks_overlap(self):
        morning = ExamSessionModel.objects.create(
            exam=self.exam, name='Sabah', order=0,
            session_date=date(2026, 10, 17), start_time=time(10, 0), end_time=time(12, 0),
        )
        overlap = ExamSessionModel.objects.create(
            exam=self.exam, name='Öğle', order=1,
            session_date=date(2026, 10, 17), start_time=time(11, 0), end_time=time(13, 0),
        )
        res = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {'rooms': [
                {'name': '3K Vizyon', 'capacity': 130, 'exam_session_id': morning.id},
                {'name': '3K Vizyon', 'capacity': 130, 'exam_session_id': overlap.id},
            ]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400, res.content[:400])
        self.assertIn('aynı gün ve saatte', res.json().get('error', ''))
        self.assertFalse(ExamRoom.objects.filter(exam=self.exam, name='3K Vizyon').exists())

    def test_rooms_put_skips_inactive_seats(self):
        seated = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, seat_no=2,
        )
        room = ExamRoom.objects.create(exam=self.exam, name='Eski', capacity=10, order=0)
        seated.room = room
        seated.seat_no = 2
        seated.save(update_fields=['room', 'seat_no'])
        res = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {'rooms': [{
                'id': room.id,
                'name': 'Salon A',
                'capacity': 10,
                'inactive_seats': '2, 5-6',
            }]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        body = res.json()['rooms'][0]
        self.assertEqual(body['inactive_seats'], [2, 5, 6])
        saved = ExamRoom.objects.get(pk=room.id)
        self.assertEqual(saved.seat_numbers()[:4], [1, 3, 4, 7])
        seated.refresh_from_db()
        self.assertIsNone(seated.room_id)
        self.assertIsNone(seated.seat_no)
        refused = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/participants/{seated.id}/',
            {'room_id': room.id, 'seat_no': 2},
            format='json', **self.headers,
        )
        self.assertEqual(refused.status_code, 400, refused.content[:300])
        self.assertIn('pasif', refused.json().get('error', '').lower())

    def test_deneme_salon_keeps_inactive_seats(self):
        base = '/api/coaching/olcme-degerlendirme/deneme-salonlari/'
        created = self.client.post(
            base,
            {'name': 'Pasif Salon', 'capacity': 40, 'inactive_seats': [3, 8]},
            format='json', **self.headers,
        )
        self.assertEqual(created.status_code, 200, created.content[:300])
        self.assertEqual(created.json()['inactive_seats'], [3, 8])
        salon_id = created.json()['id']
        patched = self.client.patch(
            f'{base}{salon_id}/',
            {'name': 'Pasif Salon', 'capacity': 40, 'inactive_seats': '4, 9-10'},
            format='json', **self.headers,
        )
        self.assertEqual(patched.status_code, 200, patched.content[:300])
        self.assertEqual(patched.json()['inactive_seats'], [4, 9, 10])

    def test_rooms_put_warns_on_overflow(self):
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        res = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {'rooms': [{'name': 'Küçük', 'capacity': 1}]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertIsNotNone(res.json()['warning'])

    def _seed_hatirlatma_participant(self):
        self.exam.exam_date = date(2026, 4, 12)
        self.exam.save(update_fields=['exam_date'])
        ExamSessionModel.objects.create(
            exam=self.exam, name='1. Oturum', order=0,
            session_date=date(2026, 4, 12),
            start_time=time(10, 0), end_time=time(12, 45),
        )
        room = ExamRoom.objects.create(exam=self.exam, name='A Salonu', capacity=40, order=0)
        return ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=14,
        )

    def test_hatirlatma_ctx_uses_canonical_variables(self):
        p = self._seed_hatirlatma_participant()
        ctx = _hatirlatma_ctx(self.exam, p, veli_ad='Ayşe Hanım')
        self.assertEqual(ctx['sinav_adi'], 'API Sınav')
        self.assertEqual(ctx['sinav_tarihi'], '12.04.2026')
        self.assertEqual(ctx['baslama_saati'], '10:00')
        self.assertEqual(ctx['bitis_saati'], '12:45')
        self.assertEqual(ctx['sinav_salonu'], 'A Salonu')
        self.assertEqual(ctx['sira_no'], '14')
        self.assertEqual(ctx['ogrenci_ad'], 'Ayşe Sınıflı')
        self.assertEqual(ctx['kurum_ad'], 'Roster Kurum')
        self.assertEqual(ctx['sinav_ad'], ctx['sinav_adi'])
        self.assertEqual(ctx['salon_ad'], ctx['sinav_salonu'])
        self.assertEqual(ctx['sira'], ctx['sira_no'])

    def test_hatirlatma_preview_accepts_yoklama_event(self):
        p = self._seed_hatirlatma_participant()
        p.attendance = ExamParticipant.Attendance.ABSENT
        p.save(update_fields=['attendance'])
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/hatirlatma/preview/',
            {'participant_ids': [p.id], 'event_key': 'sinav.yoklama'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        body = res.json()
        self.assertEqual(body['event_key'], 'sinav.yoklama')
        self.assertTrue(body['students'])
        self.assertEqual(body['students'][0]['sinav_salonu'], 'A Salonu')
        self.assertEqual(body['students'][0]['sira_no'], '14')
        self.assertIn('preview_body', body)
        self.assertIn('preview_body_veli', body)
        self.assertIn('preview_body_ogrenci', body)
        self.assertTrue(body['supports_ogrenci'])
        self.assertIn('Değerli Velimiz', body['preview_body_veli'])
        self.assertIn('Sevgili Öğrencimiz', body['preview_body_ogrenci'])
        self.assertIn('Bildirim şablonları', body['binding_hint'])

    def test_hatirlatma_preview_returns_veli_and_ogrenci_bodies(self):
        p = self._seed_hatirlatma_participant()
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/hatirlatma/preview/',
            {'participant_ids': [p.id], 'event_key': 'sinav.hatirlatma'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        body = res.json()
        self.assertIn('Sınav Bilgilendirmesi', body['preview_body_veli'])
        self.assertIn('Sınav Bilgilendirmesi', body['preview_body_ogrenci'])
        self.assertIn('Ayşe Sınıflı', body['preview_body_veli'])
        self.assertIn('A Salonu', body['preview_body_ogrenci'])
        self.assertNotEqual(body['preview_body_veli'], body['preview_body_ogrenci'])

    def test_yoklama_preview_skips_present_students(self):
        p = self._seed_hatirlatma_participant()
        self.assertEqual(p.attendance, ExamParticipant.Attendance.PRESENT)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/hatirlatma/preview/',
            {'participant_ids': [p.id], 'event_key': 'sinav.yoklama'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['students'], [])

    def test_yoklama_send_appears_in_bulk_history(self):
        from unittest.mock import patch

        from apps.communication.application.communication_service import SendResult
        from apps.communication.domain.enums import MessageDirection, RecipientType
        from apps.communication.domain.models import Conversation, Message, OutboundCampaign

        p = self._seed_hatirlatma_participant()
        p.attendance = ExamParticipant.Attendance.ABSENT
        p.save(update_fields=['attendance'])
        self.in_class.telefon = '5551112233'
        self.in_class.save(update_fields=['telefon'])

        def fake_dispatch(*_args, **_kwargs):
            conv = Conversation.objects.create(
                kurum=self.kurum, sube=self.sube, channel='WHATSAPP',
                contact_phone='905551112233', contact_type=RecipientType.OGRENCI,
                ogrenci=self.in_class,
            )
            msg = Message.objects.create(
                conversation=conv, direction=MessageDirection.OUTBOUND,
                body='Sınava katılmadınız.', status='SENT',
            )
            return SendResult(success=True, message_id=str(msg.id))

        with patch(
            'apps.communication.application.notification_dispatcher.dispatch_event',
            side_effect=fake_dispatch,
        ):
            res = self.client.post(
                f'{EXAMS_URL}{self.exam.id}/hatirlatma/send/',
                {
                    'participant_ids': [p.id],
                    'include_student': True,
                    'veli_ids': [],
                    'event_key': 'sinav.yoklama',
                },
                format='json', **self.headers,
            )
        self.assertEqual(res.status_code, 200, res.content[:400])
        self.assertEqual(res.json()['sent'], 1)
        campaign = OutboundCampaign.objects.get(kurum=self.kurum)
        self.assertEqual(campaign.title, 'Sınav yoklama — API Sınav')
        self.assertEqual(campaign.messages.count(), 1)
        self.assertIn(self.in_class.id, campaign.recipient_filter_json['included_ogrenci_ids'])

    def test_hatirlatma_send_appears_in_bulk_history(self):
        from unittest.mock import patch

        from apps.communication.application.communication_service import SendResult
        from apps.communication.domain.enums import MessageDirection, RecipientType
        from apps.communication.domain.models import Conversation, Message, OutboundCampaign

        p = self._seed_hatirlatma_participant()
        other = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        self.in_class.telefon = '5551112233'
        self.in_class.save(update_fields=['telefon'])
        self.classless_12.telefon = '5559998877'
        self.classless_12.save(update_fields=['telefon'])

        def fake_dispatch(*_args, **_kwargs):
            conv = Conversation.objects.create(
                kurum=self.kurum, sube=self.sube, channel='WHATSAPP',
                contact_phone='905551112233', contact_type=RecipientType.OGRENCI,
                ogrenci=self.in_class,
            )
            msg = Message.objects.create(
                conversation=conv, direction=MessageDirection.OUTBOUND,
                body='Sınav bilgisi.', status='SENT',
            )
            return SendResult(success=True, message_id=str(msg.id))

        with patch(
            'apps.communication.application.notification_dispatcher.dispatch_event',
            side_effect=fake_dispatch,
        ) as dispatch:
            res = self.client.post(
                f'{EXAMS_URL}{self.exam.id}/hatirlatma/send/',
                {
                    'participant_ids': [p.id, other.id],
                    'student_ids': [self.in_class.id],
                    'veli_ids': [],
                    'event_key': 'sinav.hatirlatma',
                },
                format='json', **self.headers,
            )
        self.assertEqual(res.status_code, 200, res.content[:400])
        self.assertEqual(res.json()['sent'], 1)
        self.assertEqual(dispatch.call_count, 1)
        campaign = OutboundCampaign.objects.get(kurum=self.kurum)
        self.assertEqual(campaign.title, 'Sınav bilgisi — API Sınav')
        self.assertEqual(campaign.recipient_filter_json['origin'], 'sinav.hatirlatma')
        self.assertEqual(campaign.recipient_filter_json['included_ogrenci_ids'], [self.in_class.id])

    def test_new_participant_defaults_present(self):
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.in_class.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:300])
        self.assertEqual(res.json()['attendance'], 'present')

    def test_bulk_attendance_marks_visible(self):
        a = ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        b = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/bulk-attendance/',
            {'attendance': 'absent', 'participant_ids': [a.id, b.id]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        self.assertEqual(res.json()['updated'], 2)
        a.refresh_from_db()
        b.refresh_from_db()
        self.assertEqual(a.attendance, 'absent')
        self.assertEqual(b.attendance, 'absent')

    def test_bulk_attendance_does_not_clear_seat_lock(self):
        from django.utils import timezone
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        p = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=4,
            notified_at=timezone.now(), notified_room_id=room.id, notified_seat_no=4,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/bulk-attendance/',
            {'attendance': 'absent', 'participant_ids': [p.id]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        p.refresh_from_db()
        self.assertEqual(p.attendance, 'absent')
        self.assertEqual(p.seat_no, 4)
        self.assertEqual(p.room_id, room.id)
        self.assertIsNotNone(p.notified_at)

    def test_remove_leaves_seat_gap(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        first = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        middle = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, room=room, seat_no=2,
        )
        last = ExamParticipant.objects.create(
            exam=self.exam, student=self.other_class, room=room, seat_no=3,
        )
        res = self.client.delete(
            f'{EXAMS_URL}{self.exam.id}/participants/{middle.id}/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 204)
        first.refresh_from_db()
        last.refresh_from_db()
        self.assertEqual(first.seat_no, 1)
        self.assertEqual(last.seat_no, 3)

    def test_add_to_explicit_empty_seat(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        ExamParticipant.objects.create(
            exam=self.exam, student=self.other_class, room=room, seat_no=3,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.classless_12.id, 'room_id': room.id, 'seat_no': 2},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:300])
        self.assertEqual(res.json()['seat_no'], 2)
        self.assertEqual(res.json()['room_id'], room.id)
        kept = ExamParticipant.objects.get(exam=self.exam, student=self.other_class)
        self.assertEqual(kept.seat_no, 3)

    def test_add_rejects_occupied_seat(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=2,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.classless_12.id, 'room_id': room.id, 'seat_no': 2},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400)
        self.assertFalse(
            ExamParticipant.objects.filter(exam=self.exam, student=self.classless_12).exists()
        )

    def test_add_fills_vacated_seat(self):
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
        )
        ExamParticipant.objects.create(
            exam=self.exam, student=self.other_class, room=room, seat_no=3,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': self.classless_12.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:300])
        self.assertEqual(res.json()['seat_no'], 2)
        self.assertEqual(res.json()['room_id'], room.id)
        kept = ExamParticipant.objects.get(exam=self.exam, student=self.other_class)
        self.assertEqual(kept.seat_no, 3)

    def test_apply_seating_keeps_notified_seats(self):
        from django.utils import timezone
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        locked = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=4,
            notified_at=timezone.now(), notified_room_id=room.id, notified_seat_no=4,
        )
        other = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, room=room, seat_no=1,
        )
        result = apply_seating(self.exam, mode='sequential')
        self.assertTrue(result['ok'])
        self.assertEqual(result['locked'], 1)
        locked.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual(locked.seat_no, 4)
        self.assertEqual(locked.room_id, room.id)
        self.assertNotEqual((other.room_id, other.seat_no), (locked.room_id, locked.seat_no))
        self.assertIsNotNone(other.seat_no)

    def test_participants_serialize_lock_and_stale(self):
        from django.utils import timezone
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=4,
            notified_at=timezone.now(), notified_room_id=room.id, notified_seat_no=4,
        )
        stale = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, room=room, seat_no=2,
            notified_at=timezone.now(), notified_room_id=room.id, notified_seat_no=5,
        )
        res = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        self.assertEqual(res.status_code, 200)
        by_id = {r['student_id']: r for r in res.json()['participants']}
        locked = by_id[self.in_class.id]
        moved = by_id[stale.student_id]
        self.assertTrue(locked['seat_locked'])
        self.assertFalse(locked['seat_stale'])
        self.assertTrue(moved['seat_locked'])
        self.assertTrue(moved['seat_stale'])

    def test_search_lists_other_session_student(self):
        ici = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta içi', order=0, schedule_preference='HAFTA_ICI',
        )
        sonu = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta sonu', order=1, schedule_preference='HAFTA_SONU',
        )
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, exam_session=sonu, room=room, seat_no=4,
        )
        res = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Ayşe', 'exam_session_id': ici.id},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        hit = next(x for x in res.json() if x['id'] == self.in_class.id)
        self.assertTrue(hit['in_other_session'])
        self.assertIn('profil_foto', hit)
        self.assertIsInstance(hit['profil_foto'], str)
        self.assertEqual(hit['other_session']['exam_session_id'], sonu.id)
        self.assertEqual(hit['other_session']['seat_no'], 4)
        self.assertFalse(hit['on_list'])
        same = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Ayşe', 'exam_session_id': sonu.id},
            **self.headers,
        )
        listed = next(x for x in same.json() if x['id'] == self.in_class.id)
        self.assertTrue(listed['on_list'])
        self.assertEqual(listed['seat_no'], 4)
        self.assertFalse(listed['in_other_session'])

    def test_search_hides_outside_audience_keeps_listed(self):
        from apps.coaching.olcme_degerlendirme.models import ExamAudience
        ExamAudience.objects.create(exam=self.exam, sinif_seviyesi=self.sev12)
        ExamParticipant.objects.create(exam=self.exam, student=self.other_class)
        outside = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Mert'},
            **self.headers,
        )
        self.assertEqual(outside.status_code, 200, outside.content[:300])
        self.assertNotIn(self.outsider.id, {row['id'] for row in outside.json()})
        grade11 = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Ali'},
            **self.headers,
        )
        listed = next(row for row in grade11.json() if row['id'] == self.other_class.id)
        self.assertTrue(listed['on_list'])
        match = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Arda'},
            **self.headers,
        )
        hit = next(row for row in match.json() if row['id'] == self.classless_12.id)
        self.assertFalse(hit['on_list'])
        self.assertEqual(hit['sinif_seviyesi'], '12. Sınıf')

    def test_list_flags_inactive_enrollment_not_guest(self):
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        ExamParticipant.objects.create(exam=self.exam, student=self.other_class)
        guest = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Misafir', soyad='Öğrenci', kayit_turu='gunu_birlik',
        )
        ExamParticipant.objects.create(exam=self.exam, student=guest)
        OgrenciKayit.objects.filter(ogrenci=self.other_class).update(aktif_mi=False)
        res = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content[:300])
        body = res.json()
        rows = body['participants'] if isinstance(body, dict) else body
        flags = {row['student_id']: row['kayit_pasif'] for row in rows}
        self.assertFalse(flags[self.in_class.id])
        self.assertTrue(flags[self.other_class.id])
        self.assertFalse(flags[guest.id])

    def test_add_moves_student_from_other_session(self):
        ici = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta içi', order=0, schedule_preference='HAFTA_ICI',
        )
        sonu = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta sonu', order=1, schedule_preference='HAFTA_SONU',
        )
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        p = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, exam_session=sonu, room=room, seat_no=4,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {
                'student_id': self.in_class.id,
                'exam_session_id': ici.id,
                'room_id': room.id,
                'seat_no': 2,
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:300])
        p.refresh_from_db()
        self.assertEqual(p.exam_session_id, ici.id)
        self.assertEqual(p.seat_no, 2)
        self.assertEqual(
            ExamParticipant.objects.filter(exam=self.exam, student=self.in_class).count(),
            1,
        )

    def test_patch_moves_session_and_frees_old_seat(self):
        ici = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta içi', order=0, schedule_preference='HAFTA_ICI',
        )
        sonu = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta sonu', order=1, schedule_preference='HAFTA_SONU',
        )
        room = ExamRoom.objects.create(exam=self.exam, name='A', capacity=10, order=0)
        p = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, exam_session=sonu, room=room, seat_no=4,
        )
        res = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/participants/{p.id}/',
            {'exam_session_id': ici.id},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        p.refresh_from_db()
        self.assertEqual(p.exam_session_id, ici.id)
        self.assertEqual(p.seat_no, 1)
        self.assertFalse(
            ExamParticipant.objects.filter(
                exam=self.exam, exam_session=sonu, room=room, seat_no=4,
            ).exists()
        )

    def test_deneme_salon_rename_and_delete(self):
        base = '/api/coaching/olcme-degerlendirme/deneme-salonlari/'
        created = self.client.post(base, {'name': 'Vizyon', 'capacity': 84}, format='json', **self.headers)
        self.assertEqual(created.status_code, 200, created.content[:300])
        salon_id = created.json()['id']
        renamed = self.client.patch(
            f'{base}{salon_id}/',
            {'name': 'Vizyon A', 'capacity': 90},
            format='json', **self.headers,
        )
        self.assertEqual(renamed.status_code, 200, renamed.content[:300])
        self.assertEqual(renamed.json()['name'], 'Vizyon A')
        self.assertEqual(renamed.json()['capacity'], 90)
        listed = self.client.get(base, **self.headers)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([row['name'] for row in listed.json()], ['Vizyon A'])
        deleted = self.client.delete(f'{base}{salon_id}/', **self.headers)
        self.assertEqual(deleted.status_code, 204)
        listed = self.client.get(base, **self.headers)
        self.assertEqual(listed.json(), [])

    def test_removed_walk_in_can_be_added_to_other_session(self):
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE
        from apps.coaching.olcme_degerlendirme.services.exam_roster import replace_auto_participants

        ExamAudience.objects.create(exam=self.exam, sinif_seviyesi=self.sev12)
        guest = self._ogr('Deniz', 'Misafir', seviye=self.sev12)
        guest.kayit_turu = GUNU_BIRLIK_CODE
        guest.save(update_fields=['kayit_turu'])
        ici = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta içi', order=0, schedule_preference='HAFTA_ICI',
        )
        sonu = ExamSessionModel.objects.create(
            exam=self.exam, name='Hafta sonu', order=1, schedule_preference='HAFTA_SONU',
        )
        row = ExamParticipant.objects.create(
            exam=self.exam, student=guest, exam_session=ici,
            source=ExamParticipant.Source.AUTO, sinif_seviyesi=self.sev12,
        )
        # Kitle yenilemesi tek deneme öğrencisini oturumlardan silmemeli.
        replace_auto_participants(self.exam, [])
        self.assertTrue(ExamParticipant.objects.filter(pk=row.pk, exam_session=ici).exists())

        on_other = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Deniz', 'exam_session_id': sonu.id},
            **self.headers,
        )
        listed = next(item for item in on_other.json() if item['id'] == guest.id)
        self.assertTrue(listed['in_other_session'])

        removed = self.client.delete(
            f'{EXAMS_URL}{self.exam.id}/participants/{row.id}/',
            **self.headers,
        )
        self.assertEqual(removed.status_code, 204)
        self.assertFalse(ExamParticipant.objects.filter(exam=self.exam, student=guest).exists())

        # Kaydı kalkınca başka oturumun eksik listesine kendiliğinden düşmez.
        missing = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/missing/',
            **self.headers,
        )
        self.assertNotIn(guest.id, {item['student_id'] for item in missing.json()['students']})
        search = self.client.get(
            f'{EXAMS_URL}{self.exam.id}/participants/search/',
            {'q': 'Deniz', 'exam_session_id': sonu.id},
            **self.headers,
        )
        self.assertNotIn(guest.id, {item['id'] for item in search.json()})

        added = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/participants/add/',
            {'student_id': guest.id, 'exam_session_id': sonu.id},
            format='json', **self.headers,
        )
        self.assertEqual(added.status_code, 201, added.content[:300])
        placed = ExamParticipant.objects.get(exam=self.exam, student=guest)
        self.assertEqual(placed.exam_session_id, sonu.id)

    def test_tek_deneme_baska_sinavin_listesinde_gorunmez(self):
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        ExamAudience.objects.create(exam=self.exam, sinif_seviyesi=self.sev12)
        guest = self._ogr('Gizem', 'Deneme', seviye=self.sev12)
        guest.kayit_turu = GUNU_BIRLIK_CODE
        guest.save(update_fields=['kayit_turu'])
        ExamParticipant.objects.create(
            exam=self.exam, student=guest, source=ExamParticipant.Source.MANUAL,
            sinif_seviyesi=self.sev12,
        )
        other = Exam.objects.create(
            name='Yeni Deneme', exam_type='YKS_TYT',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        ExamAudience.objects.create(exam=other, sinif_seviyesi=self.sev12)

        missing = self.client.get(
            f'{EXAMS_URL}{other.id}/participants/missing/',
            **self.headers,
        )
        self.assertEqual(missing.status_code, 200, missing.content[:300])
        ids = {row['student_id'] for row in missing.json()['students']}
        self.assertNotIn(guest.id, ids)
        self.assertIn(self.classless_12.id, ids)
        self.assertFalse(ExamParticipant.objects.filter(exam=other, student=guest).exists())

        search = self.client.get(
            f'{EXAMS_URL}{other.id}/participants/search/',
            {'q': 'Gizem'},
            **self.headers,
        )
        self.assertNotIn(guest.id, {row['id'] for row in search.json()})

        copied = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/copy/',
            {'name': 'Yeni Deneme Kopya'},
            format='json', **self.headers,
        )
        self.assertEqual(copied.status_code, 201, copied.content[:400])
        clone = Exam.objects.get(id=copied.json()['id'])
        self.assertFalse(clone.participants.filter(student=guest).exists())
        self.assertTrue(clone.participants.filter(student=self.classless_12).exists())

    def test_hatirlatma_preview_rejects_unknown_event(self):
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/hatirlatma/preview/',
            {'event_key': 'sinav.olmayan'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_deneme_salonlari_case_insensitive_update_and_conflict(self):
        url = '/api/coaching/olcme-degerlendirme/deneme-salonlari/'
        r1 = self.client.post(url, {'name': '3K Vizyon', 'capacity': 135}, format='json', **self.headers)
        self.assertEqual(r1.status_code, 200, r1.content[:200])
        sid1 = r1.json()['id']

        r2 = self.client.post(url, {'name': '3k vizyon', 'capacity': 140}, format='json', **self.headers)
        self.assertEqual(r2.status_code, 200, r2.content[:200])
        self.assertEqual(r2.json()['id'], sid1)
        self.assertEqual(r2.json()['capacity'], 140)

        r3 = self.client.post(url, {'name': 'Salon A', 'capacity': 30}, format='json', **self.headers)
        self.assertEqual(r3.status_code, 200, r3.content[:200])
        sid3 = r3.json()['id']

        conflict = self.client.patch(
            f'{url}{sid3}/', {'name': '3K VIZYON', 'capacity': 30}, format='json', **self.headers,
        )
        self.assertEqual(conflict.status_code, 400)

        deleted = self.client.delete(f'{url}{sid3}/', **self.headers)
        self.assertEqual(deleted.status_code, 204)

    def test_search_candidate_students_returns_active_sube_matches(self):
        res = self.client.get(
            f'{EXAMS_URL}students/search/',
            {'q': self.in_class.ad[:2]},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:200])
        ids = {row['student_id'] for row in res.json()}
        self.assertIn(self.in_class.id, ids)

    def test_apply_explicit_seating_falls_back_to_room_name_on_index_drift(self):
        from apps.coaching.olcme_degerlendirme.services.exam_roster import apply_explicit_seating

        room = ExamRoom.objects.create(exam=self.exam, name='3K Vizyon', capacity=10, order=0)
        ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        # Simüle edilen kaymış room_index=99 olsa bile room_name eşleşmesi ile doğru odaya yerleştirilir
        res = apply_explicit_seating(self.exam, [{
            'student_id': self.in_class.id,
            'room_index': 99,
            'room_name': '3K Vizyon',
            'seat_no': 4,
        }])
        self.assertTrue(res['ok'])
        self.assertEqual(res['placed'], 1)
        p = ExamParticipant.objects.get(exam=self.exam, student=self.in_class)
        self.assertEqual(p.room_id, room.id)
        self.assertEqual(p.seat_no, 4)

    def test_seating_include_locked_preserves_history_and_marks_stale(self):
        from django.utils import timezone

        room = ExamRoom.objects.create(exam=self.exam, name='3K Vizyon', capacity=10, order=0)
        sent_at = timezone.now()
        # in_class ve classless_12 sıralı modda farklı sıraya düşecek şekilde başlangıç ver
        p1 = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=2,
            notified_at=sent_at, notified_room_id=room.id, notified_seat_no=2,
        )
        p2 = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, room=room, seat_no=1,
            notified_at=sent_at, notified_room_id=room.id, notified_seat_no=1,
        )

        # include_locked=False iken kilitli yerler korunmalı
        keep = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/seating/',
            {'mode': 'sequential', 'include_locked': False},
            format='json', **self.headers,
        )
        self.assertEqual(keep.status_code, 200, keep.content[:300])
        p1.refresh_from_db()
        p2.refresh_from_db()
        self.assertEqual(p1.seat_no, 2)
        self.assertEqual(p2.seat_no, 1)

        # Sıralı dizilimde p1'in 2 yerine başka sıraya düşmesi için soyada göre ters konumla
        # Önce p1'in sırasını 5 yapalım ki sequential modda 1 veya 2'ye yerleşip stale olsun
        ExamParticipant.objects.filter(pk=p1.pk).update(seat_no=5, notified_seat_no=5)
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/seating/',
            {'mode': 'sequential', 'include_locked': True},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        p1.refresh_from_db()
        self.assertIn(p1.seat_no, (1, 2))
        self.assertEqual(p1.notified_seat_no, 5)
        self.assertIsNotNone(p1.notified_at)

        listed = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        row = next(r for r in listed.json()['participants'] if r['id'] == p1.id)
        self.assertTrue(row['seat_stale'])
        self.assertEqual(row['notified_seat_no'], 5)
        self.assertIsNotNone(row['notified_at'])

    def test_swap_allows_stale_without_force_and_blocks_fresh_locked(self):
        from django.utils import timezone

        room = ExamRoom.objects.create(exam=self.exam, name='3K Vizyon', capacity=10, order=0)
        sent_at = timezone.now()
        stale_a = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, room=room, seat_no=1,
            notified_at=sent_at, notified_room_id=room.id, notified_seat_no=8,
        )
        stale_b = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, room=room, seat_no=2,
            notified_at=sent_at, notified_room_id=room.id, notified_seat_no=9,
        )
        fresh = ExamParticipant.objects.create(
            exam=self.exam, student=self.other_class, room=room, seat_no=3,
            notified_at=sent_at, notified_room_id=room.id, notified_seat_no=3,
        )

        url = f'{EXAMS_URL}{self.exam.id}/participants/swap/'
        # 1) Stale <-> stale force=False ile doğrudan takas edilebilmeli
        ok_swap = self.client.post(
            url, {'first_id': stale_a.id, 'second_id': stale_b.id, 'force': False},
            format='json', **self.headers,
        )
        self.assertEqual(ok_swap.status_code, 200, ok_swap.content[:300])
        stale_a.refresh_from_db()
        stale_b.refresh_from_db()
        self.assertEqual((stale_a.seat_no, stale_b.seat_no), (2, 1))
        self.assertEqual((stale_a.notified_seat_no, stale_b.notified_seat_no), (8, 9))

        # 2) Stale <-> taze kilitli force=False ile 409 dönmeli (taze kilitli korunmalı)
        blocked = self.client.post(
            url, {'first_id': stale_a.id, 'second_id': fresh.id, 'force': False},
            format='json', **self.headers,
        )
        self.assertEqual(blocked.status_code, 409, blocked.content[:300])
        self.assertEqual(blocked.json()['locked_ids'], [fresh.id])

        # 3) force=True ile takas edilebilmeli
        forced = self.client.post(
            url, {'first_id': stale_a.id, 'second_id': fresh.id, 'force': True},
            format='json', **self.headers,
        )
        self.assertEqual(forced.status_code, 200, forced.content[:300])

        # 4) apply_seating(include_locked=False) stale olanları taşırken taze kilitliyi korumalı
        ExamParticipant.objects.filter(pk=stale_a.pk).update(seat_no=7, notified_seat_no=8)
        ExamParticipant.objects.filter(pk=stale_b.pk).update(seat_no=6, notified_seat_no=9)
        ExamParticipant.objects.filter(pk=fresh.pk).update(seat_no=3, notified_seat_no=3)
        reseat = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/seating/',
            {'mode': 'sequential', 'include_locked': False},
            format='json', **self.headers,
        )
        self.assertEqual(reseat.status_code, 200, reseat.content[:300])
        fresh.refresh_from_db()
        stale_a.refresh_from_db()
        stale_b.refresh_from_db()
        self.assertEqual(fresh.seat_no, 3)
        self.assertNotEqual(stale_a.seat_no, 7)
        self.assertNotEqual(stale_b.seat_no, 6)

    def test_move_participant_session_with_target_seat_and_scoped_replace_rooms(self):
        s1 = ExamSessionModel.objects.create(
            exam=self.exam, name='1. Oturum', order=0, schedule_preference='HAFTA_ICI',
        )
        s2 = ExamSessionModel.objects.create(
            exam=self.exam, name='2. Oturum', order=1, schedule_preference='HAFTA_SONU',
        )
        r1 = ExamRoom.objects.create(
            exam=self.exam, name='Salon A', capacity=10, order=0, exam_session=s1,
        )
        r2 = ExamRoom.objects.create(
            exam=self.exam, name='Salon B', capacity=10, order=1, exam_session=s2,
        )
        p = ExamParticipant.objects.create(
            exam=self.exam, student=self.in_class, exam_session=s2, room=r2, seat_no=4,
        )

        # 1) Başka oturuma taşırken hedef salon/sıraya tek işlemde yerleşmeli, çift kayıt açılmamalı
        moved = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/participants/{p.id}/',
            {'exam_session_id': s1.id, 'room_id': r1.id, 'seat_no': 7},
            format='json', **self.headers,
        )
        self.assertEqual(moved.status_code, 200, moved.content[:300])
        self.assertEqual(
            ExamParticipant.objects.filter(exam=self.exam, student=self.in_class).count(),
            1,
        )
        p.refresh_from_db()
        self.assertEqual((p.exam_session_id, p.room_id, p.seat_no), (s1.id, r1.id, 7))

        # 2) PUT /rooms/ exam_session_id ile çağrılırsa diğer oturumun salonu silinmemeli
        r_s2_student = ExamParticipant.objects.create(
            exam=self.exam, student=self.classless_12, exam_session=s2, room=r2, seat_no=2,
        )
        upd = self.client.put(
            f'{EXAMS_URL}{self.exam.id}/rooms/',
            {
                'exam_session_id': s1.id,
                'rooms': [{'id': r1.id, 'name': 'Salon A Yeni', 'capacity': 12, 'exam_session_id': s1.id}],
            },
            format='json', **self.headers,
        )
        self.assertEqual(upd.status_code, 200, upd.content[:300])
        self.assertTrue(ExamRoom.objects.filter(pk=r2.id).exists())
        r_s2_student.refresh_from_db()
        self.assertEqual((r_s2_student.room_id, r_s2_student.seat_no), (r2.id, 2))

    def test_participants_include_wa_delivery_status(self):
        from apps.communication.domain.enums import Channel, MessageDirection, MessageStatus
        from apps.communication.domain.models import Conversation, Message

        p_read = ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        p_fail = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        p_none = ExamParticipant.objects.create(exam=self.exam, student=self.other_class)

        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube,
            channel=Channel.WHATSAPP, contact_phone='905551112233',
        )
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            status=MessageStatus.DELIVERED,
            source_ref_id=f'sinav.hatirlatma:{self.exam.id}:{p_read.id}:veli:1',
        )
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            status=MessageStatus.READ,
            source_ref_id=f'sinav.hatirlatma:{self.exam.id}:{p_read.id}:ogrenci',
        )
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            status=MessageStatus.FAILED,
            failed_reason='Numara WhatsApp kullanmıyor',
            source_ref_id=f'sinav.hatirlatma:{self.exam.id}:{p_fail.id}:veli:2',
        )

        res = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content[:300])
        by_id = {r['id']: r for r in res.json()['participants']}
        self.assertEqual(by_id[p_read.id]['wa_status']['status'], 'READ')
        self.assertEqual(by_id[p_read.id]['wa_status']['veli_status'], 'DELIVERED')
        self.assertEqual(by_id[p_read.id]['wa_status']['ogrenci_status'], 'READ')
        self.assertFalse(by_id[p_read.id]['wa_status']['has_failed'])

        self.assertEqual(by_id[p_fail.id]['wa_status']['status'], 'FAILED')
        self.assertTrue(by_id[p_fail.id]['wa_status']['has_failed'])
        self.assertIn('WhatsApp', by_id[p_fail.id]['wa_status']['failed_reason'])

        self.assertIsNone(by_id[p_none.id]['wa_status'])

    def test_participants_program_label_kutuphane_and_deneme_kulubu(self):
        from django.utils import timezone
        from apps.kutuphane.domain.models import AssignmentStatus, Library, Seat, SeatAssignment

        self.classless_12.kayit_turu = 'deneme_kulubu'
        self.classless_12.save(update_fields=['kayit_turu'])

        lib_student = self._ogr('Selin', 'Kutuphane', seviye=self.sev12)
        lib = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='Ana Salon', kod='ANA', kapasite=20,
        )
        seat = Seat.objects.create(library=lib, masa_no='M1')
        SeatAssignment.objects.create(
            library=lib, seat=seat, ogrenci_id=lib_student.id,
            baslangic_tarihi=timezone.now().date(), durum=AssignmentStatus.ACTIVE,
        )

        p_class = ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        p_dk = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        p_lib = ExamParticipant.objects.create(exam=self.exam, student=lib_student)

        res = self.client.get(f'{EXAMS_URL}{self.exam.id}/participants/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content[:300])
        by_id = {r['id']: r for r in res.json()['participants']}
        self.assertEqual(by_id[p_class.id]['program_label'], '')
        self.assertEqual(by_id[p_dk.id]['program_label'], 'Deneme Kulübü')
        self.assertEqual(by_id[p_lib.id]['program_label'], 'Kütüphane')

    def test_hatirlatma_send_respects_explicit_targets_for_siblings(self):
        from unittest.mock import MagicMock, patch
        from apps.ogrenci.domain.models import OgrenciVeli

        p1 = ExamParticipant.objects.create(exam=self.exam, student=self.in_class)
        p2 = ExamParticipant.objects.create(exam=self.exam, student=self.classless_12)
        # İki öğrenci aynı veli_id değil ama aynı telefona bağlı veya aynı parent kaydını paylaşabilir;
        # burada her iki öğrenci için ayrı OgrenciVeli oluşturup yalnız p1'in velisi + p2'nin öğrencisini target verelim
        v1 = OgrenciVeli.objects.create(
            ogrenci=self.in_class, ad='Ortak', soyad='Veli', telefon='05551112233',
        )
        OgrenciVeli.objects.create(
            ogrenci=self.classless_12, ad='Diger', soyad='Veli', telefon='05554445566',
        )
        mock_event = MagicMock(key='sinav.hatirlatma', opt_in_category='exam_info')
        mock_res = MagicMock(success=True, message_id=None, error='')
        fake_rows = [
            {
                'participant_id': p1.id,
                'student_id': self.in_class.id,
                'recipients': [
                    {'recipient_type': 'veli', 'veli_id': v1.id, 'display_name': 'Ortak Veli', 'skip_reason': ''},
                    {'recipient_type': 'ogrenci', 'display_name': 'Ayşe', 'skip_reason': ''},
                ],
            },
            {
                'participant_id': p2.id,
                'student_id': self.classless_12.id,
                'recipients': [
                    {'recipient_type': 'veli', 'veli_id': v1.id, 'display_name': 'Ortak Veli', 'skip_reason': ''},
                    {'recipient_type': 'ogrenci', 'display_name': 'Burak', 'skip_reason': ''},
                ],
            },
        ]
        with patch(
            'apps.coaching.olcme_degerlendirme.views.roster_views._notify_event_or_error',
            return_value=(mock_event, None),
        ), patch(
            'apps.coaching.olcme_degerlendirme.views.roster_views._hatirlatma_rows',
            return_value=fake_rows,
        ), patch(
            'apps.communication.application.notification_dispatcher.dispatch_event',
            return_value=mock_res,
        ) as mock_dispatch:
            res = self.client.post(
                f'{EXAMS_URL}{self.exam.id}/hatirlatma/send/',
                {
                    'participant_ids': [p1.id, p2.id],
                    'veli_ids': [v1.id],
                    'student_ids': [self.classless_12.id],
                    'targets': [
                        {'participant_id': p1.id, 'kind': 'veli', 'person_id': v1.id},
                        {'participant_id': p2.id, 'kind': 'ogrenci', 'person_id': self.classless_12.id},
                    ],
                    'event_key': 'sinav.hatirlatma',
                },
                format='json', **self.headers,
            )
        self.assertEqual(res.status_code, 200, res.content[:300])
        self.assertEqual(res.json()['sent'], 2)
        self.assertEqual(mock_dispatch.call_count, 2)
        sent_pairs = {(r['participant_id'], r['kind'], r['person_id']) for r in res.json()['results']}
        self.assertEqual(sent_pairs, {(p1.id, 'veli', v1.id), (p2.id, 'ogrenci', self.classless_12.id)})

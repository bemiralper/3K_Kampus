"""DAT sağlık denetimi, sanal optik form, satır içi cevap düzeltme ve CSV dışa aktarım testleri."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    AnswerKey,
    AnswerKeyItem,
    Exam,
    ExamParticipant,
    ExamRoom,
    ExamSection,
    ExamSession,
    StudentAnswer,
)
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sube.domain.models import Sube

User = get_user_model()


class ResultAuditAndOpticalSheetTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='AUDT')
        self.other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='OTHR')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='AUDT-1')
        self.user = User.objects.create_superuser(username='audit_admin', email='a@example.com', password='pw')
        self.client.force_authenticate(user=self.user)
        self.client.credentials(
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )

        self.exam = Exam.objects.create(
            name='Audit TYT',
            exam_type='YKS_TYT',
            booklet_type='AB',
            wrong_answer_count=4,
            status=Exam.Status.RESULTS_UPLOADED,
            kurum=self.kurum,
            sube=self.sube,
        )
        self.section = ExamSection.objects.create(
            exam=self.exam, name='Türkçe', order=1, question_start=1, question_end=12,
        )
        self.a_key = AnswerKey.objects.create(exam=self.exam, booklet='A', is_primary=True)
        self.b_key = AnswerKey.objects.create(exam=self.exam, booklet='B', is_primary=False)
        # A cevapları hepsi A, B cevapları hepsi B → kitapçık şüphesi testi net çıkar!
        for q in range(1, 13):
            AnswerKeyItem.objects.create(
                answer_key=self.a_key, section=self.section,
                question_number=q, correct_answer='A',
            )
            AnswerKeyItem.objects.create(
                answer_key=self.b_key, section=self.section,
                question_number=q, correct_answer='B',
            )

        self.session = ExamSession.objects.create(
            exam=self.exam,
            status=ExamSession.Status.COMPLETED,
            original_filename='audit.dat',
            total_rows=4,
            matched_count=4,
            unmatched_count=0,
        )
        self.room = ExamRoom.objects.create(exam=self.exam, name='Salon 1', capacity=30, order=1)

        def mk_stu(ad, soyad, tc):
            return Ogrenci.objects.create(
                kurum=self.kurum, sube=self.sube,
                ad=ad, soyad=soyad, tc_kimlik_no=tc,
            )

        self.s_suspect = mk_stu('Ali', 'Şüpheli', '10000000101')
        self.s_absent = mk_stu('Veli', 'Yoklama', '10000000102')
        self.s_missing = mk_stu('Ayşe', 'Kayıp', '10000000103')
        self.s_unlisted = mk_stu('Can', 'Misafir', '10000000104')
        self.s_weak = mk_stu('Zeynep', 'Zayıf', '10000000105')

        ExamParticipant.objects.create(
            exam=self.exam, student=self.s_suspect, room=self.room, seat_no=1, attendance='present',
        )
        ExamParticipant.objects.create(
            exam=self.exam, student=self.s_absent, room=self.room, seat_no=2, attendance='absent',
        )
        ExamParticipant.objects.create(
            exam=self.exam, student=self.s_missing, room=self.room, seat_no=3, attendance='present',
        )
        ExamParticipant.objects.create(
            exam=self.exam, student=self.s_weak, room=self.room, seat_no=4, attendance='present',
        )

        # 1) A işaretlenmiş ama tüm cevaplar 'B' → kitapçık şüphesi + tek şık yoğun!
        self.sa_suspect = StudentAnswer.objects.create(
            session=self.session, student=self.s_suspect,
            raw_student_id='101', raw_student_name='ALI SUPHELI', raw_tc_kimlik='10000000101',
            booklet='A', answers={str(q): 'B' for q in range(1, 13)},
            comparison={str(q): {'given': 'B', 'correct': 'A', 'result': 'wrong'} for q in range(1, 13)},
            total_correct=0, total_wrong=12, total_empty=0, total_net=Decimal('-3.00'),
            match_method='tc', match_score=1.0,
        )
        # 2) Yoklamada absent ama sonucu var + geçersiz karakter ('?') + düşük doluluk!
        self.sa_absent = StudentAnswer.objects.create(
            session=self.session, student=self.s_absent,
            raw_student_id='102', raw_student_name='VELI YOKLAMA', raw_tc_kimlik='10000000102',
            booklet='A', answers={'1': 'A', '2': '?', **{str(q): '' for q in range(3, 13)}},
            total_correct=1, total_wrong=0, total_empty=11, total_net=Decimal('1.00'),
            match_method='tc', match_score=1.0,
        )
        # 3) Listede olmayan öğrenci + mükerrer raw_student_id ('104')!
        self.sa_unlisted = StudentAnswer.objects.create(
            session=self.session, student=self.s_unlisted,
            raw_student_id='104', raw_student_name='CAN MISAFIR', raw_tc_kimlik='10000000104',
            booklet='A', answers={str(q): 'A' if q % 2 else 'C' for q in range(1, 13)},
            total_correct=6, total_wrong=6, total_empty=0, total_net=Decimal('4.50'),
            match_method='id', match_score=1.0,
        )
        # 4) Zayıf isim eşleşmesi + mükerrer raw_student_id ('104')!
        self.sa_weak = StudentAnswer.objects.create(
            session=self.session, student=self.s_weak,
            raw_student_id='104', raw_student_name='ZEYNEP ZAYF', raw_tc_kimlik='',
            booklet='A', answers={str(q): 'A' if q <= 8 else 'D' for q in range(1, 13)},
            total_correct=8, total_wrong=4, total_empty=0, total_net=Decimal('7.00'),
            match_method='name', match_score=0.72,
        )

    def test_audit_detects_all_flags_and_missing_present(self):
        r = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{self.session.id}/audit/'
        )
        self.assertEqual(r.status_code, 200)
        data = r.json()
        c = data['counts']
        self.assertEqual(c['booklet_suspect'], 1)
        self.assertEqual(c['single_choice'], 1)
        self.assertEqual(c['absent_with_result'], 1)
        self.assertEqual(c['invalid_chars'], 1)
        self.assertEqual(c['low_fill'], 1)
        self.assertEqual(c['unlisted'], 1)
        self.assertEqual(c['weak_match'], 1)
        self.assertEqual(c['duplicate_raw'], 2)
        self.assertEqual(c['missing_present'], 1)
        self.assertEqual(data['missing_present'][0]['student_id'], self.s_missing.id)
        self.assertEqual(data['booklet_suspects'][0]['suggested_booklet'], 'B')
        self.assertAlmostEqual(data['booklet_suspects'][0]['diff'], 15.0)
        self.assertIn('booklet_suspect', data['row_flags'][str(self.sa_suspect.id)])
        self.assertIn('absent_with_result', data['row_flags'][str(self.sa_absent.id)])
        self.assertIn('invalid_chars', data['row_flags'][str(self.sa_absent.id)])
        self.assertIn('duplicate_raw', data['row_flags'][str(self.sa_unlisted.id)])
        self.assertIn('weak_match', data['row_flags'][str(self.sa_weak.id)])

    def test_optical_sheet_and_inline_answer_edit_rescores(self):
        r = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/students/{self.sa_suspect.id}/sheet/'
        )
        self.assertEqual(r.status_code, 200)
        sheet = r.json()
        self.assertEqual(sheet['total_questions'], 12)
        self.assertEqual(len(sheet['sections']), 1)
        self.assertEqual(len(sheet['sections'][0]['items']), 12)

        # Kitapçık B + 1. soruyu boş yap → 11D 0Y 1B = 11.00 net
        p = self.client.patch(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/students/{self.sa_suspect.id}/answers/',
            {'booklet': 'B', 'answers': {'1': ''}},
            format='json',
        )
        self.assertEqual(p.status_code, 200)
        updated = p.json()['sheet']
        self.assertEqual(updated['booklet'], 'B')
        self.assertEqual(updated['total_correct'], 11)
        self.assertEqual(updated['total_wrong'], 0)
        self.assertEqual(updated['total_empty'], 1)
        self.assertAlmostEqual(updated['total_net'], 11.0)

        self.sa_suspect.refresh_from_db()
        self.assertEqual(self.sa_suspect.booklet, 'B')
        self.assertEqual(float(self.sa_suspect.total_net), 11.0)

    def test_csv_export_all_and_issues_with_formula_neutralization(self):
        self.sa_unlisted.raw_student_name = '=CMD|calc'
        self.sa_unlisted.save(update_fields=['raw_student_name'])

        r = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{self.session.id}/export/?scope=all'
        )
        self.assertEqual(r.status_code, 200)
        body = r.content.decode('utf-8-sig')
        self.assertIn("'=CMD|calc", body)
        self.assertIn('Ali Şüpheli', body)

        r2 = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{self.session.id}/export/?scope=issues'
        )
        self.assertEqual(r2.status_code, 200)
        self.assertIn('booklet_suspect', r2.content.decode('utf-8-sig'))

    def test_cross_kurum_access_blocked(self):
        other_sube = Sube.objects.create(kurum=self.other_kurum, ad='Başka Şube', kod='OTHR-1')
        self.client.credentials(
            HTTP_X_KURUM_ID=str(self.other_kurum.id),
            HTTP_X_SUBE_ID=str(other_sube.id),
        )
        r = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{self.session.id}/audit/'
        )
        self.assertIn(r.status_code, (400, 403, 404))

    def test_export_corrected_dat_preserves_fixed_width_and_handles_deleted_rows(self):
        from django.core.files.base import ContentFile

        header = 'SALON  NO   AD                  TC         KCEVAPLAR    '
        row1 = 'SALON1 00101ALİ ŞÜPHELİ         10000000101ABBBBBBBBBBBB'
        row2 = 'SALON2 00102VELİ YOKLAMA        10000000102AAAAAAAAAAAAA'
        dat_bytes = f'{header}\r\n{row1}\r\n{row2}\r\n'.encode('windows-1254')

        ses = ExamSession.objects.create(
            exam=self.exam,
            status=ExamSession.Status.COMPLETED,
            original_filename='ornek_turkce.dat',
            first_line_is_header=True,
            field_mappings=[
                {'field': 'ogrenci_no', 'start': 7, 'end': 12, 'label': 'Öğrenci No'},
                {'field': 'ad_soyad', 'start': 12, 'end': 32, 'label': 'Ad Soyad'},
                {'field': 'tc_kimlik', 'start': 32, 'end': 43, 'label': 'TC Kimlik'},
                {'field': 'kitapcik_turu', 'start': 43, 'end': 44, 'label': 'Kitapçık Türü'},
                {'field': f'ders_{self.section.id}', 'start': 44, 'end': 56, 'label': 'Türkçe'},
            ],
            total_rows=2,
            matched_count=2,
        )
        ses.dat_file.save('ornek_turkce.dat', ContentFile(dat_bytes), save=True)

        sa1 = StudentAnswer.objects.create(
            session=ses, student=self.s_suspect,
            raw_student_id='00101', raw_student_name='ALİ ŞÜPHELİ', raw_tc_kimlik='10000000101',
            booklet='B', answers={'1': '', **{str(q): 'B' for q in range(2, 13)}},
        )
        sa2 = StudentAnswer.objects.create(
            session=ses, student=self.s_absent,
            raw_student_id='00102', raw_student_name='VELİ YOKLAMA', raw_tc_kimlik='10000000102',
            booklet='A', answers={str(q): 'A' for q in range(1, 13)},
        )

        # 1) Eşit satır sayısı: başlık + uzunluk + SALON1 + kitapçık B + soru 1 boş korunmalı
        r = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{ses.id}/export-dat/?encoding=windows-1254'
        )
        self.assertEqual(r.status_code, 200)
        lines = r.content.decode('windows-1254').splitlines()
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0], header)
        self.assertEqual(len(lines[1]), len(row1))
        self.assertTrue(lines[1].startswith('SALON1 00101ALİ ŞÜPHELİ'))
        self.assertEqual(lines[1][43], 'B')
        self.assertEqual(lines[1][44:56], ' BBBBBBBBBBB')

        # 2) Satır silindiğinde (kayma koruması): sa2 kendi SALON2 satırını korumalı!
        sa1.delete()
        r2 = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{ses.id}/export-dat/?encoding=windows-1254'
        )
        self.assertEqual(r2.status_code, 200)
        lines2 = r2.content.decode('windows-1254').splitlines()
        self.assertEqual(len(lines2), 2)
        self.assertTrue(lines2[1].startswith('SALON2 00102VELİ YOKLAMA'))
        self.assertEqual(lines2[1][44:56], 'AAAAAAAAAAAA')

        # 3) Fallback (dat_file yok): yine indirilebilir geçerli .dat dönmeli
        r3 = self.client.get(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{self.session.id}/export-dat/'
        )
        self.assertEqual(r3.status_code, 200)
        self.assertTrue(r3.content.decode('windows-1254').splitlines())
        sa2.delete()

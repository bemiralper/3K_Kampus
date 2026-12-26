"""
Faz 3 — Kampanya ve toplu gönderim testleri.
"""
from datetime import date
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.coaching.models import CoachProfile, CoachStudentAssignment
from apps.communication.application.campaign_service import AudienceResolver, CampaignService
from apps.communication.interfaces.views.campaigns import _campaign_deliveries
from apps.communication.domain.enums import CampaignStatus, MessageStatus
from apps.communication.domain.models import Message, OutboundCampaign, OutboundQueueItem
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit, OgrenciVeli
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube

User = get_user_model()


def _assign_bulk_role(user, role_code: str = 'admin_bulk', kurum=None):
    role, _ = Role.objects.get_or_create(
        code=role_code,
        defaults={'name': role_code, 'level': 10, 'is_system_role': True},
    )
    for code in ('communication.bulk', 'communication.read'):
        perm, _ = Permission.objects.get_or_create(
            code=code,
            defaults={'name': code, 'module': 'communication', 'permission_type': 'write'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(user=user, defaults={'role': role, 'kurum': kurum})


# Bu sınıf kitle çözümlemesi ve kuyruk davranışını sınar; şablon zorunluluğu
# ayrı testte doğrulanır (CampaignTemplateRequirementTest).
@override_settings(COMMUNICATION_CAMPAIGN_REQUIRE_TEMPLATE=False)
class CampaignAudienceTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Kampanya Kurum', kod='CAMP')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='CAMP')
        self.egitim_yili = EgitimYili.objects.create(
            baslangic_yil=2025,
            bitis_yil=2026,
            aktif_mi=True,
        )
        self.sinif_a = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='12-A',
            kod='12A',
            egitim_yili=self.egitim_yili,
            aktif_mi=True,
        )
        self.sinif_b = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='11-B',
            kod='11B',
            egitim_yili=self.egitim_yili,
            aktif_mi=True,
        )

        self.student_a = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ali',
            soyad='SinifA',
            telefon='05321111111',
            aktif_mi=True,
        )
        self.student_b = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Veli',
            soyad='SinifB',
            telefon='05322222222',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.student_a,
            sinif=self.sinif_a,
            egitim_yili=self.egitim_yili,
            kurum=self.kurum,
            sube=self.sube,
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.student_b,
            sinif=self.sinif_b,
            egitim_yili=self.egitim_yili,
            kurum=self.kurum,
            sube=self.sube,
            aktif_mi=True,
        )
        self.veli_a = OgrenciVeli.objects.create(
            ogrenci=self.student_a,
            veli_turu='anne',
            ad='Anne',
            soyad='SinifA',
            telefon='05323333333',
            sms_bildirimleri=['duyuru'],
        )
        OgrenciVeli.objects.create(
            ogrenci=self.student_b,
            veli_turu='baba',
            ad='Baba',
            soyad='SinifB',
            telefon='05324444444',
            sms_bildirimleri=['duyuru'],
        )

    def test_preview_sinif_filter_counts(self):
        preview = AudienceResolver.resolve(
            self.kurum.id,
            {
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        self.assertEqual(preview.ogrenci_count, 1)
        self.assertEqual(preview.veli_count, 1)
        self.assertEqual(preview.total_recipients, 2)
        self.assertEqual(preview.estimated_messages, 2)

    def test_veli_without_sms_prefs_included_in_bulk(self):
        """VeliTab ile eklenen veliler (boş sms_bildirimleri) duyuru listesine dahil olmalı."""
        OgrenciVeli.objects.create(
            ogrenci=self.student_b,
            veli_turu='anne',
            ad='Optsiz',
            soyad='Veli',
            telefon='05328887777',
            sms_bildirimleri=[],
        )
        preview = AudienceResolver.resolve(
            self.kurum.id,
            {'audience_type': 'all_veliler'},
        )
        self.assertGreaterEqual(preview.veli_count, 2)
        phones = {r.e164 for r in preview.recipients if r.recipient_type == 'VELI'}
        self.assertIn('+905328887777', phones)

    def test_confirm_creates_queue_items(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Merhaba sınıf',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.QUEUED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 2)
        self.assertEqual(Message.objects.filter(campaign=campaign).count(), 2)

    def test_confirm_async_returns_confirmed_and_dispatches(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Async onay',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_materialize_campaign',
        ) as mock_dispatch:
            with self.captureOnCommitCallbacks(execute=True):
                service.confirm(campaign, enqueue_async=True)
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.CONFIRMED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 0)
        mock_dispatch.assert_called_once()

    def test_confirm_accepted_confirmed_campaign(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Confirmed yeniden',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        campaign.status = CampaignStatus.CONFIRMED
        campaign.save(update_fields=['status', 'updated_at'])
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.QUEUED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 2)

    def test_materialize_queue_is_idempotent(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Idempotent',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
            service.materialize_queue(campaign)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 2)

    def test_scheduled_command_materializes_stuck_confirmed(self):
        from django.core.management import call_command

        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Stuck confirmed',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        campaign.status = CampaignStatus.CONFIRMED
        campaign.save(update_fields=['status', 'updated_at'])
        # Cron, 2 dk'dan yeni CONFIRMED kampanyayı arka plan thread'ine bırakır;
        # takılı senaryo için kaydı eskit.
        from datetime import timedelta

        from django.utils import timezone as dj_tz
        type(campaign).objects.filter(pk=campaign.pk).update(
            updated_at=dj_tz.now() - timedelta(minutes=5),
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            call_command('process_scheduled_campaigns')
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.QUEUED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 2)

    def test_worker_leaves_partial_campaign_for_cron_to_resume(self):
        from datetime import timedelta

        from django.core.management import call_command
        from django.utils import timezone

        from apps.communication.infrastructure.repository import OutboundQueueRepository

        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Kısmi kampanya',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        campaign.status = CampaignStatus.CONFIRMED
        campaign.save(update_fields=['status'])
        original_enqueue = OutboundQueueRepository.enqueue

        def enqueue_first(**kwargs):
            if OutboundQueueItem.objects.filter(campaign=campaign).exists():
                raise RuntimeError('Worker stopped')
            return original_enqueue(**kwargs)

        with patch.object(OutboundQueueRepository, 'enqueue', side_effect=enqueue_first):
            with self.assertRaisesMessage(RuntimeError, 'Worker stopped'):
                service.materialize_queue(campaign, chunk_size=1)

        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 1)
        self.assertEqual(OutboundQueueRepository.get_pending_batch(), [])
        OutboundCampaign.objects.filter(pk=campaign.pk).update(
            updated_at=timezone.now() - timedelta(minutes=5),
        )
        original_resolve = AudienceResolver.resolve

        def resolve_in_reverse(*args, **kwargs):
            preview = original_resolve(*args, **kwargs)
            preview.recipients.reverse()
            return preview

        with patch.object(AudienceResolver, 'resolve', side_effect=resolve_in_reverse), patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
        ):
            call_command('process_scheduled_campaigns')

        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.QUEUED)
        self.assertEqual(campaign.materialized_count, 2)
        items = OutboundQueueRepository.get_pending_batch()
        self.assertEqual(len(items), 2)
        self.assertEqual(len({item.message.conversation.contact_phone for item in items}), 2)

    def test_confirm_is_noop_when_already_queued(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Already queued',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
            again = service.confirm(campaign)
        self.assertEqual(again.status, CampaignStatus.QUEUED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 2)

    def test_campaign_deliveries_include_olcme_skipped(self):
        from apps.communication.domain.enums import CampaignStatus, Channel
        from apps.communication.domain.models import OutboundCampaign

        campaign = OutboundCampaign.objects.create(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            title='Karne PDF',
            status=CampaignStatus.QUEUED,
            channel=Channel.WHATSAPP,
            total_recipients=1,
            send_options_json={
                'source': 'olcme_publish',
                'skipped_recipients': [{
                    'contact_name': 'Ayşe Veli',
                    'phone': '0532***66',
                    'contact_type': 'VELI',
                    'student_name': 'Hamza',
                    'status': 'FAILED',
                    'failed_reason': 'Telefon yok',
                }],
            },
        )
        rows = _campaign_deliveries(campaign)
        self.assertEqual(len(rows), 1)
        self.assertIn('Ayşe Veli', rows[0]['contact_name'])
        self.assertEqual(rows[0]['status'], 'FAILED')
        self.assertEqual(rows[0]['failed_reason'], 'Telefon yok')

    def test_campaign_deliveries_use_person_name_not_phone(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='İsim testi',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
        for conv in Message.objects.filter(campaign=campaign).select_related('conversation'):
            conv.conversation.contact_name = conv.conversation.contact_phone
            conv.conversation.save(update_fields=['contact_name'])
        rows = _campaign_deliveries(campaign)
        names = {row['contact_name'] for row in rows}
        self.assertTrue(names)
        self.assertTrue(all(name and not name.startswith('+') for name in names))
        self.assertTrue(any('Ali' in name or 'Anne' in name for name in names))
        self.assertTrue(all(not row['failed_reason'] for row in rows))
        failed = next(iter(rows))
        failed_msg = Message.objects.get(id=failed['id'])
        failed_msg.status = MessageStatus.FAILED
        failed_msg.failed_reason = 'Message undeliverable'
        failed_msg.save(update_fields=['status', 'failed_reason'])
        again = {row['id']: row for row in _campaign_deliveries(campaign)}
        self.assertEqual(again[str(failed_msg.id)]['failed_reason_short'], 'İletilemedi')
        self.assertGreater(len(again[str(failed_msg.id)]['failed_reason']), 20)
        ok_id = next(row['id'] for row in again.values() if row['id'] != str(failed_msg.id))
        self.assertEqual(again[ok_id]['failed_reason'], '')

    def test_cancel_marks_pending_cancelled(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='İptal test',
            audience_filter={
                'audience_type': 'sinif',
                'sinif_id': self.sinif_a.id,
                'egitim_yili_id': self.egitim_yili.id,
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
        service.cancel(campaign)
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.CANCELLED)
        self.assertEqual(OutboundQueueItem.objects.filter(campaign=campaign).count(), 0)
        cancelled = Message.objects.filter(
            campaign=campaign,
            status=MessageStatus.CANCELLED,
        ).count()
        self.assertEqual(cancelled, 2)

    def test_retry_failed_requeues(self):
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            sube_id=self.sube.id,
            created_by_id=None,
            body='Retry test',
            audience_filter={
                'audience_type': 'custom_ids',
                'ogrenci_ids': [self.student_a.id],
            },
        )
        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            service.confirm(campaign)
        msg = Message.objects.filter(campaign=campaign).first()
        msg.status = MessageStatus.FAILED
        msg.failed_reason = 'Test fail'
        msg.save()
        OutboundQueueItem.objects.filter(message=msg).delete()

        with patch(
            'apps.communication.application.celery_dispatch.dispatch_process_outbound_queue',
            return_value=True,
        ):
            result = service.retry_failed(campaign)
        self.assertEqual(result['retried_count'], 1)
        msg.refresh_from_db()
        self.assertEqual(msg.status, MessageStatus.PENDING)
        self.assertTrue(OutboundQueueItem.objects.filter(message=msg).exists())

    def test_all_personeller_role_filter_and_manual_tweak(self):
        role_ogretmen, _ = Role.objects.get_or_create(
            code='ogretmen',
            defaults={'name': 'Öğretmen', 'level': 50, 'is_system_role': True},
        )
        role_koc, _ = Role.objects.get_or_create(
            code='koc',
            defaults={'name': 'Koç', 'level': 50, 'is_system_role': True},
        )
        p_teacher = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ayşe',
            soyad='Öğretmen',
            tc_kimlik_no='11111111111',
            cep_telefon='05327771111',
            aktif_mi=True,
        )
        p_coach = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Can',
            soyad='Koç',
            tc_kimlik_no='11111111112',
            cep_telefon='05327772222',
            aktif_mi=True,
        )
        p_extra = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Deniz',
            soyad='Muhasebe',
            tc_kimlik_no='11111111113',
            cep_telefon='05327773333',
            aktif_mi=True,
        )
        for personel, role in ((p_teacher, role_ogretmen), (p_coach, role_koc)):
            PersonelGorevlendirme.objects.create(
                personel=personel,
                egitim_yili=self.egitim_yili,
                rol=role,
                gorev_sube=self.sube,
                kurum=self.kurum,
                aktif_mi=True,
            )

        by_role = AudienceResolver.resolve(
            self.kurum.id,
            {
                'audience_type': 'all_personeller',
                'sube_id': self.sube.id,
                'egitim_yili_id': self.egitim_yili.id,
                'rol_ids': [role_ogretmen.id],
            },
        )
        self.assertEqual(by_role.personel_count, 1)
        self.assertEqual(by_role.recipients[0].personel_id, p_teacher.id)

        with_include_exclude = AudienceResolver.resolve(
            self.kurum.id,
            {
                'audience_type': 'all_personeller',
                'sube_id': self.sube.id,
                'egitim_yili_id': self.egitim_yili.id,
                'rol_ids': [role_ogretmen.id],
                'included_personel_ids': [p_extra.id],
                'excluded_personel_ids': [p_teacher.id],
            },
        )
        self.assertEqual(with_include_exclude.personel_count, 1)
        self.assertEqual(with_include_exclude.recipients[0].personel_id, p_extra.id)


@override_settings(COMMUNICATION_CAMPAIGN_REQUIRE_TEMPLATE=False)
class CoachBulkScopeTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Scope Kamp', kod='CSC')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='CSC')

        self.student_mine = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mine', soyad='Ogr', telefon='05325555555', aktif_mi=True,
        )
        self.student_other = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Other', soyad='Ogr', telefon='05326666666', aktif_mi=True,
        )

        self.coach_user = User.objects.create_user(username='coach_bulk', password='pass')
        self.coach_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Koç',
            soyad='Bulk',
            tc_kimlik_no='22222222222',
            user=self.coach_user,
        )
        self.coach_profile = CoachProfile.objects.create(
            teacher=self.coach_personel,
            capacity=20,
            is_active=True,
            is_coach=True,
        )
        CoachStudentAssignment.objects.create(
            coach=self.coach_profile,
            student=self.student_mine,
            start_date=date(2026, 1, 1),
            is_primary=True,
        )

        for code in ('communication.read', 'communication.write'):
            perm, _ = Permission.objects.get_or_create(
                code=code,
                defaults={'name': code, 'module': 'communication', 'permission_type': 'write'},
            )
            role, _ = Role.objects.get_or_create(
                code='koc',
                defaults={'name': 'Koç', 'level': 100, 'is_system_role': True},
            )
            RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.update_or_create(user=self.coach_user, defaults={'role': role, 'kurum': self.kurum})

        self.admin_user = User.objects.create_user(username='admin_bulk', password='pass')
        _assign_bulk_role(self.admin_user, kurum=self.kurum)

        self.client = APIClient()

    def test_coach_cannot_bulk_outside_scope(self):
        service = CampaignService()
        with self.assertRaises(PermissionDenied):
            service.create_draft(
                self.kurum.id,
                created_by_id=self.coach_user.id,
                body='test',
                audience_filter={
                    'audience_type': 'custom_ids',
                    'ogrenci_ids': [self.student_other.id],
                },
                user=self.coach_user,
            )

    def test_coach_can_preview_own_students(self):
        preview = AudienceResolver.resolve(
            self.kurum.id,
            {
                'audience_type': 'coach_students',
                'coach_id': self.coach_profile.id,
            },
            user=self.coach_user,
        )
        self.assertEqual(preview.ogrenci_count, 1)

    def test_coach_scope_survives_materialize_without_user(self):
        """K-04: kapsam taslağa yazılır; materialize `user` bilmese de dışarı çıkmaz."""
        service = CampaignService()
        campaign = service.create_draft(
            self.kurum.id,
            created_by_id=self.coach_user.id,
            body='Sınıfa duyuru',
            audience_filter={'audience_type': 'filtered', 'include_students': True},
            user=self.coach_user,
        )
        self.assertEqual(
            campaign.recipient_filter_json.get('scope_student_ids'),
            [self.student_mine.id],
        )
        # Kullanıcı bilgisi olmadan çözümleme (confirm/materialize yolu)
        preview = AudienceResolver.resolve(self.kurum.id, campaign.recipient_filter_json)
        ids = {r.ogrenci_id for r in preview.recipients}
        self.assertEqual(ids, {self.student_mine.id})
        campaign = service.materialize_queue(campaign, sender_user_id=self.coach_user.id)
        targets = set(
            Message.objects.filter(campaign=campaign).values_list('conversation__ogrenci_id', flat=True)
        )
        self.assertNotIn(self.student_other.id, targets)

    def test_coach_cannot_use_other_coach_id(self):
        other_personel = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Diğer', soyad='Koç', tc_kimlik_no='33333333333',
        )
        other_profile = CoachProfile.objects.create(
            teacher=other_personel, capacity=20, is_active=True, is_coach=True,
        )
        CoachStudentAssignment.objects.create(
            coach=other_profile, student=self.student_other,
            start_date=date(2026, 1, 1), is_primary=True,
        )
        with self.assertRaises(PermissionDenied):
            CampaignService().create_draft(
                self.kurum.id,
                created_by_id=self.coach_user.id,
                body='x',
                audience_filter={'audience_type': 'coach_parents', 'coach_id': other_profile.id},
                user=self.coach_user,
            )

    def test_coach_cannot_smuggle_included_ids(self):
        with self.assertRaises(PermissionDenied):
            CampaignService().create_draft(
                self.kurum.id,
                created_by_id=self.coach_user.id,
                body='x',
                audience_filter={
                    'audience_type': 'custom_ids',
                    'ogrenci_ids': [self.student_mine.id],
                    'included_ogrenci_ids': [self.student_other.id],
                },
                user=self.coach_user,
            )

    def test_announcement_endpoint_forbidden_for_coach(self):
        """Koç duyuru ucundan şubedeki tüm velilere ulaşamaz (seed rolünde bulk olsa da 403)."""
        OgrenciVeli.objects.create(
            ogrenci=self.student_mine, veli_turu='anne', ad='Benim', soyad='Veli',
            telefon='05341111111', sms_bildirimleri=['duyuru'],
        )
        OgrenciVeli.objects.create(
            ogrenci=self.student_other, veli_turu='anne', ad='Başka', soyad='Veli',
            telefon='05342222222', sms_bildirimleri=['duyuru'],
        )
        self.client.force_authenticate(user=self.coach_user)
        res = self.client.post(
            '/api/communication/announcements/send/',
            {'kurum_id': self.kurum.id, 'body': 'Duyuru'},
            format='json',
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(
            Message.objects.filter(conversation__contact_phone='+905342222222').count(), 0,
        )

    def test_admin_announcement_is_stamped_with_sube(self):
        OgrenciVeli.objects.create(
            ogrenci=self.student_mine, veli_turu='anne', ad='Benim', soyad='Veli',
            telefon='05341111111', sms_bildirimleri=['duyuru'],
        )
        self.client.force_authenticate(user=self.admin_user)
        with patch(
            'apps.communication.infrastructure.channels.whatsapp_cloud.WhatsAppCloudClient.send_text',
            return_value={'success': True, 'messages': [{'id': 'wamid.dy1'}]},
        ):
            res = self.client.post(
                '/api/communication/announcements/send/',
                {'kurum_id': self.kurum.id, 'body': 'Duyuru'},
                format='json',
                HTTP_X_SUBE_ID=str(self.sube.id),
            )
        self.assertEqual(res.status_code, 201, res.content)
        campaign = OutboundCampaign.objects.get(id=res.json()['campaign_id'])
        self.assertEqual(campaign.sube_id, self.sube.id)

    def test_all_veliler_respects_sube_scope(self):
        other_sube = Sube.objects.create(kurum=self.kurum, ad='Diğer Şube', kod='CSC-2')
        far_student = Ogrenci.objects.create(
            kurum=self.kurum, sube=other_sube, ad='Uzak', soyad='Ogr', telefon='05327777777', aktif_mi=True,
        )
        OgrenciVeli.objects.create(
            ogrenci=far_student, veli_turu='anne', ad='Uzak', soyad='Anne',
            telefon='05328888888', sms_bildirimleri=['duyuru'],
        )
        OgrenciVeli.objects.create(
            ogrenci=self.student_mine, veli_turu='anne', ad='Yakın', soyad='Anne',
            telefon='05329999999', sms_bildirimleri=['duyuru'],
        )
        preview = AudienceResolver.resolve(
            self.kurum.id, {'audience_type': 'all_veliler', 'sube_id': self.sube.id},
        )
        phones = {r.e164 for r in preview.recipients}
        self.assertIn('+905329999999', phones)
        self.assertNotIn('+905328888888', phones)

    def test_admin_can_create_campaign(self):
        self.client.force_authenticate(user=self.admin_user)
        response = self.client.post(
            '/api/communication/campaigns/',
            {
                'kurum_id': self.kurum.id,
                'body': 'Admin duyuru',
                'audience_filter': {
                    'audience_type': 'custom_ids',
                    'ogrenci_ids': [self.student_mine.id, self.student_other.id],
                },
            },
            format='json',
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(OutboundCampaign.objects.count(), 1)

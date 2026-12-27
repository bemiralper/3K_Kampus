import tempfile
from datetime import timedelta
from pathlib import Path

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.communication.application.attachment_retention import purge_expired_chat_files
from apps.communication.application.attachment_service import AttachmentService
from apps.communication.application.dedup_storage import save_deduped_bytes
from apps.communication.domain.models import (
    CampaignAttachment,
    Conversation,
    Message,
    MessageAttachment,
)
from apps.kurum.domain.models import Kurum


class CommunicationDedupStorageTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.media_dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_same_bytes_different_names_share_one_file(self):
        with override_settings(MEDIA_ROOT=str(self.media_dir)):
            k1, s1 = save_deduped_bytes('communication/attachments', b'%PDF-1.4 same-content', 'deneme_1.pdf')
            k2, s2 = save_deduped_bytes('communication/attachments', b'%PDF-1.4 same-content', 'deneme_kopya.pdf')
            k3, _ = save_deduped_bytes('communication/attachments', b'%PDF-1.4 other-content', 'farkli.pdf')

            self.assertEqual(k1, k2)
            self.assertEqual(s1, s2)
            self.assertNotEqual(k1, k3)
            files = [p for p in (self.media_dir / 'communication' / 'attachments').rglob('*') if p.is_file()]
            self.assertEqual(len(files), 2)

    def test_campaign_upload_deduplicates_physical_file(self):
        kurum = Kurum.objects.create(ad='Dedup Kurum', kod='DEDUP1')
        svc = AttachmentService()
        payload = b'%PDF-1.4 campaign-brochure-bytes'
        with override_settings(MEDIA_ROOT=str(self.media_dir)):
            a1 = svc.upload(kurum.id, SimpleUploadedFile('brochure_a.pdf', payload, content_type='application/pdf'))
            a2 = svc.upload(kurum.id, SimpleUploadedFile('brochure_b.pdf', payload, content_type='application/pdf'))

            self.assertEqual(a1.file.name, a2.file.name)
            self.assertEqual(a1.original_name, 'brochure_a.pdf')
            self.assertEqual(a2.original_name, 'brochure_b.pdf')
            self.assertEqual(CampaignAttachment.objects.count(), 2)
            files = [p for p in (self.media_dir / 'communication' / 'campaign_attachments').rglob('*') if p.is_file()]
            self.assertEqual(len(files), 1)

    def test_retention_protects_shared_file_until_all_refs_expire(self):
        kurum = Kurum.objects.create(ad='Ret Kurum', kod='RETK1')
        conv = Conversation.objects.create(kurum=kurum, contact_phone='905551112233')
        msg = Message.objects.create(conversation=conv, direction='outbound', message_type='document', body='x')
        with override_settings(MEDIA_ROOT=str(self.media_dir)):
            key, size = save_deduped_bytes('communication/attachments', b'%PDF-shared', 'shared.pdf')
            old_att = MessageAttachment.objects.create(message=msg, file=key, original_name='old.pdf', file_size=size)
            new_att = MessageAttachment.objects.create(message=msg, file=key, original_name='new.pdf', file_size=size)
            MessageAttachment.objects.filter(pk=old_att.pk).update(created_at=timezone.now() - timedelta(days=45))

            res1 = purge_expired_chat_files(days=30)
            self.assertEqual(res1['files_deleted'], 0)
            self.assertTrue((self.media_dir / key).exists())

            MessageAttachment.objects.filter(pk=new_att.pk).update(created_at=timezone.now() - timedelta(days=45))
            res2 = purge_expired_chat_files(days=30)
            self.assertEqual(res2['files_deleted'], 1)
            self.assertFalse((self.media_dir / key).exists())

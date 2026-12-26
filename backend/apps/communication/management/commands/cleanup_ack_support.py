"""Teşekkür / onay / emoji ile bitmiş eski NEEDS_SUPPORT kayıtlarını güvenli temizler."""
from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from apps.communication.application.conversation_router import is_closing_ack_message
from apps.communication.domain.enums import ConversationStatus, MessageDirection
from apps.communication.domain.models import Conversation, Message


class Command(BaseCommand):
    help = (
        'Son gelen mesajı kısa teşekkür/onay/emoji olan NEEDS_SUPPORT sohbetlerini '
        'REPLIED durumuna çeker (varsayılan: --dry-run, değişiklik yapmaz).'
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--apply',
            action='store_true',
            help='Gerçekten güncelle (verilmezse yalnızca önizleme raporu basar).',
        )
        parser.add_argument(
            '--kurum-id',
            type=int,
            default=None,
            help='Yalnızca belirtilen kurum_id için çalıştır.',
        )

    def handle(self, *args, **options):
        apply_changes = bool(options.get('apply'))
        kurum_id = options.get('kurum_id')

        qs = Conversation.objects.filter(
            status=ConversationStatus.NEEDS_SUPPORT,
            deleted_at__isnull=True,
        ).order_by('-last_message_at')
        if kurum_id:
            qs = qs.filter(kurum_id=kurum_id)

        total = qs.count()
        candidates: list[tuple[Conversation, str]] = []
        skipped_attachments = 0

        for conv in qs.iterator():
            last_in = (
                Message.objects.filter(
                    conversation=conv,
                    direction=MessageDirection.INBOUND,
                    deleted_at__isnull=True,
                )
                .prefetch_related('attachments')
                .order_by('-created_at')
                .first()
            )
            if not last_in:
                continue
            if last_in.attachments.exists():
                skipped_attachments += 1
                continue
            body = (last_in.body or '').strip()
            if is_closing_ack_message(body):
                candidates.append((conv, body))

        self.stdout.write(
            f'Toplam NEEDS_SUPPORT: {total} | Kapanış/onay adayı: {len(candidates)} '
            f'| Ek içeren (atlanan): {skipped_attachments}'
        )
        for conv, body in candidates[:30]:
            self.stdout.write(f'  - [{conv.department or "-"}] {conv.id}: {body[:60]!r}')
        if len(candidates) > 30:
            self.stdout.write(f'  ... (+{len(candidates) - 30} kayıt daha)')

        if not apply_changes:
            self.stdout.write(self.style.WARNING('DRY-RUN: Değişiklik yapılmadı. Uygulamak için --apply ekleyin.'))
            return

        now = timezone.now()
        updated = 0
        with transaction.atomic():
            for conv, _ in candidates:
                conv.status = ConversationStatus.REPLIED
                conv.first_unanswered_at = None
                conv.needs_support_at = None
                conv.save(update_fields=['status', 'first_unanswered_at', 'needs_support_at', 'updated_at'])
                updated += 1
            try:
                from apps.takvim.domain.models import AppNotification
                for conv, _ in candidates:
                    AppNotification.objects.filter(
                        kurum_id=conv.kurum_id,
                        url__icontains=str(conv.id),
                        ekran_mesaji=True,
                        is_read=False,
                    ).update(ekran_gosterildi=True, is_read=True, read_at=now)
            except Exception:
                pass
        self.stdout.write(self.style.SUCCESS(f'{updated} sohbet REPLIED olarak güncellendi.'))

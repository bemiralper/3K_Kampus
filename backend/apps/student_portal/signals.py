"""
Öğrenci Portalı — Otomatik Web Push Tetikleyicileri.

Tüm gönderimler `dispatch_push_to_student(..., async_dispatch=True)` ile `transaction.on_commit`
sonrasında arka planda çalışır; ana LMS işlemlerini asla bloklamaz veya hata verdirmez.
"""
from __future__ import annotations

import logging

from django.conf import settings
from django.db.models.signals import post_save
from django.dispatch import receiver

logger = logging.getLogger(__name__)


def _push_signals_enabled() -> bool:
    return bool(getattr(settings, 'STUDENT_PORTAL_WEBPUSH_SIGNALS_ENABLED', True))


@receiver(post_save, sender='student_portal.StudentCoachMessage')
def _on_coach_message_created(sender, instance, created, **kwargs):
    if not created or not _push_signals_enabled():
        return
    if instance.sender_kind != 'coach' or not instance.student_id:
        return
    try:
        from .services.push_service import dispatch_push_to_student

        coach_name = 'Koçun'
        if instance.sender_user_id and instance.sender_user:
            coach_name = (instance.sender_user.get_full_name() or instance.sender_user.username).strip()
        preview = (instance.body or '').strip().replace('\n', ' ')
        dispatch_push_to_student(
            instance.student_id,
            category='coach_chat',
            title=f'💬 {coach_name}',
            body=preview[:180] or 'Yeni bir mesajın var.',
            url='/ogrenci/iletisim?tab=koc',
            tag=f'3k-coach-chat-{instance.student_id}',
            urgency='high',
        )
    except Exception:
        logger.exception('Web Push coach chat signal failed')


@receiver(post_save, sender='assignment_manual.ManualAssignment')
def _on_manual_assignment_saved(sender, instance, created, **kwargs):
    if not _push_signals_enabled() or not getattr(instance, 'student_id', None):
        return
    if not getattr(instance, 'is_active', True):
        return
    status = getattr(instance, 'status', '')
    if status in ('DRAFT', 'CANCELLED'):
        return
    try:
        from apps.coaching.assignment_manual.title_utils import strip_completion_title_suffix
        from .services.push_service import dispatch_push_to_student

        clean_title = strip_completion_title_suffix(instance.title) or instance.title or 'Koç Ödevi'
        if created:
            dispatch_push_to_student(
                instance.student_id,
                category='homework',
                title='📋 Yeni Koç Ödevi Atandı',
                body=f'{clean_title} çalışma listene eklendi.',
                url='/ogrenci/calisma?tab=odevler',
                tag=f'3k-hw-{instance.id}',
            )
    except Exception:
        logger.exception('Web Push assignment signal failed')


@receiver(post_save, sender='communication.Message')
def _on_comm_message_created(sender, instance, created, **kwargs):
    if not created or not _push_signals_enabled():
        return
    if getattr(instance, 'direction', '') != 'OUTBOUND':
        return
    if getattr(instance, 'status', '') in ('FAILED', 'CANCELLED'):
        return
    try:
        from .services.communication_service import (
            EXCLUDED_COMM_MODULES,
            FINANCIAL_BODY_KEYWORDS,
            _comm_category_for_module,
            _derive_comm_message_title,
            _html_to_formatted_text,
            _plain_preview_text,
        )
        from .services.push_service import dispatch_push_to_student

        conv = instance.conversation
        if not conv or not conv.ogrenci_id or conv.veli_id is not None:
            # Sadece öğrencinin kendi hattına giden kurumsal bildirimlerde anlık push
            return
        mod = (instance.source_module or '').strip().lower()
        if mod in EXCLUDED_COMM_MODULES:
            return
        body_raw = (instance.body or '').strip()
        if not body_raw:
            return
        body_lower = body_raw.lower()
        if any(kw in body_lower for kw in FINANCIAL_BODY_KEYWORDS):
            return

        cat_code, _ = _comm_category_for_module(mod)
        if cat_code == 'sinav':
            push_cat = 'exam'
            target_url = '/ogrenci/sinavlar'
            prefix = '📊 '
        elif cat_code == 'odev':
            push_cat = 'homework'
            target_url = '/ogrenci/calisma?tab=odevler'
            prefix = '📋 '
        else:
            push_cat = 'announcements'
            target_url = '/ogrenci/iletisim'
            prefix = '📢 '

        formatted = _html_to_formatted_text(body_raw)
        title = _derive_comm_message_title(instance, formatted, [])
        summary = _plain_preview_text(formatted, max_len=160)
        dispatch_push_to_student(
            conv.ogrenci_id,
            category=push_cat,
            title=f'{prefix}{title}',
            body=summary,
            url=target_url,
            tag=f'3k-comm-{instance.id}',
        )
    except Exception:
        logger.exception('Web Push comm message signal failed')

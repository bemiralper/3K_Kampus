"""
Ticket routing — inbound/outbound sohbet sahipliği ve SLA zaman damgaları.
assigned_coach = öğrencinin gerçek koçu; claimed_by = üstlenen personel.
Aktif ConversationRoutingRule eşleşirse department/status override edilir.
"""
from __future__ import annotations

import logging
import re

from django.conf import settings
from django.utils import timezone

from apps.communication.application.conversation_display import (
    looks_like_phone,
    resolve_conversation_display_name,
)
from apps.communication.application.conversation_events import (
    log_conversation_event,
    log_status_change,
)
from apps.communication.application.routing_rule_matcher import (
    match_routing_rule,
    resolve_rule_actions,
)
from apps.communication.domain.enums import (
    CommunicationDepartment,
    ConversationEventType,
    ConversationStatus,
    RecipientType,
)
from apps.communication.domain.models import Conversation

logger = logging.getLogger(__name__)

# Soru, talep veya sorun belirten kelimeler varsa mesaj asla "kapanış/onay" sayılmaz.
_NON_ACK_KEYWORDS = (
    'ama', 'fakat', 'ancak', 'neden', 'niye', 'niçin', 'nicin', 'ne zaman',
    'kaçta', 'kacta', 'kaç', 'kac', 'nerede', 'gelmedi', 'yok', 'sorun', 'hata',
    'eksik', 'yanlış', 'yanlis', 'değiş', 'degis', 'iptal', 'iade', 'borç', 'borc',
    'taksit', 'ücret', 'ucret', 'ödeme', 'odeme', 'dekont', 'pdf', 'rapor', 'yardım',
    'yardim', 'lütfen', 'lutfen', 'bakar mısınız', 'bakarmısınız', 'bakarmisiniz',
    'dönüş', 'donus', 'rica', 'nasıl', 'nasil', 'kim', 'hangi', 'mi', 'mı', 'mu', 'mü',
)

# Tek başına veya kısa kombinasyon halinde kapanış/onay/teşekkür ifade eden kalıplar.
_ACK_PHRASES = (
    'teşekkür ederim', 'tesekkur ederim', 'teşekkürler', 'tesekkurler',
    'çok teşekkür', 'cok tesekkur', 'teşekkür', 'tesekkur', 'tşk', 'tsk',
    'sağ olun', 'sag olun', 'sağolun', 'sagolun', 'sağ ol', 'sag ol', 'sağol', 'sagol',
    'çok sağ', 'cok sag', 'var olun', 'allah razı olsun', 'allah razi olsun',
    'eyvallah', 'eyw', 'tamamdır', 'tamamdir', 'tamam', 'tmm', 'tm',
    'ok', 'okay', 'okey', 'peki', 'olur', 'anlaşıldı', 'anlasildi',
    'anladım', 'anladim', 'bilgim dahilinde', 'bilgi için', 'bilgi icin',
    'bilgilendirme için', 'bilgilendirme icin', 'numarayı kaydettim', 'numarayi kaydettim',
    'kaydettim', 'mesajınızı aldım', 'mesajinizi aldim', 'aldım', 'aldim',
    'gördüm', 'gordum', 'kolay gelsin', 'iyi çalışmalar', 'iyi calismalar',
    'iyi günler', 'iyi gunler', 'iyi akşamlar', 'iyi aksamlar', 'görüşmek üzere',
    'gorusmek uzere', 'hoşça kalın', 'hoscakalin', 'selamlar', 'hayırlı günler',
    'hayirli gunler', 'hayırlı akşamlar', 'hayirli aksamlar', 'çok iyi', 'cok iyi',
    'süper', 'super', 'harika', 'eline sağlık', 'elinize sağlık', 'elinize saglik',
    'emeğinize sağlık', 'emeginize saglik', 'ağzınıza sağlık', 'agziniza saglik',
    'tabii', 'tabi',
)

_RE_NON_TEXT = re.compile(r'[\s\W_]+', re.UNICODE)
_RE_STRIP_PUNCT = re.compile(r'[.!,:;()\[\]{}"\'`~*•\-–—]+')
_RE_ALLOWED_EMOJI = re.compile(
    r'^[\s\u200d\ufe0f\U0001f3fb-\U0001f3ff'
    r'\U0001f44d\U0001f44c\U0001f44f\U0001f91d\U0001f64f\u2764\u2665'
    r'\U0001f499\U0001f49a\U0001f49b\U0001f49c\U0001f5a4\U0001f90d'
    r'\u2705\u2714\u2611\U0001f60a\U0001f642\u263a\U0001f601\U0001f603'
    r'\U0001f60d\U0001f970\U0001f389\U0001f490\U0001f339\U0001f33a'
    r'\U0001f4af\U0001f4aa\u2b50\U0001f31f]+$'
)


def is_closing_ack_message(text: str | None) -> bool:
    """Kısa, soru işaretsiz teşekkür / onay / emoji mesajı mı?

    True dönerse mesaj yine sohbete kaydedilir ve 24 saat penceresi yenilenir,
    ancak SLA sayacı (`first_unanswered_at`) / kırmızı `NEEDS_SUPPORT` başlatılmaz.
    """
    raw = (text or '').strip()
    if not raw or '?' in raw or '？' in raw:
        return False
    if len(raw) > 70:
        return False
    if _RE_ALLOWED_EMOJI.match(raw):
        return True

    lowered = raw.replace('İ', 'i').replace('I', 'ı').lower()
    cleaned = ' '.join(_RE_STRIP_PUNCT.sub(' ', lowered).split())
    if not cleaned:
        return False
    words = cleaned.split()
    if len(words) > 7:
        return False
    for kw in _NON_ACK_KEYWORDS:
        if kw in words or (' ' in kw and kw in cleaned):
            return False
    if _RE_NON_TEXT.sub('', cleaned) == '':
        return False

    remaining = cleaned
    matched_any = False
    for phrase in sorted(_ACK_PHRASES, key=len, reverse=True):
        if phrase in remaining:
            pattern = r'(?<!\w)' + re.escape(phrase) + r'(?!\w)'
            new_rem, count = re.subn(pattern, ' ', remaining)
            if count:
                remaining = new_rem
                matched_any = True
    filler = {'çok', 'cok', 'tekrardan', 'tekrar', 'hocam', 'hanım', 'hanim', 'bey', 've', 'ya', 'da', 'de'}
    leftover = [w for w in remaining.split() if w and w not in filler]
    return matched_any and len(leftover) == 0


def ticket_routing_enabled() -> bool:
    return bool(getattr(settings, 'COMMUNICATION_TICKET_ROUTING', True))


def sync_assigned_coach_for_student(ogrenci_id: int | None) -> None:
    """Atama değişince öğrencinin sohbetlerindeki assigned_coach alanını güncelle."""
    if not ogrenci_id:
        return
    coach = resolve_primary_coach(ogrenci_id)
    qs = Conversation.objects.filter(ogrenci_id=ogrenci_id)
    if coach:
        qs.exclude(assigned_coach_id=coach.id).update(assigned_coach_id=coach.id)
    else:
        qs.filter(assigned_coach__isnull=False).update(assigned_coach=None)


def resolve_primary_coach(ogrenci_id: int | None):
    """Öğrencinin aktif primary koçu; yoksa ilk aktif atama."""
    if not ogrenci_id:
        return None
    from apps.coaching.models import CoachStudentAssignment

    qs = CoachStudentAssignment.objects.filter(
        student_id=ogrenci_id,
        end_date__isnull=True,
        coach__is_active=True,
    ).select_related('coach')
    primary = qs.filter(is_primary=True).first()
    if primary:
        return primary.coach
    assignment = qs.first()
    return assignment.coach if assignment else None


def _contact_display_name(conversation: Conversation) -> str:
    return resolve_conversation_display_name(conversation, allow_live_lookup=True)


def _department_from_channel(conversation: Conversation, channel_config=None) -> str:
    dept = CommunicationDepartment.COACHING
    if channel_config and getattr(channel_config, 'department', None):
        return channel_config.department
    if conversation.channel_config_id and getattr(conversation, 'channel_config', None):
        return conversation.channel_config.department or dept
    return dept


def _default_inbound_status(conversation: Conversation) -> str | None:
    """Kural yokken mevcut hardcoded status geçişi. NEW/WAITING/NEEDS_SUPPORT korunur."""
    if conversation.status == ConversationStatus.ARCHIVED:
        return ConversationStatus.NEW
    if conversation.status in (
        ConversationStatus.NEEDS_SUPPORT,
        ConversationStatus.NEW,
        ConversationStatus.WAITING,
    ):
        return None
    if conversation.status in (
        ConversationStatus.REPLIED,
        ConversationStatus.READ,
        ConversationStatus.CLOSED,
        ConversationStatus.OPEN,
        ConversationStatus.AWAITING_REPLY,
    ):
        return (
            ConversationStatus.WAITING
            if conversation.assigned_coach_id
            else ConversationStatus.NEW
        )
    return (
        ConversationStatus.WAITING
        if conversation.assigned_coach_id
        else ConversationStatus.NEW
    )


class ConversationRouter:
    """Inbound/outbound sonrası sohbet routing güncellemeleri."""

    @staticmethod
    def apply_after_inbound(
        conversation: Conversation,
        *,
        channel_config=None,
        preview: str = '',
        department: str | None = None,
    ) -> Conversation:
        now = timezone.now()
        update_fields: list[str] = []
        old_status = conversation.status
        matched_meta: dict = {}

        # Koç senkronu (her inbound'da güncel primary) — kural eşlemesi has_coach'a bağlı
        coach = resolve_primary_coach(conversation.ogrenci_id)
        if coach and conversation.assigned_coach_id != coach.id:
            conversation.assigned_coach = coach
            update_fields.append('assigned_coach')
            log_conversation_event(
                conversation,
                ConversationEventType.ASSIGNED_COACH_SYNC,
                meta={'coach_id': coach.id},
            )
        elif not coach and conversation.ogrenci_id and conversation.assigned_coach_id:
            conversation.assigned_coach = None
            update_fields.append('assigned_coach')

        has_coach = bool(conversation.assigned_coach_id)

        name = _contact_display_name(conversation)
        if name and not looks_like_phone(name, conversation.contact_phone):
            if conversation.contact_name != name:
                conversation.contact_name = name[:255]
                update_fields.append('contact_name')
        elif looks_like_phone(conversation.contact_name, conversation.contact_phone) and conversation.contact_name:
            # Eskiden telefona yazılmış contact_name'i temizle ki serializer tekrar çözümlesin
            conversation.contact_name = ''
            update_fields.append('contact_name')

        conversation.last_customer_message_at = now
        update_fields.append('last_customer_message_at')
        closing_ack = is_closing_ack_message(preview)
        if not closing_ack and not conversation.first_unanswered_at:
            conversation.first_unanswered_at = now
            update_fields.append('first_unanswered_at')

        # Arşivden çık (kural uygulamasından önce)
        if conversation.status == ConversationStatus.ARCHIVED:
            conversation.status = ConversationStatus.NEW
            conversation.archived_at = None
            update_fields.extend(['status', 'archived_at'])

        # Kural eşleştir
        rule = match_routing_rule(
            conversation.kurum_id,
            conversation,
            has_coach=has_coach,
            contact_type=conversation.contact_type,
        )
        resolved = resolve_rule_actions(rule, has_coach=has_coach) if rule else None

        # Departman: hattın kendi departmanı kazanır. Yönlendirme kuralı
        # muhasebe cevabını koçluğa (veya tersi) taşıyamaz.
        line_dept = getattr(channel_config, 'department', None) if channel_config else None
        if line_dept:
            dept = line_dept
        elif resolved and resolved.department:
            dept = resolved.department
        elif department:
            dept = department
        else:
            dept = _department_from_channel(conversation, channel_config)
        if conversation.department != dept:
            conversation.department = dept
            update_fields.append('department')

        # Status: kural aksiyonu veya varsayılan (kapanış/onay mesajı yeni NEEDS_SUPPORT açmaz)
        if closing_ack and conversation.status != ConversationStatus.NEEDS_SUPPORT and not conversation.first_unanswered_at:
            if conversation.status != ConversationStatus.REPLIED:
                conversation.status = ConversationStatus.REPLIED
                if 'status' not in update_fields:
                    update_fields.append('status')
        elif resolved and resolved.status:
            new_status = resolved.status
            if conversation.status != new_status:
                conversation.status = new_status
                update_fields.append('status')
            if (
                new_status == ConversationStatus.NEEDS_SUPPORT
                and not conversation.needs_support_at
            ):
                conversation.needs_support_at = now
                update_fields.append('needs_support_at')
            matched_meta = {
                'routing_rule_id': resolved.rule_id,
                'queue_behavior': resolved.queue_behavior,
                'notify_roles': resolved.notify_roles,
            }
        else:
            default_status = _default_inbound_status(conversation)
            if default_status and conversation.status != default_status:
                conversation.status = default_status
                if 'status' not in update_fields:
                    update_fields.append('status')
                if default_status == ConversationStatus.NEW and conversation.archived_at:
                    conversation.archived_at = None
                    update_fields.append('archived_at')

        if update_fields:
            if 'updated_at' not in update_fields:
                update_fields.append('updated_at')
            conversation.save(update_fields=list(dict.fromkeys(update_fields)))

        if old_status != conversation.status:
            log_status_change(conversation, old_status, conversation.status)

        event_meta = {'preview': (preview or '')[:200]}
        if matched_meta:
            event_meta.update(matched_meta)
        log_conversation_event(
            conversation,
            ConversationEventType.MESSAGE_IN,
            meta=event_meta,
        )
        return conversation

    # Kişinin eliyle yazdığı cevap sayılan kaynaklar; kampanya / otomatik bildirim
    # (odeme, yoklama, odev …) SLA sayacını sıfırlamaz (M-01).
    HUMAN_REPLY_MODULES = frozenset({'manual', 'forward', 'conversation_template', 'sohbet'})

    @classmethod
    def is_human_reply(cls, *, actor=None, source_module: str | None) -> bool:
        if getattr(settings, 'COMMUNICATION_SYSTEM_MESSAGES_COUNT_AS_REPLY', False):
            return True
        module = (source_module or '').strip().lower()
        if module in cls.HUMAN_REPLY_MODULES:
            return True
        # Kaynak modülü belirtilmemiş ama bir kullanıcı eliyle gönderilmiş
        return bool(actor) and not module

    @classmethod
    def apply_after_outbound(
        cls,
        conversation: Conversation,
        *,
        actor=None,
        preview: str = '',
        source_module: str | None = None,
    ) -> Conversation:
        now = timezone.now()
        old_status = conversation.status
        human_reply = cls.is_human_reply(actor=actor, source_module=source_module)

        if human_reply:
            update_fields = ['last_reply_at', 'first_unanswered_at', 'needs_support_at', 'status', 'updated_at']
            conversation.last_reply_at = now
            conversation.first_unanswered_at = None
            conversation.needs_support_at = None
            if conversation.status != ConversationStatus.ARCHIVED:
                conversation.status = ConversationStatus.REPLIED
            try:
                from apps.takvim.domain.models import AppNotification

                AppNotification.objects.filter(
                    kurum_id=conversation.kurum_id,
                    url__icontains=str(conversation.id),
                    ekran_mesaji=True,
                ).update(ekran_gosterildi=True, is_read=True, read_at=now)
            except Exception:
                pass
        else:
            # Sistem mesajı: bekleyen soru bekliyor kalır, yalnız arşivden çıkarılır
            update_fields = ['updated_at']
            if conversation.status == ConversationStatus.ARCHIVED:
                conversation.status = ConversationStatus.OPEN
                conversation.archived_at = None
                update_fields.extend(['status', 'archived_at'])

        conversation.save(update_fields=update_fields)
        if old_status != conversation.status:
            log_status_change(conversation, old_status, conversation.status, actor=actor)
        log_conversation_event(
            conversation,
            ConversationEventType.MESSAGE_OUT,
            actor=actor,
            meta={
                'preview': (preview or '')[:200],
                'source_module': source_module or '',
                'human_reply': human_reply,
            },
        )
        return conversation

    @staticmethod
    def is_unclaimed_queue(conversation: Conversation) -> bool:
        """Yeni Gelenler: üstlenilmemiş + (koçsuz veya bilinmeyen)."""
        if conversation.claimed_by_user_id:
            return False
        if conversation.status == ConversationStatus.ARCHIVED:
            return False
        if conversation.assigned_coach_id is None:
            return True
        if conversation.contact_type == RecipientType.RAW_PHONE and not conversation.ogrenci_id:
            return True
        return False


# Geriye uyumluluk — coach_scope.assign_coach_to_conversation buraya yönlendirilir
def assign_coach_to_conversation(conversation: Conversation) -> None:
    if not ticket_routing_enabled():
        if conversation.assigned_coach_id or not conversation.ogrenci_id:
            return
        coach = resolve_primary_coach(conversation.ogrenci_id)
        if coach:
            conversation.assigned_coach = coach
            conversation.save(update_fields=['assigned_coach', 'updated_at'])
        return

    coach = resolve_primary_coach(conversation.ogrenci_id)
    if coach and conversation.assigned_coach_id != coach.id:
        conversation.assigned_coach = coach
        conversation.save(update_fields=['assigned_coach', 'updated_at'])
        log_conversation_event(
            conversation,
            ConversationEventType.ASSIGNED_COACH_SYNC,
            meta={'coach_id': coach.id},
        )

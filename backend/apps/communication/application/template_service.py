"""
Mesaj şablonu CRUD ve istatistik güncelleme.
"""
from __future__ import annotations

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.utils import timezone

from apps.communication.application.template_audience import (
    assert_can_write_template,
    visible_audience_scopes_for_user,
)
from apps.communication.application.template_category_service import TemplateCategoryService
from apps.communication.domain.enums import MessageStatus, TemplateAudienceScope, TemplateCategory
from apps.communication.domain.models import Message, MessageTemplate


class TemplateService:
    """Kurum mesaj şablonları."""

    def list_templates(
        self,
        kurum_id: int,
        *,
        sube_id: int | None = None,
        category: str | None = None,
        audience_scope: str | None = None,
        user=None,
        active_only: bool = True,
    ):
        qs = MessageTemplate.objects.filter(kurum_id=kurum_id)
        if sube_id is not None:
            qs = qs.filter(sube_id=sube_id)
        if active_only:
            qs = qs.filter(is_active=True)
        if category:
            qs = qs.filter(category=category)
        if user:
            scopes = visible_audience_scopes_for_user(user)
            if not scopes:
                return qs.none()
            qs = qs.filter(audience_scope__in=scopes)
        if audience_scope:
            qs = qs.filter(audience_scope=audience_scope)
        return qs.select_related('created_by', 'meta_template').order_by('-updated_at')

    def get_template(self, kurum_id: int, template_id, *, sube_id: int | None = None) -> MessageTemplate | None:
        qs = MessageTemplate.objects.filter(
            kurum_id=kurum_id,
            id=template_id,
        )
        if sube_id is not None:
            qs = qs.filter(sube_id=sube_id)
        return qs.select_related('created_by', 'sube', 'meta_template').first()

    def create(
        self,
        kurum_id: int,
        *,
        sube_id: int | None = None,
        user,
        name: str,
        body: str = '',
        category: str = TemplateCategory.OZEL,
        audience_scope: str = TemplateAudienceScope.GENEL,
        variables_json: list | None = None,
        attachment_ids_json: list | None = None,
        header_json: dict | None = None,
        footer_text: str = '',
        meta_template_id=None,
        template_group: str = '',
    ) -> MessageTemplate:
        scope = audience_scope or TemplateAudienceScope.GENEL
        assert_can_write_template(user, scope)
        if not name.strip():
            raise ValidationError('Şablon adı zorunludur.')
        category_slug = category or TemplateCategory.OZEL
        TemplateCategoryService().validate_category_slug(
            kurum_id, category_slug, sube_id=sube_id,
        )
        header, footer = self._normalized_header_footer(header_json, footer_text)
        return MessageTemplate.objects.create(
            kurum_id=kurum_id,
            sube_id=sube_id,
            name=name.strip(),
            body=body or '',
            header_json=header,
            footer_text=footer,
            category=category_slug,
            audience_scope=scope,
            variables_json=variables_json or [],
            attachment_ids_json=attachment_ids_json or [],
            meta_template_id=self._validated_meta_template_id(kurum_id, meta_template_id),
            template_group=(template_group or '').strip()[:64],
            created_by=user,
            is_active=True,
        )

    @staticmethod
    def _validated_meta_template_id(kurum_id: int, meta_template_id):
        """Meta karşılığı yalnızca aynı kurumun şablonlarından seçilebilir."""
        if not meta_template_id:
            return None
        from apps.communication.domain.models import WhatsAppMetaTemplate

        exists = WhatsAppMetaTemplate.objects.filter(
            id=meta_template_id, kurum_id=kurum_id,
        ).exists()
        if not exists:
            raise ValidationError('Meta şablonu bulunamadı.')
        return meta_template_id

    @staticmethod
    def _normalized_header_footer(header_json, footer_text: str | None):
        """TEXT başlık + alt bilgi; Meta kurallarıyla uyumlu tut."""
        from apps.communication.application.meta_template_validation import (
            validate_footer,
            validate_header,
        )

        header = dict(header_json or {}) if header_json is not None else {}
        htype = (header.get('type') or 'NONE').upper()
        if htype in ('', 'NONE'):
            header = {}
        elif htype == 'TEXT':
            header = {
                'type': 'TEXT',
                'text': (header.get('text') or '').strip()[:60],
            }
        else:
            # Uygulama şablonunda yalnızca metin başlığı desteklenir
            raise ValidationError(
                'Uygulama şablonunda başlık türü yalnızca Yok veya Metin olabilir.',
            )
        footer = (footer_text or '')[:60]
        issues = [*validate_header(header), *validate_footer(footer)]
        if issues:
            raise ValidationError(' '.join(issues))
        return header, footer

    def update(
        self,
        template: MessageTemplate,
        *,
        user,
        **fields,
    ) -> MessageTemplate:
        assert_can_write_template(user, template.audience_scope)
        new_scope = fields.get('audience_scope', template.audience_scope)
        assert_can_write_template(user, new_scope)
        if 'name' in fields and not (fields['name'] or '').strip():
            raise ValidationError('Şablon adı zorunludur.')
        if 'name' in fields:
            fields['name'] = fields['name'].strip()
        if 'category' in fields and fields['category']:
            TemplateCategoryService().validate_category_slug(
                template.kurum_id,
                fields['category'],
                existing_slug=template.category,
                sube_id=template.sube_id,
            )
        if 'meta_template_id' in fields:
            fields['meta_template_id'] = self._validated_meta_template_id(
                template.kurum_id, fields['meta_template_id'],
            )
        if 'header_json' in fields or 'footer_text' in fields:
            header, footer = self._normalized_header_footer(
                fields['header_json'] if 'header_json' in fields else template.header_json,
                fields['footer_text'] if 'footer_text' in fields else template.footer_text,
            )
            fields['header_json'] = header
            fields['footer_text'] = footer
        # Meta oluşturma bayrakları update'e sızmasın
        for key in (
            'also_create_meta_template', 'meta_channel_config_id',
            'meta_template_name', 'meta_language', 'meta_category',
            'odev_pdf_role',
        ):
            fields.pop(key, None)
        allowed = {
            'name', 'body', 'category', 'audience_scope',
            'variables_json', 'attachment_ids_json', 'is_active',
            'meta_template_id', 'header_json', 'footer_text', 'template_group',
        }
        for key, value in fields.items():
            if key not in allowed:
                continue
            if key == 'template_group':
                value = (value or '').strip()[:64]
            setattr(template, key, value)
        with transaction.atomic():
            template.save()
            if {'body', 'header_json', 'footer_text', 'template_group'} & set(fields):
                from apps.communication.application.template_pairing_service import (
                    TemplatePairingService,
                )
                TemplatePairingService.sync_meta_from_app(template)
                template.refresh_from_db()
        return template

    def delete(self, template: MessageTemplate, *, user) -> dict:
        assert_can_write_template(user, template.audience_scope)
        from apps.communication.application.template_system_usage import (
            deactivate_template_with_reassignment,
        )

        return deactivate_template_with_reassignment(template)

    @transaction.atomic
    def increment_usage(self, template: MessageTemplate) -> int:
        from django.db.models import F

        MessageTemplate.objects.filter(pk=template.pk).update(
            usage_count=F('usage_count') + 1,
        )
        template.refresh_from_db(fields=['usage_count'])
        return template.usage_count

    @classmethod
    def update_stats_on_message_status(cls, message: Message, new_status: str) -> None:
        """Webhook READ/FAILED olaylarında şablon istatistiklerini atomik güncelle."""
        if not message.campaign_id:
            return
        from apps.communication.domain.models import OutboundCampaign
        from django.db.models import F

        campaign = OutboundCampaign.objects.filter(id=message.campaign_id).only('id', 'template_id').first()
        if not campaign or not campaign.template_id:
            return

        now = timezone.now()
        with transaction.atomic():
            template = (
                MessageTemplate.objects.select_for_update()
                .filter(pk=campaign.template_id)
                .first()
            )
            if not template:
                return
            if new_status == MessageStatus.READ:
                new_read = template.stats_read + 1
                updates = {'stats_read': F('stats_read') + 1, 'updated_at': now}
                if message.sent_at and message.read_at:
                    delta = max(int((message.read_at - message.sent_at).total_seconds()), 0)
                    avg = delta if new_read <= 1 else int(
                        (template.avg_read_seconds * (new_read - 1) + delta) / new_read
                    )
                    updates['avg_read_seconds'] = avg
                MessageTemplate.objects.filter(pk=template.pk).update(**updates)
            elif new_status == MessageStatus.FAILED:
                MessageTemplate.objects.filter(pk=template.pk).update(
                    stats_failed=F('stats_failed') + 1,
                    updated_at=now,
                )
            elif new_status == MessageStatus.SENT:
                MessageTemplate.objects.filter(pk=template.pk).update(
                    stats_sent=F('stats_sent') + 1,
                    updated_at=now,
                )

"""
Ödev planı / kontrol raporu WhatsApp gönderimi — önizleme ve çoklu alıcı.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.communication.application.communication_service import MessageSource
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.application.integration_hooks import SOURCE_ODEV
from apps.communication.application.notification_dispatcher import (
    NotificationAttachment,
    NotificationRecipient,
    dispatch_event,
)
from apps.communication.application.pdf_render_service import PdfRenderService
from apps.coaching.assignment_manual.models import AssignmentLesson, AssignmentTask, ManualAssignment
from apps.ogrenci.application.veli_contact import list_outbound_veliler

from .assignment_notify_utils import (
    build_assignment_context,
    build_assignment_pdf_filename,
    build_pdf_attachment_message,
    html_to_whatsapp,
    pdf_title_label,
)
from .assignment_template_roles import get_meta_template_for_notify

OPT_IN_CATEGORY = 'duyuru'

NOTIFY_PLAN = 'plan'
NOTIFY_REPORT = 'report'

# Merkezi bildirim eşlemesindeki olay anahtarları
NOTIFY_EVENT_KEYS = {
    NOTIFY_PLAN: 'odev.plan',
    NOTIFY_REPORT: 'odev.rapor',
}


@dataclass
class AssignmentNotifyRecipient:
    recipient_type: str  # veli | ogrenci
    ogrenci_id: int
    veli_id: int | None
    display_name: str
    telefon: str
    body: str
    skip_reason: str = ''
    send_count: int = 0
    last_sent_at: str | None = None
    send_history: list[dict] = field(default_factory=list)


@dataclass
class AssignmentNotifyPreview:
    notify_type: str
    assignment_id: int
    assignment_title: str
    student_name: str
    recipients: list[AssignmentNotifyRecipient] = field(default_factory=list)
    pdf_title: str = ''
    meta_template_veli: str = ''
    meta_template_ogrenci: str = ''
    send_mode: str = 'document'  # document | meta_template


class AssignmentNotificationService:
    def _get_assignment(self, assignment_id: int, kurum_id: int) -> ManualAssignment | None:
        return (
            ManualAssignment.objects.select_related('student', 'student__kurum')
            .filter(id=assignment_id, student__kurum_id=kurum_id, is_active=True)
            .first()
        )

    def _mask_phone(self, phone: str) -> str:
        digits = ''.join(ch for ch in (phone or '') if ch.isdigit())
        if len(digits) > 6:
            return digits[:4] + '***' + digits[-2:]
        return '***'

    def _format_due(self, assignment: ManualAssignment) -> str:
        if not assignment.due_date:
            return '-'
        return timezone.localtime(assignment.due_date).strftime('%d.%m.%Y %H:%M')

    def _task_status_label(self, status: str) -> str:
        return {
            'DONE': 'Tamam',
            'NOT_DONE': 'Çözülmedi',
            'PARTIAL': 'Kısmi',
            'PENDING': 'Sırada',
        }.get(status or 'PENDING', status or '-')

    def _build_plan_text(self, assignment: ManualAssignment, *, for_veli: bool) -> str:
        ogrenci = assignment.student
        ogrenci_ad = f'{ogrenci.ad} {ogrenci.soyad}'.strip()
        greeting = 'Sayın velimiz,' if for_veli else f'Merhaba {ogrenci.ad},'
        lines = [
            greeting,
            '',
            f'{ogrenci_ad} için ödev planı hazırlandı.',
            f'Ödev: {assignment.title}',
            f'Teslim: {self._format_due(assignment)}',
        ]
        if assignment.description:
            note_wa = html_to_whatsapp(assignment.description)
            if note_wa:
                lines.append(f'Not: {note_wa}')
        lines.append('')
        lines.append('İçerik:')
        for lesson in assignment.lessons.all().order_by('order', 'id'):
            if lesson.resource_book_id and getattr(lesson.resource_book, 'ders', None):
                lesson_name = lesson.resource_book.ders.ad
            elif lesson.lesson:
                lesson_name = lesson.lesson.ad
            else:
                lesson_name = lesson.topic_name or 'Ders'
            lines.append(f'• {lesson_name}')
            for task in lesson.tasks.all().order_by('order', 'id'):
                detail = task.title or task.get_task_type_display()
                if task.question_count:
                    detail += f' ({task.question_count} soru)'
                elif task.page_count:
                    detail += f' ({task.page_count} sayfa)'
                lines.append(f'  - {detail}')
                if task.description:
                    task_note = html_to_whatsapp(task.description)
                    if task_note:
                        lines.append(f'    {task_note}')
        lines.extend(['', '3K Kampüs'])
        return '\n'.join(lines)

    def _build_report_text(self, assignment: ManualAssignment, *, for_veli: bool) -> str:
        ogrenci = assignment.student
        ogrenci_ad = f'{ogrenci.ad} {ogrenci.soyad}'.strip()
        greeting = 'Sayın velimiz,' if for_veli else f'Merhaba {ogrenci.ad},'
        tasks = AssignmentTask.objects.filter(
            lesson_block__assignment=assignment,
        ).select_related('lesson_block', 'lesson_block__lesson')

        done = tasks.filter(completion_status='DONE').count()
        partial = tasks.filter(completion_status='PARTIAL').count()
        not_done = tasks.filter(completion_status='NOT_DONE').count()
        total = tasks.count()

        lines = [
            greeting,
            '',
            f'{ogrenci_ad} ödev kontrol sonuç raporu.',
            f'Ödev: {assignment.title}',
            f'Tamamlanma: %{assignment.completion_percent or 0}',
            f'Görevler: {done} yaptı, {partial} eksik, {not_done} yapmadı (toplam {total})',
            '',
            'Detay:',
        ]
        for task in tasks.order_by('lesson_block__order', 'order', 'id'):
            block = task.lesson_block
            if block.resource_book_id and getattr(block.resource_book, 'ders', None):
                lesson_name = block.resource_book.ders.ad
            elif block.lesson:
                lesson_name = block.lesson.ad
            else:
                lesson_name = block.topic_name or 'Ders'
            status = self._task_status_label(task.completion_status)
            pct = task.task_completion_percent or 0
            line = f'• {lesson_name} — {task.title or task.get_task_type_display()}: {status}'
            if task.completion_status == 'PARTIAL':
                line += f' (%{pct})'
            lines.append(line)
        lines.extend(['', '3K Kampüs'])
        return '\n'.join(lines)

    def _build_pdf(self, assignment: ManualAssignment, notify_type: str) -> tuple[str, bytes, str]:
        ogrenci = assignment.student
        title = pdf_title_label(notify_type)
        body = (
            self._build_plan_text(assignment, for_veli=True)
            if notify_type == NOTIFY_PLAN
            else self._build_report_text(assignment, for_veli=True)
        )
        filename = build_assignment_pdf_filename(assignment, notify_type)
        pdf_bytes = PdfRenderService.render_simple_text_pdf(
            f'{title} — {ogrenci.ad} {ogrenci.soyad}'.strip(),
            body,
        )
        return title, pdf_bytes, filename

    def _source_id(self, notify_type: str, assignment_id: int, recipient_key: str) -> str:
        return f'{assignment_id}:{notify_type}:{recipient_key}'

    def _recipient_messages(self, kurum_id, source_ref, *, veli_id=None, ogrenci_id=None):
        from apps.communication.domain.models import Message

        qs = Message.objects.filter(
            source_module=SOURCE_ODEV,
            source_ref_id=source_ref,
            conversation__kurum_id=kurum_id,
        ).select_related('conversation').order_by('-created_at')

        if veli_id is not None:
            qs = qs.filter(conversation__veli_id=veli_id)
        elif ogrenci_id is not None:
            qs = qs.filter(conversation__ogrenci_id=ogrenci_id).filter(
                Q(conversation__veli_id__isnull=True),
            )

        return qs

    def _recipient_send_history(
        self,
        kurum_id: int,
        source_ref: str,
        *,
        veli_id: int | None = None,
        ogrenci_id: int | None = None,
    ) -> list[dict]:
        qs = self._recipient_messages(kurum_id, source_ref, veli_id=veli_id, ogrenci_id=ogrenci_id)
        history: list[dict] = []
        for msg in qs[:15]:
            history.append({
                'sent_at': timezone.localtime(msg.created_at).strftime('%d.%m.%Y %H:%M'),
                'status': ('UNKNOWN' if 'durumu belirsiz' in (msg.failed_reason or '').lower() else msg.status),
            })
        return history

    def preview(
        self,
        kurum_id: int,
        assignment_id: int,
        notify_type: str,
        *, assignment: ManualAssignment | None = None,
    ) -> AssignmentNotifyPreview:
        assignment = assignment or self._get_assignment(assignment_id, kurum_id)
        if not assignment or assignment.pk != assignment_id or assignment.student.kurum_id != kurum_id or not assignment.is_active:
            raise ValueError('Ödev bulunamadı.')
        if assignment.status == ManualAssignment.Status.DRAFT:
            raise ValueError('Taslak ödev gönderilemez.')
        if notify_type == NOTIFY_REPORT and assignment.status != ManualAssignment.Status.COMPLETED:
            raise ValueError('Kontrol raporu yalnızca tamamlanan ödevler için gönderilebilir.')

        from .assignment_template_seed import get_pdf_message_templates
        templates = get_pdf_message_templates(kurum_id)
        ogrenci = assignment.student
        ogrenci_ad = f'{ogrenci.ad} {ogrenci.soyad}'.strip()
        recipients: list[AssignmentNotifyRecipient] = []

        veli_pairs = list_outbound_veliler(ogrenci)
        kurum = getattr(ogrenci, 'kurum', None)
        for veli, phone in veli_pairs:
            body = build_pdf_attachment_message(
                assignment,
                kurum_id,
                notify_type,
                for_veli=True,
                veli=veli,
                kurum=kurum,
                templates=templates, count_usage=False,
            )
            skip = ''
            if not ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                skip = 'Veli duyuru bildirimini kabul etmemiş'

            source_ref = self._source_id(notify_type, assignment.id, f'veli:{veli.id}')
            history = self._recipient_send_history(kurum_id, source_ref, veli_id=veli.id)

            recipients.append(AssignmentNotifyRecipient(
                recipient_type='veli',
                ogrenci_id=ogrenci.id,
                veli_id=veli.id,
                display_name=veli.tam_ad,
                telefon=self._mask_phone(phone),
                body=body,
                skip_reason=skip,
                send_count=self._recipient_messages(kurum_id, source_ref, veli_id=veli.id).count(),
                last_sent_at=history[0]['sent_at'] if history else None,
                send_history=history,
            ))

        if not veli_pairs:
            recipients.append(AssignmentNotifyRecipient(
                recipient_type='veli',
                ogrenci_id=ogrenci.id,
                veli_id=None,
                display_name='',
                telefon='',
                body='',
                skip_reason='Veli telefonu bulunamadı',
            ))

        student_phone = (ogrenci.telefon or '').strip()
        student_body = build_pdf_attachment_message(
            assignment,
            kurum_id,
            notify_type,
            for_veli=False,
            kurum=kurum,
            templates=templates, count_usage=False,
        )
        student_skip = ContactResolver.ogrenci_outbound_skip(
            ogrenci, empty='Öğrenci telefonu bulunamadı',
        )

        student_source = self._source_id(notify_type, assignment.id, 'ogrenci')
        student_history = self._recipient_send_history(
            kurum_id, student_source, ogrenci_id=ogrenci.id,
        )

        recipients.append(AssignmentNotifyRecipient(
            recipient_type='ogrenci',
            ogrenci_id=ogrenci.id,
            veli_id=None,
            display_name=ogrenci_ad,
            telefon=self._mask_phone(student_phone) if student_phone else '',
            body=student_body,
            skip_reason=student_skip,
            send_count=self._recipient_messages(kurum_id, student_source, ogrenci_id=ogrenci.id).count(),
            last_sent_at=student_history[0]['sent_at'] if student_history else None,
            send_history=student_history,
        ))

        pdf_title = pdf_title_label(notify_type)
        meta_veli = get_meta_template_for_notify(kurum_id, notify_type, 'veli', sube_id=ogrenci.sube_id)
        meta_ogrenci = get_meta_template_for_notify(kurum_id, notify_type, 'ogrenci', sube_id=ogrenci.sube_id)
        send_mode = 'meta_template' if (meta_veli or meta_ogrenci) else 'document'
        return AssignmentNotifyPreview(
            notify_type=notify_type,
            assignment_id=assignment.id,
            assignment_title=assignment.title,
            student_name=ogrenci_ad,
            recipients=recipients,
            pdf_title=pdf_title,
            meta_template_veli=meta_veli.name if meta_veli else '',
            meta_template_ogrenci=meta_ogrenci.name if meta_ogrenci else '',
            send_mode=send_mode,
        )

    def _pdf_meta(self, assignment: ManualAssignment, notify_type: str) -> tuple[str, str]:
        return pdf_title_label(notify_type), build_assignment_pdf_filename(assignment, notify_type)

    def _send_pdf_to_veli(
        self,
        *,
        kurum_id: int,
        assignment: ManualAssignment,
        notify_type: str,
        veli,
        short_body: str,
        pdf_bytes: bytes,
        filename: str,
        source_id: str,
        sent_by_user_id: int | None,
    ):
        ctx = build_assignment_context(
            assignment=assignment,
            notify_type=notify_type,
            veli=veli,
            kurum=getattr(assignment.student, 'kurum', None),
        )
        return dispatch_event(
            kurum_id,
            NOTIFY_EVENT_KEYS[notify_type],
            recipient=NotificationRecipient.veli(veli.id),
            context={**ctx, 'kisa_mesaj': short_body},
            attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
            source=MessageSource(module=SOURCE_ODEV, ref_id=source_id),
            sube_id=getattr(assignment.student, 'sube_id', None),
            sent_by_user_id=sent_by_user_id,
            fallback_body=short_body,
        )

    def _send_pdf_to_ogrenci(
        self,
        *,
        kurum_id: int,
        assignment: ManualAssignment,
        notify_type: str,
        short_body: str,
        pdf_bytes: bytes,
        filename: str,
        source_id: str,
        sent_by_user_id: int | None,
    ):
        ctx = build_assignment_context(
            assignment=assignment,
            notify_type=notify_type,
            kurum=getattr(assignment.student, 'kurum', None),
        )
        return dispatch_event(
            kurum_id,
            NOTIFY_EVENT_KEYS[notify_type],
            recipient=NotificationRecipient.ogrenci(assignment.student_id),
            context={**ctx, 'kisa_mesaj': short_body},
            attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
            source=MessageSource(module=SOURCE_ODEV, ref_id=source_id),
            sube_id=getattr(assignment.student, 'sube_id', None),
            sent_by_user_id=sent_by_user_id,
            fallback_body=short_body,
        )

    @transaction.atomic
    def send(
        self,
        kurum_id: int,
        assignment_id: int,
        notify_type: str,
        *,
        veli_ids: list[int] | None = None,
        include_student: bool = False,
        sent_by_user_id: int | None = None,
        pdf_bytes: bytes | None = None,
        pdf_filename: str | None = None,
        orientation: str = 'portrait',
    ) -> dict:
        assignment = self._get_assignment(assignment_id, kurum_id)
        preview = self.preview(kurum_id, assignment_id, notify_type, assignment=assignment)
        if not assignment:
            raise ValueError('Ödev bulunamadı.')

        _, default_filename = self._pdf_meta(assignment, notify_type)
        if pdf_bytes is None:
            if notify_type == NOTIFY_REPORT:
                from .report_pdf_service import render_assignment_report_pdf

                pdf_bytes = render_assignment_report_pdf(
                    assignment.id,
                    kurum_id,
                    orientation=orientation,
                )
                filename = default_filename
            elif notify_type == NOTIFY_PLAN:
                from .report_pdf_service import render_assignment_plan_pdf

                pdf_bytes = render_assignment_plan_pdf(
                    assignment.id,
                    kurum_id,
                    orientation=orientation,
                )
                filename = default_filename
            else:
                _, pdf_bytes, filename = self._build_pdf(assignment, notify_type)
        else:
            filename = pdf_filename or default_filename
            if len(pdf_bytes) < 2500 or not pdf_bytes.startswith(b'%PDF'):
                raise ValueError('Geçersiz veya boş PDF dosyası.')
        selected_veli = set(veli_ids or [])
        sent = 0
        skipped = 0
        errors: list[str] = []
        sent_details: list[dict] = []
        from apps.communication.application.debug_trace import mask_phone

        for item in preview.recipients:
            if item.recipient_type == 'veli':
                if not item.veli_id or item.veli_id not in selected_veli:
                    continue
                if item.skip_reason:
                    skipped += 1
                    errors.append(f'{item.display_name}: {item.skip_reason}')
                    continue
                veli_obj = None
                if item.veli_id:
                    from apps.ogrenci.domain.models import OgrenciVeli
                    veli_obj = OgrenciVeli.objects.filter(id=item.veli_id).first()
                short_body = build_pdf_attachment_message(
                    assignment,
                    kurum_id,
                    notify_type,
                    for_veli=True,
                    veli=veli_obj,
                    kurum=getattr(assignment.student, 'kurum', None),
                )
                if not veli_obj:
                    skipped += 1
                    errors.append(f'{item.display_name}: Veli bulunamadı.')
                    continue
                result = self._send_pdf_to_veli(
                    kurum_id=kurum_id,
                    assignment=assignment,
                    notify_type=notify_type,
                    veli=veli_obj,
                    short_body=short_body,
                    pdf_bytes=pdf_bytes,
                    filename=filename,
                    source_id=self._source_id(notify_type, assignment.id, f'veli:{item.veli_id}'),
                    sent_by_user_id=sent_by_user_id,
                )
                if result and result.success:
                    sent += 1
                    sent_details.append({
                        'recipient_type': 'veli',
                        'display_name': item.display_name,
                        'telefon': mask_phone(result.sent_to_phone or item.telefon),
                        'message_status': result.message_status or 'PENDING',
                        'message_id': result.message_id,
                    })
                else:
                    skipped += 1
                    if result and result.errors:
                        label = item.display_name or item.recipient_type
                        errors.extend(f'{label}: {err}' for err in result.errors)
                    else:
                        label = item.display_name or item.recipient_type
                        errors.append(f'{label}: Gönderim başarısız.')

            elif item.recipient_type == 'ogrenci' and include_student:
                if item.skip_reason:
                    skipped += 1
                    continue
                short_body = build_pdf_attachment_message(
                    assignment,
                    kurum_id,
                    notify_type,
                    for_veli=False,
                    kurum=getattr(assignment.student, 'kurum', None),
                )
                result = self._send_pdf_to_ogrenci(
                    kurum_id=kurum_id,
                    assignment=assignment,
                    notify_type=notify_type,
                    short_body=short_body,
                    pdf_bytes=pdf_bytes,
                    filename=filename,
                    source_id=self._source_id(notify_type, assignment.id, 'ogrenci'),
                    sent_by_user_id=sent_by_user_id,
                )
                if result and result.success:
                    sent += 1
                    sent_details.append({
                        'recipient_type': 'ogrenci',
                        'display_name': item.display_name,
                        'telefon': mask_phone(result.sent_to_phone or item.telefon),
                        'message_status': result.message_status or 'PENDING',
                        'message_id': result.message_id,
                    })
                else:
                    skipped += 1
                    if result and result.errors:
                        label = item.display_name or item.recipient_type
                        errors.extend(f'{label}: {err}' for err in result.errors)
                    else:
                        label = item.display_name or item.recipient_type
                        errors.append(f'{label}: Gönderim başarısız.')

        return {'sent': sent, 'skipped': skipped, 'errors': errors, 'sent_details': sent_details}

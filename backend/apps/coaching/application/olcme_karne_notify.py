"""Ölçme karnesi WhatsApp gönderimi — önizleme ve veli/öğrenci alıcıları."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from django.db import transaction

from apps.communication.application.communication_service import MessageSource
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.application.integration_hooks import SOURCE_SINAV
from apps.communication.application.notification_dispatcher import (
    NotificationAttachment,
    NotificationRecipient,
    dispatch_event,
)
from apps.communication.application.notification_template_resolver import resolve_binding
from apps.communication.domain.enums import RecipientType
from apps.ogrenci.application.veli_contact import list_outbound_veliler
from apps.ogrenci.domain.models import Ogrenci

EVENT_KEY = 'sinav.karne'
OPT_IN_CATEGORY = 'duyuru'
PDF_TITLE = 'Sınav Sonuç Belgesi'


@dataclass
class KarneNotifyRecipient:
    recipient_type: str
    ogrenci_id: int
    veli_id: int | None
    display_name: str
    telefon: str
    body: str
    skip_reason: str = ''


@dataclass
class KarneNotifyPreview:
    exam_id: int
    answer_id: int
    exam_name: str
    student_name: str
    recipients: list[KarneNotifyRecipient] = field(default_factory=list)
    pdf_title: str = PDF_TITLE
    meta_template_veli: str = ''
    meta_template_ogrenci: str = ''
    send_mode: str = 'document'


def _mask_phone(phone: str) -> str:
    digits = ''.join(ch for ch in (phone or '') if ch.isdigit())
    if len(digits) == 12 and digits.startswith('90'):
        digits = '0' + digits[2:]
    elif len(digits) == 10 and digits.startswith('5'):
        digits = '0' + digits
    if len(digits) >= 10:
        return f'{digits[:4]} *** ** {digits[-2:]}'
    if len(digits) >= 6:
        return f'{digits[:3]} *** {digits[-2:]}'
    return (phone or '').strip()


def _fmt_num(n, digits=2) -> str:
    if n is None:
        return '—'
    try:
        return f'{float(n):,.{digits}f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    except (TypeError, ValueError):
        return '—'


def _fmt_tr_date(value) -> str:
    """ISO / date → 14.03.2026. Hatırlatma şablonlarıyla aynı biçim."""
    if not value:
        return ''
    if hasattr(value, 'strftime'):
        return value.strftime('%d.%m.%Y')
    text = str(value).strip()
    if len(text) >= 10 and text[4] == '-':
        parts = text[:10].split('-')
        if len(parts) == 3:
            year, month, day = parts
            return f'{day}.{month}.{year}'
    return text


def _context(karne: dict, *, veli=None) -> dict[str, Any]:
    veli_ad = ''
    if veli is not None:
        veli_ad = getattr(veli, 'tam_ad', None) or f'{getattr(veli, "ad", "")} {getattr(veli, "soyad", "")}'.strip()
    sinav_ad = karne.get('exam_name') or ''
    tarih = _fmt_tr_date(karne.get('session_date') or karne.get('exam_date'))
    baslama = karne.get('session_start_time') or ''
    bitis = karne.get('session_end_time') or ''
    return {
        'ogrenci_ad': karne.get('student_name') or '',
        'veli_ad': veli_ad,
        'sinav_ad': sinav_ad,
        'sinav_adi': sinav_ad,
        'sinav_tarihi': tarih,
        'tarih': tarih,
        'baslama_saati': baslama,
        'bitis_saati': bitis,
        'oturum_ad': karne.get('session_name') or '',
        'puan': _fmt_num(karne.get('puan'), 2),
        'net': _fmt_num(
            karne.get('alan_net') if karne.get('alan_net') is not None else karne.get('toplam_net'),
            2,
        ),
        'pdf_baslik': PDF_TITLE,
        'kurum_ad': karne.get('kurum_ad') or '',
        'sube': karne.get('sube_ad') or '',
        'sinif': karne.get('sinif') or '',
    }


def _fallback_body(karne: dict, *, for_veli: bool, veli=None) -> str:
    ctx = _context(karne, veli=veli)
    if for_veli:
        return (
            f"Sayın {ctx['veli_ad'] or 'velimiz'}, "
            f"{ctx['ogrenci_ad']} öğrencimizin \"{ctx['sinav_ad']}\" "
            f"sınav sonuç belgesi ektedir. Puan: {ctx['puan']}, net: {ctx['net']}."
        )
    return (
        f"Merhaba {ctx['ogrenci_ad']}, \"{ctx['sinav_ad']}\" "
        f"sınav sonuç belgen ektedir. Puan: {ctx['puan']}, net: {ctx['net']}."
    )


def preview_karne_notify(kurum_id: int, karne: dict) -> KarneNotifyPreview:
    student_id = karne.get('student_id')
    student_name = karne.get('student_name') or ''
    recipients: list[KarneNotifyRecipient] = []
    ogrenci = None
    if student_id:
        ogrenci = Ogrenci.objects.filter(id=student_id, kurum_id=kurum_id).first()

    if not ogrenci:
        recipients.append(KarneNotifyRecipient(
            recipient_type='veli',
            ogrenci_id=student_id or 0,
            veli_id=None,
            display_name='',
            telefon='',
            body='',
            skip_reason='Öğrenci eşleştirilmemiş — WhatsApp gönderilemez',
        ))
        recipients.append(KarneNotifyRecipient(
            recipient_type='ogrenci',
            ogrenci_id=student_id or 0,
            veli_id=None,
            display_name=student_name,
            telefon='',
            body='',
            skip_reason='Öğrenci eşleştirilmemiş — WhatsApp gönderilemez',
        ))
        return KarneNotifyPreview(
            exam_id=0,
            answer_id=karne.get('answer_id') or 0,
            exam_name=karne.get('exam_name') or '',
            student_name=student_name,
            recipients=recipients,
        )

    veli_pairs = list_outbound_veliler(ogrenci)
    for veli, phone in veli_pairs:
        skip = ''
        if not ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
            skip = 'Veli duyuru bildirimini kabul etmemiş'
        recipients.append(KarneNotifyRecipient(
            recipient_type='veli',
            ogrenci_id=ogrenci.id,
            veli_id=veli.id,
            display_name=getattr(veli, 'tam_ad', None) or f'{veli.ad} {veli.soyad}'.strip(),
            telefon=_mask_phone(phone),
            body=_fallback_body(karne, for_veli=True, veli=veli),
            skip_reason=skip,
        ))
    if not veli_pairs:
        recipients.append(KarneNotifyRecipient(
            recipient_type='veli',
            ogrenci_id=ogrenci.id,
            veli_id=None,
            display_name='',
            telefon='',
            body='',
            skip_reason='Veli telefonu bulunamadı',
        ))

    student_phone = (ogrenci.telefon or '').strip()
    recipients.append(KarneNotifyRecipient(
        recipient_type='ogrenci',
        ogrenci_id=ogrenci.id,
        veli_id=None,
        display_name=f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
        telefon=_mask_phone(student_phone) if student_phone else '',
        body=_fallback_body(karne, for_veli=False),
        skip_reason=ContactResolver.ogrenci_outbound_skip(
            ogrenci, empty='Öğrenci telefonu bulunamadı',
        ),
    ))

    sube_id = getattr(ogrenci, 'sube_id', None)
    resolved_v = resolve_binding(kurum_id, EVENT_KEY, RecipientType.VELI, sube_id=sube_id)
    resolved_o = resolve_binding(kurum_id, EVENT_KEY, RecipientType.OGRENCI, sube_id=sube_id)
    meta_v_name = getattr(getattr(resolved_v, 'meta_template', None), 'name', '') or ''
    meta_o_name = getattr(getattr(resolved_o, 'meta_template', None), 'name', '') or ''

    return KarneNotifyPreview(
        exam_id=0,
        answer_id=karne.get('answer_id') or 0,
        exam_name=karne.get('exam_name') or '',
        student_name=student_name,
        recipients=recipients,
        meta_template_veli=meta_v_name,
        meta_template_ogrenci=meta_o_name,
        send_mode='meta_template' if (meta_v_name or meta_o_name) else 'document',
    )


def preview_to_dict(preview: KarneNotifyPreview) -> dict:
    data = asdict(preview)
    return data


@transaction.atomic
def send_karne_notify(
    *,
    kurum_id: int,
    exam_id: int,
    answer_id: int,
    karne: dict,
    pdf_bytes: bytes,
    filename: str,
    veli_ids: list[int] | None = None,
    include_student: bool = False,
    sent_by_user_id: int | None = None,
    sube_id: int | None = None,
) -> dict:
    if not pdf_bytes or not pdf_bytes.startswith(b'%PDF'):
        raise ValueError('Geçersiz veya boş PDF dosyası.')

    preview = preview_karne_notify(kurum_id, karne)
    selected_veli = set(veli_ids or [])
    sent = 0
    skipped = 0
    errors: list[str] = []
    sent_details: list[dict] = []
    message_ids: list[str] = []
    skipped_recipients: list[dict] = []
    student_name = karne.get('student_name') or preview.student_name or ''

    def _fail(item: KarneNotifyRecipient, reason: str) -> None:
        nonlocal skipped
        skipped += 1
        errors.append(f'{item.display_name}: {reason}')
        skipped_recipients.append({
            'contact_name': item.display_name,
            'phone': item.telefon or '',
            'contact_type': 'VELI' if item.recipient_type == 'veli' else 'OGRENCI',
            'student_name': student_name,
            'status': 'FAILED',
            'failed_reason': reason,
        })

    for item in preview.recipients:
        if item.recipient_type == 'veli':
            if not item.veli_id or item.veli_id not in selected_veli:
                continue
            if item.skip_reason:
                _fail(item, item.skip_reason)
                continue
            from apps.ogrenci.domain.models import OgrenciVeli
            veli = OgrenciVeli.objects.filter(id=item.veli_id).first()
            if not veli:
                _fail(item, 'Veli kaydı bulunamadı')
                continue
            ctx = _context(karne, veli=veli)
            body = _fallback_body(karne, for_veli=True, veli=veli)
            result = dispatch_event(
                kurum_id,
                EVENT_KEY,
                recipient=NotificationRecipient.veli(veli.id),
                context={**ctx, 'kisa_mesaj': body},
                attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
                source=MessageSource(
                    module=SOURCE_SINAV,
                    ref_id=f'karne:{exam_id}:{answer_id}:veli:{veli.id}',
                ),
                sube_id=sube_id,
                sent_by_user_id=sent_by_user_id,
                fallback_body=body,
            )
            if result and result.success:
                sent += 1
                mid = getattr(result, 'message_id', None)
                if mid:
                    message_ids.append(str(mid))
                sent_details.append({
                    'recipient_type': 'veli',
                    'display_name': item.display_name,
                    'telefon': item.telefon,
                    'message_status': result.message_status or 'SENT',
                    'message_id': str(mid) if mid else None,
                })
            else:
                _fail(
                    item,
                    '; '.join(result.errors) if result and result.errors else 'gönderilemedi',
                )
        elif item.recipient_type == 'ogrenci' and include_student:
            if item.skip_reason:
                skipped += 1
                continue
            ctx = _context(karne)
            body = _fallback_body(karne, for_veli=False)
            result = dispatch_event(
                kurum_id,
                EVENT_KEY,
                recipient=NotificationRecipient.ogrenci(item.ogrenci_id),
                context={**ctx, 'kisa_mesaj': body},
                attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
                source=MessageSource(
                    module=SOURCE_SINAV,
                    ref_id=f'karne:{exam_id}:{answer_id}:ogrenci',
                ),
                sube_id=sube_id,
                sent_by_user_id=sent_by_user_id,
                fallback_body=body,
            )
            if result and result.success:
                sent += 1
                mid = getattr(result, 'message_id', None)
                if mid:
                    message_ids.append(str(mid))
                sent_details.append({
                    'recipient_type': 'ogrenci',
                    'display_name': item.display_name,
                    'telefon': item.telefon,
                    'message_status': result.message_status or 'SENT',
                    'message_id': str(mid) if mid else None,
                })
            else:
                _fail(
                    item,
                    '; '.join(result.errors) if result and result.errors else 'gönderilemedi',
                )

    if sent:
        from apps.communication.application.bulk_dispatch import pool_active
        if not pool_active():
            from apps.communication.application.celery_dispatch import (
                dispatch_outbound_queue_after_commit,
            )
            dispatch_outbound_queue_after_commit()

    return {
        'sent': sent,
        'skipped': skipped,
        'errors': errors,
        'sent_details': sent_details,
        'message_ids': message_ids,
        'skipped_recipients': skipped_recipients,
    }


def summarize_preview(preview: KarneNotifyPreview) -> dict:
    veliler = [r for r in preview.recipients if r.recipient_type == 'veli']
    ogrenci = next((r for r in preview.recipients if r.recipient_type == 'ogrenci'), None)
    sendable_veli = [r for r in veliler if r.veli_id and not r.skip_reason]
    student_ok = bool(ogrenci and not ogrenci.skip_reason)
    skip = ''
    if not preview.recipients:
        skip = 'Alıcı yok'
    elif all(r.skip_reason for r in preview.recipients):
        skip = next((r.skip_reason for r in preview.recipients if r.skip_reason), 'Gönderilemez')
    return {
        'answer_id': preview.answer_id,
        'student_name': preview.student_name,
        'veli_count': len(sendable_veli),
        'has_student': student_ok,
        'skip_reason': skip if not sendable_veli and not student_ok else '',
        'send_mode': preview.send_mode,
    }


def send_karne_notify_bulk(
    *,
    kurum_id: int,
    exam_id: int,
    items: list[dict],
    include_veli: bool = True,
    include_student: bool = True,
    sent_by_user_id: int | None = None,
    sube_id: int | None = None,
    veli_ids: list[int] | None = None,
    excluded_student_ids: list[int] | None = None,
    excluded_veli_ids: list[int] | None = None,
) -> dict:
    """items: [{answer_id, karne, pdf_bytes, filename, sube_id?}]"""
    sent = 0
    skipped = 0
    errors: list[str] = []
    sent_details: list[dict] = []
    student_results: list[dict] = []
    message_ids: list[str] = []
    skipped_recipients: list[dict] = []
    from apps.communication.application.bulk_dispatch import map_bulk, queue_workers

    allowed_veli = {int(x) for x in veli_ids} if veli_ids is not None else None
    excluded_students = set(excluded_student_ids or [])
    excluded_velis = set(excluded_veli_ids or [])
    jobs: list[dict] = []

    for item in items:
        karne = item['karne']
        student_name = karne.get('student_name') or 'Öğrenci'
        preview = preview_karne_notify(kurum_id, karne)
        selected = [
            r.veli_id for r in preview.recipients
            if r.recipient_type == 'veli' and r.veli_id and not r.skip_reason
            and r.veli_id not in excluded_velis
            and (allowed_veli is None or r.veli_id in allowed_veli)
        ] if include_veli else []
        send_student = include_student and karne.get('student_id') not in excluded_students and any(
            r.recipient_type == 'ogrenci' and not r.skip_reason
            for r in preview.recipients
        )
        if not selected and not send_student:
            # Kullanıcının çıkardığı alıcılar teslimat hatası olarak gösterilmez.
            excluded_by_user = any(
                (r.recipient_type == 'veli' and r.veli_id in excluded_velis)
                or (r.recipient_type == 'ogrenci' and r.ogrenci_id in excluded_students)
                for r in preview.recipients
            )
            if excluded_by_user:
                continue
            skipped += 1
            reason = summarize_preview(preview)['skip_reason'] or 'Alıcı yok'
            errors.append(f'{student_name}: {reason}')
            skipped_recipients.append({
                'contact_name': student_name,
                'phone': '',
                'contact_type': '',
                'student_name': student_name,
                'status': 'FAILED',
                'failed_reason': reason,
            })
            student_results.append({
                'answer_id': item['answer_id'],
                'student_name': student_name,
                'sent': 0,
                'errors': [reason],
            })
            continue
        jobs.append({
            'item': item,
            'student_name': student_name,
            'selected': selected,
            'send_student': send_student,
        })

    def _send_one(job: dict):
        item = job['item']
        try:
            return send_karne_notify(
                kurum_id=kurum_id,
                exam_id=exam_id,
                answer_id=item['answer_id'],
                karne=item['karne'],
                pdf_bytes=item['pdf_bytes'],
                filename=item['filename'],
                veli_ids=job['selected'],
                include_student=job['send_student'],
                sent_by_user_id=sent_by_user_id,
                sube_id=item.get('sube_id') or sube_id,
            )
        except ValueError as exc:
            return exc

    for job, result in zip(jobs, map_bulk([lambda job=job: _send_one(job) for job in jobs])):
        student_name = job['student_name']
        item = job['item']
        if isinstance(result, Exception):
            skipped += 1
            errors.append(f'{student_name}: {result}')
            skipped_recipients.append({
                'contact_name': student_name,
                'phone': '',
                'contact_type': '',
                'student_name': student_name,
                'status': 'FAILED',
                'failed_reason': str(result),
            })
            student_results.append({
                'answer_id': item['answer_id'],
                'student_name': student_name,
                'sent': 0,
                'errors': [str(result)],
            })
            continue
        sent += result['sent']
        skipped += result['skipped']
        errors.extend(result['errors'])
        sent_details.extend(result.get('sent_details') or [])
        message_ids.extend(result.get('message_ids') or [])
        skipped_recipients.extend(result.get('skipped_recipients') or [])
        student_results.append({
            'answer_id': item['answer_id'],
            'student_name': student_name,
            'sent': result['sent'],
            'errors': result['errors'],
        })

    if sent and queue_workers() > 1:
        from apps.communication.application.celery_dispatch import (
            dispatch_outbound_queue_after_commit,
        )
        dispatch_outbound_queue_after_commit()

    return {
        'sent': sent,
        'skipped': skipped,
        'errors': errors,
        'sent_details': sent_details,
        'student_results': student_results,
        'message_ids': message_ids,
        'skipped_recipients': skipped_recipients,
    }

"""Sınav yayın zamanlaması ve cevap anahtarı PDF."""
from urllib.parse import quote

from django.http import HttpResponse
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework import serializers

from shared.permissions import OlcmeModulePermission

from apps.coaching.application.olcme_publish import (
    KARNE_CHUNK,
    KIND_ANSWER_KEY,
    KIND_KARNE,
    ST_OVERDUE,
    exam_is_graded,
    present_student_ids,
    preview_publish_recipients,
    publish_status,
    queue_karne_send,
    send_now,
    set_schedule,
    sync_dispatches_from_exam,
)
from ..interfaces.sube_context import get_exam_or_response
from rest_framework.authentication import SessionAuthentication


class RecipientOptionsSerializer(serializers.Serializer):
    include_veli = serializers.BooleanField(default=True)
    include_student = serializers.BooleanField(default=True)
    excluded_student_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), default=list)
    excluded_veli_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), default=list)

    def validate(self, attrs):
        if not attrs['include_veli'] and not attrs['include_student']:
            raise serializers.ValidationError('En az bir alıcı türü seçin.')
        for key in ('excluded_student_ids', 'excluded_veli_ids'):
            attrs[key] = sorted(set(attrs[key]))
        return attrs


def _parse_when(raw):
    if not raw:
        return None
    value = parse_datetime(str(raw))
    if value is None:
        raise ValueError('Geçersiz tarih/saat.')
    from django.utils import timezone
    if timezone.is_naive(value):
        value = timezone.make_aware(value, timezone.get_current_timezone())
    return value


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_publish_status(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    sync_dispatches_from_exam(exam)
    exam.refresh_from_db()
    return Response(publish_status(exam))


def _as_int_list(raw):
    if raw is None:
        return None
    if isinstance(raw, str):
        raw = [p.strip() for p in raw.split(',') if p.strip()]
    if not isinstance(raw, (list, tuple)):
        return None
    out = []
    for item in raw:
        try:
            out.append(int(item))
        except (TypeError, ValueError):
            continue
    return out


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_publish_preview(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    kind = (request.query_params.get('kind') or '').strip()
    if kind not in (KIND_KARNE, KIND_ANSWER_KEY):
        return Response({'error': 'kind karne veya answer_key olmalı.'}, status=400)
    try:
        return Response(preview_publish_recipients(exam, kind))
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_publish_send_now(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    kind = (request.data.get('kind') or '').strip()
    if kind not in (KIND_KARNE, KIND_ANSWER_KEY):
        return Response({'error': 'kind karne veya answer_key olmalı.'}, status=400)
    try:
        options = RecipientOptionsSerializer(data=request.data)
        options.is_valid(raise_exception=True)
        student_ids = _as_int_list(request.data.get('student_ids'))
        veli_ids = _as_int_list(request.data.get('veli_ids'))
        answer_ids = _as_int_list(request.data.get('answer_ids'))
        raw_bg = request.data.get('background')
        force_background = raw_bg is True or str(raw_bg).lower() in ('1', 'true', 'yes')
        raw_expected = request.data.get('expected_recipients')
        try:
            expected_recipients = int(raw_expected) if raw_expected is not None else None
        except (TypeError, ValueError):
            expected_recipients = None
        if expected_recipients is not None and expected_recipients < 0:
            expected_recipients = None

        if kind == KIND_KARNE:
            if not exam_is_graded(exam):
                return Response({
                    'ok': False,
                    'status': ST_OVERDUE,
                    'error': 'Sınav henüz okunmadı.',
                    'dispatch': publish_status(exam),
                })
            resolved_answer_ids = answer_ids
            if resolved_answer_ids is None:
                from apps.coaching.olcme_degerlendirme.models import StudentAnswer

                resolved_answer_ids = list(
                    StudentAnswer.objects.filter(
                        session__exam=exam,
                        student_id__in=present_student_ids(exam),
                    )
                    .order_by('id')
                    .values_list('id', flat=True)
                )
            # Büyük listeler veya UI isteği Gunicorn timeout'a takılmaması için kuyruğa alınır.
            if force_background or len(resolved_answer_ids) > KARNE_CHUNK:
                queued = queue_karne_send(
                    exam,
                    answer_ids=resolved_answer_ids,
                    include_veli=options.validated_data['include_veli'],
                    include_student=options.validated_data['include_student'],
                    sent_by_user_id=getattr(request.user, 'id', None),
                    expected_recipients=expected_recipients,
                    ranking_year=exam.puan_yili,
                    veli_ids=veli_ids,
                    excluded_student_ids=options.validated_data['excluded_student_ids'],
                    excluded_veli_ids=options.validated_data['excluded_veli_ids'],
                )
                return Response({
                    'ok': True,
                    'async': True,
                    'queued': queued.get('queued', 0),
                    'already': bool(queued.get('already')),
                    'sent': 0,
                    'skipped': 0,
                    'errors': [],
                    'campaign_id': queued.get('campaign_id'),
                    'dispatch': publish_status(exam),
                })

        result = send_now(
            exam,
            kind,
            sent_by_user_id=getattr(request.user, 'id', None),
            include_veli=options.validated_data['include_veli'],
            include_student=options.validated_data['include_student'],
            student_ids=student_ids,
            veli_ids=veli_ids,
            answer_ids=answer_ids,
            excluded_student_ids=options.validated_data['excluded_student_ids'],
            excluded_veli_ids=options.validated_data['excluded_veli_ids'],
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)
    return Response({'ok': result.get('ok'), **result, 'dispatch': publish_status(exam)})


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_publish_reschedule(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    kind = (request.data.get('kind') or '').strip()
    if kind not in (KIND_KARNE, KIND_ANSWER_KEY):
        return Response({'error': 'kind karne veya answer_key olmalı.'}, status=400)
    try:
        when = _parse_when(request.data.get('scheduled_at'))
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)
    raw_enabled = request.data.get('is_enabled')
    if raw_enabled is None:
        is_enabled = False
    else:
        is_enabled = raw_enabled is True or str(raw_enabled).lower() in ('1', 'true', 'yes')
    try:
        options = None
        if 'recipient_options' in request.data:
            serializer = RecipientOptionsSerializer(data=request.data['recipient_options'])
            serializer.is_valid(raise_exception=True)
            options = serializer.validated_data
        set_schedule(exam, kind, is_enabled=is_enabled, scheduled_at=when, recipient_options=options)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)
    exam.refresh_from_db()
    return Response(publish_status(exam))


@api_view(['GET', 'POST', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_answer_key_pdf(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    from apps.coaching.application.olcme_cevap_anahtari_pdf import (
        answer_key_card_count,
        cevap_anahtari_filename,
        parse_copies,
        render_cevap_anahtari_pdf,
        resolve_download_copies,
    )

    if request.method == 'GET':
        from apps.coaching.olcme_degerlendirme.models import AnswerKey, AnswerKeyItem

        download = request.query_params.get('download') == '1'
        has_uploaded = bool(exam.answer_key_pdf)
        can_generate = AnswerKeyItem.objects.filter(answer_key__exam=exam).exists()
        if not download:
            return Response({
                'has_uploaded': has_uploaded,
                'can_generate': can_generate,
                'filename': (
                    exam.answer_key_pdf.name.rsplit('/', 1)[-1]
                    if has_uploaded else cevap_anahtari_filename(exam)
                ),
            })
        requested = parse_copies(
            request.query_params.get('copies')
            or request.query_params.get('copies_per_page'),
        )
        booklet = (request.query_params.get('booklet') or '').strip().upper()
        booklets = [booklet] if booklet in ('A', 'B', 'C', 'D') else None
        # Kitapçık seçilmediyse kayıtlı A, B, C ve D kartlarının hepsi basılır.
        copies = resolve_download_copies(
            requested,
            booklet_count=answer_key_card_count(exam) if booklets is None else 1,
            filtered=booklets is not None,
        )
        if booklets:
            have = {
                (value or '').strip().upper()
                for value in AnswerKey.objects.filter(exam=exam).values_list('booklet', flat=True)
            }
            missing = [letter for letter in booklets if letter not in have]
            if missing:
                letter = missing[0]
                return Response(
                    {'error': f'{letter} kitapçığı cevap anahtarı kayıtlı değil.'},
                    status=400,
                )
        force_generated = (
            request.query_params.get('source') == 'generated'
            or copies != 1
            or booklets is not None
        )
        try:
            if exam.answer_key_pdf and not force_generated:
                exam.answer_key_pdf.open('rb')
                data = exam.answer_key_pdf.read()
                exam.answer_key_pdf.close()
            else:
                data = render_cevap_anahtari_pdf(
                    exam, copies_per_page=copies, booklets=booklets,
                )
            name = cevap_anahtari_filename(exam)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=400)
        ascii_name = name.encode('ascii', 'ignore').decode('ascii') or 'cevap-anahtari.pdf'
        response = HttpResponse(data, content_type='application/pdf')
        response['Content-Disposition'] = (
            f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(name)}'
        )
        return response

    if request.method == 'DELETE':
        if exam.answer_key_pdf:
            exam.answer_key_pdf.delete(save=False)
            exam.answer_key_pdf = None
            exam.save(update_fields=['answer_key_pdf', 'updated_at'])
        return Response({'ok': True, 'has_uploaded': False})

    upload = request.FILES.get('file') or request.FILES.get('pdf')
    if not upload:
        return Response({'error': 'PDF dosyası seçin.'}, status=400)
    raw = upload.read()
    if not raw.startswith(b'%PDF'):
        return Response({'error': 'Yalnızca PDF yüklenebilir.'}, status=400)
    upload.seek(0)
    if exam.answer_key_pdf:
        exam.answer_key_pdf.delete(save=False)
    exam.answer_key_pdf.save(upload.name, upload, save=True)
    return Response({'ok': True, 'has_uploaded': True, 'filename': exam.answer_key_pdf.name})

from decimal import Decimal, ROUND_HALF_UP
import logging

from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from apps.ozel_ders.interfaces.context import (
    error_response,
    guard_bad_input,
    json_body,
    mandatory_ozel_ders_context,
    ozel_ders_api,
    parse_date_field,
)
from apps.ozel_ders.services import bordro_bridge
from apps.ozel_ders.services import hakedis_service
from apps.ozel_ders.services import materialize_service
from apps.ozel_ders.services import meta_service
from apps.ozel_ders.services import oturum_service
from apps.ozel_ders.services import premium_kota_service
from apps.ozel_ders.services import program_service
from apps.ozel_ders.services import slot_service
from apps.ozel_ders.services import sync_service
from apps.ozel_ders.services import ucret_engine
from apps.ozel_ders.services.conflict_service import list_holidays
from apps.ozel_ders.services import resmi_tatil_karar_service
from apps.ozel_ders.services import ogrenci_ozel_ders_dashboard
from apps.ozel_ders.services import student_lesson_summary
from apps.ozel_ders.services import ders_rapor_pdf, ders_tatil_service, haftalik_program_pdf
from apps.ozel_ders.services import scope_guard
from apps.ozel_ders.services.errors import OzelDersError
from django.db import IntegrityError

logger = logging.getLogger(__name__)

from shared.api_helpers import require_api_login
from shared.permissions import (
    require_module_permission,
    user_has_module_permission,
    user_has_permission,
)


def _int_or_none(value):
    if value in (None, ''):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


# ─── Meta (ders / öğretmen seçenekleri) ─────────────────────

@ozel_ders_api(methods=['GET'])
def meta(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    return JsonResponse({
        'success': True,
        'data': meta_service.build_meta(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        ),
    })


# ─── Programs ───────────────────────────────────────────────

@ozel_ders_api(methods=['GET', 'POST'])
def program_list_create(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'GET':
            data = program_service.list_programs(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                egitim_yili_id=_int_or_none(
                    request.GET.get('egitim_yili_id') or ctx.get('egitim_yili_id')
                ),
                ogrenci_id=_int_or_none(request.GET.get('ogrenci_id')),
                durum=request.GET.get('durum'),
            )
            return JsonResponse({'success': True, 'data': data})

        body = json_body(request)
        payload = {
            'kurum_id': ctx['kurum_id'],
            'sube_id': ctx['sube_id'],
            'egitim_yili_id': body.get('egitim_yili_id') or ctx.get('egitim_yili_id'),
            'term_id': body.get('term_id'),
            'ogrenci_id': body.get('ogrenci_id'),
            'ogrenci_egitim_paketi_id': body.get('ogrenci_egitim_paketi_id'),
            'premium_paket_id': body.get('premium_paket_id'),
            'ozel_ders_paket_id': body.get('ozel_ders_paket_id'),
            'baslangic_tarihi': parse_date_field(body.get('baslangic_tarihi')),
            'bitis_tarihi': parse_date_field(body.get('bitis_tarihi')),
            'durum': body.get('durum'),
            'notlar': body.get('notlar'),
        }
        p = program_service.create_program(payload, user=request.user)
        return JsonResponse(
            {'success': True, 'data': program_service.serialize_program(p)},
            status=201,
        )
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET', 'PUT', 'PATCH'])
def program_detail(request, program_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'GET':
            p = program_service.get_program(
                program_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
            )
            return JsonResponse({'success': True, 'data': program_service.serialize_program(p)})

        body = json_body(request)
        for key in ('baslangic_tarihi', 'bitis_tarihi'):
            if key in body:
                body[key] = parse_date_field(body[key])
        p = program_service.update_program(
            program_id, body, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        return JsonResponse({'success': True, 'data': program_service.serialize_program(p)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def program_sync(request):
    """Aktif özel ders / premium paket kayıtlarından birebir program senkronu."""
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        egitim_yili_id = _int_or_none(
            body.get('egitim_yili_id') or request.GET.get('egitim_yili_id') or ctx.get('egitim_yili_id')
        )
        summary = sync_service.sync_sube_programs(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=egitim_yili_id,
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': summary})
    except OzelDersError as exc:
        return error_response(exc)


# ─── Slots ──────────────────────────────────────────────────

@ozel_ders_api(methods=['GET', 'POST'])
def slot_list_create(request, program_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'GET':
            data = slot_service.list_slots(
                program_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
            )
            return JsonResponse({'success': True, 'data': data})

        body = json_body(request)
        for key in ('baslangic_tarihi', 'bitis_tarihi'):
            if key in body:
                body[key] = parse_date_field(body[key])
        s = slot_service.create_slot(
            program_id, body, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        return JsonResponse(
            {'success': True, 'data': slot_service.serialize_slot(s)},
            status=201,
        )
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['PUT', 'PATCH', 'DELETE'])
def slot_detail(request, slot_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'DELETE':
            slot_service.delete_slot(
                slot_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
            )
            return JsonResponse({'success': True})

        body = json_body(request)
        for key in ('baslangic_tarihi', 'bitis_tarihi'):
            if key in body:
                body[key] = parse_date_field(body[key])
        s = slot_service.update_slot(
            slot_id, body, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        return JsonResponse({'success': True, 'data': slot_service.serialize_slot(s)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def slot_end_early(request, slot_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        bitis = parse_date_field(body.get('bitis_tarihi'))
        s = slot_service.end_slot_early(
            slot_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            bitis_tarihi=bitis,
        )
        return JsonResponse({'success': True, 'data': slot_service.serialize_slot(s)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def slot_swap(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        a_id = int(body.get('slot_a_id') or 0)
        b_id = int(body.get('slot_b_id') or 0)
        if not a_id or not b_id:
            raise OzelDersError('slot_a_id ve slot_b_id zorunlu.', 'swap_ids')
        a, b = slot_service.swap_slots(
            a_id, b_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        return JsonResponse({
            'success': True,
            'data': [
                slot_service.serialize_slot(a),
                slot_service.serialize_slot(b),
            ],
        })
    except OzelDersError as exc:
        return error_response(exc)


# ─── Tatiller ───────────────────────────────────────────────

@ozel_ders_api(methods=['GET'])
def tatil_list(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    start = parse_date_field(request.GET.get('start_date'))
    end = parse_date_field(request.GET.get('end_date'))
    if not start or not end:
        return JsonResponse(
            {'success': False, 'error': 'start_date ve end_date zorunludur.'},
            status=400,
        )
    if end < start:
        return JsonResponse(
            {'success': False, 'error': 'Bitiş tarihi başlangıçtan önce olamaz.'},
            status=400,
        )
    data = list_holidays(
        ctx['kurum_id'],
        ctx['sube_id'],
        start,
        end,
    )
    return JsonResponse({'success': True, 'data': data})


# ─── Öğrenci dashboard ───────────────────────────────────────

@ozel_ders_api(methods=['GET'])
def ogrenci_ozet(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        data = ogrenci_ozel_ders_dashboard.build_dashboard(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=_int_or_none(
                request.GET.get('egitim_yili_id') or ctx.get('egitim_yili_id')
            ),
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_ozet_donem(request, ogrenci_id: int):
    """Dönem bazlı planlanan / işlenen / kalan özeti (şablon + tatil + oturum)."""
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        start = parse_date_field(request.GET.get('start_date'))
        end = parse_date_field(request.GET.get('end_date'))
        if (start is None) != (end is None):
            return JsonResponse(
                {'success': False, 'error': 'start_date ve end_date birlikte gönderilmelidir.'},
                status=400,
            )
        if start and end and end < start:
            return JsonResponse(
                {'success': False, 'error': 'Bitiş tarihi başlangıçtan önce olamaz.'},
                status=400,
            )
        data = student_lesson_summary.calculate_student_private_lesson_summary(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=start,
            end_date=end,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_haftalik_program_pdf(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        payload = haftalik_program_pdf.collect_weekly_program(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        return haftalik_program_pdf.pdf_http_response(payload)
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_haftalik_program_onizleme(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        data = haftalik_program_pdf.preview_haftalik_program(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def ogrenci_haftalik_program_gonder(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    raw_veli_ids = body.get('veli_ids')
    veli_ids = None
    if isinstance(raw_veli_ids, list):
        veli_ids = []
        for item in raw_veli_ids:
            try:
                veli_ids.append(int(item))
            except (TypeError, ValueError):
                continue
    include_student = body.get('include_student')
    if include_student is not None:
        include_student = include_student is not False
    try:
        data = haftalik_program_pdf.send_haftalik_program(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            send_veli=body.get('send_veli', True) is not False,
            send_ogrenci=body.get('send_ogrenci', True) is not False,
            veli_ids=veli_ids,
            include_student=include_student,
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


def _parse_veli_ids(body: dict) -> list[int] | None:
    raw = body.get('veli_ids')
    if not isinstance(raw, list):
        return None
    ids: list[int] = []
    for item in raw:
        try:
            ids.append(int(item))
        except (TypeError, ValueError):
            continue
    return ids


@ozel_ders_api(methods=['GET'])
def ogrenci_ders_ozeti_pdf(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        payload = ders_rapor_pdf.collect_ders_ozet(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        pdf_bytes, filename = ders_rapor_pdf.render_ders_ozet_pdf(payload)
        return ders_rapor_pdf.pdf_http_response(pdf_bytes, filename)
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_ders_ozeti_onizleme(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        data = ders_rapor_pdf.preview_ders_ozet(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def ogrenci_ders_ozeti_gonder(request, ogrenci_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    include_student = body.get('include_student')
    if include_student is not None:
        include_student = include_student is not False
    try:
        data = ders_rapor_pdf.send_ders_ozet(
            ogrenci_id=ogrenci_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=body.get('start_date') or request.GET.get('start_date'),
            end_date=body.get('end_date') or request.GET.get('end_date'),
            send_veli=body.get('send_veli', True) is not False,
            send_ogrenci=body.get('send_ogrenci', True) is not False,
            veli_ids=_parse_veli_ids(body),
            include_student=include_student,
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_ders_gecmis(request, ogrenci_id: int, ders_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        payload = ders_rapor_pdf.collect_ders_timeline(
            ogrenci_id=ogrenci_id,
            ders_id=ders_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        payload.pop('ogrenci', None)
        return JsonResponse({'success': True, 'data': payload})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_ders_gecmis_pdf(request, ogrenci_id: int, ders_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        payload = ders_rapor_pdf.collect_ders_timeline(
            ogrenci_id=ogrenci_id,
            ders_id=ders_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        pdf_bytes, filename = ders_rapor_pdf.render_ders_timeline_pdf(payload)
        return ders_rapor_pdf.pdf_http_response(pdf_bytes, filename)
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogrenci_ders_gecmis_onizleme(request, ogrenci_id: int, ders_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        data = ders_rapor_pdf.preview_ders_timeline(
            ogrenci_id=ogrenci_id,
            ders_id=ders_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=request.GET.get('start_date'),
            end_date=request.GET.get('end_date'),
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def ogrenci_ders_gecmis_gonder(request, ogrenci_id: int, ders_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    include_student = body.get('include_student')
    if include_student is not None:
        include_student = include_student is not False
    try:
        data = ders_rapor_pdf.send_ders_timeline(
            ogrenci_id=ogrenci_id,
            ders_id=ders_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=body.get('start_date') or request.GET.get('start_date'),
            end_date=body.get('end_date') or request.GET.get('end_date'),
            send_veli=body.get('send_veli', True) is not False,
            send_ogrenci=body.get('send_ogrenci', True) is not False,
            veli_ids=_parse_veli_ids(body),
            include_student=include_student,
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def ogrenci_ders_gecmis_tatil(request, ogrenci_id: int, ders_id: int):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    try:
        data = ders_tatil_service.set_ogrenci_ders_tatil(
            ogrenci_id=ogrenci_id,
            ders_id=ders_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            day=body.get('date') or body.get('tarih'),
            mode=body.get('mode') or '',
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


# ─── Resmi tatiller (katalog sync + karar) ───────────────────

@ozel_ders_api(methods=['GET', 'POST'])
def resmi_tatil_list_sync(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'GET':
            from datetime import date as date_cls
            from apps.takvim.data.resmi_tatiller_tr import available_years as resmi_tatil_years

            year_raw = (request.GET.get('year') or '').strip().lower()
            if year_raw in ('all', 'tumu', '*'):
                data = resmi_tatil_karar_service.list_resmi_tatiller_for_years(
                    kurum_id=ctx['kurum_id'],
                    sube_id=ctx['sube_id'],
                    years=resmi_tatil_years(),
                )
            else:
                year = _int_or_none(year_raw) or date_cls.today().year
                data = resmi_tatil_karar_service.list_resmi_tatiller_for_year(
                    kurum_id=ctx['kurum_id'],
                    sube_id=ctx['sube_id'],
                    year=year,
                )
            return JsonResponse({'success': True, 'data': data})

        body = json_body(request)
        year = _int_or_none(body.get('year'))
        user_id = getattr(request.user, 'id', None) or 0
        result = resmi_tatil_karar_service.sync_resmi_tatiller(
            kurum_id=ctx['kurum_id'],
            year=year,
            user_id=user_id,
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['PATCH', 'POST'])
def resmi_tatil_karar(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        holiday_key = (body.get('holiday_key') or '').strip()
        day = parse_date_field(body.get('date') or body.get('tarih'))
        if not holiday_key or not day:
            return JsonResponse(
                {'success': False, 'error': 'holiday_key ve date zorunludur.'},
                status=400,
            )
        if 'ozel_ders_aktif' not in body:
            return JsonResponse(
                {'success': False, 'error': 'ozel_ders_aktif zorunludur.'},
                status=400,
            )
        data = resmi_tatil_karar_service.set_karar(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            holiday_key=holiday_key,
            day=day,
            ozel_ders_aktif=bool(body.get('ozel_ders_aktif')),
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


# ─── Materialize ────────────────────────────────────────────

@ozel_ders_api(methods=['POST'])
def materialize(request, program_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        result = materialize_service.materialize_program(
            program_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=body.get('start_date'),
            end_date=body.get('end_date'),
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


# ─── Oturumlar ──────────────────────────────────────────────

@ozel_ders_api(methods=['POST'])
def oturum_ensure(request):
    """Görünen aralıkta eksik oturum varsa üretir. Liste isteğini bekletmez."""
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        start_date = body.get('start_date')
        end_date = body.get('end_date')
        if not start_date or not end_date:
            return JsonResponse(
                {'success': False, 'error': 'start_date ve end_date zorunludur.'},
                status=400,
            )
        result = materialize_service.materialize_active_programs(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            start_date=start_date,
            end_date=end_date,
            user=request.user,
            ogrenci_id=_int_or_none(body.get('ogrenci_id')),
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET', 'POST'])
def oturum_list_create(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'GET':
            start_date = request.GET.get('start_date')
            end_date = request.GET.get('end_date')
            skip_materialize = (request.GET.get('skip_materialize') or '').lower() in (
                '1', 'true', 'yes',
            )
            # Telafi / tür filtreli listeler mevcut oturumları okur; tüm programları
            # yeniden üretmek sayfayı (özellikle Birebir Telafi) saniyelerce yavaşlatır.
            if request.GET.get('telafi_durumu') or request.GET.get('oturum_turu'):
                skip_materialize = True
            if start_date and end_date and not skip_materialize and user_has_module_permission(
                request.user, 'ozel_ders', write=True,
            ):
                try:
                    materialize_service.materialize_active_programs(
                        kurum_id=ctx['kurum_id'],
                        sube_id=ctx['sube_id'],
                        start_date=start_date,
                        end_date=end_date,
                        user=request.user,
                        ogrenci_id=_int_or_none(request.GET.get('ogrenci_id')),
                    )
                except (OzelDersError, IntegrityError) as exc:
                    logger.warning('oturum_list_create materialize skipped: %s', exc)
            data = oturum_service.list_oturumlar(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                start_date=start_date,
                end_date=end_date,
                durum=request.GET.get('durum'),
                telafi_durumu=request.GET.get('telafi_durumu'),
                oturum_turu=request.GET.get('oturum_turu'),
                ogretmen_id=_int_or_none(request.GET.get('ogretmen_id')),
                ogrenci_id=_int_or_none(request.GET.get('ogrenci_id')),
                program_id=_int_or_none(request.GET.get('program_id')),
                egitim_yili_id=_int_or_none(request.GET.get('egitim_yili_id')),
            )
            return JsonResponse({'success': True, 'data': data})

        body = json_body(request)
        if not body.get('egitim_yili_id'):
            body['egitim_yili_id'] = ctx.get('egitim_yili_id')
        o, warnings = oturum_service.create_oturum(
            body, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], user=request.user,
        )
        return JsonResponse({
            'success': True,
            'data': oturum_service.serialize_oturum(o),
            'warnings': warnings,
        }, status=201)
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET', 'PATCH'])
def oturum_detail(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        if request.method == 'PATCH':
            body = json_body(request)
            o, warnings = oturum_service.update_oturum(
                oturum_id,
                body,
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
            )
            return JsonResponse({
                'success': True,
                'data': oturum_service.serialize_oturum(o),
                'warnings': warnings,
            })
        o = oturum_service.get_oturum(
            oturum_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        return JsonResponse({'success': True, 'data': oturum_service.serialize_oturum(o)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def oturum_ozet_sayac(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        data = oturum_service.summary_counts(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=_int_or_none(request.GET.get('egitim_yili_id')),
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def oturum_telafi_onerileri(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        limit = _int_or_none(request.GET.get('limit')) or 5
        limit = max(1, min(limit, 10))
        ogretmen_id = _int_or_none(request.GET.get('ogretmen_id'))
        data = oturum_service.suggest_telafi_slots(
            oturum_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            ogretmen_id=ogretmen_id,
            limit=limit,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_toplu_ogretmen(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        ogretmen_id = _int_or_none(body.get('ogretmen_id'))
        rows, warnings = oturum_service.toplu_change_teacher(
            body.get('ids') or [],
            ogretmen_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        )
        return JsonResponse({
            'success': True,
            'data': {
                'updated_count': len(rows),
                'sessions': [oturum_service.serialize_oturum(o, include_bildirimler=False) for o in rows],
            },
            'warnings': warnings,
        })
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_set_durum(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        send_wa = body.get('send_whatsapp')
        if send_wa is not None and not isinstance(send_wa, bool):
            send_wa = str(send_wa).lower() in ('1', 'true', 'yes', 'on')
        o = oturum_service.set_durum(
            oturum_id,
            body.get('durum'),
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            notes=body.get('notes'),
            sebep_kodu=body.get('sebep_kodu'),
            sebep_aciklama=body.get('sebep_aciklama'),
            telafi_durumu=body.get('telafi_durumu'),
            send_whatsapp=send_wa,
            veli_notu=body.get('veli_notu'),
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': oturum_service.serialize_oturum(o)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_eski_kapat(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        before_date = body.get('before_date')
        if not before_date:
            return JsonResponse({'success': False, 'error': 'before_date zorunludur.'}, status=400)
        dry_run = body.get('dry_run', False)
        if not isinstance(dry_run, bool):
            dry_run = str(dry_run).lower() in ('1', 'true', 'yes', 'on')
        data = oturum_service.toplu_eski_kapat(
            before_date=before_date,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=_int_or_none(body.get('egitim_yili_id')),
            reason_note=str(body.get('reason_note') or ''),
            dry_run=dry_run,
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_toplu_durum(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        send_wa = body.get('send_whatsapp', False)
        if not isinstance(send_wa, bool):
            send_wa = str(send_wa).lower() in ('1', 'true', 'yes', 'on')
        rows = oturum_service.toplu_set_durum(
            body.get('ids') or [],
            body.get('durum') or 'ISLENDI',
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            notes=body.get('notes'),
            send_whatsapp=send_wa,
            user=request.user,
        )
        return JsonResponse({
            'success': True,
            'data': {
                'updated_count': len(rows),
                'sessions': [oturum_service.serialize_oturum(o, include_bildirimler=False) for o in rows],
            },
        })
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def ogretmen_gunluk_doluluk(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    ogretmen_id = _int_or_none(request.GET.get('ogretmen_id'))
    if not ogretmen_id or ogretmen_id <= 0:
        return JsonResponse({'success': False, 'error': 'Geçerli ogretmen_id zorunludur.'}, status=400)
    raw_gun = request.GET.get('gun')
    gun = _int_or_none(raw_gun)
    if raw_gun not in (None, '') and (gun is None or not 1 <= gun <= 7):
        return JsonResponse({'success': False, 'error': 'gun 1–7 arasında olmalıdır.'}, status=400)
    raw_date = request.GET.get('date') or None
    if raw_date is not None:
        parse_date_field(raw_date)
    try:
        scope_guard.ensure_ogretmen(ogretmen_id, kurum_id=ctx['kurum_id'])
        blocks = oturum_service.teacher_day_schedule(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            ogretmen_id=ogretmen_id,
            gun=gun,
            session_date=raw_date,
        )
        return JsonResponse({'success': True, 'data': blocks})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_telafi_vazgec(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        o = oturum_service.vazgec_telafi(
            oturum_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            gerekce=str(body.get('gerekce') or ''),
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': oturum_service.serialize_oturum(o)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_telafi_geri_al(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        o = oturum_service.geri_al_telafi_vazgec(
            oturum_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            user=request.user,
        )
        return JsonResponse({'success': True, 'data': oturum_service.serialize_oturum(o)})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_telafi_vazgec_toplu(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        rows = oturum_service.vazgec_telafi_toplu(
            body.get('ids') or [],
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            gerekce=str(body.get('gerekce') or ''),
            user=request.user,
        )
        return JsonResponse({
            'success': True,
            'data': {'count': len(rows), 'ids': [o.id for o in rows]},
        })
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_telafi(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        o, warnings = oturum_service.create_telafi(
            oturum_id, body,
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], user=request.user,
        )
        return JsonResponse({
            'success': True,
            'data': oturum_service.serialize_oturum(o),
            'warnings': warnings,
        }, status=201)
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['POST'])
def oturum_change_teacher(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        o, warnings = oturum_service.change_teacher(
            oturum_id,
            body.get('ogretmen_id'),
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        )
        return JsonResponse({
            'success': True,
            'data': oturum_service.serialize_oturum(o),
            'warnings': warnings,
        })
    except OzelDersError as exc:
        return error_response(exc)


# ─── Hakediş ────────────────────────────────────────────────

def _hakedis_access(user):
    return {
        'can_manage': user_has_permission(user, 'ozel_ders.manage'),
        'can_approve': user_has_permission(user, 'ozel_ders.hakedis_approve'),
    }


def _can_view_hakedis(user, access=None):
    if getattr(user, 'is_superuser', False) or getattr(user, 'is_staff', False):
        return True
    access = access if access is not None else _hakedis_access(user)
    return bool(
        access['can_approve']
        or access['can_manage']
        or user_has_permission(user, 'personel.manage')
    )


def _hakedis_json_row(row: dict) -> dict:
    return {
        **row,
        'birim_ucret': float(Decimal(str(row['birim_ucret'])).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)),
        'tutar': float(Decimal(str(row['tutar'])).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)),
    }


@require_api_login
@require_http_methods(['GET'])
@guard_bad_input
def hakedis_list(request):
    access = _hakedis_access(request.user)
    if not _can_view_hakedis(request.user, access):
        return JsonResponse({'success': False, 'error': 'Hakediş görüntüleme yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    from apps.ozel_ders.domain.models import HakedisDurumu
    yil = _int_or_none(request.GET.get('yil'))
    ay = _int_or_none(request.GET.get('ay'))
    durum = request.GET.get('durum')
    teacher = _int_or_none(request.GET.get('ogretmen_id'))
    if (
        (yil is not None and not 2000 <= yil <= 2100)
        or (ay is not None and not 1 <= ay <= 12)
        or (durum and durum not in HakedisDurumu.values)
        or (teacher is not None and teacher <= 0)
        or any(request.GET.get(key) and value is None for key, value in (
            ('yil', yil), ('ay', ay), ('ogretmen_id', teacher),
        ))
    ):
        return JsonResponse({'success': False, 'error': 'Dönem veya filtre geçersiz.'}, status=400)
    kind = request.GET.get('format')
    page_number = _int_or_none(request.GET.get('page'))
    student = _int_or_none(request.GET.get('ogrenci_id'))
    lesson = _int_or_none(request.GET.get('ders_id'))
    if (
        (kind and kind not in ('pdf', 'xlsx'))
        or (page_number is not None and page_number < 1)
        or ((kind or page_number is not None) and not (yil and ay))
        or any(request.GET.get(key) and (value is None or value <= 0) for key, value in (
            ('ogrenci_id', student), ('ders_id', lesson), ('page', page_number),
        ))
    ):
        return JsonResponse({'success': False, 'error': 'Rapor biçimi, dönemi veya sayfası geçersiz.'}, status=400)
    cutoff = hakedis_service.get_hakedis_cutoff_date(ctx['kurum_id'], ctx['sube_id'])
    cutoff_iso = cutoff.isoformat() if cutoff else None
    data = hakedis_service.list_hakedis(
        **ctx, durum=durum if page_number is None else None,
        ogretmen_id=teacher if page_number is None else None, yil=yil, ay=ay, include_missing=True,
        include_history=page_number is None and not kind,
    )
    if kind or page_number is not None:
        def tr_lower(value):
            return value.replace('I', 'ı').replace('İ', 'i').lower()

        query = tr_lower(request.GET.get('q', '').strip())
        filtered = [
            row for row in data
            if (not durum or row['durum'] == durum)
            and (not teacher or row['ogretmen'] == teacher)
            and (not student or row['ogrenci'] == student)
            and (not lesson or row['ders'] == lesson)
            and (not query or query in tr_lower(' '.join(str(row[key] or '') for key in (
                'ogretmen_ad', 'ogrenci_ad', 'ders_ad', 'ders_kisa_ad', 'aciklama', 'durum_display',
            ))))
        ]
        if kind:
            from apps.ozel_ders.services.hakedis_report import build_report
            from apps.kurum.domain.models import Kurum
            from apps.sube.domain.models import Sube
            kurum_ad = Kurum.objects.filter(pk=ctx['kurum_id']).values_list('ad', flat=True).first() or '3K Kampüs'
            sube_ad = Sube.objects.filter(pk=ctx['sube_id']).values_list('ad', flat=True).first() or ''
            return build_report(filtered, yil, ay, kind, kurum_ad=kurum_ad, sube_ad=sube_ad)
        start = (page_number - 1) * 25
        page_rows = filtered[start:start + 25]
        from apps.ozel_ders.domain.models import BirebirHakedis
        histories = dict(BirebirHakedis.objects.filter(
            pk__in=[row['id'] for row in page_rows if row['id'] > 0],
        ).values_list('pk', 'islem_gecmisi'))
        for row in page_rows:
            row['islem_gecmisi'] = histories.get(row['id'], [])
        hakedis_service.resolve_history_actors(page_rows)
        counts = {key: 0 for key in HakedisDurumu.values}
        teachers, students, lessons = {}, {}, {}
        approved_for_transfer = 0
        for row in data:
            counts[row['durum']] = counts.get(row['durum'], 0) + 1
            teachers[row['ogretmen']] = row['ogretmen_ad']
            if row['ogrenci']:
                students[row['ogrenci']] = row['ogrenci_ad']
            lessons[row['ders']] = {'ad': row['ders_ad'], 'kisa_ad': row['ders_kisa_ad']}
            if row['durum'] == 'ONAYLANDI' and (not teacher or row['ogretmen'] == teacher):
                approved_for_transfer += 1
        filtered_total = sum(
            (Decimal(str(row['tutar'])) for row in filtered if row['durum'] != 'IPTAL'),
            Decimal('0.00'),
        ).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        period_total = sum(
            (Decimal(str(row['tutar'])) for row in data if row['durum'] != 'IPTAL'),
            Decimal('0.00'),
        ).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        summary_map: dict[int, dict] = {}
        for row in filtered:
            ogretmen_id = row['ogretmen']
            entry = summary_map.get(ogretmen_id)
            if entry is None:
                entry = {
                    'ogretmen': ogretmen_id,
                    'ogretmen_ad': row['ogretmen_ad'],
                    'dersler': [],
                    '_ders_seen': set(),
                    'count': 0,
                    'sure_dk': 0,
                    'taslak': 0,
                    'inceleme': 0,
                    'onayli': 0,
                    'bordro': 0,
                    'tutar_decimal': Decimal('0.00'),
                }
                summary_map[ogretmen_id] = entry
            ders_key = (row.get('ders_ad') or '', row.get('ders_kisa_ad') or '')
            if (ders_key[0] or ders_key[1]) and ders_key not in entry['_ders_seen']:
                entry['_ders_seen'].add(ders_key)
                entry['dersler'].append({
                    'ad': ders_key[0] or ders_key[1],
                    'kisa_ad': ders_key[1] or ders_key[0],
                })
            entry['count'] += 1
            entry['sure_dk'] += int(row.get('sure_dk') or 0)
            durum_code = row['durum']
            if durum_code == 'TASLAK':
                entry['taslak'] += 1
            elif durum_code == 'INCELEME':
                entry['inceleme'] += 1
            elif durum_code == 'ONAYLANDI':
                entry['onayli'] += 1
            elif durum_code == 'BORDOYA_ISLENDI':
                entry['bordro'] += 1
            if durum_code != 'IPTAL':
                entry['tutar_decimal'] += Decimal(str(row['tutar']))
        teacher_summary = [
            {
                'ogretmen': e['ogretmen'],
                'ogretmen_ad': e['ogretmen_ad'],
                'dersler': e['dersler'],
                'count': e['count'],
                'sure_dk': e['sure_dk'],
                'taslak': e['taslak'],
                'inceleme': e['inceleme'],
                'onayli': e['onayli'],
                'bordro': e['bordro'],
                'tutar': float(e['tutar_decimal'].quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)),
            }
            for e in sorted(
                summary_map.values(),
                key=lambda item: (-item['tutar_decimal'], tr_lower(item['ogretmen_ad'] or '')),
            )
        ]
        metadata = {
            'page': page_number, 'filtered_count': len(filtered), 'period_count': len(data),
            'filtered_total': float(filtered_total),
            'period_total': float(period_total),
            'counts': counts, 'approved_for_transfer': approved_for_transfer,
            'teachers': list(teachers.items()), 'students': list(students.items()),
            'lessons': list(lessons.items()),
            'teacher_summary': teacher_summary,
            'cutoff_date': cutoff_iso,
        }
        response = JsonResponse({
            'success': True,
            'data': [_hakedis_json_row(row) for row in page_rows],
            'capabilities': access,
            'pagination': metadata,
            'cutoff_date': cutoff_iso,
        })
    else:
        response = JsonResponse({
            'success': True,
            'data': [_hakedis_json_row(row) for row in data],
            'capabilities': access,
            'cutoff_date': cutoff_iso,
        })
    response['Cache-Control'] = 'private, no-store'
    return response


@require_api_login
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_approve(request, hakedis_id):
    if not _hakedis_access(request.user)['can_approve']:
        return JsonResponse({'success': False, 'error': 'Hakediş onay yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        row = hakedis_service.approve_hakedis(hakedis_id, **ctx, user_id=request.user.pk)
        serialized = hakedis_service.serialize_hakedis(row)
        hakedis_service.resolve_history_actors([serialized])
        return JsonResponse({'success': True, 'data': _hakedis_json_row(serialized)})
    except OzelDersError as exc:
        return error_response(exc)


@require_api_login
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_bulk_approve(request):
    if not _hakedis_access(request.user)['can_approve']:
        return JsonResponse({'success': False, 'error': 'Hakediş onay yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    ids = json_body(request).get('ids')
    if not isinstance(ids, list) or not 1 <= len(ids) <= 100 or any(type(pk) is not int or pk <= 0 for pk in ids):
        return JsonResponse({'success': False, 'error': '1–100 geçerli hakediş seçin.'}, status=400)
    results = []
    for pk in dict.fromkeys(ids):
        try:
            hakedis_service.approve_hakedis(pk, **ctx, user_id=request.user.pk)
            results.append({'id': pk, 'ok': True})
        except OzelDersError as exc:
            results.append({'id': pk, 'ok': False, 'error': exc.message})
    return JsonResponse({'success': True, 'data': results})


@require_api_login
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_cancel(request, hakedis_id, undo=False, restore=False):
    if not _hakedis_access(request.user)['can_approve']:
        return JsonResponse({'success': False, 'error': 'Hakediş işlem yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        row = hakedis_service.cancel_hakedis(
            hakedis_id, **ctx, user_id=request.user.pk, reason=json_body(request).get('gerekce', ''),
            undo=undo, restore=restore,
        )
        serialized = hakedis_service.serialize_hakedis(row)
        hakedis_service.resolve_history_actors([serialized])
        return JsonResponse({'success': True, 'data': _hakedis_json_row(serialized)})
    except OzelDersError as exc:
        return error_response(exc)


@require_module_permission('ozel_ders', manage_only=True)
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_recalculate(request, oturum_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        row = hakedis_service.recalculate_for_session(oturum_id, **ctx, user_id=request.user.pk)
        serialized = hakedis_service.serialize_hakedis(row)
        hakedis_service.resolve_history_actors([serialized])
        return JsonResponse({'success': True, 'data': _hakedis_json_row(serialized)})
    except OzelDersError as exc:
        return error_response(exc)


@require_module_permission('ozel_ders', manage_only=True)
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_bulk_recalculate(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    yil = _int_or_none(body.get('yil'))
    ay = _int_or_none(body.get('ay'))
    raw_teacher = body.get('ogretmen_id')
    teacher = None
    if raw_teacher not in (None, ''):
        teacher = _int_or_none(raw_teacher)
        if teacher is None or teacher <= 0:
            return JsonResponse({'success': False, 'error': 'Geçersiz ogretmen_id.'}, status=400)
    if not yil or not ay or not 2000 <= yil <= 2100 or not 1 <= ay <= 12:
        return JsonResponse({'success': False, 'error': 'Geçerli yıl ve ay girin.'}, status=400)
    try:
        if teacher:
            scope_guard.ensure_ogretmen(teacher, kurum_id=ctx['kurum_id'])
        result = hakedis_service.bulk_recalculate_month(
            **ctx,
            yil=yil,
            ay=ay,
            ogretmen_id=teacher,
            user_id=request.user.pk,
            include_all_open=bool(body.get('include_all_open')),
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


@require_module_permission('ozel_ders', manage_only=True)
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_bordro_aktar(request, preview=False):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        body = json_body(request)
        yil, ay = body.get('yil'), body.get('ay')
        teacher = body.get('ogretmen_id')
        if type(yil) is not int or type(ay) is not int or (
            teacher is not None and (type(teacher) is not int or teacher <= 0)
        ):
            raise OzelDersError('Geçerli yıl, ay ve öğretmen bilgisi girin.', 'period')
        result = bordro_bridge.apply_approved_to_bordro(
            **ctx, yil=yil, ay=ay, ogretmen_id=teacher, preview=preview, user_id=request.user.pk,
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


@require_api_login
@require_http_methods(['GET'])
@guard_bad_input
def hakedis_for_bordro(request, aylik_hakedis_id):
    from apps.personel.domain.sozlesme_models import AylikHakedis

    if not _can_view_hakedis(request.user):
        return JsonResponse({'success': False, 'error': 'Bordro ayrıntısı yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    qs = AylikHakedis.objects.filter(
        pk=aylik_hakedis_id, sozlesme__kurum_id=ctx['kurum_id'], sozlesme__sube_id=ctx['sube_id'],
    )
    if ctx['egitim_yili_id']:
        qs = qs.filter(sozlesme__egitim_yili_id=ctx['egitim_yili_id'])
    if not qs.exists():
        return JsonResponse({'success': False, 'error': 'Aylık hakediş bulunamadı.'}, status=404)
    return JsonResponse({
        'success': True,
        'data': [_hakedis_json_row(row) for row in hakedis_service.resolve_history_actors(bordro_bridge.list_for_bordro(aylik_hakedis_id))],
    })


@require_api_login
@require_http_methods(['GET', 'PUT'])
@guard_bad_input
def hakedis_ayar(request):
    access = _hakedis_access(request.user)
    if not _can_view_hakedis(request.user, access):
        return JsonResponse({'success': False, 'error': 'Hakediş görüntüleme yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    if request.method == 'GET':
        data = hakedis_service.get_hakedis_ayar(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
        response = JsonResponse({'success': True, 'data': {**data, 'can_manage': access['can_manage']}})
        response['Cache-Control'] = 'private, no-store'
        return response
    if not access['can_manage']:
        return JsonResponse({'success': False, 'error': 'Hakediş ayarlarını değiştirme yetkisi yok.'}, status=403)
    body = json_body(request)
    raw_date = body.get('baslangic_tarihi')
    parsed_date = None
    if raw_date not in (None, ''):
        from datetime import date
        if not isinstance(raw_date, str):
            return JsonResponse({'success': False, 'error': 'Geçerli bir başlangıç tarihi girin.'}, status=400)
        try:
            parsed_date = date.fromisoformat(raw_date.strip())
        except ValueError:
            return JsonResponse({'success': False, 'error': 'Başlangıç tarihi YYYY-AA-GG formatında olmalıdır.'}, status=400)
    scope = body.get('scope') or 'sube'
    try:
        data = hakedis_service.save_hakedis_ayar(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            baslangic_tarihi=parsed_date,
            scope=scope,
        )
        return JsonResponse({'success': True, 'data': {**data, 'can_manage': access['can_manage']}})
    except OzelDersError as exc:
        return error_response(exc)


@require_api_login
@require_http_methods(['GET'])
@guard_bad_input
def hakedis_open_periods(request):
    access = _hakedis_access(request.user)
    if not _can_view_hakedis(request.user, access):
        return JsonResponse({'success': False, 'error': 'Hakediş görüntüleme yetkisi yok.'}, status=403)
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    exclude_yil = _int_or_none(request.GET.get('exclude_yil'))
    exclude_ay = _int_or_none(request.GET.get('exclude_ay'))
    data = hakedis_service.open_periods_summary(
        **ctx, exclude_yil=exclude_yil, exclude_ay=exclude_ay,
    )
    response = JsonResponse({'success': True, 'data': data})
    response['Cache-Control'] = 'private, no-store'
    return response


@require_module_permission('ozel_ders', manage_only=True)
@require_http_methods(['POST'])
@guard_bad_input
def hakedis_bordro_geri_al(request, aylik_hakedis_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    try:
        result = bordro_bridge.unapply_from_open_bordro(
            aylik_hakedis_id=aylik_hakedis_id, **ctx, user_id=request.user.pk,
        )
        return JsonResponse({'success': True, 'data': result})
    except OzelDersError as exc:
        return error_response(exc)


# ─── Premium kota ───────────────────────────────────────────

def _gate_premium_paket(ctx, premium_paket_id):
    """Premium paketin aktif kurum/şube bağlamına ait olduğunu doğrular."""
    from apps.egitim_paketleri.models import PremiumPaket

    try:
        paket = PremiumPaket.objects.get(pk=premium_paket_id)
    except PremiumPaket.DoesNotExist:
        return JsonResponse({'success': False, 'error': 'Premium paket bulunamadı.'}, status=404)
    if paket.kurum_id and paket.kurum_id != ctx['kurum_id']:
        return JsonResponse({'success': False, 'error': 'Bu pakete erişim yetkiniz yok.'}, status=403)
    if paket.sube_id and paket.sube_id != ctx['sube_id']:
        return JsonResponse({'success': False, 'error': 'Bu pakete erişim yetkiniz yok.'}, status=403)
    return None


@ozel_ders_api(methods=['GET', 'PUT'])
def premium_kota(request, premium_paket_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    gate_err = _gate_premium_paket(ctx, premium_paket_id)
    if gate_err:
        return gate_err
    try:
        if request.method == 'GET':
            return JsonResponse({
                'success': True,
                'data': premium_kota_service.list_kota(premium_paket_id),
            })
        from apps.egitim_paketleri.models import PremiumPaket

        paket = PremiumPaket.objects.only('kurum_id').get(pk=premium_paket_id)
        if paket.kurum_id is None and not getattr(request.user, 'is_superuser', False):
            return JsonResponse(
                {
                    'success': False,
                    'error': 'Bu paket tüm kurumlarla paylaşılan genel bir paket; kotasını yalnızca sistem yöneticisi değiştirebilir.',
                    'code': 'global_paket',
                },
                status=403,
            )
        body = json_body(request)
        rows = body.get('kotalar') or body.get('rows') or []
        data = premium_kota_service.set_kota(premium_paket_id, rows, kurum_id=ctx['kurum_id'])
        return JsonResponse({'success': True, 'data': data})
    except OzelDersError as exc:
        return error_response(exc)


@ozel_ders_api(methods=['GET'])
def premium_kota_suggest(request, premium_paket_id):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    gate_err = _gate_premium_paket(ctx, premium_paket_id)
    if gate_err:
        return gate_err
    return JsonResponse({
        'success': True,
        'data': premium_kota_service.suggest_slots_from_kota(premium_paket_id),
    })


# ─── Ücret kuralları seed ───────────────────────────────────

@ozel_ders_api(methods=['GET'])
def effective_ucret_rules(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    return JsonResponse({
        'success': True, 'data': ucret_engine.effective_rules(ctx['kurum_id'], ctx['sube_id']),
    })


@require_module_permission('ozel_ders', manage_only=True)
@require_http_methods(['POST'])
@guard_bad_input
def seed_ucret_kurallari(request):
    ctx, err = mandatory_ozel_ders_context(request)
    if err:
        return err
    body = json_body(request)
    scope = body.get('scope') or 'kurum'
    if scope not in ('global', 'kurum', 'sube'):
        return JsonResponse({'success': False, 'error': 'Ücret kuralı kapsamı geçersiz.'}, status=400)
    if scope == 'sube':
        created = ucret_engine.seed_default_rules(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
    elif scope == 'global':
        if not getattr(request.user, 'is_superuser', False):
            return JsonResponse(
                {'success': False, 'error': 'Genel (tüm kurumlar) kurallar yalnızca sistem yöneticisi tarafından oluşturulabilir.'},
                status=403,
            )
        created = ucret_engine.seed_default_rules()
    else:
        created = ucret_engine.seed_default_rules(kurum_id=ctx['kurum_id'], sube_id=None)
    return JsonResponse({'success': True, 'data': {'created': created}})

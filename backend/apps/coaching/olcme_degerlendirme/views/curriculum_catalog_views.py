"""Müfredat katalog ve Excel dışa/içe aktarma view'ları."""
import json
import logging
import re

from django.http import HttpResponse
from rest_framework import status
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeManagePermission

from ..models.curriculum import Topic

OlcmeGlobalCurriculumPermission = OlcmeManagePermission
logger = logging.getLogger(__name__)


def _curriculum_program(value: str | None) -> str:
    value = (value or '').strip()
    if value in (Topic.Program.PROGRAM_2018, Topic.Program.MAARIF):
        return value
    return ''


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def catalog_export(request):
    """Tüm (veya seçili) kazanım kataloğunu ID'siz JSON olarak indirir."""
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import (
        catalog_filename,
        export_catalog,
    )

    raw = request.query_params.get('codes') or request.query_params.get('subject_codes') or ''
    codes = [c.strip() for c in raw.split(',') if c.strip()] or None
    payload = export_catalog(subject_codes=codes)
    data = json.dumps(payload, ensure_ascii=False, indent=2)
    response = HttpResponse(data, content_type='application/json; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="{catalog_filename()}"'
    return response


_EXCEL_ILLEGAL = re.compile(r'[\000-\010]|[\013-\014]|[\016-\037]')


_EXCEL_FORMULA_PREFIXES = ('=', '+', '-', '@', '\t', '\r')


def _excel_text(value) -> str:
    """Excel kontrol karakterlerini ayıklar ve formül enjeksiyonunu önler."""
    cleaned = _EXCEL_ILLEGAL.sub('', '' if value is None else str(value))
    if cleaned and cleaned[0] in _EXCEL_FORMULA_PREFIXES:
        return "'" + cleaned
    return cleaned


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def curriculum_excel(request):
    """Seçilen programın kazanım ağacını Excel olarak indirir."""
    from io import BytesIO
    from openpyxl import Workbook

    program = _curriculum_program(request.query_params.get('program')) or Topic.Program.PROGRAM_2018
    label = Topic.Program(program).label
    subject_codes = [
        code.strip()
        for code in (request.query_params.get('subjects') or '').split(',')
        if code.strip()
    ]
    wb = Workbook()
    ws = wb.active
    ws.title = label[:31]
    ws.append([
        'Ders kodu', 'Ders', 'Program', 'Konu kodu', 'Konu',
        'Kazanım kodu', 'Kazanım', 'Alt kod', 'Alt metin',
    ])
    from ..services.curriculum_band import topic_program_q
    topics = (
        Topic.objects
        .filter(topic_program_q(program))
        .select_related('subject')
        .prefetch_related('outcomes__sub_outcomes')
        .order_by('subject__order', 'subject__name', 'order', 'id')
    )
    if subject_codes:
        topics = topics.filter(subject__code__in=subject_codes)
    for topic in topics:
        ders_kodu = _excel_text(topic.subject.code)
        ders = _excel_text(topic.subject.display_name or topic.subject.name)
        konu = _excel_text(topic.name)
        konu_kodu = _excel_text(topic.code)
        outcomes = [o for o in topic.outcomes.all() if o.is_active]
        if not outcomes:
            ws.append([ders_kodu, ders, label, konu_kodu, konu, '', '', '', ''])
            continue
        for outcome in outcomes:
            kazanım = _excel_text(outcome.text)
            kazanim_kodu = _excel_text(outcome.code)
            subs = [s for s in outcome.sub_outcomes.all() if s.is_active]
            if not subs:
                ws.append([ders_kodu, ders, label, konu_kodu, konu, kazanim_kodu, kazanım, '', ''])
                continue
            for sub in subs:
                ws.append([
                    ders_kodu, ders, label, konu_kodu, konu,
                    kazanim_kodu, kazanım, _excel_text(sub.code), _excel_text(sub.text),
                ])
    buf = BytesIO()
    wb.save(buf)
    filename = 'kazanimlar-maarif-modeli.xlsx' if program == Topic.Program.MAARIF else 'kazanimlar-2018-programi.xlsx'
    response = HttpResponse(
        buf.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def catalog_import(request):
    """Kazanım kataloğu JSON (veya Okulizyon Excel) yükler."""
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import (
        MODE_REPLACE,
        import_catalog,
    )

    mode = (request.data.get('mode') or MODE_REPLACE).strip()
    dry_run = str(request.data.get('dry_run') or request.query_params.get('dry_run') or '') in (
        '1', 'true', 'True',
    )
    upload = request.FILES.get('file') or request.FILES.get('catalog')
    try:
        if upload and _is_xlsx_name(upload.name):
            from ..services.curriculum_excel_import import (
                import_outcomes_workbook,
                outcomes_header_map,
            )
            path = _xlsx_as_temp(upload)
            try:
                from openpyxl import load_workbook
                wb = load_workbook(path, read_only=True, data_only=True)
                try:
                    header = next(wb[wb.sheetnames[0]].iter_rows(values_only=True), None)
                finally:
                    wb.close()
                if outcomes_header_map(header):
                    if dry_run:
                        raise ValueError('Kazanım tablosu önizlemesi yok. Yükleme dosyayı doğrudan yazar.')
                    program = _curriculum_program(
                        request.data.get('program') if hasattr(request.data, 'get') else None
                    ) or _curriculum_program(request.query_params.get('program'))
                    raw_subjects = ''
                    if hasattr(request.data, 'get'):
                        raw_subjects = request.data.get('subjects') or ''
                    raw_subjects = raw_subjects or request.query_params.get('subjects') or ''
                    subject_codes = [code.strip() for code in str(raw_subjects).split(',') if code.strip()]
                    stats = import_outcomes_workbook(
                        path, program=program, subject_codes=subject_codes,
                    )
                    result = {
                        'dry_run': False,
                        'mode': mode,
                        'source': 'outcomes-xlsx',
                        'counts': stats,
                        'imported': stats,
                    }
                else:
                    upload.seek(0)
                    result = _import_okulizyon_upload(upload, mode=mode, dry_run=dry_run)
            finally:
                path.unlink(missing_ok=True)
        else:
            payload = _read_catalog_payload(request, upload)
            result = import_catalog(payload, mode=mode, dry_run=dry_run)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception:
        logger.exception('Curriculum catalog import error')
        return Response({'error': 'Dosya işlenemedi. Lütfen şablonu kontrol edip tekrar deneyin.'}, status=status.HTTP_400_BAD_REQUEST)

    imported = result.get('imported') or {}
    counts = result.get('counts') or {}
    if result.get('dry_run'):
        message = (
            f"Önizleme: {counts.get('subjects', 0)} ders, "
            f"{counts.get('topics', 0)} konu, {counts.get('outcomes', 0)} kazanım, "
            f"{counts.get('sub_outcomes', 0)} alt kazanım"
        )
    else:
        message = (
            f"Yüklendi: {imported.get('subjects', counts.get('subjects', 0))} ders, "
            f"{imported.get('topics', 0)} konu, {imported.get('outcomes', 0)} kazanım, "
            f"{imported.get('sub_outcomes', 0)} alt kazanım"
        )
        kept = imported.get('kept_topics') or 0
        if kept:
            message += f' {kept} konu ders kaydına bağlı olduğu için durdu.'
    return Response({**result, 'ok': True, 'message': message})


_MAX_CATALOG_UPLOAD_BYTES = 25 * 1024 * 1024
_MAX_XLSX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024


def _is_xlsx_name(name: str) -> bool:
    return (name or '').lower().endswith('.xlsx')


def _read_catalog_payload(request, upload) -> dict:
    if upload:
        if upload.size and upload.size > _MAX_CATALOG_UPLOAD_BYTES:
            raise ValueError('Dosya boyutu 25 MB sınırını aşıyor.')
        if _is_xlsx_name(upload.name):
            return {}
        raw = upload.read(_MAX_CATALOG_UPLOAD_BYTES + 1)
        if len(raw) > _MAX_CATALOG_UPLOAD_BYTES:
            raise ValueError('Dosya boyutu 25 MB sınırını aşıyor.')
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError as exc:
            raise ValueError('JSON dosyası UTF-8 olmalı.') from exc
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError('JSON okunamadı.') from exc
        if not isinstance(payload, dict):
            raise ValueError('Katalog bir JSON nesnesi olmalı.')
        return payload
    if isinstance(request.data, dict) and request.data.get('format'):
        return request.data
    raw = request.data.get('catalog') or request.data.get('payload')
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            return json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError('JSON okunamadı.') from exc
    raise ValueError('Katalog dosyası seçin.')


def _import_okulizyon_upload(upload, *, mode: str, dry_run: bool) -> dict:
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import MODE_REPLACE
    from apps.coaching.olcme_degerlendirme.services.okulizyon_import import (
        parse_excel_rows,
        persist_catalog,
    )

    path = getattr(upload, 'temporary_file_path', None)
    if callable(path):
        import zipfile
        try:
            with zipfile.ZipFile(path(), 'r') as zf:
                uncompressed = sum(info.file_size for info in zf.infolist())
                if uncompressed > _MAX_XLSX_UNCOMPRESSED_BYTES:
                    raise ValueError('Excel içeriği güvenlik sınırını (100 MB) aşıyor.')
            rows = parse_excel_rows(path())
        except ValueError:
            raise
        except Exception:
            tmp_path = _xlsx_as_temp(upload)
            try:
                rows = parse_excel_rows(tmp_path)
            finally:
                tmp_path.unlink(missing_ok=True)
    else:
        tmp_path = _xlsx_as_temp(upload)
        try:
            rows = parse_excel_rows(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)
    counts = {
        'subjects': len({r.get('ders') for r in rows}),
        'topics': 0,
        'outcomes': 0,
        'sub_outcomes': 0,
        'rows': len(rows),
    }
    if dry_run:
        return {
            'dry_run': True,
            'mode': mode,
            'source': 'xlsx',
            'counts': counts,
        }
    stats = persist_catalog(rows, replace=(mode == MODE_REPLACE))
    return {
        'dry_run': False,
        'mode': mode,
        'source': 'xlsx',
        'counts': {
            'subjects': stats['subjects'],
            'topics': stats['topics'],
            'outcomes': stats['outcomes'],
            'sub_outcomes': stats['sub_outcomes'],
        },
        'imported': {
            'subjects': stats['subjects'],
            'topics': stats['topics'],
            'outcomes': stats['outcomes'],
            'sub_outcomes': stats['sub_outcomes'],
            'replaced_subjects': stats['subjects'] if mode == MODE_REPLACE else 0,
            'merged_topics': 0,
        },
    }


def _xlsx_as_temp(upload):
    import tempfile
    import zipfile
    from pathlib import Path

    tmp = tempfile.NamedTemporaryFile(suffix='.xlsx', delete=False)
    total = 0
    try:
        upload.seek(0)
        for chunk in upload.chunks():
            total += len(chunk)
            if total > _MAX_CATALOG_UPLOAD_BYTES:
                raise ValueError('Excel dosyası 25 MB sınırını aşıyor.')
            tmp.write(chunk)
        tmp.close()
        with zipfile.ZipFile(tmp.name, 'r') as zf:
            uncompressed = sum(info.file_size for info in zf.infolist())
            if uncompressed > _MAX_XLSX_UNCOMPRESSED_BYTES:
                raise ValueError('Excel içeriği güvenlik sınırını (100 MB) aşıyor.')
    except Exception:
        tmp.close()
        Path(tmp.name).unlink(missing_ok=True)
        raise
    return Path(tmp.name)

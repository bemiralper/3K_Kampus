"""Optik Okuma sayfası.

Mevcut optik form editörüne ve kayıtlı daire koordinatlarına yazmaz.
Tarama burada okunur, daireye tıklanarak düzeltilir, bilinen baskıyla doğrulanır.
Sonuç sınava bu ekrandan yazılmaz.
"""
from __future__ import annotations

import os
import tempfile

from django.core.files import File
from django.core.files.base import ContentFile
from django.http import HttpResponse
from rest_framework.decorators import api_view, authentication_classes, parser_classes, permission_classes
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeModulePermission

from ..interfaces.sube_context import mandatory_olcme_context
from ..models import OptikDaireSablon, OptikOkumaKaynak, OptikOkumaOturumu, OptikOkumaSayfa
from ..services.daire_dizisi_raster import pdf_sayfa_mm_path, raster_gorsel, raster_kaynak, raster_pdf
from ..services.optik_okuma import dogrula, etkin_alanlar, sayfa_oku
from rest_framework.authentication import SessionAuthentication

MAX_FILE_BYTES = 250 * 1024 * 1024
MAX_PAGES = 40


def _sablon(request, sablon_id):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return None, err
    sablon = OptikDaireSablon.objects.filter(pk=sablon_id, kurum_id=ctx['kurum_id'], aktif=True).first()
    if sablon is None:
        return None, Response({'error': 'Daire şablonu bulunamadı.'}, status=404)
    return sablon, None


def _oturum(request, oturum_id):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return None, err
    oturum = (
        OptikOkumaOturumu.objects
        .select_related('sablon')
        .filter(pk=oturum_id, sablon__kurum_id=ctx['kurum_id'])
        .first()
    )
    if oturum is None:
        return None, Response({'error': 'Okuma oturumu bulunamadı.'}, status=404)
    return oturum, None


def _sayfa_dict(page: OptikOkumaSayfa, detail=False) -> dict:
    secimler = (page.review or {}).get('secimler') or {}
    data = {
        'id': page.id,
        'sequence': page.sequence,
        'status': page.status,
        'confidence': page.confidence,
        'warnings': page.warnings,
        'critical_warnings': page.critical_warnings,
        'error_message': page.error_message,
        'registration': {
            key: page.registration.get(key)
            for key in ('method', 'confidence', 'a', 'b', 'dx', 'satir_kaydirma', 'skor', 'ikinci_skor', 'dropout')
        } if page.registration else {},
        'image_url': f'/api/coaching/olcme-degerlendirme/optik-okuma/sayfalar/{page.id}/gorsel/' if page.image else '',
    }
    if detail:
        decoded = page.decoded or {}
        data['decoded'] = decoded
        data['etkin'] = etkin_alanlar(decoded, secimler)
        data['overlay'] = page.overlay or []
        data['review'] = page.review or {}
        data['page_width_mm'] = float(page.oturum.sablon.sayfa_genislik_mm)
        data['page_height_mm'] = float(page.oturum.sablon.sayfa_yukseklik_mm)
    return data


def _oturum_dict(oturum: OptikOkumaOturumu, pages=False) -> dict:
    data = {
        'id': oturum.id,
        'sablon_id': oturum.sablon_id,
        'sablon_ad': oturum.sablon.ad,
        'status': oturum.status,
        'original_filename': oturum.original_filename,
        'total_pages': oturum.total_pages,
        'processed_pages': oturum.processed_pages,
        'created_at': oturum.created_at.isoformat(),
    }
    if pages:
        data['sayfalar'] = [_sayfa_dict(page) for page in oturum.sayfalar.all()]
    return data


def _blank_png(sablon: OptikDaireSablon) -> bytes | None:
    if not sablon.kaynak:
        return None
    sablon.kaynak.open('rb')
    try:
        raw = sablon.kaynak.read()
    finally:
        sablon.kaynak.close()
    info = raster_kaynak(raw, sablon.kaynak_tur, sablon.sayfa_no)
    return info.get('png')


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
@parser_classes([MultiPartParser, FormParser])
def optik_okuma_oturumlar(request):
    if request.method == 'GET':
        ctx, err = mandatory_olcme_context(request)
        if err:
            return err
        try:
            limit = max(1, min(100, int(request.query_params.get('limit') or 20)))
        except (TypeError, ValueError):
            limit = 20
        try:
            offset = max(0, int(request.query_params.get('offset') or 0))
        except (TypeError, ValueError):
            offset = 0
        base_qs = OptikOkumaOturumu.objects.filter(sablon__kurum_id=ctx['kurum_id'])
        total = base_qs.count()
        rows = (
            base_qs
            .select_related('sablon')
            .order_by('-created_at')[offset:offset + limit]
        )
        res = Response([_oturum_dict(row) for row in rows])
        res['X-Total-Count'] = str(total)
        return res

    sablon, err = _sablon(request, request.data.get('sablon_id'))
    if err:
        return err
    upload = request.FILES.get('dosya')
    if upload is None:
        return Response({'error': 'PDF, PNG veya JPG seçin.'}, status=400)
    if upload.size and upload.size > MAX_FILE_BYTES:
        return Response({'error': 'Dosya 250 MB sınırını aşıyor.'}, status=400)
    name = (upload.name or '').lower()
    suffix = '.pdf' if name.endswith('.pdf') else ('.png' if name.endswith('.png') else '.bin')
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp_path = tmp.name
            total_bytes = 0
            header = b''
            for chunk in upload.chunks(64 * 1024):
                if len(header) < 8:
                    header += chunk[:8 - len(header)]
                total_bytes += len(chunk)
                if total_bytes > MAX_FILE_BYTES:
                    return Response({'error': 'Dosya 250 MB sınırını aşıyor.'}, status=400)
                tmp.write(chunk)
        if header.startswith(b'%PDF') or name.endswith('.pdf'):
            kind = 'pdf'
            try:
                count = pdf_sayfa_mm_path(tmp_path, 1)[2]
            except Exception:
                return Response({'error': 'PDF dosyası açılamadı veya bozuk.'}, status=400)
        elif header.startswith(b'\x89PNG') or name.endswith('.png'):
            kind, count = 'png', 1
        elif header.startswith(b'\xff\xd8') or name.endswith(('.jpg', '.jpeg')):
            kind, count = 'jpg', 1
        else:
            return Response({'error': 'Yalnız PDF, PNG veya JPG yüklenebilir.'}, status=400)
        if count > MAX_PAGES:
            return Response({'error': f'Bu ekranda en fazla {MAX_PAGES} sayfa okunur.'}, status=400)
        from django.db import transaction
        safe_name = (upload.name or f'kaynak.{kind}')[:255]
        with transaction.atomic():
            oturum = OptikOkumaOturumu.objects.create(
                sablon=sablon,
                original_filename=safe_name,
                total_pages=count,
                uploaded_by=request.user if request.user.is_authenticated else None,
            )
            kaynak = OptikOkumaKaynak.objects.create(
                oturum=oturum,
                original_filename=safe_name,
                kind=kind,
                page_count=count,
            )
            with open(tmp_path, 'rb') as fh:
                kaynak.file.save(safe_name, File(fh), save=True)
            OptikOkumaSayfa.objects.bulk_create([
                OptikOkumaSayfa(oturum=oturum, kaynak=kaynak, sequence=index, source_page=index)
                for index in range(1, count + 1)
            ])
        return Response(_oturum_dict(oturum, pages=True), status=201)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


@api_view(['GET', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_detay(request, oturum_pk):
    oturum, err = _oturum(request, oturum_pk)
    if err:
        return err
    if request.method == 'DELETE':
        from django.db import transaction
        to_delete = []
        for page in oturum.sayfalar.all():
            if page.image and page.image.name:
                to_delete.append((page.image.storage, page.image.name))
        for kaynak in oturum.kaynaklar.all():
            if kaynak.file and kaynak.file.name:
                to_delete.append((kaynak.file.storage, kaynak.file.name))
        with transaction.atomic():
            oturum.delete()
            if to_delete:
                unique = list(dict.fromkeys(to_delete))
                def _cleanup_files():
                    for storage, fname in unique:
                        try:
                            storage.delete(fname)
                        except Exception:
                            pass
                transaction.on_commit(_cleanup_files)
        return Response(status=204)
    return Response(_oturum_dict(oturum, pages=True))


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_isle(request, oturum_pk):
    from django.db import transaction
    oturum, err = _oturum(request, oturum_pk)
    if err:
        return err
    try:
        batch = max(1, min(3, int(request.data.get('batch_size') or 1)))
    except (TypeError, ValueError):
        batch = 1
    with transaction.atomic():
        locked = OptikOkumaOturumu.objects.select_for_update().get(pk=oturum.pk)
        pages = list(
            locked.sayfalar
            .select_for_update(skip_locked=True)
            .filter(status=OptikOkumaSayfa.Status.PENDING)
            .order_by('sequence')[:batch]
        )
        locked.status = OptikOkumaOturumu.Status.PROCESSING
        locked.save(update_fields=['status', 'updated_at'])
        oturum = locked
    blank = _blank_png(oturum.sablon) if pages else None
    belge = oturum.sablon.belge or {}
    width = float(oturum.sablon.sayfa_genislik_mm)
    height = float(oturum.sablon.sayfa_yukseklik_mm)
    kaynak_cache: dict[int, bytes] = {}
    import logging as _logging
    _log = _logging.getLogger(__name__)
    for page in pages:
        try:
            kaynak = page.kaynak
            if kaynak.id not in kaynak_cache:
                kaynak.file.open('rb')
                try:
                    kaynak_cache[kaynak.id] = kaynak.file.read()
                finally:
                    kaynak.file.close()
            raw = kaynak_cache[kaynak.id]
            info = raster_pdf(raw, page.source_page) if kaynak.kind == 'pdf' else raster_gorsel(raw)
            result = sayfa_oku(info['png'], belge, width, height, blank)
            page.image.save(f'sayfa-{page.sequence}.png', ContentFile(result.pop('preview_png')), save=False)
            page.registration = result['registration']
            page.decoded = result['decoded']
            page.overlay = result['overlay']
            page.confidence = result['confidence']
            page.warnings = result['warnings']
            page.critical_warnings = result['critical_warnings']
            page.error_message = ''
            page.status = OptikOkumaSayfa.Status.REVIEW
        except ValueError as exc:
            page.status = OptikOkumaSayfa.Status.ERROR
            page.error_message = str(exc)[:300]
        except Exception:
            _log.exception('Optik okuma sayfa işleme hatası (oturum=%s, sayfa=%s)', oturum.pk, page.pk)
            page.status = OptikOkumaSayfa.Status.ERROR
            page.error_message = 'Sayfa işlenemedi. Dosya biçimini ve şablon eşleşmesini kontrol edin.'
        page.save()
    with transaction.atomic():
        locked = OptikOkumaOturumu.objects.select_for_update().get(pk=oturum.pk)
        locked.processed_pages = locked.sayfalar.exclude(status=OptikOkumaSayfa.Status.PENDING).count()
        pending = locked.sayfalar.filter(status=OptikOkumaSayfa.Status.PENDING).exists()
        if pending:
            locked.status = OptikOkumaOturumu.Status.PROCESSING
        else:
            has_ok = locked.sayfalar.filter(status=OptikOkumaSayfa.Status.REVIEW).exists()
            locked.status = OptikOkumaOturumu.Status.REVIEW if has_ok else OptikOkumaOturumu.Status.ERROR
        locked.save(update_fields=['processed_pages', 'status', 'updated_at'])
        oturum = locked
    return Response(_oturum_dict(oturum, pages=True))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_sayfa(request, sayfa_pk):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    page = (
        OptikOkumaSayfa.objects
        .select_related('oturum__sablon')
        .filter(pk=sayfa_pk, oturum__sablon__kurum_id=ctx['kurum_id'])
        .first()
    )
    if page is None:
        return Response({'error': 'Sayfa bulunamadı.'}, status=404)
    return Response(_sayfa_dict(page, detail=True))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_gorsel(request, sayfa_pk):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    page = OptikOkumaSayfa.objects.filter(pk=sayfa_pk, oturum__sablon__kurum_id=ctx['kurum_id']).first()
    if page is None or not page.image:
        return Response({'error': 'Sayfa görseli bulunamadı.'}, status=404)
    try:
        page.image.open('rb')
        try:
            data = page.image.read()
        finally:
            page.image.close()
    except FileNotFoundError:
        return Response({'error': 'Sayfa görseli depoda bulunamadı.'}, status=404)
    response = HttpResponse(data, content_type='image/png')
    response['Cache-Control'] = 'private, max-age=300'
    return response


@api_view(['PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_incele(request, sayfa_pk):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    page = (
        OptikOkumaSayfa.objects
        .select_related('oturum__sablon')
        .filter(pk=sayfa_pk, oturum__sablon__kurum_id=ctx['kurum_id'])
        .first()
    )
    if page is None:
        return Response({'error': 'Sayfa bulunamadı.'}, status=404)
    secimler = request.data.get('secimler')
    if not isinstance(secimler, dict):
        return Response({'error': 'Seçimler nesne olmalıdır.'}, status=400)
    page.review = {'secimler': secimler}
    page.save(update_fields=['review', 'updated_at'])
    return Response(_sayfa_dict(page, detail=True))


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def optik_okuma_dogrula(request, sayfa_pk):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    page = OptikOkumaSayfa.objects.filter(pk=sayfa_pk, oturum__sablon__kurum_id=ctx['kurum_id']).first()
    if page is None:
        return Response({'error': 'Sayfa bulunamadı.'}, status=404)
    beklenen = request.data.get('beklenen')
    if not isinstance(beklenen, dict):
        return Response({'error': 'Basılan değerler nesne olmalıdır.'}, status=400)
    secimler = (page.review or {}).get('secimler') or {}
    return Response(dogrula(page.decoded or {}, secimler, beklenen))

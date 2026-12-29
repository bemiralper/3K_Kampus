"""Puan katsayısı ayar API."""
import math
from django.db import transaction
from rest_framework.decorators import api_view, permission_classes, authentication_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeManagePermission

from ..interfaces.sube_context import mandatory_olcme_context
from ..models.scoring_settings import MANAGED_PUAN_YILLARI, OlcmeKatsayiSeti
from ..services.scoring_settings import (
    ensure_kurum_defaults,
    factory_coefficients,
    reset_year_coefficients,
    serialize_all_year_sets,
    serialize_year_sets,
)
from rest_framework.authentication import SessionAuthentication


def _kurum_or_error(request):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return None, err
    return ctx['kurum_id'], None


@api_view(['GET', 'PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeManagePermission])
def puan_ayarlari(request):
    """
    GET  /puan-ayarlari/  → varsayılan yıl + yıl listesi
    PATCH { default_puan_yili }
    """
    kurum_id, err = _kurum_or_error(request)
    if err:
        return err

    ayar = ensure_kurum_defaults(kurum_id)

    if request.method == 'PATCH':
        year = request.data.get('default_puan_yili')
        if isinstance(year, bool):
            return Response({'error': 'Geçerli bir puan yılı girin.'}, status=400)
        try:
            year = int(year)
        except (TypeError, ValueError):
            return Response({'error': 'Geçerli bir puan yılı girin.'}, status=400)
        if year not in MANAGED_PUAN_YILLARI:
            return Response({'error': 'Puan yılı 2024, 2025 veya 2026 olmalıdır.'}, status=400)
        if ayar.default_puan_yili != year:
            ayar.default_puan_yili = year
            ayar.save(update_fields=['default_puan_yili', 'updated_at'])

    years = serialize_all_year_sets(kurum_id)
    return Response({
        'default_puan_yili': ayar.default_puan_yili,
        'managed_years': list(MANAGED_PUAN_YILLARI),
        'years': years,
    })


def _dispatch_kurum_rescore(kurum_id: int) -> None:
    from django.conf import settings

    if getattr(settings, 'CELERY_BROKER_URL', ''):
        from ..tasks import refresh_kurum_scores_task

        transaction.on_commit(lambda: refresh_kurum_scores_task.delay(kurum_id))
    else:
        from ..services.stored_scores import refresh_kurum_scores

        refresh_kurum_scores(kurum_id)


@api_view(['GET', 'PUT'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeManagePermission])
def puan_ayarlari_katsayilar(request, year):
    """GET/PUT /puan-ayarlari/katsayilar/<year>/"""
    kurum_id, err = _kurum_or_error(request)
    if err:
        return err
    year = int(year)
    if year not in MANAGED_PUAN_YILLARI:
        return Response({'error': 'Puan yılı 2024, 2025 veya 2026 olmalıdır.'}, status=400)

    ensure_kurum_defaults(kurum_id)

    if request.method == 'PUT':
        if isinstance(request.data, dict) and 'sets' in request.data:
            payload = request.data.get('sets')
        else:
            payload = request.data
        if not isinstance(payload, dict):
            return Response({'error': 'sets nesnesi bekleniyor.'}, status=400)
        valid_kinds = {c.value for c in OlcmeKatsayiSeti.Kind}
        cleaned: dict[str, dict[str, float]] = {}
        for kind, body in payload.items():
            if kind not in valid_kinds:
                continue
            coef = body.get('coefficients') if isinstance(body, dict) and 'coefficients' in body else body
            if not isinstance(coef, dict):
                return Response({'error': f'{kind}: coefficients sözlük olmalı.'}, status=400)
            required_keys = set(factory_coefficients(year, kind).keys())
            required_keys.add('_base')
            sanitized: dict[str, float] = {}
            for key, raw_val in coef.items():
                if not isinstance(key, str) or not key.strip():
                    return Response({'error': f'{kind}: geçersiz ders anahtarı.'}, status=400)
                if isinstance(raw_val, bool):
                    return Response({'error': f'{kind} / {key}: sayısal değer girin.'}, status=400)
                try:
                    num = float(raw_val)
                except (TypeError, ValueError):
                    return Response({'error': f'{kind} / {key}: sayısal değer girin.'}, status=400)
                if not math.isfinite(num) or num < 0 or num > 1000:
                    return Response({'error': f'{kind} / {key}: 0–1000 arasında geçerli sayı girin.'}, status=400)
                sanitized[key] = num
            missing = sorted(required_keys - set(sanitized))
            if missing:
                return Response(
                    {'error': f'{kind}: eksik katsayı anahtarı ({", ".join(missing[:5])}).'},
                    status=400,
                )
            cleaned[kind] = sanitized
        with transaction.atomic():
            for kind, sanitized in cleaned.items():
                row, _ = OlcmeKatsayiSeti.objects.select_for_update().get_or_create(
                    kurum_id=kurum_id, year=year, kind=kind,
                    defaults={'coefficients': sanitized},
                )
                row.coefficients = sanitized
                row.save(update_fields=['coefficients', 'updated_at'])
        if cleaned:
            _dispatch_kurum_rescore(kurum_id)

    return Response(serialize_year_sets(kurum_id, year))


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeManagePermission])
def puan_ayarlari_reset(request, year):
    """POST /puan-ayarlari/katsayilar/<year>/reset/"""
    kurum_id, err = _kurum_or_error(request)
    if err:
        return err
    year = int(year)
    if year not in MANAGED_PUAN_YILLARI:
        return Response({'error': 'Puan yılı 2024, 2025 veya 2026 olmalıdır.'}, status=400)
    reset_year_coefficients(kurum_id, year)
    _dispatch_kurum_rescore(kurum_id)
    return Response(serialize_year_sets(kurum_id, year))

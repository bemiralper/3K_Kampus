from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.kimlik.application.resolver import KimlikResolver
from shared.context import get_secili_kurum_id, get_secili_sube_id
from shared.kurum_access import user_can_access_kurum
from shared.permissions import user_has_any_permission


class KimlikResolveView(APIView):
    """GET /api/kimlik/resolve/?tc=&telefon=&context=personel|ogrenci|veli"""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not user_has_any_permission(
            request.user,
            'ogrenci.read', 'ogrenci.write', 'ogrenci.manage',
            'personel.read', 'personel.write', 'personel.manage',
            'sistem.admin',
        ):
            return Response({'detail': 'Bu işlem için yetkiniz yok.'}, status=403)

        kurum_id = get_secili_kurum_id(request)
        if not kurum_id:
            return Response({'detail': 'Kurum bilgisi bulunamadı'}, status=400)
        if not getattr(request.user, 'is_superuser', False) and not user_can_access_kurum(request.user, kurum_id):
            return Response({'detail': 'Bu kuruma erişim yetkiniz yok.'}, status=403)

        sube_id = get_secili_sube_id(request, kurum_id=kurum_id)
        tc = request.query_params.get('tc', '').strip()
        telefon = request.query_params.get('telefon', '').strip()
        context = request.query_params.get('context', '').strip() or None
        exclude_raw = request.query_params.get('exclude_kisi_id')
        exclude_kisi_id = None
        if exclude_raw not in (None, ''):
            try:
                exclude_kisi_id = int(exclude_raw)
            except (TypeError, ValueError):
                return Response({'detail': 'exclude_kisi_id geçerli bir sayı olmalıdır'}, status=400)

        resolver = KimlikResolver(kurum_id=kurum_id, sube_id=sube_id)
        result = resolver.resolve(tc=tc or None, telefon=telefon or None, context=context, exclude_kisi_id=exclude_kisi_id)
        if result.get('detail') and not result.get('found'):
            return Response(result, status=400)
        return Response(result)


class KimlikConflictReportView(APIView):
    """GET /api/kimlik/conflicts/ — çakışma özeti (admin)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from apps.kimlik.management.commands.backfill_kisi import collect_conflicts

        if not user_has_any_permission(
            request.user,
            'ogrenci.manage', 'personel.manage', 'sistem.admin',
        ):
            return Response({'detail': 'Bu işlem için yetkiniz yok.'}, status=403)

        kurum_id = get_secili_kurum_id(request)
        if not kurum_id:
            return Response({'detail': 'Kurum bilgisi bulunamadı'}, status=400)
        if not getattr(request.user, 'is_superuser', False) and not user_can_access_kurum(request.user, kurum_id):
            return Response({'detail': 'Bu kuruma erişim yetkiniz yok.'}, status=403)

        conflicts = collect_conflicts(kurum_id=kurum_id, dry_run=True)
        return Response({'count': len(conflicts), 'conflicts': conflicts[:200]})

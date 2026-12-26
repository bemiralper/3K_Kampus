from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.coaching.api.risk_report_views import user_can_manage_risk_reports
from apps.dashboard.application.admin_dashboard_service import AdminDashboardService
from apps.odeme_takip.interfaces.sube_context import resolve_mandatory_odeme_context
from shared.permissions import user_has_module_permission, user_has_permission


class AdminDashboardView(APIView):
    """GET /api/admin/dashboard/ — yönetici komuta merkezi özeti."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        kurum_id, sube_id, egitim_yili_id, err = resolve_mandatory_odeme_context(request)
        if err:
            return err
        if not egitim_yili_id:
            return Response(
                {'detail': 'Eğitim yılı seçimi gerekli.'},
                status=400,
            )
        try:
            kurum_id_int = int(kurum_id)
            sube_id_int = int(sube_id)
            egitim_yili_id_int = int(egitim_yili_id)
        except (TypeError, ValueError):
            return Response(
                {'detail': 'Geçersiz kurum, şube veya eğitim yılı parametresi.'},
                status=400,
            )

        user = request.user
        # Finans verileri yalnızca finans modül yetkisi (finans.read/write/manage veya sistem.admin)
        # olan kullanıcılara açılır; genel rapor.read tek başına kasa/banka/tahsilat yetkisi vermez.
        can_view_finans = user_has_module_permission(user, 'finans')
        can_view_risk = user_can_manage_risk_reports(user)
        can_view_iletisim = (
            bool(getattr(user, 'is_superuser', False))
            or user_has_permission(user, 'sistem.admin')
            or user_has_module_permission(user, 'communication')
        )

        data = AdminDashboardService.build(
            kurum_id=kurum_id_int,
            sube_id=sube_id_int,
            egitim_yili_id=egitim_yili_id_int,
            user=user,
            can_view_finans=can_view_finans,
            can_view_risk=can_view_risk,
            can_view_iletisim=can_view_iletisim,
            include_legacy=False,
        )
        return Response(data)

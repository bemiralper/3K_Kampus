"""Kaynak analiz API + PDF."""
import logging

from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.authentication import SessionAuthentication
from django.http import HttpResponse

from .permissions import IsResourceManager
from .application import analytics as A
from .application.analytics_pdf import build_analytics_pdf, normalize_report_type
from .application.analytics_xlsx import build_analytics_xlsx

logger = logging.getLogger(__name__)


def _parse_bounded_int(raw, default: int, *, min_value: int, max_value: int):
    if raw in (None, '', 'null'):
        return default, None
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return None, 'Geçersiz sayısal parametre.'
    return max(min_value, min(max_value, val)), None


class CsrfExemptSessionAuthentication(SessionAuthentication):
    def enforce_csrf(self, request):
        return


class ResourceAnalyticsViewSet(viewsets.ViewSet):
    """Kaynak analiz/rapor uçları — sadece admin/koç erişebilir (öğrenci/veli hariç)."""

    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsResourceManager]

    def list(self, request):
        return Response({'success': True, 'data': A.summary(request)})

    @action(detail=False, methods=['get'], url_path='summary')
    def summary(self, request):
        return Response({'success': True, 'data': A.summary(request)})

    @action(detail=False, methods=['get'], url_path='action-items')
    def action_items(self, request):
        return Response({'success': True, 'data': A.action_items(request)})

    @action(detail=False, methods=['get'], url_path='top-books')
    def top_books(self, request):
        metric = request.query_params.get('metric') or 'students'
        limit_raw = request.query_params.get('limit')
        if limit_raw is None or limit_raw == '':
            limit = 20
        elif str(limit_raw).lower() in ('0', 'all', 'none', 'unlimited'):
            limit = 0
        else:
            try:
                limit = max(0, int(limit_raw))
            except (TypeError, ValueError):
                limit = 20
        used_only = str(request.query_params.get('used_only') or '').lower() in (
            '1', 'true', 'yes',
        )
        return Response({
            'success': True,
            'data': A.top_books(request, metric=metric, limit=limit, used_only=used_only),
        })

    @action(detail=False, methods=['get'], url_path='publishers')
    def publishers(self, request):
        return Response({'success': True, 'data': A.publishers_report(request)})

    @action(detail=False, methods=['get'], url_path='by-lesson')
    def by_lesson(self, request):
        return Response({'success': True, 'data': A.by_lesson(request)})

    @action(detail=False, methods=['get'], url_path='incomplete')
    def incomplete(self, request):
        return Response({'success': True, 'data': A.incomplete_books(request)})

    @action(detail=False, methods=['get'], url_path='intervention')
    def intervention(self, request):
        return Response({'success': True, 'data': A.intervention(request)})

    @action(detail=False, methods=['get'], url_path='priority-summary')
    def priority_summary(self, request):
        return Response({'success': True, 'data': A.priority_summary(request)})

    @action(detail=False, methods=['get'], url_path='usage-trend')
    def usage_trend(self, request):
        months, err = _parse_bounded_int(
            request.query_params.get('months'), 6, min_value=1, max_value=36,
        )
        if err:
            return Response({'success': False, 'error': err}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': A.usage_trend(request, months=months)})

    @action(detail=False, methods=['get'], url_path='avg-per-student')
    def avg_per_student(self, request):
        return Response({'success': True, 'data': A.avg_per_student(request)})

    @action(detail=False, methods=['get'], url_path='by-coach')
    def by_coach(self, request):
        return Response({'success': True, 'data': A.by_coach(request)})

    @action(detail=False, methods=['get'], url_path='by-creator')
    def by_creator(self, request):
        return Response({'success': True, 'data': A.by_creator(request)})

    @action(detail=False, methods=['get'], url_path='lesson-publisher-matrix')
    def lesson_publisher_matrix(self, request):
        return Response({'success': True, 'data': A.lesson_publisher_matrix(request)})

    @action(detail=False, methods=['get'], url_path='usage-rate')
    def usage_rate(self, request):
        return Response({'success': True, 'data': A.usage_rate(request)})

    @action(detail=False, methods=['get'], url_path='idle')
    def idle(self, request):
        days_raw = request.query_params.get('days')
        if days_raw in (None, '', 'null'):
            days = None
        else:
            days, err = _parse_bounded_int(days_raw, 90, min_value=1, max_value=3650)
            if err:
                return Response({'success': False, 'error': err}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': A.idle_books(request, days=days)})

    @action(detail=False, methods=['get'], url_path='hot-incomplete')
    def hot_incomplete(self, request):
        min_s, err = _parse_bounded_int(
            request.query_params.get('min_students'), 5, min_value=1, max_value=1000,
        )
        if err:
            return Response({'success': False, 'error': err}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': A.hot_incomplete(request, min_students=min_s)})

    @action(detail=False, methods=['get'], url_path='pool-growth')
    def pool_growth(self, request):
        months, err = _parse_bounded_int(
            request.query_params.get('months'), 6, min_value=1, max_value=36,
        )
        if err:
            return Response({'success': False, 'error': err}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': A.pool_growth(request, months=months)})

    @action(detail=False, methods=['get'], url_path='churn')
    def churn(self, request):
        return Response({'success': True, 'data': A.churn(request)})

    @action(detail=False, methods=['get'], url_path='search')
    def search(self, request):
        q = request.query_params.get('q') or ''
        return Response({'success': True, 'data': A.global_search(request, q)})

    @action(detail=False, methods=['get'], url_path='book-students')
    def book_students(self, request):
        book_id_raw = request.query_params.get('book_id')
        if not book_id_raw:
            return Response(
                {'success': False, 'error': 'book_id gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            book_id = int(book_id_raw)
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz book_id.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            'success': True,
            'data': A.students_for_book(request, book_id),
        })

    @action(detail=False, methods=['get'], url_path='bundle')
    def bundle(self, request):
        """Özet sekmesi için 4 isteği tek çağrıda birleştirir."""
        return Response({
            'success': True,
            'data': {
                'summary': A.summary(request),
                'action_items': A.action_items(request),
                'priority': A.priority_summary(request),
                'usage_rate': A.usage_rate(request),
            },
        })

    @action(detail=False, methods=['post'], url_path='report-pdf')
    def report_pdf(self, request):
        report_type = normalize_report_type(request.data.get('report_type') or 'ozet')
        try:
            pdf_bytes = build_analytics_pdf(request, report_type=report_type)
        except Exception:
            logger.exception('Kaynak analiz PDF oluşturma hatası (report_type=%s)', report_type)
            return Response(
                {'success': False, 'error': 'PDF oluşturulamadı. Lütfen tekrar deneyin.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        resp = HttpResponse(pdf_bytes, content_type='application/pdf')
        resp['Content-Disposition'] = f'attachment; filename="kaynak-analiz-{report_type}.pdf"'
        return resp

    @action(detail=False, methods=['post'], url_path='report-xlsx')
    def report_xlsx(self, request):
        report_type = normalize_report_type(request.data.get('report_type') or 'ozet')
        try:
            xlsx_bytes = build_analytics_xlsx(request, report_type=report_type)
        except Exception:
            logger.exception('Kaynak analiz Excel oluşturma hatası (report_type=%s)', report_type)
            return Response(
                {'success': False, 'error': 'Excel dosyası oluşturulamadı. Lütfen tekrar deneyin.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        resp = HttpResponse(
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp['Content-Disposition'] = f'attachment; filename="kaynak-analiz-{report_type}.xlsx"'
        return resp

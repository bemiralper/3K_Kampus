"""
Resources Views
DRF ViewSets for Book-based Content Library API
"""
import logging

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.authentication import SessionAuthentication
from rest_framework.permissions import IsAuthenticated
from shared.export.drf_renderers import CsvRenderer, XlsxRenderer
from .permissions import (
    IsAuthenticatedResourceReadOrAdminWrite,
    IsResourceManager,
    IsResourceManagerReadOrAdminWrite,
)
from django.db.models import (
    Prefetch, Count, Q, Max, F, OuterRef, Subquery, IntegerField, Value, Sum,
)
from django.db.models.functions import Coalesce
from django.db import transaction
from django.utils import timezone

logger = logging.getLogger(__name__)


def _parse_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _parse_positive_int_list(raw):
    if not isinstance(raw, list) or not raw:
        return None
    ids = []
    seen = set()
    for item in raw:
        try:
            cid = int(item)
        except (TypeError, ValueError):
            return None
        if cid <= 0:
            return None
        if cid not in seen:
            seen.add(cid)
            ids.append(cid)
    return ids or None

from .models import (
    BookType,
    ResourceBook,
    ResourcePublisher,
    ResourceUnit,
    ResourceTopic,
    ResourceContent,
)
from .scoping import (
    contents_accessible_for_request,
    filter_books_for_request,
    filter_by_book_kurum_for_request,
    get_request_kurum_id,
    get_request_sube_id,
    resolve_book_for_structure,
    resolve_topic_for_structure,
    resolve_unit_for_structure,
)
from .utils import (
    generate_book_kod,
    generate_topic_kod,
    generate_unit_kod,
    build_test_batch,
    next_incremented_content_name,
)
from .serializers import (
    BookTypeSerializer,
    ResourcePublisherSerializer,
    ResourceBookSerializer, ResourceBookDetailSerializer,
    ResourceBookStructureSerializer, ResourceBookWriteSerializer,
    ResourceUnitSerializer, ResourceUnitDetailSerializer, ResourceUnitWriteSerializer,
    ResourceTopicSerializer, ResourceTopicDetailSerializer, ResourceTopicWriteSerializer,
    ResourceContentSerializer, ResourceContentWriteSerializer
)


def _content_copy_fields(source: ResourceContent) -> dict:
    """İçerik kopyalama / taşıma için ortak alanlar (topic ve sira hariç)."""
    return {
        'ad': source.ad,
        'content_type': source.content_type,
        'question_count': source.question_count,
        'difficulty': source.difficulty,
        'page_start': source.page_start,
        'page_end': source.page_end,
        'estimated_minutes': source.estimated_minutes,
        'video_url': source.video_url,
        'video_duration': source.video_duration,
        'aciklama': source.aciklama,
        'aktif_mi': source.aktif_mi,
    }


def _ordered_contents_by_ids(queryset, content_ids: list[int]) -> list[ResourceContent]:
    """İstek sırasını koruyarak içerikleri getir."""
    order_map = {int(cid): idx for idx, cid in enumerate(content_ids)}
    items = list(queryset.filter(pk__in=order_map.keys()))
    items.sort(key=lambda c: order_map.get(c.id, 10**9))
    return items


class CsrfExemptSessionAuthentication(SessionAuthentication):
    """CSRF doğrulaması yapmayan SessionAuthentication"""
    def enforce_csrf(self, request):
        return  # CSRF kontrolünü atla


def annotate_resource_book_counts(queryset):
    """
    Geriye dönük: correlated Subquery anotasyonu.

    Liste/export için tercih edilen yol `attach_resource_book_counts` —
    satır başına 4 subquery yerine 3 GROUP BY sorgusu çalıştırır.
    """
    unit_sq = (
        ResourceUnit.objects.filter(book_id=OuterRef('pk'), aktif_mi=True)
        .order_by()
        .values('book_id')
        .annotate(c=Count('id'))
        .values('c')[:1]
    )
    topic_sq = (
        ResourceTopic.objects.filter(
            unit__book_id=OuterRef('pk'),
            aktif_mi=True,
            unit__aktif_mi=True,
        )
        .order_by()
        .values('unit__book_id')
        .annotate(c=Count('id'))
        .values('c')[:1]
    )
    content_sq = (
        ResourceContent.objects.filter(
            topic__unit__book_id=OuterRef('pk'),
            aktif_mi=True,
            topic__aktif_mi=True,
            topic__unit__aktif_mi=True,
        )
        .order_by()
        .values('topic__unit__book_id')
        .annotate(c=Count('id'))
        .values('c')[:1]
    )
    question_sq = (
        ResourceContent.objects.filter(
            topic__unit__book_id=OuterRef('pk'),
            aktif_mi=True,
            topic__aktif_mi=True,
            topic__unit__aktif_mi=True,
        )
        .order_by()
        .values('topic__unit__book_id')
        .annotate(c=Coalesce(Sum('question_count'), Value(0)))
        .values('c')[:1]
    )
    return queryset.annotate(
        db_unit_count=Coalesce(
            Subquery(unit_sq, output_field=IntegerField()),
            Value(0),
        ),
        db_topic_count=Coalesce(
            Subquery(topic_sq, output_field=IntegerField()),
            Value(0),
        ),
        db_content_count=Coalesce(
            Subquery(content_sq, output_field=IntegerField()),
            Value(0),
        ),
        db_total_question_count=Coalesce(
            Subquery(question_sq, output_field=IntegerField()),
            Value(0),
        ),
    )


def attach_resource_book_counts(books):
    """
    Kitap örneklerine ünite/konu/içerik/soru sayaçlarını bağlar.

    Correlated Subquery yerine sabit sayıda GROUP BY sorgusu kullanır —
    kitap ve içerik sayısı arttıkça sorgu süresi doğrusal şişmez.
    """
    if not books:
        return books

    book_ids = [b.id for b in books]
    unit_counts = dict(
        ResourceUnit.objects.filter(book_id__in=book_ids, aktif_mi=True)
        .values('book_id')
        .annotate(c=Count('id'))
        .values_list('book_id', 'c')
    )
    topic_counts = dict(
        ResourceTopic.objects.filter(
            unit__book_id__in=book_ids,
            aktif_mi=True,
            unit__aktif_mi=True,
        )
        .values('unit__book_id')
        .annotate(c=Count('id'))
        .values_list('unit__book_id', 'c')
    )
    content_rows = (
        ResourceContent.objects.filter(
            topic__unit__book_id__in=book_ids,
            aktif_mi=True,
            topic__aktif_mi=True,
            topic__unit__aktif_mi=True,
        )
        .values('topic__unit__book_id')
        .annotate(
            c=Count('id'),
            q=Coalesce(Sum('question_count'), Value(0)),
        )
    )
    content_map = {
        row['topic__unit__book_id']: (row['c'], row['q'])
        for row in content_rows
    }

    for book in books:
        content_c, question_c = content_map.get(book.id, (0, 0))
        book.db_unit_count = unit_counts.get(book.id, 0)
        book.db_topic_count = topic_counts.get(book.id, 0)
        book.db_content_count = content_c
        book.db_total_question_count = question_c

    return books


class BookTypeViewSet(viewsets.ModelViewSet):
    """
    Kitap Türü API ViewSet
    
    list: GET /api/resources/book-types/
    create: POST /api/resources/book-types/
    retrieve: GET /api/resources/book-types/{id}/
    update: PUT /api/resources/book-types/{id}/
    destroy: DELETE /api/resources/book-types/{id}/
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsResourceManagerReadOrAdminWrite]
    queryset = BookType.objects.filter(aktif_mi=True).order_by('sira', 'ad')
    serializer_class = BookTypeSerializer
    
    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            self.perform_create(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Kitap türü başarıyla oluşturuldu.'
            }, status=status.HTTP_201_CREATED)
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if serializer.is_valid():
            self.perform_update(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Kitap türü başarıyla güncellendi.'
            })
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        # Aktif veya pasif/arşivlenmiş kitap bu türe bağlıysa silme engellenir
        total_books = instance.books.count()
        if total_books:
            active_books = instance.books.filter(aktif_mi=True).count()
            passive_books = total_books - active_books
            return Response({
                'success': False,
                'error': (
                    f'Bu kitap türü silinemez: {total_books} kitap bağlı '
                    f'({active_books} aktif, {passive_books} pasif/arşiv). '
                    'Önce kitapların türünü değiştirin.'
                ),
            }, status=status.HTTP_400_BAD_REQUEST)
        # Hard delete - gerçekten sil
        instance.delete()
        return Response({
            'success': True,
            'message': 'Kitap türü başarıyla silindi.'
        })


class ResourcePublisherViewSet(viewsets.ModelViewSet):
    """Yayınevi CRUD — kurum kapsamlı."""

    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsAuthenticatedResourceReadOrAdminWrite]
    serializer_class = ResourcePublisherSerializer
    queryset = ResourcePublisher.objects.all()

    def get_queryset(self):
        kurum_id = get_request_kurum_id(self.request)
        if not kurum_id:
            return ResourcePublisher.objects.none()
        qs = ResourcePublisher.objects.filter(kurum_id=kurum_id)
        aktif = self.request.query_params.get('aktif')
        search = self.request.query_params.get('search')
        if aktif is not None:
            qs = qs.filter(aktif_mi=aktif.lower() == 'true')
        if search:
            qs = qs.filter(
                Q(ad__icontains=search)
                | Q(kisa_ad__icontains=search)
                | Q(eslesme_anahtarlari__icontains=search)
            )

        if self.action == 'list':
            from apps.student_resources.models import StudentResourceAssignment
            usage_sq = (
                StudentResourceAssignment.objects.filter(
                    is_active=True,
                    resource_book__publisher_id=OuterRef('pk'),
                    resource_book__kurum_id=kurum_id,
                )
                .order_by()
                .values('resource_book__publisher_id')
                .annotate(c=Count('id'))
                .values('c')[:1]
            )
            used_sq = (
                StudentResourceAssignment.objects.filter(
                    is_active=True,
                    resource_book__publisher_id=OuterRef('pk'),
                    resource_book__kurum_id=kurum_id,
                )
                .order_by()
                .values('resource_book__publisher_id')
                .annotate(c=Count('resource_book_id', distinct=True))
                .values('c')[:1]
            )
            qs = qs.annotate(
                book_count=Count('books', distinct=True),
                used_book_count=Coalesce(
                    Subquery(used_sq, output_field=IntegerField()),
                    Value(0),
                ),
                student_usage_count=Coalesce(
                    Subquery(usage_sq, output_field=IntegerField()),
                    Value(0),
                ),
            )
        return qs.order_by('sira', 'ad')

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        return Response({'success': True, 'data': response.data})

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        return Response({'success': True, 'data': response.data})

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        return Response(
            {'success': True, 'data': serializer.data, 'message': 'Yayınevi oluşturuldu.'},
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response({'success': True, 'data': serializer.data, 'message': 'Yayınevi güncellendi.'})

    def destroy(self, request, *args, **kwargs):
        """Kalıcı silme — bağlı kitap varsa engelle ve kitap listesini döndür."""
        instance = self.get_object()
        books_qs = instance.books.order_by('ad').values('id', 'ad', 'kod')
        book_count = books_qs.count()
        if book_count:
            books = list(books_qs[:50])
            return Response(
                {
                    'success': False,
                    'error': (
                        f'Bu yayınevi silinemez: {book_count} kitap bağlı. '
                        'Önce kitapların yayınevini değiştirin veya eşleştirmeden kaldırın.'
                    ),
                    'data': {
                        'book_count': book_count,
                        'books': books,
                    },
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        instance.delete()
        return Response({'success': True, 'message': 'Yayınevi silindi.'})

    @action(detail=True, methods=['get'], url_path='books')
    def books(self, request, pk=None):
        """Yayınevine bağlı kitap listesi."""
        publisher = self.get_object()
        books = list(
            publisher.books.order_by('ad').values('id', 'ad', 'kod', 'aktif_mi')[:200]
        )
        return Response({
            'success': True,
            'data': {'book_count': publisher.books.count(), 'books': books},
        })

    @action(detail=True, methods=['post'], url_path='upload-logo')
    def upload_logo(self, request, pk=None):
        import hashlib

        from django.core.files.base import ContentFile

        from apps.resources.application.kapak import process_kapak_image, validate_kapak_upload

        publisher = self.get_object()
        remove = str(request.data.get('remove') or '').lower() in {'1', 'true', 'yes'}
        file = request.FILES.get('logo') or request.FILES.get('file')
        if remove and not file:
            if publisher.logo:
                publisher.logo.delete(save=False)
                publisher.logo = None
                publisher.save(update_fields=['logo', 'updated_at'])
            publisher.refresh_from_db()
            return Response({
                'success': True,
                'data': ResourcePublisherSerializer(publisher, context={'request': request}).data,
                'message': 'Logo kaldırıldı.',
            })
        if not file:
            return Response(
                {'success': False, 'error': 'Logo dosyası gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        err = validate_kapak_upload(file)
        if err:
            return Response(
                {'success': False, 'error': err},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            processed = process_kapak_image(file)
            raw = processed.read()
        except Exception:
            logger.exception('Publisher logo processing failed for publisher_id=%s', publisher.id)
            return Response(
                {'success': False, 'error': 'Logo işlenemedi. Geçerli bir görsel dosyası seçin.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # İçerik özeti dosya adına girer. Aynı adla üzerine yazmak tarayıcı
        # önbelleğinde eski logoyu bırakıyordu; yeni dosya yeni adres alır.
        digest = hashlib.sha1(raw).hexdigest()[:10]
        content = ContentFile(raw, name=f'publisher_{publisher.id}_{digest}.jpg')
        if publisher.logo:
            publisher.logo.delete(save=False)
        publisher.logo.save(content.name, content, save=True)
        publisher.refresh_from_db()
        return Response({
            'success': True,
            'data': ResourcePublisherSerializer(publisher, context={'request': request}).data,
            'message': 'Logo yüklendi.',
        })


class ResourceBookViewSet(viewsets.ModelViewSet):
    """
    Kaynak Kitap API ViewSet
    
    list: GET /api/resources/books/
    create: POST /api/resources/books/
    retrieve: GET /api/resources/books/{id}/
    update: PUT /api/resources/books/{id}/
    partial_update: PATCH /api/resources/books/{id}/
    destroy: DELETE /api/resources/books/{id}/
    structure: GET /api/resources/books/{id}/structure/
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsAuthenticatedResourceReadOrAdminWrite]
    queryset = ResourceBook.objects.select_related(
        'ders', 'sinif_seviyesi', 'book_type', 'kurum', 'sube', 'publisher', 'created_by', 'updated_by'
    ).prefetch_related('sinif_seviyeleri')

    def perform_create(self, serializer):
        user = self.request.user if getattr(self.request.user, 'is_authenticated', False) else None
        serializer.save(created_by=user, updated_by=user)

    def perform_update(self, serializer):
        user = self.request.user if getattr(self.request.user, 'is_authenticated', False) else None
        serializer.save(updated_by=user)
    
    def get_serializer_class(self):
        if self.action == 'retrieve':
            return ResourceBookDetailSerializer
        if self.action == 'structure':
            return ResourceBookStructureSerializer
        if self.action in ['create', 'update', 'partial_update']:
            return ResourceBookWriteSerializer
        return ResourceBookSerializer
    
    def get_queryset(self):
        queryset = filter_books_for_request(super().get_queryset(), self.request)

        # Filtering
        ders_id = self.request.query_params.get('ders')
        sinif_id = self.request.query_params.get('sinif_seviyesi')
        book_type_id = self.request.query_params.get('book_type')
        yayin_yili = self.request.query_params.get('yayin_yili')
        publisher_id = self.request.query_params.get('publisher')
        aktif = self.request.query_params.get('aktif')
        icerik_tamamlandi = self.request.query_params.get('icerik_tamamlandi')
        search = self.request.query_params.get('search')

        if ders_id:
            parsed_ders = _parse_int(ders_id)
            if parsed_ders is None:
                return queryset.none()
            queryset = queryset.filter(ders_id=parsed_ders)
        if sinif_id:
            parsed_sinif = _parse_int(sinif_id)
            if parsed_sinif is None:
                return queryset.none()
            queryset = queryset.filter(
                Q(sinif_seviyesi_id=parsed_sinif) | Q(sinif_seviyeleri__id=parsed_sinif)
            ).distinct()
        if book_type_id:
            parsed_bt = _parse_int(book_type_id)
            if parsed_bt is None:
                return queryset.none()
            queryset = queryset.filter(book_type_id=parsed_bt)
        if yayin_yili:
            parsed_year = _parse_int(yayin_yili)
            if parsed_year is None:
                return queryset.none()
            queryset = queryset.filter(yayin_yili=parsed_year)
        if publisher_id:
            if str(publisher_id).lower() in ('null', 'none', '0', 'empty'):
                queryset = queryset.filter(publisher__isnull=True)
            else:
                parsed_pub = _parse_int(publisher_id)
                if parsed_pub is None:
                    return queryset.none()
                queryset = queryset.filter(publisher_id=parsed_pub)
        if aktif is not None:
            queryset = queryset.filter(aktif_mi=aktif.lower() == 'true')
        if icerik_tamamlandi is not None:
            queryset = queryset.filter(icerik_tamamlandi_mi=icerik_tamamlandi.lower() == 'true')
        if search:
            search = search.strip()
            if search:
                queryset = queryset.filter(
                    Q(ad__icontains=search)
                    | Q(kod__icontains=search)
                    | Q(isbn__icontains=search)
                    | Q(publisher__ad__icontains=search)
                    | Q(yazar__icontains=search)
                )

        return queryset
    
    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

    @action(detail=False, methods=['get'], url_path='suggest-kod')
    def suggest_kod(self, request):
        """Önerilen kitap kodu — GET /api/resources/books/suggest-kod/?book_type=&ders="""
        kurum_id = get_request_kurum_id(request)
        sube_id = get_request_sube_id(request, kurum_id=kurum_id)
        if not kurum_id or not sube_id:
            return Response(
                {'success': False, 'error': 'Kurum ve şube bağlamı gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        book_type_id = request.query_params.get('book_type')
        ders_id = request.query_params.get('ders')
        exclude_id = request.query_params.get('exclude_id')

        if not book_type_id or not ders_id:
            return Response(
                {'success': False, 'error': 'book_type ve ders parametreleri gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        parsed_bt = _parse_int(book_type_id)
        parsed_ders = _parse_int(ders_id)
        parsed_exclude = _parse_int(exclude_id) if exclude_id else None
        if parsed_bt is None or parsed_ders is None or (exclude_id and parsed_exclude is None):
            return Response(
                {'success': False, 'error': 'Geçersiz ders, kitap türü veya exclude_id parametresi.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            book_type = BookType.objects.get(pk=parsed_bt, aktif_mi=True)
            from apps.egitim_tanimlari.models import Ders
            ders = Ders.objects.get(pk=parsed_ders, aktif_mi=True)
        except (BookType.DoesNotExist, Ders.DoesNotExist):
            return Response({'success': False, 'error': 'Geçersiz ders veya kitap türü.'}, status=status.HTTP_400_BAD_REQUEST)

        kod = generate_book_kod(
            kurum_id,
            book_type,
            ders,
            exclude_id=parsed_exclude,
            sube_id=sube_id,
        )
        return Response({'success': True, 'data': {'kod': kod}})

    @action(detail=True, methods=['post'], url_path='upload-kapak')
    def upload_kapak(self, request, pk=None):
        """Kitap kapağı yükle — 600x600 JPEG. POST multipart field: kapak"""
        from apps.resources.application.kapak import (
            process_kapak_image,
            resolve_book_kapak_url,
            validate_kapak_upload,
        )

        book = self.get_object()
        uploaded = request.FILES.get('kapak') or request.FILES.get('file')
        err = validate_kapak_upload(uploaded)
        if err:
            return Response({'success': False, 'error': err}, status=status.HTTP_400_BAD_REQUEST)

        try:
            processed = process_kapak_image(uploaded)
        except Exception:
            return Response(
                {'success': False, 'error': 'Görsel işlenemedi. Geçerli bir resim dosyası seçin.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if book.kapak:
            book.kapak.delete(save=False)
        book.kapak.save(f'book_{book.id}_kapak.jpg', processed, save=False)
        book.kapak_url = ''
        book.save(update_fields=['kapak', 'kapak_url', 'updated_at'])

        return Response({
            'success': True,
            'message': 'Kapak görseli yüklendi.',
            'data': {'kapak_url': resolve_book_kapak_url(book)},
        })

    @action(detail=True, methods=['delete'], url_path='delete-kapak')
    def delete_kapak(self, request, pk=None):
        """Kitap kapağını kaldır."""
        from apps.resources.application.kapak import resolve_book_kapak_url

        book = self.get_object()
        if book.kapak:
            book.kapak.delete(save=False)
            book.kapak = None
        book.kapak_url = ''
        book.save(update_fields=['kapak', 'kapak_url', 'updated_at'])
        return Response({
            'success': True,
            'message': 'Kapak görseli silindi.',
            'data': {'kapak_url': resolve_book_kapak_url(book)},
        })

    @action(
        detail=False,
        methods=['get'],
        url_path='export',
        renderer_classes=[JSONRenderer, XlsxRenderer, CsvRenderer],
        permission_classes=[IsAuthenticated, IsResourceManager],
    )
    def export_books(self, request):
        """Filtrelenmiş kitap listesi — kolon seçimi/sıra ile JSON, CSV veya Excel."""
        from apps.resources.application.export import (
            EXPORT_COLUMNS,
            build_export_columns,
            build_export_meta,
            build_export_rows,
            build_export_stats,
            parse_column_keys,
        )

        kurum_id = get_request_kurum_id(request)
        sube_id = get_request_sube_id(request, kurum_id=kurum_id)
        if not kurum_id or not sube_id:
            return Response(
                {'success': False, 'error': 'Kurum ve şube bağlamı gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        column_keys = parse_column_keys(request.query_params.get('columns'))
        qs = self.filter_queryset(self.get_queryset()).order_by('sira', 'ad')
        ids_raw = request.query_params.get('ids')
        if ids_raw:
            try:
                id_list = [int(x) for x in ids_raw.split(',') if x.strip()]
            except ValueError:
                return Response(
                    {'success': False, 'error': 'Geçersiz ids parametresi.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            qs = qs.filter(id__in=id_list)

        books = list(qs[:5000])
        attach_resource_book_counts(books)
        rows = build_export_rows(books, column_keys)
        fmt = (request.query_params.get('format') or 'json').lower()
        meta = build_export_meta(request, kurum_id=kurum_id, sube_id=sube_id)

        if fmt == 'csv':
            from shared.export import CsvExportService

            columns = build_export_columns(column_keys)
            return CsvExportService.export(rows, columns, meta=meta, filename='kaynak_kitaplar')

        if fmt == 'xlsx':
            from shared.export import ExcelExportService

            columns = build_export_columns(column_keys)
            stats = build_export_stats(rows)
            return ExcelExportService.export(
                rows, columns, meta=meta, stats=stats, filename='kaynak_kitaplar',
            )

        return Response({
            'success': True,
            'columns': column_keys,
            'column_labels': [EXPORT_COLUMNS[k] for k in column_keys],
            'rows': rows,
            'total': len(rows),
        })

    @action(
        detail=False,
        methods=['get'],
        url_path='import-template',
        permission_classes=[IsAuthenticated, IsResourceManager],
    )
    def import_template(self, request):
        """Excel şablon indir — aktif şubedeki ders/sınıf + kitap türü açılır listeleri."""
        from django.http import HttpResponse
        from apps.resources.application.bulk_import import build_excel_template

        kurum_id = get_request_kurum_id(request)
        sube_id = get_request_sube_id(request, kurum_id=kurum_id)
        if not kurum_id or not sube_id:
            return Response(
                {'success': False, 'error': 'Kurum ve şube bağlamı gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = build_excel_template(kurum_id=kurum_id, sube_id=sube_id)
        resp = HttpResponse(
            data,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        resp['Content-Disposition'] = 'attachment; filename="kaynak_kitap_sablonu.xlsx"'
        return resp

    @action(detail=False, methods=['post'], url_path='bulk-import')
    def bulk_import(self, request):
        """Excel dosyasından toplu kitap yükleme."""
        from apps.resources.application.bulk_import import BulkBookImportService

        kurum_id = get_request_kurum_id(request)
        sube_id = get_request_sube_id(request, kurum_id=kurum_id)
        if not kurum_id or not sube_id:
            return Response(
                {'success': False, 'error': 'Kurum ve şube bağlamı gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        upload = request.FILES.get('file') or request.FILES.get('excel')
        if not upload:
            return Response(
                {'success': False, 'error': 'Excel dosyası gerekli (file).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = request.user if getattr(request.user, 'is_authenticated', False) else None
        svc = BulkBookImportService(kurum_id=kurum_id, sube_id=sube_id, created_by=user)
        try:
            result = svc.import_excel(upload)
        except Exception:
            logger.exception('Bulk book import failed for kurum_id=%s sube_id=%s', kurum_id, sube_id)
            return Response(
                {'success': False, 'error': 'Dosya okunamadı. Geçerli bir Excel (.xlsx) dosyası seçin.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response({
            'success': True,
            'data': result.to_dict(),
            'message': (
                f"{result.eklenen} kitap eklendi"
                + (f", {result.atlanan} atlandı" if result.atlanan else '')
                + (f", {result.hatali} hatalı" if result.hatali else '')
            ),
        })

    @action(detail=False, methods=['post'], url_path='bulk-archive')
    def bulk_archive(self, request):
        """Seçilen kitapları pasife al (arşiv)."""
        book_ids = _parse_positive_int_list(request.data.get('book_ids'))
        if not book_ids:
            return Response(
                {'success': False, 'error': 'Geçerli book_ids listesi gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = request.user if getattr(request.user, 'is_authenticated', False) else None
        qs = filter_books_for_request(
            ResourceBook.objects.filter(pk__in=book_ids),
            request,
        )
        updated = qs.update(aktif_mi=False, updated_by=user, updated_at=timezone.now())
        return Response({
            'success': True,
            'data': {'updated': updated},
            'message': f'{updated} kitap arşivlendi.',
        })

    @action(detail=True, methods=['get'])
    def structure(self, request, pk=None):
        """
        Kitabın tam yapısını getir (units → topics → contents)
        GET /api/resources/books/{id}/structure/
        Opsiyonel: ?student_id= — ödev verirken atama üzerinden okuma
        """
        book = resolve_book_for_structure(request, pk)
        if not book:
            return Response(
                {
                    'success': False,
                    'error': (
                        'Kitap bulunamadı veya bu şube bağlamında görüntülenemiyor. '
                        'Üst bardaki şube seçimini kontrol edin.'
                    ),
                },
                status=status.HTTP_404_NOT_FOUND,
            )

        book = ResourceBook.objects.filter(pk=book.pk).prefetch_related(
            Prefetch(
                'units',
                queryset=ResourceUnit.objects.filter(aktif_mi=True).order_by('sira').prefetch_related(
                    Prefetch(
                        'topics',
                        queryset=ResourceTopic.objects.filter(aktif_mi=True).order_by('sira').prefetch_related(
                            Prefetch(
                                'contents',
                                queryset=ResourceContent.objects.filter(aktif_mi=True).order_by('sira')
                            )
                        )
                    )
                )
            )
        ).first()

        serializer = self.get_serializer(book)
        return Response({
            'success': True,
            'data': serializer.data
        })
    
    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """
        Kitabı tüm yapısıyla kopyala (units → topics → contents)
        POST /api/resources/books/{id}/duplicate/
        """
        source = self.get_queryset().prefetch_related(
            Prefetch(
                'units',
                queryset=ResourceUnit.objects.order_by('sira').prefetch_related(
                    Prefetch(
                        'topics',
                        queryset=ResourceTopic.objects.order_by('sira').prefetch_related(
                            Prefetch(
                                'contents',
                                queryset=ResourceContent.objects.order_by('sira')
                            )
                        )
                    )
                )
            )
        ).filter(pk=pk).first()
        if not source:
            return Response({'success': False, 'error': 'Kitap bulunamadı'}, status=status.HTTP_404_NOT_FOUND)
        
        new_ad = (request.data.get('ad') if 'ad' in request.data else f"{source.ad} (Kopya)")
        new_ad = (new_ad or '').strip()
        if not new_ad:
            return Response({'success': False, 'error': 'Kitap adı zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

        explicit_kod = (request.data.get('kod') or '').strip() if 'kod' in request.data else ''
        if explicit_kod:
            if len(explicit_kod) > 50:
                return Response({'success': False, 'error': 'Kod en fazla 50 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
            new_kod = explicit_kod
            if ResourceBook.objects.filter(sube_id=source.sube_id, kod=new_kod).exists():
                return Response(
                    {'success': False, 'error': f'Bu şubede "{new_kod}" kodu zaten kullanılıyor.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:
            base_kod = f"{source.kod}_COPY"[:44]
            new_kod = base_kod
            counter = 2
            while ResourceBook.objects.filter(sube_id=source.sube_id, kod=new_kod).exists():
                suffix = f"_{counter}"
                new_kod = f"{base_kod[:50 - len(suffix)]}{suffix}"
                counter += 1
        
        actor = request.user if getattr(request.user, 'is_authenticated', False) else None
        with transaction.atomic():
            # Duplicate book
            new_book = ResourceBook.objects.create(
                ad=new_ad,
                kod=new_kod,
                kurum=source.kurum,
                sube=source.sube,
                book_type=source.book_type,
                ders=source.ders,
                sinif_seviyesi=source.sinif_seviyesi,
                publisher=source.publisher,
                yazar=source.yazar,
                yayin_yili=source.yayin_yili,
                toplam_sayfa=source.toplam_sayfa,
                isbn='',
                zorluk_min=source.zorluk_min,
                zorluk_max=source.zorluk_max,
                kapak_url=source.kapak_url,
                aciklama=source.aciklama,
                aktif_mi=True,
                icerik_tamamlandi_mi=False,
                sira=source.sira,
                created_by=actor,
                updated_by=actor,
            )
            if source.kapak:
                try:
                    with source.kapak.open('rb') as kapak_fh:
                        new_book.kapak.save(
                            f'book_{new_book.id}_kapak.jpg',
                            kapak_fh,
                            save=True,
                        )
                except Exception:
                    logger.warning('Failed to duplicate cover image for book_id=%s', source.id)
            source_levels = list(source.sinif_seviyeleri.all())
            if source_levels:
                new_book.sinif_seviyeleri.set(source_levels)
            elif source.sinif_seviyesi_id:
                new_book.sinif_seviyeleri.set([source.sinif_seviyesi_id])
            
            unit_count = 0
            topic_count = 0
            content_count = 0
            
            for unit in source.units.all():
                new_unit = ResourceUnit.objects.create(
                    book=new_book,
                    ad=unit.ad,
                    kod=unit.kod,
                    sira=unit.sira,
                    aciklama=unit.aciklama,
                    aktif_mi=unit.aktif_mi,
                    created_by=actor,
                )
                unit_count += 1
                
                for topic in unit.topics.all():
                    new_topic = ResourceTopic.objects.create(
                        unit=new_unit,
                        ad=topic.ad,
                        kod=topic.kod,
                        sira=topic.sira,
                        aciklama=topic.aciklama,
                        aktif_mi=topic.aktif_mi,
                    )
                    topic_count += 1
                    
                    for content in topic.contents.all():
                        ResourceContent.objects.create(
                            topic=new_topic,
                            ad=content.ad,
                            content_type=content.content_type,
                            sira=content.sira,
                            question_count=content.question_count,
                            difficulty=content.difficulty,
                            page_start=content.page_start,
                            page_end=content.page_end,
                            estimated_minutes=content.estimated_minutes,
                            video_url=content.video_url,
                            video_duration=content.video_duration,
                            aciklama=content.aciklama,
                            aktif_mi=content.aktif_mi,
                        )
                        content_count += 1
        
        return Response({
            'success': True,
            'data': {
                'id': new_book.id,
                'ad': new_book.ad,
                'kod': new_book.kod,
            },
            'message': f'Kitap başarıyla kopyalandı: {unit_count} ünite, {topic_count} konu, {content_count} içerik.'
        }, status=status.HTTP_201_CREATED)
    
    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        books = list(queryset)
        attach_resource_book_counts(books)
        serializer = self.get_serializer(books, many=True)
        data = serializer.data
        resp = Response({
            'success': True,
            'data': data,
            'count': len(data),
        })
        resp['Cache-Control'] = 'no-store'
        resp['Vary'] = 'X-Sube-ID, X-Kurum-ID'
        return resp
    
    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        attach_resource_book_counts([instance])
        serializer = self.get_serializer(instance)
        return Response({
            'success': True,
            'data': serializer.data,
        })
    
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            self.perform_create(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Kitap başarıyla oluşturuldu.'
            }, status=status.HTTP_201_CREATED)
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if serializer.is_valid():
            self.perform_update(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Kitap başarıyla güncellendi.'
            })
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        # Öğrenci kaynak ataması varsa (aktif veya geçmiş) silme engellenir —
        # aksi halde CASCADE tüm atama/ilerleme geçmişini kalıcı olarak siler.
        assignment_count = instance.student_assignments.count()
        if assignment_count:
            active_count = instance.student_assignments.filter(is_active=True).count()
            return Response({
                'success': False,
                'error': (
                    f'Bu kaynak silinemez: {assignment_count} öğrenci ataması bağlı '
                    f'({active_count} aktif). Önce atamaları kaldırın veya bu kaynağı '
                    'arşivleyin (pasife alın).'
                ),
                'data': {
                    'assignment_count': assignment_count,
                    'active_assignment_count': active_count,
                },
            }, status=status.HTTP_400_BAD_REQUEST)
        self.perform_destroy(instance)
        return Response({
            'success': True,
            'message': 'Kitap başarıyla silindi.'
        }, status=status.HTTP_200_OK)


class ResourceUnitViewSet(viewsets.ModelViewSet):
    """
    Ünite API ViewSet
    
    list: GET /api/resources/units/
    create: POST /api/resources/units/
    retrieve: GET /api/resources/units/{id}/
    update: PUT /api/resources/units/{id}/
    destroy: DELETE /api/resources/units/{id}/
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsAuthenticatedResourceReadOrAdminWrite]
    queryset = ResourceUnit.objects.select_related('book')
    
    def get_serializer_class(self):
        if self.action == 'retrieve':
            return ResourceUnitDetailSerializer
        if self.action in ['create', 'update', 'partial_update']:
            return ResourceUnitWriteSerializer
        return ResourceUnitSerializer
    
    def get_queryset(self):
        queryset = filter_by_book_kurum_for_request(super().get_queryset(), self.request)
        
        book_id = self.request.query_params.get('book')
        if book_id:
            queryset = queryset.filter(book_id=book_id)
        
        aktif = self.request.query_params.get('aktif')
        if aktif is not None:
            queryset = queryset.filter(aktif_mi=aktif.lower() == 'true')
        
        return queryset.order_by('sira')
    
    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            user = request.user if getattr(request.user, 'is_authenticated', False) else None
            serializer.save(created_by=user)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Ünite başarıyla oluşturuldu.'
            }, status=status.HTTP_201_CREATED)
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if serializer.is_valid():
            self.perform_update(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Ünite başarıyla güncellendi.'
            })
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        from apps.coaching.assignment_manual.content_resolve import (
            assignment_task_count_for_units,
        )
        linked = assignment_task_count_for_units([instance.id])
        if linked:
            return Response({
                'success': False,
                'error': (
                    f'Bu ünite silinemez: {linked} ödev görevi bağlı. '
                    'Önce ilgili ödevleri tamamlayın/silin veya içeriği arşivleyin.'
                ),
                'data': {'assignment_task_count': linked},
            }, status=status.HTTP_400_BAD_REQUEST)
        self.perform_destroy(instance)
        return Response({
            'success': True,
            'message': 'Ünite başarıyla silindi.'
        })

    @action(detail=False, methods=['post'])
    def reorder(self, request):
        """
        Ünite sırasını güncelle
        POST /api/resources/units/reorder/
        Body: { "ordered_ids": [3, 1, 2] }
        """
        ordered_ids = _parse_positive_int_list(request.data.get('ordered_ids'))
        if not ordered_ids:
            return Response({'success': False, 'error': 'Geçerli ordered_ids listesi gerekli.'}, status=status.HTTP_400_BAD_REQUEST)

        allowed_qs = filter_by_book_kurum_for_request(
            ResourceUnit.objects.filter(pk__in=ordered_ids),
            request,
        )
        allowed_ids = set(allowed_qs.values_list('id', flat=True))
        if len(allowed_ids) != len(ordered_ids):
            return Response(
                {'success': False, 'error': 'Bazı üniteler bulunamadı veya erişim yetkiniz yok.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        
        with transaction.atomic():
            for index, unit_id in enumerate(ordered_ids):
                allowed_qs.filter(pk=unit_id).update(sira=index + 1)
        
        return Response({'success': True, 'message': 'Sıralama güncellendi.'})

    @action(detail=False, methods=['get'], url_path='suggest-kod')
    def suggest_kod(self, request):
        """Önerilen ünite kodu — GET /api/resources/units/suggest-kod/?book="""
        book_id = _parse_int(request.query_params.get('book'))
        exclude_raw = request.query_params.get('exclude_id')
        exclude_id = _parse_int(exclude_raw) if exclude_raw else None
        if book_id is None or (exclude_raw and exclude_id is None):
            return Response(
                {'success': False, 'error': 'Geçerli book parametresi gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        book = filter_by_book_kurum_for_request(
            ResourceBook.objects.filter(pk=book_id), request
        ).first()
        if not book:
            return Response({'success': False, 'error': 'Kitap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        kod = generate_unit_kod(
            book,
            exclude_id=exclude_id,
        )
        return Response({'success': True, 'data': {'kod': kod}})

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """
        Üniteyi tüm konuları ve içerikleriyle kopyala.
        POST /api/resources/units/{id}/duplicate/
        Body: { "ad": "...", "kod": "..." }  (kod opsiyonel)
        """
        source = self.get_queryset().prefetch_related(
            Prefetch(
                'topics',
                queryset=ResourceTopic.objects.order_by('sira').prefetch_related(
                    Prefetch(
                        'contents',
                        queryset=ResourceContent.objects.order_by('sira'),
                    )
                ),
            )
        ).filter(pk=pk).first()
        if not source:
            return Response(
                {'success': False, 'error': 'Ünite bulunamadı'},
                status=status.HTTP_404_NOT_FOUND,
            )

        new_ad = (request.data.get('ad') or f'{source.ad} (Kopya)').strip()
        if not new_ad:
            return Response(
                {'success': False, 'error': 'Ünite adı zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_kod = (request.data.get('kod') or '').strip() or generate_unit_kod(source.book)

        if ResourceUnit.objects.filter(book=source.book, kod=new_kod).exists():
            return Response(
                {'success': False, 'error': f'Bu kitapta "{new_kod}" kodu zaten var.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        max_sira = (
            ResourceUnit.objects.filter(book=source.book)
            .aggregate(m=Max('sira'))
            .get('m')
            or 0
        )

        actor = request.user if getattr(request.user, 'is_authenticated', False) else None
        with transaction.atomic():
            new_unit = ResourceUnit.objects.create(
                book=source.book,
                ad=new_ad,
                kod=new_kod,
                sira=max_sira + 1,
                aciklama=source.aciklama,
                aktif_mi=source.aktif_mi,
                created_by=actor,
            )
            topic_count = 0
            content_count = 0
            for topic in source.topics.all():
                new_topic = ResourceTopic.objects.create(
                    unit=new_unit,
                    ad=topic.ad,
                    kod=topic.kod,
                    sira=topic.sira,
                    aciklama=topic.aciklama,
                    aktif_mi=topic.aktif_mi,
                )
                topic_count += 1
                for content in topic.contents.all():
                    ResourceContent.objects.create(
                        topic=new_topic,
                        ad=content.ad,
                        content_type=content.content_type,
                        sira=content.sira,
                        question_count=content.question_count,
                        difficulty=content.difficulty,
                        page_start=content.page_start,
                        page_end=content.page_end,
                        estimated_minutes=content.estimated_minutes,
                        video_url=content.video_url,
                        video_duration=content.video_duration,
                        aciklama=content.aciklama,
                        aktif_mi=content.aktif_mi,
                    )
                    content_count += 1

        return Response(
            {
                'success': True,
                'data': {'id': new_unit.id, 'ad': new_unit.ad, 'kod': new_unit.kod},
                'message': (
                    f'Ünite kopyalandı: {topic_count} konu, {content_count} içerik.'
                ),
            },
            status=status.HTTP_201_CREATED,
        )


class ResourceTopicViewSet(viewsets.ModelViewSet):
    """
    Konu API ViewSet
    
    list: GET /api/resources/topics/
    create: POST /api/resources/topics/
    retrieve: GET /api/resources/topics/{id}/
    update: PUT /api/resources/topics/{id}/
    destroy: DELETE /api/resources/topics/{id}/
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsAuthenticatedResourceReadOrAdminWrite]
    queryset = ResourceTopic.objects.select_related('unit', 'unit__book')
    
    def get_serializer_class(self):
        if self.action == 'retrieve':
            return ResourceTopicDetailSerializer
        if self.action in ['create', 'update', 'partial_update']:
            return ResourceTopicWriteSerializer
        return ResourceTopicSerializer
    
    def get_queryset(self):
        queryset = filter_by_book_kurum_for_request(
            super().get_queryset(), self.request, kurum_lookup='unit__book__kurum_id'
        )
        unit_id = self.request.query_params.get('unit')
        if unit_id:
            queryset = queryset.filter(unit_id=unit_id)
        
        book_id = self.request.query_params.get('book')
        if book_id:
            queryset = queryset.filter(unit__book_id=book_id)
        
        aktif = self.request.query_params.get('aktif')
        if aktif is not None:
            queryset = queryset.filter(aktif_mi=aktif.lower() == 'true')
        
        return queryset.order_by('sira')
    
    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            self.perform_create(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Konu başarıyla oluşturuldu.'
            }, status=status.HTTP_201_CREATED)
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if serializer.is_valid():
            self.perform_update(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'Konu başarıyla güncellendi.'
            })
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        from apps.coaching.assignment_manual.content_resolve import (
            assignment_task_count_for_topics,
        )
        linked = assignment_task_count_for_topics([instance.id])
        if linked:
            return Response({
                'success': False,
                'error': (
                    f'Bu konu silinemez: {linked} ödev görevi bağlı. '
                    'Önce ilgili ödevleri tamamlayın/silin veya içeriği arşivleyin.'
                ),
                'data': {'assignment_task_count': linked},
            }, status=status.HTTP_400_BAD_REQUEST)
        self.perform_destroy(instance)
        return Response({
            'success': True,
            'message': 'Konu başarıyla silindi.'
        })

    @action(detail=False, methods=['post'])
    def reorder(self, request):
        """
        Konu sırasını güncelle
        POST /api/resources/topics/reorder/
        Body: { "ordered_ids": [3, 1, 2] }
        """
        ordered_ids = _parse_positive_int_list(request.data.get('ordered_ids'))
        if not ordered_ids:
            return Response({'success': False, 'error': 'Geçerli ordered_ids listesi gerekli.'}, status=status.HTTP_400_BAD_REQUEST)

        allowed_qs = filter_by_book_kurum_for_request(
            ResourceTopic.objects.filter(pk__in=ordered_ids),
            request,
            kurum_lookup='unit__book__kurum_id',
        )
        allowed_ids = set(allowed_qs.values_list('id', flat=True))
        if len(allowed_ids) != len(ordered_ids):
            return Response(
                {'success': False, 'error': 'Bazı konular bulunamadı veya erişim yetkiniz yok.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        
        with transaction.atomic():
            for index, topic_id in enumerate(ordered_ids):
                allowed_qs.filter(pk=topic_id).update(sira=index + 1)
        
        return Response({'success': True, 'message': 'Sıralama güncellendi.'})

    @action(detail=False, methods=['get'], url_path='suggest-kod')
    def suggest_kod(self, request):
        """Önerilen konu kodu — GET /api/resources/topics/suggest-kod/?unit="""
        unit_id = _parse_int(request.query_params.get('unit'))
        exclude_raw = request.query_params.get('exclude_id')
        exclude_id = _parse_int(exclude_raw) if exclude_raw else None
        if unit_id is None or (exclude_raw and exclude_id is None):
            return Response(
                {'success': False, 'error': 'Geçerli unit parametresi gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        unit = filter_by_book_kurum_for_request(
            ResourceUnit.objects.filter(pk=unit_id), request
        ).first()
        if not unit:
            return Response({'success': False, 'error': 'Ünite bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        kod = generate_topic_kod(
            unit,
            exclude_id=exclude_id,
        )
        return Response({'success': True, 'data': {'kod': kod}})

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """
        Konuyu tüm içerikleriyle kopyala.
        POST /api/resources/topics/{id}/duplicate/
        Body: { "ad": "...", "kod": "..." }  (kod opsiyonel)
        """
        source = self.get_queryset().prefetch_related(
            Prefetch(
                'contents',
                queryset=ResourceContent.objects.order_by('sira'),
            )
        ).filter(pk=pk).first()
        if not source:
            return Response(
                {'success': False, 'error': 'Konu bulunamadı'},
                status=status.HTTP_404_NOT_FOUND,
            )

        new_ad = (request.data.get('ad') or f'{source.ad} (Kopya)').strip()
        if not new_ad:
            return Response(
                {'success': False, 'error': 'Konu adı zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_kod = (request.data.get('kod') or '').strip() or generate_topic_kod(source.unit)

        if ResourceTopic.objects.filter(unit=source.unit, kod=new_kod).exists():
            return Response(
                {'success': False, 'error': f'Bu ünitede "{new_kod}" kodu zaten var.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        max_sira = (
            ResourceTopic.objects.filter(unit=source.unit)
            .aggregate(m=Max('sira'))
            .get('m')
            or 0
        )

        with transaction.atomic():
            new_topic = ResourceTopic.objects.create(
                unit=source.unit,
                ad=new_ad,
                kod=new_kod,
                sira=max_sira + 1,
                aciklama=source.aciklama,
                aktif_mi=source.aktif_mi,
            )
            content_count = 0
            for content in source.contents.all():
                ResourceContent.objects.create(
                    topic=new_topic,
                    ad=content.ad,
                    content_type=content.content_type,
                    sira=content.sira,
                    question_count=content.question_count,
                    difficulty=content.difficulty,
                    page_start=content.page_start,
                    page_end=content.page_end,
                    estimated_minutes=content.estimated_minutes,
                    video_url=content.video_url,
                    video_duration=content.video_duration,
                    aciklama=content.aciklama,
                    aktif_mi=content.aktif_mi,
                )
                content_count += 1

        return Response(
            {
                'success': True,
                'data': {'id': new_topic.id, 'ad': new_topic.ad, 'kod': new_topic.kod},
                'message': f'Konu kopyalandı: {content_count} içerik.',
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'], url_path='move')
    def move(self, request, pk=None):
        """
        Konuyu (içerikleriyle) başka üniteye taşı veya kopyala.
        POST /api/resources/topics/{id}/move/
        Body: { "target_unit_id": N, "mode": "move"|"copy" }
        """
        mode = (request.data.get('mode') or 'move').strip().lower()
        if mode not in ('move', 'copy'):
            return Response(
                {'success': False, 'error': 'mode "move" veya "copy" olmalı.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        topic = resolve_topic_for_structure(request, pk)
        if not topic:
            return Response(
                {'success': False, 'error': 'Konu bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )
        # İçerikleri sıra ile yükle (move/copy)
        topic = (
            ResourceTopic.objects.filter(pk=topic.pk)
            .select_related('unit', 'unit__book')
            .prefetch_related(
                Prefetch(
                    'contents',
                    queryset=ResourceContent.objects.order_by('sira'),
                )
            )
            .first()
        )

        try:
            target_unit_id = int(request.data.get('target_unit_id'))
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'target_unit_id gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if mode == 'move' and target_unit_id == topic.unit_id:
            return Response(
                {'success': False, 'error': 'Konu zaten bu ünitede.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        target_unit = resolve_unit_for_structure(request, target_unit_id)
        if not target_unit:
            return Response(
                {'success': False, 'error': 'Hedef ünite bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if target_unit.book_id != topic.unit.book_id:
            return Response(
                {'success': False, 'error': 'Konu yalnızca aynı kitap içindeki üniteye taşınabilir / kopyalanabilir.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        max_sira = (
            ResourceTopic.objects.filter(unit=target_unit)
            .aggregate(m=Max('sira'))
            .get('m')
            or 0
        )

        with transaction.atomic():
            if mode == 'copy':
                new_kod = topic.kod
                if ResourceTopic.objects.filter(unit=target_unit, kod=new_kod).exists():
                    new_kod = generate_topic_kod(target_unit)
                new_topic = ResourceTopic.objects.create(
                    unit=target_unit,
                    ad=topic.ad,
                    kod=new_kod,
                    sira=max_sira + 1,
                    aciklama=topic.aciklama,
                    aktif_mi=topic.aktif_mi,
                )
                content_count = 0
                for content in topic.contents.all():
                    ResourceContent.objects.create(
                        topic=new_topic,
                        sira=content.sira,
                        **_content_copy_fields(content),
                    )
                    content_count += 1
                result_topic = new_topic
                message = (
                    f'Konu "{target_unit.ad}" ünitesine kopyalandı'
                    f' ({content_count} içerik).'
                )
                status_code = status.HTTP_201_CREATED
            else:
                new_kod = topic.kod
                if ResourceTopic.objects.filter(unit=target_unit, kod=new_kod).exclude(pk=topic.pk).exists():
                    new_kod = generate_topic_kod(target_unit)
                topic.unit = target_unit
                topic.kod = new_kod
                topic.sira = max_sira + 1
                topic.save(update_fields=['unit', 'kod', 'sira', 'updated_at'])
                result_topic = topic
                message = f'Konu "{target_unit.ad}" ünitesine taşındı.'
                status_code = status.HTTP_200_OK

        return Response({
            'success': True,
            'data': {
                'id': result_topic.id,
                'ad': result_topic.ad,
                'kod': result_topic.kod,
                'unit_id': target_unit.id,
                'sira': result_topic.sira,
                'mode': mode,
            },
            'message': message,
        }, status=status_code)

    @action(detail=False, methods=['post'], url_path='group-contents')
    def group_contents(self, request):
        """
        Seçili içerikleri yeni konuya taşı; yeni konu seçimin yapıldığı
        (en küçük sira'lı) konunun hemen altına eklenir.
        POST /api/resources/topics/group-contents/
        Body: { "content_ids": [...], "ad": "...", "kod": "" }
        """
        raw_ids = request.data.get('content_ids') or []
        try:
            content_ids = [int(x) for x in raw_ids]
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz content_ids.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not content_ids:
            return Response(
                {'success': False, 'error': 'content_ids gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        new_ad = (request.data.get('ad') or '').strip()
        if not new_ad:
            return Response(
                {'success': False, 'error': 'Konu adı zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        contents = contents_accessible_for_request(request, content_ids)
        if not contents:
            return Response(
                {
                    'success': False,
                    'error': (
                        'Seçilen içerikler bulunamadı veya erişim yok. '
                        'Sayfayı yenileyip tekrar deneyin.'
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        unit_ids = {c.topic.unit_id for c in contents}
        if len(unit_ids) != 1:
            return Response(
                {'success': False, 'error': 'Seçilen içerikler aynı ünite içinde olmalıdır.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        unit = contents[0].topic.unit

        # Önceki konu = seçilen içeriklerin konularından en küçük sira'lı
        topics = sorted(
            {c.topic_id: c.topic for c in contents}.values(),
            key=lambda t: (t.sira, t.id),
        )
        after_topic = topics[0]

        new_kod = (request.data.get('kod') or '').strip() or generate_topic_kod(unit)
        if ResourceTopic.objects.filter(unit=unit, kod=new_kod).exists():
            return Response(
                {'success': False, 'error': f'Bu ünitede "{new_kod}" kodu zaten var.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            ResourceTopic.objects.filter(
                unit=unit,
                sira__gte=after_topic.sira + 1,
            ).update(sira=F('sira') + 1)

            new_topic = ResourceTopic.objects.create(
                unit=unit,
                ad=new_ad,
                kod=new_kod,
                sira=after_topic.sira + 1,
                aktif_mi=True,
            )

            moved_ids = []
            for index, content in enumerate(contents, start=1):
                content.topic = new_topic
                content.sira = index
                content.save(update_fields=['topic', 'sira', 'updated_at'])
                moved_ids.append(content.id)

        return Response(
            {
                'success': True,
                'data': {
                    'id': new_topic.id,
                    'ad': new_topic.ad,
                    'kod': new_topic.kod,
                    'sira': new_topic.sira,
                    'unit_id': unit.id,
                    'moved_ids': moved_ids,
                },
                'message': f'{len(moved_ids)} içerik yeni konuya taşındı.',
            },
            status=status.HTTP_201_CREATED,
        )


class ResourceContentViewSet(viewsets.ModelViewSet):
    """
    İçerik API ViewSet
    
    list: GET /api/resources/contents/
    create: POST /api/resources/contents/
    retrieve: GET /api/resources/contents/{id}/
    update: PUT /api/resources/contents/{id}/
    destroy: DELETE /api/resources/contents/{id}/
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated, IsAuthenticatedResourceReadOrAdminWrite]
    queryset = ResourceContent.objects.select_related('topic', 'topic__unit', 'topic__unit__book')
    
    def get_serializer_class(self):
        if self.action in ['create', 'update', 'partial_update']:
            return ResourceContentWriteSerializer
        return ResourceContentSerializer
    
    def get_queryset(self):
        queryset = filter_by_book_kurum_for_request(
            super().get_queryset(), self.request, kurum_lookup='topic__unit__book__kurum_id'
        )
        topic_id = self.request.query_params.get('topic')
        if topic_id:
            queryset = queryset.filter(topic_id=topic_id)
        
        unit_id = self.request.query_params.get('unit')
        if unit_id:
            queryset = queryset.filter(topic__unit_id=unit_id)
        
        book_id = self.request.query_params.get('book')
        if book_id:
            queryset = queryset.filter(topic__unit__book_id=book_id)
        
        content_type = self.request.query_params.get('content_type')
        if content_type:
            queryset = queryset.filter(content_type=content_type)
        
        aktif = self.request.query_params.get('aktif')
        if aktif is not None:
            queryset = queryset.filter(aktif_mi=aktif.lower() == 'true')
        
        return queryset.order_by('sira')
    
    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        return Response({
            'success': True,
            'data': response.data
        })
    
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            self.perform_create(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'İçerik başarıyla oluşturuldu.'
            }, status=status.HTTP_201_CREATED)
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if serializer.is_valid():
            self.perform_update(serializer)
            return Response({
                'success': True,
                'data': serializer.data,
                'message': 'İçerik başarıyla güncellendi.'
            })
        return Response({
            'success': False,
            'error': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)
    
    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        from apps.coaching.assignment_manual.content_resolve import (
            assignment_task_count_for_contents,
        )
        linked = assignment_task_count_for_contents([instance.id])
        if linked:
            return Response({
                'success': False,
                'error': (
                    f'Bu içerik silinemez: {linked} ödev görevi bağlı. '
                    'Önce ilgili ödevleri tamamlayın/silin veya içeriği pasife alın.'
                ),
                'data': {'assignment_task_count': linked},
            }, status=status.HTTP_400_BAD_REQUEST)
        self.perform_destroy(instance)
        return Response({
            'success': True,
            'message': 'İçerik başarıyla silindi.'
        })

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """
        İçeriği (test vb.) hemen altına kopyala; ad numarasını +1 yap.
        POST /api/resources/contents/{id}/duplicate/
        Body opsiyonel: { "ad": "Test-2" }
        """
        with transaction.atomic():
            source = (
                self.get_queryset()
                .select_for_update()
                .filter(pk=pk)
                .first()
            )
            if not source:
                return Response(
                    {'success': False, 'error': 'İçerik bulunamadı'},
                    status=status.HTTP_404_NOT_FOUND,
                )

            new_ad = (request.data.get('ad') or '').strip()
            if not new_ad:
                new_ad = next_incremented_content_name(source.ad)

            # Kaynakın altındaki tüm içerikleri bir sıra kaydır
            ResourceContent.objects.filter(
                topic_id=source.topic_id,
                sira__gt=source.sira,
            ).update(sira=F('sira') + 1)

            new_content = ResourceContent.objects.create(
                topic=source.topic,
                ad=new_ad,
                content_type=source.content_type,
                sira=source.sira + 1,
                question_count=source.question_count,
                difficulty=source.difficulty,
                page_start=source.page_start,
                page_end=source.page_end,
                estimated_minutes=source.estimated_minutes,
                video_url=source.video_url,
                video_duration=source.video_duration,
                aciklama=source.aciklama,
                aktif_mi=source.aktif_mi,
            )

        return Response(
            {
                'success': True,
                'data': ResourceContentSerializer(new_content).data,
                'message': f'Çoğaltıldı: {new_content.ad}',
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=['get'], url_path='next-test-batch')
    def next_test_batch(self, request):
        """
        Toplu test adlandırma önizlemesi
        GET /api/resources/contents/next-test-batch/?topic=&count=&mode=numbered|series&prefix=&start=auto|7
        """
        topic_id = request.query_params.get('topic')
        if not topic_id:
            return Response(
                {'success': False, 'error': 'topic parametresi gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        topic = filter_by_book_kurum_for_request(
            ResourceTopic.objects.filter(pk=topic_id), request, kurum_lookup='unit__book__kurum_id'
        ).first()
        if not topic:
            return Response({'success': False, 'error': 'Konu bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        mode = request.query_params.get('mode', 'numbered')
        prefix = request.query_params.get('prefix', '')
        start = request.query_params.get('start', 'auto')
        try:
            count = int(request.query_params.get('count', '1'))
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz count parametresi.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            batch = build_test_batch(
                int(topic_id),
                mode=mode,
                prefix=prefix,
                count=count,
                start=start,
            )
        except ValueError as exc:
            return Response({'success': False, 'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response({'success': True, 'data': batch})

    @action(detail=False, methods=['post'], url_path='bulk-transfer')
    def bulk_transfer(self, request):
        """
        Seçili içerikleri başka konuya kopyala veya taşı.
        POST /api/resources/contents/bulk-transfer/
        Body: { "content_ids": [...], "target_topic_id": N, "mode": "copy"|"move" }
        """
        raw_ids = request.data.get('content_ids') or []
        try:
            content_ids = [int(x) for x in raw_ids]
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz content_ids.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not content_ids:
            return Response(
                {'success': False, 'error': 'content_ids gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        mode = (request.data.get('mode') or '').strip().lower()
        if mode not in ('copy', 'move'):
            return Response(
                {'success': False, 'error': 'mode "copy" veya "move" olmalı.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            target_topic_id = int(request.data.get('target_topic_id'))
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'target_topic_id gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        target_topic = resolve_topic_for_structure(request, target_topic_id)
        if not target_topic:
            return Response(
                {'success': False, 'error': 'Hedef konu bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        contents = contents_accessible_for_request(request, content_ids)
        if not contents:
            return Response(
                {
                    'success': False,
                    'error': (
                        'Seçilen içerikler bulunamadı veya erişim yok. '
                        'Sayfayı yenileyip tekrar deneyin.'
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        book_ids = {c.topic.unit.book_id for c in contents}
        book_ids.add(target_topic.unit.book_id)
        if len(book_ids) != 1:
            return Response(
                {'success': False, 'error': 'İçerikler ve hedef konu aynı kitapta olmalıdır.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            max_sira = (
                ResourceContent.objects.filter(topic=target_topic)
                .aggregate(m=Max('sira'))
                .get('m')
                or 0
            )
            result_ids = []
            if mode == 'copy':
                for index, source in enumerate(contents, start=1):
                    created = ResourceContent.objects.create(
                        topic=target_topic,
                        sira=max_sira + index,
                        **_content_copy_fields(source),
                    )
                    result_ids.append(created.id)
            else:
                for index, source in enumerate(contents, start=1):
                    source.topic = target_topic
                    source.sira = max_sira + index
                    source.save(update_fields=['topic', 'sira', 'updated_at'])
                    result_ids.append(source.id)

        verb = 'kopyalandı' if mode == 'copy' else 'taşındı'
        return Response({
            'success': True,
            'data': {
                'mode': mode,
                'target_topic_id': target_topic.id,
                'ids': result_ids,
            },
            'message': f'{len(result_ids)} içerik {verb}.',
        })

    @action(detail=False, methods=['post'], url_path='bulk-delete')
    def bulk_delete(self, request):
        """
        Seçili içerikleri toplu sil.
        POST /api/resources/contents/bulk-delete/
        Body: { "content_ids": [...] }
        """
        raw_ids = request.data.get('content_ids') or []
        try:
            content_ids = [int(x) for x in raw_ids]
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz content_ids.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not content_ids:
            return Response(
                {'success': False, 'error': 'content_ids gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        contents = contents_accessible_for_request(request, content_ids)
        if not contents:
            return Response(
                {
                    'success': False,
                    'error': (
                        'Seçilen içerikler bulunamadı veya erişim yok. '
                        'Sayfayı yenileyip tekrar deneyin.'
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        found_ids = [c.id for c in contents]

        from apps.coaching.assignment_manual.content_resolve import (
            assignment_task_count_for_contents,
        )
        linked = assignment_task_count_for_contents(found_ids)
        if linked:
            return Response({
                'success': False,
                'error': (
                    f'Seçilen içerikler silinemez: {linked} ödev görevi bağlı. '
                    'Önce ilgili ödevleri tamamlayın/silin veya içeriği pasife alın.'
                ),
                'data': {'assignment_task_count': linked},
            }, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            deleted_count, _ = ResourceContent.objects.filter(pk__in=found_ids).delete()

        return Response({
            'success': True,
            'data': {'deleted_count': deleted_count, 'ids': found_ids},
            'message': f'{deleted_count} içerik silindi.',
        })

    @action(detail=False, methods=['post'], url_path='bulk-prefix-name')
    def bulk_prefix_name(self, request):
        """
        Seçili içeriklere ön başlık ekle.
        POST /api/resources/contents/bulk-prefix-name/
        Body: {
          "content_ids": [...],
          "prefix": "Cümlede Anlam",
          "with_number": false,
          "start_number": 1
        }
        Sonuç: "Cümlede Anlam/Test-13" veya "Cümlede Anlam 1/Test-13"
        Mevcut addaki son "/" sonrası kısım korunur (yeniden ön başlık uygulanabilir).
        """
        raw_ids = request.data.get('content_ids') or []
        try:
            content_ids = [int(x) for x in raw_ids]
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz content_ids.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not content_ids:
            return Response(
                {'success': False, 'error': 'content_ids gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        prefix = (request.data.get('prefix') or '').strip()
        if not prefix:
            return Response(
                {'success': False, 'error': 'Ön başlık zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if '/' in prefix:
            return Response(
                {'success': False, 'error': 'Ön başlıkta "/" kullanılamaz.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with_number = bool(request.data.get('with_number'))
        try:
            start_number = int(request.data.get('start_number') or 1)
        except (TypeError, ValueError):
            return Response(
                {'success': False, 'error': 'Geçersiz başlangıç numarası.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if with_number and start_number < 0:
            return Response(
                {'success': False, 'error': 'Başlangıç numarası 0 veya pozitif olmalı.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        contents = contents_accessible_for_request(request, content_ids)
        if not contents:
            return Response(
                {
                    'success': False,
                    'error': (
                        'Seçilen içerikler bulunamadı veya erişim yok. '
                        'Sayfayı yenileyip tekrar deneyin.'
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        updated = []
        with transaction.atomic():
            for index, content in enumerate(contents):
                base = (content.ad or '').strip()
                if '/' in base:
                    base = base.rsplit('/', 1)[-1].strip()
                if not base:
                    base = content.ad or 'İçerik'
                if with_number:
                    new_ad = f'{prefix} {start_number + index}/{base}'
                else:
                    new_ad = f'{prefix}/{base}'
                if len(new_ad) > 200:
                    return Response(
                        {'success': False, 'error': f'Ad çok uzun: {new_ad[:60]}…'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                content.ad = new_ad
                content.save(update_fields=['ad', 'updated_at'])
                updated.append({'id': content.id, 'ad': new_ad})

        return Response({
            'success': True,
            'data': {'items': updated, 'count': len(updated)},
            'message': f'{len(updated)} içeriğe ön başlık eklendi.',
        })

    @action(detail=False, methods=['post'])
    def reorder(self, request):
        """
        İçerik sırasını güncelle
        POST /api/resources/contents/reorder/
        Body: { "ordered_ids": [3, 1, 2] }
        """
        ordered_ids = _parse_positive_int_list(request.data.get('ordered_ids'))
        if not ordered_ids:
            return Response({'success': False, 'error': 'Geçerli ordered_ids listesi gerekli.'}, status=status.HTTP_400_BAD_REQUEST)

        allowed_qs = filter_by_book_kurum_for_request(
            ResourceContent.objects.filter(pk__in=ordered_ids),
            request,
            kurum_lookup='topic__unit__book__kurum_id',
        )
        allowed_ids = set(allowed_qs.values_list('id', flat=True))
        if len(allowed_ids) != len(ordered_ids):
            return Response(
                {'success': False, 'error': 'Bazı içerikler bulunamadı veya erişim yetkiniz yok.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        
        with transaction.atomic():
            for index, content_id in enumerate(ordered_ids):
                allowed_qs.filter(pk=content_id).update(sira=index + 1)
        
        return Response({'success': True, 'message': 'Sıralama güncellendi.'})

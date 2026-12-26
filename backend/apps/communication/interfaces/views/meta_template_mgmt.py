"""
Yerel WhatsApp Meta şablon CRUD + submit/resync/refresh/resubmit.
"""
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.communication.application.academic_schedule_template_seed import (
    AcademicScheduleTemplateSeedService,
)
from apps.communication.application.kutuphane_yoklama_template_seed import (
    KutuphaneYoklamaTemplateSeedService,
)
from apps.communication.application.sinif_yoklama_template_seed import (
    SinifYoklamaTemplateSeedService,
)
from apps.communication.application.ozel_ders_template_seed import (
    OzelDersTemplateSeedService,
)
from apps.communication.application.kayit_sozlesme_template_seed import (
    KayitSozlesmeTemplateSeedService,
)
from apps.communication.application.sinav_template_seed import (
    SinavTemplateSeedService,
)
from apps.communication.application.campaign_duyuru_template_seed import (
    CampaignDuyuruTemplateSeedService,
)
from apps.communication.application.personal_chat_template_seed import (
    PersonalChatTemplateSeedService,
)
from apps.communication.application.meta_template_service import (
    MetaTemplateService,
    MetaTemplateServiceError,
)
from apps.communication.interfaces.serializers.meta_template import (
    WhatsAppMetaTemplateCloneSerializer,
    WhatsAppMetaTemplateSerializer,
    WhatsAppMetaTemplateWriteSerializer,
)
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.permissions import CommunicationConfigPermission, CommunicationModulePermission


def _err(exc: MetaTemplateServiceError):
    return Response({'error': exc.message}, status=exc.status_code)


def _parse_bool(value, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    raw = str(value).strip().lower()
    if raw in ('1', 'true', 'yes', 'on'):
        return True
    if raw in ('0', 'false', 'no', 'off', ''):
        return False
    return default


def _assert_account_sube_access(request, kurum_id: int, sube_id, account_id):
    """Hesap bu kuruma ait mi ve kullanıcı bu şube/rol ile erişebilir mi."""
    import uuid as _uuid

    from apps.communication.application.account_resolver import AccountResolver
    from apps.communication.infrastructure.repository import ChannelConfigRepository

    if not account_id:
        return None, None
    try:
        _uuid.UUID(str(account_id))
    except (ValueError, TypeError):
        return None, Response({'error': 'channel_config_id geçersiz UUID.'}, status=status.HTTP_400_BAD_REQUEST)
    account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
    if account is None:
        return None, Response({'error': 'WhatsApp hesabı bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    if not AccountResolver.user_can_access_account(request.user, account, sube_id):
        return None, Response(
            {'error': 'Bu WhatsApp hesabına bu şube/rol ile erişim yetkiniz yok.'},
            status=status.HTTP_403_FORBIDDEN,
        )
    return account, None


def _validate_example_media_magic(upload, suffix: str) -> bool:
    """Örnek medya dosyasının ilk baytlarının uzantıyla eşleştiğini doğrular."""
    pos = None
    try:
        if hasattr(upload, 'tell'):
            pos = upload.tell()
        if hasattr(upload, 'seek'):
            upload.seek(0)
        head = upload.read(16) or b''
    finally:
        if hasattr(upload, 'seek'):
            upload.seek(pos or 0)
    if suffix == '.pdf':
        return head.startswith(b'%PDF-')
    if suffix == '.png':
        return head.startswith(b'\x89PNG\r\n\x1a\n')
    if suffix in ('.jpg', '.jpeg'):
        return head.startswith(b'\xff\xd8\xff')
    if suffix == '.mp4':
        return len(head) >= 12 and head[4:8] == b'ftyp'
    return False


class MetaTemplateListCreateView(APIView):
    def get_permissions(self):
        if self.request.method == 'GET':
            return [CommunicationModulePermission()]
        return [CommunicationConfigPermission()]

    def get(self, request):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account_id = (
            request.query_params.get('account_id')
            or request.query_params.get('channel_config_id')
        )
        if account_id:
            import uuid as _uuid

            try:
                _uuid.UUID(str(account_id))
            except (ValueError, TypeError):
                return Response({'error': 'account_id geçersiz UUID.'}, status=status.HTTP_400_BAD_REQUEST)
        include_shared = request.query_params.get('include_shared_waba', '1') not in (
            '0', 'false', 'False', 'no',
        )
        dedupe = request.query_params.get('dedupe', '1') not in (
            '0', 'false', 'False', 'no',
        )
        qs = MetaTemplateService.list_templates(
            kurum_id,
            channel_config_id=account_id,
            status=request.query_params.get('status') or None,
            meta_category=request.query_params.get('meta_category') or None,
            language=request.query_params.get('language') or None,
            search=request.query_params.get('search') or None,
            approved_only=request.query_params.get('approved_only') in ('1', 'true', 'True'),
            usage=request.query_params.get('usage') or None,
            usage_exact=request.query_params.get('usage_exact') in ('1', 'true', 'True'),
            template_group=request.query_params.get('template_group') or None,
            include_shared_waba=include_shared,
            dedupe=dedupe,
        )
        qs = MetaTemplateService.restrict_qs_to_sube(qs, kurum_id, _sube_id, user=request.user)
        items = list(qs)
        from apps.communication.application.notification_binding_service import (
            bulk_list_meta_template_binding_usages,
        )

        usages_map = bulk_list_meta_template_binding_usages([tpl.id for tpl in items])
        shared_ids = (
            MetaTemplateService.shared_account_ids(kurum_id, account_id)
            if account_id else []
        )
        return Response({
            'templates': WhatsAppMetaTemplateSerializer(
                items, many=True, context={'meta_usages_map': usages_map},
            ).data,
            'total': len(items),
            'shared_waba_account_ids': [str(i) for i in shared_ids],
            'shared_waba_account_count': len(shared_ids),
        })

    def post(self, request):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        ser = WhatsAppMetaTemplateWriteSerializer(data=request.data)
        if not ser.is_valid():
            return Response(
                {'error': 'Geçersiz veri.', 'details': ser.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = ser.validated_data
        account_id = data.get('channel_config_id') or request.data.get('channel_config_id')
        if not account_id:
            return Response(
                {'error': 'channel_config_id zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        _acct, acct_err = _assert_account_sube_access(request, kurum_id, _sube_id, account_id)
        if acct_err:
            return acct_err
        from django.core.exceptions import ValidationError
        from django.db import transaction

        pairing = None
        try:
            with transaction.atomic():
                tpl = MetaTemplateService.create_draft(
                    kurum_id,
                    channel_config_id=account_id,
                    name=data.get('name') or '',
                    language=data.get('language') or 'tr',
                    meta_category=data.get('meta_category'),
                    body_named=data.get('body_named') or '',
                    header_json=data.get('header_json') or {},
                    footer_text=data.get('footer_text') or '',
                    buttons_json=data.get('buttons_json') or [],
                    usage_scope=data.get('usage_scope'),
                    template_group=data.get('template_group') or '',
                    campaign_audience=data.get('campaign_audience') or '',
                    campaign_family=data.get('campaign_family') or '',
                    example_values_json=data.get('example_values_json') or {},
                    user=request.user,
                )
                if data.get('also_create_app_template'):
                    from apps.communication.application.template_pairing_service import (
                        PAIRING_INFO,
                        TemplatePairingService,
                    )
                    from apps.communication.interfaces.serializers.template import (
                        MessageTemplateSerializer,
                    )

                    app_tpl = TemplatePairingService.create_app_from_meta(
                        tpl,
                        sube_id=_sube_id,
                        user=request.user,
                        category=(data.get('app_template_category') or '').strip() or None,
                        audience_scope=(
                            data.get('app_template_audience_scope') or ''
                        ).strip() or None,
                        display_name=(data.get('app_template_name') or '').strip() or None,
                    )
                    pairing = {
                        'app_template': MessageTemplateSerializer(app_tpl).data,
                        'info': PAIRING_INFO,
                    }
        except MetaTemplateServiceError as exc:
            return _err(exc)
        except ValidationError as exc:
            return Response(
                {'error': f'Şablon çifti oluşturulamadı (tüm işlemler geri alındı): {exc}'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        payload = WhatsAppMetaTemplateSerializer(tpl).data
        if pairing:
            payload['pairing'] = pairing
            payload['info'] = pairing['info']
        else:
            from apps.communication.application.template_pairing_service import PAIRING_INFO
            payload['info'] = (
                f'{PAIRING_INFO} İsterseniz uygulama şablonları ekranından Meta karşılığı bağlayabilirsiniz.'
            )
        return Response(payload, status=status.HTTP_201_CREATED)


class MetaTemplateDetailView(APIView):
    def get_permissions(self):
        if self.request.method == 'GET':
            return [CommunicationModulePermission()]
        return [CommunicationConfigPermission()]

    def get(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        return Response(WhatsAppMetaTemplateSerializer(tpl).data)

    def patch(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        ser = WhatsAppMetaTemplateWriteSerializer(data=request.data, partial=True)
        if not ser.is_valid():
            return Response(
                {'error': 'Geçersiz veri.', 'details': ser.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = ser.validated_data
        from django.db import transaction

        editable = {
            key: data.get(key)
            for key in (
                'name', 'language', 'meta_category', 'body_named',
                'header_json', 'footer_text', 'buttons_json',
                'example_values_json',
            )
            if key in request.data
        }
        usage_touched = 'usage_scope' in request.data
        try:
            with transaction.atomic():
                if editable:
                    tpl = MetaTemplateService.update_draft(tpl, **editable)
                if usage_touched:
                    MetaTemplateService.set_usage_scope(tpl, data.get('usage_scope'))
                    tpl.refresh_from_db()
                if 'template_group' in request.data:
                    tpl = MetaTemplateService.set_template_group(tpl, data.get('template_group') or '')
                if 'campaign_audience' in request.data or 'campaign_family' in request.data:
                    tpl = MetaTemplateService.set_campaign_tags(
                        tpl,
                        campaign_audience=(
                            data.get('campaign_audience')
                            if 'campaign_audience' in request.data
                            else None
                        ),
                        campaign_family=(
                            data.get('campaign_family')
                            if 'campaign_family' in request.data
                            else None
                        ),
                    )
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(WhatsAppMetaTemplateSerializer(tpl).data)

    def delete(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        delete_on_meta = request.query_params.get('delete_on_meta') in ('1', 'true', 'True')
        try:
            result = MetaTemplateService.delete_local(tpl, delete_on_meta=delete_on_meta)
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response({'success': True, **result})


class MetaTemplateSubmitView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        try:
            tpl = MetaTemplateService.submit(tpl)
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(WhatsAppMetaTemplateSerializer(tpl).data)


class MetaTemplateResubmitView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        try:
            tpl = MetaTemplateService.resubmit(tpl)
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(WhatsAppMetaTemplateSerializer(tpl).data)


class MetaTemplateRefreshStatusView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        try:
            tpl = MetaTemplateService.refresh_status(tpl)
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(WhatsAppMetaTemplateSerializer(tpl).data)


class MetaTemplateCloneView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, template_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=_sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        ser = WhatsAppMetaTemplateCloneSerializer(data=request.data)
        if not ser.is_valid():
            return Response(
                {'error': 'Geçersiz veri.', 'details': ser.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            clone = MetaTemplateService.clone_as_draft(
                tpl,
                new_name=ser.validated_data['new_name'],
                user=request.user,
            )
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(
            WhatsAppMetaTemplateSerializer(clone).data,
            status=status.HTTP_201_CREATED,
        )


class MetaTemplateBulkDeleteView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        raw_ids = request.data.get('ids') or request.data.get('template_ids') or []
        if not isinstance(raw_ids, list) or not raw_ids:
            return Response(
                {'error': 'Silinecek şablon id listesi gerekli.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        delete_on_meta = _parse_bool(request.data.get('delete_on_meta'), False)
        try:
            result = MetaTemplateService.bulk_delete(
                kurum_id,
                raw_ids,
                delete_on_meta=delete_on_meta,
                sube_id=sube_id,
                user=request.user,
            )
        except MetaTemplateServiceError as exc:
            return _err(exc)
        return Response(result)


class MetaTemplateCreateAppView(APIView):
    """Mevcut Meta şablonundan uygulama şablonu oluştur (tekil)."""

    permission_classes = [CommunicationConfigPermission]

    def post(self, request, template_id):
        from django.core.exceptions import ValidationError

        from apps.communication.application.template_pairing_service import (
            PAIRING_INFO,
            TemplatePairingService,
        )
        from apps.communication.interfaces.serializers.template import (
            MessageTemplateSerializer,
        )

        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        tpl = MetaTemplateService.get_scoped(kurum_id, template_id, sube_id=sube_id, user=request.user)
        if not tpl:
            return Response({'error': 'Şablon bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        try:
            app = TemplatePairingService.create_app_from_meta(
                tpl,
                sube_id=sube_id,
                user=request.user,
                category=(request.data.get('category') or '').strip() or None,
                audience_scope=(request.data.get('audience_scope') or '').strip() or None,
                display_name=(request.data.get('name') or '').strip() or None,
            )
        except ValidationError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {
                'success': True,
                'info': PAIRING_INFO,
                'app_template': MessageTemplateSerializer(app).data,
                'meta_template': WhatsAppMetaTemplateSerializer(tpl).data,
            },
            status=status.HTTP_201_CREATED,
        )


class MetaTemplateImportAppBulkView(APIView):
    """Eşleşmeyen tüm Meta şablonlarını uygulama şablonlarına aktar."""

    permission_classes = [CommunicationConfigPermission]

    def post(self, request):
        from apps.communication.application.template_pairing_service import (
            TemplatePairingService,
        )

        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        acct_id = request.data.get('channel_config_id') or request.data.get('account_id')
        if acct_id:
            _acct, acct_err = _assert_account_sube_access(request, kurum_id, sube_id, acct_id)
            if acct_err:
                return acct_err
        from django.core.exceptions import PermissionDenied

        from apps.communication.application.template_audience import assert_can_write_template
        from apps.communication.domain.enums import TemplateAudienceScope

        target_scope = (request.data.get('audience_scope') or '').strip() or TemplateAudienceScope.GENEL
        try:
            assert_can_write_template(request.user, target_scope)
        except PermissionDenied as exc:
            return Response({'error': str(exc)}, status=status.HTTP_403_FORBIDDEN)
        result = TemplatePairingService.import_unpaired_meta_templates(
            kurum_id,
            sube_id=sube_id,
            user=request.user,
            channel_config_id=acct_id,
            category=(request.data.get('category') or '').strip() or None,
            audience_scope=target_scope,
        )
        return Response(result)


class MetaTemplateExampleMediaUploadView(APIView):
    """Template header örneği için Meta media upload — example_handle döner."""

    permission_classes = [CommunicationConfigPermission]

    def post(self, request):
        import tempfile
        import os

        from apps.communication.infrastructure.channels.whatsapp_cloud import WhatsAppCloudClient
        from apps.communication.infrastructure.repository import ChannelConfigRepository

        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account_id = request.data.get('channel_config_id') or request.query_params.get('account_id')
        upload = request.FILES.get('file')
        if not upload:
            return Response({'error': 'file zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)
        account = None
        if account_id:
            account, acct_err = _assert_account_sube_access(request, kurum_id, _sube_id, account_id)
            if acct_err:
                return acct_err
        if account is None:
            account = ChannelConfigRepository.get_whatsapp_config(kurum_id)
        if not account:
            return Response({'error': 'WhatsApp hesabı bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        mime = (upload.content_type or 'application/octet-stream').split(';')[0].strip().lower()
        suffix = os.path.splitext(upload.name or '')[1].lower()
        allowed = {'.pdf', '.png', '.jpg', '.jpeg', '.mp4'}
        if suffix not in allowed:
            return Response(
                {'error': 'Desteklenmeyen dosya türü. PDF, PNG, JPG veya MP4 kullanın.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        max_bytes = 5 * 1024 * 1024 if suffix in {'.png', '.jpg', '.jpeg'} else (
            16 * 1024 * 1024 if suffix == '.mp4' else 100 * 1024 * 1024
        )
        if (upload.size or 0) <= 0:
            return Response(
                {'error': 'Boş dosya yüklenemez.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if (upload.size or 0) > max_bytes:
            return Response(
                {'error': f'Dosya boyutu Meta sınırı olan {max_bytes // (1024 * 1024)} MB değerini aşıyor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not _validate_example_media_magic(upload, suffix):
            return Response(
                {'error': 'Dosya içeriği seçilen uzantıyla (PDF, PNG, JPG, MP4) uyuşmuyor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            for chunk in upload.chunks():
                tmp.write(chunk)
            tmp_path = tmp.name
        try:
            client = WhatsAppCloudClient(channel_config=account)
            result = client.upload_template_media_handle(
                kurum_id,
                tmp_path,
                mime,
                file_name=upload.name or '',
            )
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        if not result.get('success') or not result.get('handle'):
            return Response(
                {'error': result.get('error') or 'Medya yüklenemedi.'},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response({
            'success': True,
            'example_handle': result['handle'],
            'mime_type': mime,
            'original_name': upload.name,
        })


class MetaTemplateSeedDuyuruView(APIView):
    """Kampanya CAMPAIGN taslaklarını (duyuru/hatırlatma/bilgilendirme) seçili hesaba ekler."""

    permission_classes = [CommunicationConfigPermission]

    def post(self, request):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account_id = (
            request.data.get('channel_config_id')
            or request.data.get('account_id')
        )
        if not account_id:
            return Response(
                {'error': 'channel_config_id zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        force = _parse_bool(request.data.get('force'), False)
        _acct, acct_err = _assert_account_sube_access(request, kurum_id, _sube_id, account_id)
        if acct_err:
            return acct_err
        try:
            result = CampaignDuyuruTemplateSeedService.seed(
                kurum_id,
                channel_config_id=account_id,
                user=request.user,
                skip_existing=not force,
            )
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except MetaTemplateServiceError as exc:
            return _err(exc)

        status_code = (
            status.HTTP_400_BAD_REQUEST if result['errors'] else status.HTTP_200_OK
        )
        updated = result.get('updated_meta') or []
        return Response({
            'created_count': len(result['created_meta']),
            'updated_count': len(updated),
            'skipped_count': len(result['skipped_meta']),
            'created': result['created_meta'],
            'updated': updated,
            'skipped': result['skipped_meta'],
            'errors': result['errors'],
            'next_steps': result.get('next_steps') or [],
            'info': (
                f"{len(result['created_meta'])} taslak oluşturuldu, "
                f"{len(updated)} güncellendi, "
                f"{len(result['skipped_meta'])} atlandı."
            ),
        }, status=status_code)


def _run_scoped_seed_view(
    request,
    seed_service_cls,
    *,
    missing_acct_error: str = 'channel_config_id zorunludur (Meta taslağı için).',
):
    """Şube + Meta + Mesaj şablonu oluşturan seed endpoint'leri için ortak yardımcı."""
    from apps.communication.interfaces.views._context import assert_scope_sube_allowed

    kurum_id, sube_id, err = resolve_kurum_and_sube(request)
    if err:
        return err
    account_id = request.data.get('channel_config_id') or request.data.get('account_id')
    if not account_id:
        return Response({'error': missing_acct_error}, status=status.HTTP_400_BAD_REQUEST)
    force = _parse_bool(request.data.get('force'), False)
    bind = _parse_bool(request.data.get('bind', True), True)
    scope_sube = request.data.get('sube_id', sube_id)
    try:
        scope_sube_id = int(scope_sube) if scope_sube not in (None, '', 'null') else None
    except (TypeError, ValueError):
        scope_sube_id = sube_id
    gate = assert_scope_sube_allowed(request, kurum_id, scope_sube_id)
    if gate:
        return gate
    _acct, acct_err = _assert_account_sube_access(request, kurum_id, scope_sube_id, account_id)
    if acct_err:
        return acct_err
    try:
        result = seed_service_cls.seed(
            kurum_id,
            sube_id=scope_sube_id,
            channel_config_id=account_id,
            user=request.user,
            skip_existing=not force,
            bind=bool(bind),
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except MetaTemplateServiceError as exc:
        return _err(exc)

    status_code = status.HTTP_400_BAD_REQUEST if result['errors'] else status.HTTP_200_OK
    updated_app = result.get('updated_app') or []
    updated_meta = result.get('updated_meta') or []
    bound = result.get('bound') or []
    return Response({
        'created_app_count': len(result['created_app']),
        'updated_app_count': len(updated_app),
        'skipped_app_count': len(result['skipped_app']),
        'created_meta_count': len(result['created_meta']),
        'updated_meta_count': len(updated_meta),
        'skipped_meta_count': len(result['skipped_meta']),
        'bound_count': len(bound),
        'created_app': result['created_app'],
        'updated_app': updated_app,
        'skipped_app': result['skipped_app'],
        'created_meta': result['created_meta'],
        'updated_meta': updated_meta,
        'skipped_meta': result['skipped_meta'],
        'bound': bound,
        'errors': result['errors'],
        'next_steps': result.get('next_steps') or [],
        'event_keys': result.get('event_keys') or [],
        'info': (
            f"LMS +{len(result['created_app'])}/↻{len(updated_app)}, "
            f"Meta +{len(result['created_meta'])}/↻{len(updated_meta)}, "
            f"bağlandı {len(bound)}."
        ),
    }, status=status_code)


class _BaseScopedSeedView(APIView):
    permission_classes = [CommunicationConfigPermission]
    seed_service = None
    missing_acct_error = 'channel_config_id zorunludur (Meta taslağı için).'

    def post(self, request):
        return _run_scoped_seed_view(
            request,
            self.seed_service,
            missing_acct_error=self.missing_acct_error,
        )


class MetaTemplateSeedKutuphaneYoklamaView(_BaseScopedSeedView):
    """Kütüphane yoklama (gelmedi/geç/çıkış) Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = KutuphaneYoklamaTemplateSeedService


class MetaTemplateSeedSinifYoklamaView(_BaseScopedSeedView):
    """Sınıf yoklama (gelmedi/geç) Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = SinifYoklamaTemplateSeedService


class MetaTemplateSeedOzelDersView(_BaseScopedSeedView):
    """Özel ders yoklama/telafi Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = OzelDersTemplateSeedService


class MetaTemplateSeedAcademicScheduleView(_BaseScopedSeedView):
    """Sınıf Programı + Öğretmen Programı Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = AcademicScheduleTemplateSeedService
    missing_acct_error = 'channel_config_id zorunludur (DOCUMENT Meta taslağı için).'


class MetaTemplateSeedSinavView(_BaseScopedSeedView):
    """Ölçme / sınav (veli + öğrenci) Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = SinavTemplateSeedService
    missing_acct_error = 'channel_config_id zorunludur.'


class MetaTemplateSeedKayitSozlesmeView(_BaseScopedSeedView):
    """Yeni kayıt sözleşmesi (yönetici) Meta + LMS taslaklarını oluşturur ve bağlar."""
    seed_service = KayitSozlesmeTemplateSeedService
    missing_acct_error = 'channel_config_id zorunludur.'


class MetaTemplateSeedPersonalChatView(APIView):
    """Personel sohbet açılış PERSONAL taslaklarını (veli/öğrenci) seçili hesaba ekler."""

    permission_classes = [CommunicationConfigPermission]

    def post(self, request):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account_id = (
            request.data.get('channel_config_id')
            or request.data.get('account_id')
        )
        if not account_id:
            return Response(
                {'error': 'channel_config_id zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        force = _parse_bool(request.data.get('force'), False)
        _acct, acct_err = _assert_account_sube_access(request, kurum_id, _sube_id, account_id)
        if acct_err:
            return acct_err
        try:
            result = PersonalChatTemplateSeedService.seed(
                kurum_id,
                channel_config_id=account_id,
                user=request.user,
                skip_existing=not force,
            )
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except MetaTemplateServiceError as exc:
            return _err(exc)

        status_code = (
            status.HTTP_400_BAD_REQUEST if result['errors'] else status.HTTP_200_OK
        )
        updated = result.get('updated_meta') or []
        return Response({
            'created_count': len(result['created_meta']),
            'updated_count': len(updated),
            'skipped_count': len(result['skipped_meta']),
            'created': result['created_meta'],
            'updated': updated,
            'skipped': result['skipped_meta'],
            'errors': result['errors'],
            'department': result.get('department') or '',
            'next_steps': result.get('next_steps') or [],
            'info': (
                f"{len(result['created_meta'])} sohbet taslağı oluşturuldu, "
                f"{len(updated)} güncellendi, "
                f"{len(result['skipped_meta'])} atlandı "
                f"(dept={result.get('department') or '—'})."
            ),
        }, status=status_code)

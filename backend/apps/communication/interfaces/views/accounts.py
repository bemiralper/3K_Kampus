"""
WhatsApp hesapları CRUD + test + şablon senkronu.
"""
from __future__ import annotations

import logging

from django.conf import settings
from django.db import transaction
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger(__name__)

from apps.communication.application.account_resolver import AccountResolveError, AccountResolver
from apps.communication.application.app_id_resolver import ensure_account_app_id
from apps.communication.application.token_crypto import decrypt_access_token, encrypt_access_token
from apps.communication.domain.enums import Channel
from apps.communication.domain.models import CommunicationChannelConfig
from apps.communication.infrastructure.channels.whatsapp_cloud import WhatsAppCloudClient
from apps.communication.infrastructure.repository import ChannelConfigRepository
from apps.communication.interfaces.serializers.config import (
    WhatsAppAccountSerializer,
    WhatsAppAccountWriteSerializer,
)
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.permissions import CommunicationConfigPermission, CommunicationModulePermission


def _serialize_account(cfg: CommunicationChannelConfig, *, kurum_id: int | None = None) -> dict:
    data = WhatsAppAccountSerializer(cfg).data
    data['configured'] = bool(cfg.phone_number_id and cfg.access_token_encrypted)
    data['has_token'] = bool(cfg.access_token_encrypted)
    if kurum_id is not None:
        data['kurum_id'] = kurum_id
    return data


def _maybe_fill_app_id(account: CommunicationChannelConfig, *, plain_token: str | None = None) -> None:
    """App ID boşsa token/env ile doldur (kayıt sonrası)."""
    if (account.app_id or '').strip():
        return
    token = plain_token
    if token is None and account.access_token_encrypted:
        token = decrypt_access_token(account.access_token_encrypted)
    if not token and not str(getattr(settings, 'WHATSAPP_APP_ID', '') or ''):
        return
    try:
        ensure_account_app_id(account, access_token=token or '')
    except Exception as exc:
        # Meta erişilemezse kayıt yine de başarılı kalsın ama sessiz kalmasın
        logger.warning('app_id çözümlenemedi account_id=%s err=%s', account.id, exc)


def _validate_role_ids(role_ids: list[int] | None) -> tuple[list[int] | None, Response | None]:
    if role_ids is None:
        return None, None
    from apps.roller.models import Role

    unique_ids = list(dict.fromkeys(role_ids))
    if not unique_ids:
        return [], None
    existing = set(Role.objects.filter(id__in=unique_ids).values_list('id', flat=True))
    missing = [rid for rid in unique_ids if rid not in existing]
    if missing:
        return None, Response(
            {'error': f'Geçersiz rol kimlikleri: {missing}'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return unique_ids, None


def _validate_sube_ids(kurum_id: int, sube_ids: list[int] | None) -> tuple[list[int] | None, Response | None]:
    if sube_ids is None:
        return None, None
    from apps.sube.domain.models import Sube

    unique_ids = list(dict.fromkeys(sube_ids))
    if not unique_ids:
        return [], None
    valid = set(
        Sube.objects.filter(kurum_id=kurum_id, id__in=unique_ids).values_list('id', flat=True)
    )
    invalid = [sid for sid in unique_ids if sid not in valid]
    if invalid:
        return None, Response(
            {'error': f'Bu kuruma ait olmayan veya geçersiz şube kimlikleri: {invalid}'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return unique_ids, None


def _is_elevated_config_user(user) -> bool:
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if getattr(user, 'is_superuser', False):
        return True
    from shared.permissions import user_has_any_permission

    return user_has_any_permission(user, 'sistem.admin', 'communication.manage')


def _check_account_access(user, account: CommunicationChannelConfig, sube_id: int | None) -> Response | None:
    if AccountResolver.user_can_access_account(user, account, sube_id):
        return None
    return Response(
        {'error': 'Bu WhatsApp hesabına bu şube/rol ile erişim yetkiniz yok.'},
        status=status.HTTP_403_FORBIDDEN,
    )


class WhatsAppAccountListCreateView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def get(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        active_only = request.query_params.get('active') in ('1', 'true', 'yes')
        accessible_only = request.query_params.get('accessible') in ('1', 'true', 'yes')
        # Şube/rol kapsamlı config kullanıcıları yalnızca erişebildiği hatları görür (IA-BE-04).
        if accessible_only or not _is_elevated_config_user(request.user):
            accounts = AccountResolver.list_accessible(
                kurum_id=kurum_id,
                user=request.user,
                sube_id=sube_id,
                active_only=active_only,
            )
        else:
            accounts = list(ChannelConfigRepository.list_whatsapp(kurum_id, active_only=active_only))

        return Response({
            'accounts': [_serialize_account(a, kurum_id=kurum_id) for a in accounts],
            'total': len(accounts),
        })

    def post(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        serializer = WhatsAppAccountWriteSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {'error': 'Geçersiz veri.', 'details': serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = dict(serializer.validated_data)
        token = (data.pop('access_token', None) or '').strip() or None
        app_secret = (data.pop('app_secret', None) or '').strip() or None
        role_ids, role_err = _validate_role_ids(data.pop('role_ids', None))
        if role_err:
            return role_err
        sube_ids, sube_err = _validate_sube_ids(kurum_id, data.pop('sube_ids', None))
        if sube_err:
            return sube_err
        same_meta = bool(data.pop('same_meta_account', False))
        source_account_id = data.pop('source_account_id', None)
        reuse_existing = bool(data.pop('reuse_existing_number', False))
        copy_bindings = bool(data.pop('copy_bindings', True))

        phone_number_id = (data.get('phone_number_id') or '').strip()
        if phone_number_id:
            data['phone_number_id'] = phone_number_id
        existing_same_kurum = AccountResolver.find_active_by_phone(kurum_id, phone_number_id)
        if existing_same_kurum is not None:
            if not reuse_existing and not same_meta:
                return Response(
                    {'error': 'Bu Phone Number ID bu kurumda zaten aktif bir hesapta kayıtlı.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            with transaction.atomic():
                scope_type = data.get('scope_type')
                link = AccountResolver.assign_subes(
                    existing_same_kurum,
                    sube_ids,
                    scope_type=scope_type,
                    replace=False,
                    copy_bindings=copy_bindings,
                )
                if role_ids is not None:
                    existing_same_kurum.allowed_roles.set(role_ids)
            existing_same_kurum = ChannelConfigRepository.get_by_id(
                kurum_id, existing_same_kurum.id,
            )
            payload = _serialize_account(existing_same_kurum, kurum_id=kurum_id)
            payload['reused'] = True
            payload['added_sube_ids'] = link['added_sube_ids']
            payload['copied_bindings'] = link['copied_bindings']
            return Response(payload, status=status.HTTP_200_OK)

        if phone_number_id and ChannelConfigRepository.phone_number_id_taken(phone_number_id):
            return Response(
                {'error': 'Bu Phone Number ID başka bir aktif hesapta kullanılıyor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if token:
            data['access_token_encrypted'] = encrypt_access_token(token)
        if app_secret:
            data['app_secret_encrypted'] = encrypt_access_token(app_secret)

        if same_meta:
            source = AccountResolver.source_for_shared_meta(kurum_id, source_account_id)
            if source is None:
                return Response(
                    {'error': 'Aynı Meta hesabından kopyalanacak mevcut WhatsApp hattı bulunamadı.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            data = AccountResolver.apply_shared_meta_credentials(data, source)
            data['is_active'] = True

        data.setdefault('name', data.get('display_phone') or 'WhatsApp Hesabı')
        data.setdefault('channel', Channel.WHATSAPP)
        is_default = bool(data.get('is_default', False))

        with transaction.atomic():
            if is_default:
                # Kısmi unique kısıt nedeniyle önce mevcut varsayılanı temizle
                CommunicationChannelConfig.objects.select_for_update().filter(
                    kurum_id=kurum_id, channel=Channel.WHATSAPP, is_default=True,
                ).update(is_default=False)
            account = ChannelConfigRepository.create_whatsapp(kurum_id, data)
            if role_ids is not None:
                account.allowed_roles.set(role_ids)
            if sube_ids is not None or data.get('scope_type'):
                AccountResolver.assign_subes(
                    account,
                    sube_ids,
                    scope_type=data.get('scope_type') or account.scope_type,
                    replace=True,
                    copy_bindings=copy_bindings,
                )

        _maybe_fill_app_id(account, plain_token=token)
        account = ChannelConfigRepository.get_by_id(kurum_id, account.id)
        return Response(_serialize_account(account, kurum_id=kurum_id), status=status.HTTP_201_CREATED)


class WhatsAppAccountDetailView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def get(self, request, account_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
        if not account:
            return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        denied = _check_account_access(request.user, account, sube_id)
        if denied:
            return denied
        return Response(_serialize_account(account, kurum_id=kurum_id))

    def put(self, request, account_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
        if not account:
            return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        denied = _check_account_access(request.user, account, sube_id)
        if denied:
            return denied

        serializer = WhatsAppAccountWriteSerializer(account, data=request.data, partial=True)
        if not serializer.is_valid():
            return Response(
                {'error': 'Geçersiz veri.', 'details': serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = dict(serializer.validated_data)
        token = (data.pop('access_token', None) or '').strip() or None
        app_secret = (data.pop('app_secret', None) or '').strip() or None
        role_ids, role_err = _validate_role_ids(data.pop('role_ids', None))
        if role_err:
            return role_err
        sube_ids, sube_err = _validate_sube_ids(kurum_id, data.pop('sube_ids', None))
        if sube_err:
            return sube_err
        data.pop('same_meta_account', None)
        data.pop('source_account_id', None)
        data.pop('reuse_existing_number', None)
        copy_bindings = bool(data.pop('copy_bindings', True))

        target_active = data.get('is_active', account.is_active)
        phone_number_id = (data.get('phone_number_id', account.phone_number_id) or '').strip()
        if 'phone_number_id' in data:
            data['phone_number_id'] = phone_number_id
        if target_active and phone_number_id and ChannelConfigRepository.phone_number_id_taken(
            phone_number_id, exclude_id=account.id,
        ):
            return Response(
                {'error': 'Bu Phone Number ID başka bir aktif hesapta kullanılıyor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Boş verify token "değiştirme" demektir; kayıtlı sır silinmez.
        if not (data.get('webhook_verify_token') or '').strip():
            data.pop('webhook_verify_token', None)

        with transaction.atomic():
            account = (
                CommunicationChannelConfig.objects.select_for_update()
                .filter(id=account_id, kurum_id=kurum_id, channel=Channel.WHATSAPP)
                .first()
            )
            if not account:
                return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
            if data.get('is_default'):
                CommunicationChannelConfig.objects.select_for_update().filter(
                    kurum_id=kurum_id, channel=Channel.WHATSAPP, is_default=True,
                ).exclude(id=account.id).update(is_default=False)
            for key, value in data.items():
                setattr(account, key, value)
            if not account.is_active:
                account.is_default = False
            if token:
                account.access_token_encrypted = encrypt_access_token(token)
            if app_secret:
                account.app_secret_encrypted = encrypt_access_token(app_secret)
            account.save()

            if role_ids is not None:
                account.allowed_roles.set(role_ids)
            if sube_ids is not None or data.get('scope_type'):
                AccountResolver.assign_subes(
                    account,
                    sube_ids,
                    scope_type=data.get('scope_type') or account.scope_type,
                    replace=True,
                    copy_bindings=copy_bindings,
                )

        _maybe_fill_app_id(account, plain_token=token)
        account = ChannelConfigRepository.get_by_id(kurum_id, account.id)
        return Response(_serialize_account(account, kurum_id=kurum_id))

    def delete(self, request, account_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
        if not account:
            return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        denied = _check_account_access(request.user, account, sube_id)
        if denied:
            return denied

        permanent = _truthy(request.query_params.get('permanent'))
        force = _truthy(request.query_params.get('force'))
        # DELETE gövdesi çoğu istemcide boş; JSON parse hatası olmasın diye güvenli oku.
        if not permanent or not force:
            try:
                body = getattr(request, 'data', None) or {}
            except Exception:
                body = {}
            if isinstance(body, dict):
                permanent = permanent or _truthy(body.get('permanent'))
                force = force or _truthy(body.get('force'))

        # Kalıcı silme yalnızca pasif hesaplarda
        if permanent:
            with transaction.atomic():
                locked = (
                    CommunicationChannelConfig.objects.select_for_update()
                    .filter(id=account_id, kurum_id=kurum_id, channel=Channel.WHATSAPP)
                    .first()
                )
                if not locked:
                    return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
                if locked.is_active:
                    return Response(
                        {
                            'error': 'Aktif hesap kalıcı silinemez. Önce pasifleştirin.',
                            'code': 'still_active',
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                deps = _account_dependency_counts(locked)
                if deps['total'] > 0 and not force:
                    return Response(
                        {
                            'error': (
                                'Bu hesaba bağlı kayıtlar var. Silinirse Meta şablonları ve '
                                'bildirim eşlemeleri de silinir; sohbet/kampanya bağlantısı kopar.'
                            ),
                            'code': 'has_dependencies',
                            'dependencies': deps,
                        },
                        status=status.HTTP_409_CONFLICT,
                    )
                account_id_str = str(locked.id)
                locked.delete()
            return Response({
                'success': True,
                'deleted': True,
                'id': account_id_str,
                'dependencies': deps,
            })

        # Varsayılan: soft pasifleştir (is_default bayrağını da temizle)
        if not account.is_active:
            if account.is_default:
                account.is_default = False
                account.save(update_fields=['is_default', 'updated_at'])
            return Response({
                'success': True,
                'deactivated': False,
                'already_inactive': True,
                'id': str(account.id),
            })
        account.is_active = False
        account.is_default = False
        account.save(update_fields=['is_active', 'is_default', 'updated_at'])
        return Response({
            'success': True,
            'deactivated': True,
            'id': str(account.id),
        })


def _truthy(value) -> bool:
    return value in (True, 1, '1', 'true', 'True', 'yes', 'YES')


def _account_dependency_counts(account: CommunicationChannelConfig) -> dict:
    """Kalıcı silmeden önce bağlı kayıt özeti."""
    meta_templates = account.meta_templates.count()
    notification_bindings = account.notification_template_bindings.count()
    conversations = account.conversations.count()
    campaigns = account.campaigns.count()
    return {
        'meta_templates': meta_templates,
        'notification_bindings': notification_bindings,
        'conversations': conversations,
        'campaigns': campaigns,
        'total': meta_templates + notification_bindings + conversations + campaigns,
    }


class WhatsAppAccountTestView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, account_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
        if not account:
            return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        denied = _check_account_access(request.user, account, sube_id)
        if denied:
            return denied
        result = WhatsAppCloudClient(channel_config=account).test_connection(kurum_id)
        account.refresh_from_db(fields=['app_id'])
        if account.app_id and 'app_id' not in result:
            result['app_id'] = account.app_id
        return Response(result)


class WhatsAppAccountSyncTemplatesView(APIView):
    permission_classes = [CommunicationConfigPermission]

    def post(self, request, account_id):
        from apps.communication.application.meta_template_service import MetaTemplateService

        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        account = ChannelConfigRepository.get_by_id(kurum_id, account_id)
        if not account:
            return Response({'error': 'Hesap bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        if not AccountResolver.user_can_access_account(request.user, account, sube_id):
            return Response(
                {'error': 'Bu WhatsApp hesabına bu şube/rol ile erişim yetkiniz yok.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        result = MetaTemplateService.sync_account(account)
        status_code = status.HTTP_200_OK if result.get('success') else status.HTTP_400_BAD_REQUEST
        return Response(result, status=status_code)


class WhatsAppAccessibleAccountsView(APIView):
    """Kullanıcının rol/şube ile erişebildiği hesaplar (sohbet / toplu gönderim)."""

    permission_classes = [CommunicationModulePermission]

    def get(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        try:
            default = AccountResolver.resolve(
                kurum_id=kurum_id,
                user=request.user,
                sube_id=sube_id,
                raise_if_missing=False,
            )
        except AccountResolveError:
            default = None
        accounts = AccountResolver.list_accessible(
            kurum_id=kurum_id,
            user=request.user,
            sube_id=sube_id,
            active_only=True,
        )
        return Response({
            'accounts': [_serialize_account(a, kurum_id=kurum_id) for a in accounts],
            'default_account_id': str(default.id) if default else None,
            'total': len(accounts),
        })

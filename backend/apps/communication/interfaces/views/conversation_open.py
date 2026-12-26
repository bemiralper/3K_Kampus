"""
Telefon numarasından konuşma açma / bulma API.
"""
from rest_framework import status
from rest_framework.response import Response

from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.domain.enums import Channel, RecipientType
from apps.communication.interfaces.serializers import ConversationListSerializer
from apps.communication.interfaces.sube_context import assert_conversation_sube_access
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.infrastructure.repository import ConversationRepository


class ConversationOpenView(CommunicationAPIView):
    """wa.me yerine uygulama içi thread açmak için."""

    def post(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        phone = (request.data.get('phone') or '').strip()
        if not phone:
            return Response({'error': 'phone zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            e164 = ContactResolver.normalize(phone)
        except Exception as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        resolved = ContactResolver.resolve_contact(kurum_id, e164)
        req_ogrenci_id = request.data.get('ogrenci_id')
        req_veli_id = request.data.get('veli_id')
        req_personel_id = request.data.get('personel_id')

        # Personel detayından açılan sohbet: telefon veli/öğrenci ile çakışsa bile
        # öğrenci şube kapısı uygulanmaz (aynı numara sıkça paylaşılır).
        is_personel_thread = bool(req_personel_id)
        personel = None
        personel_display_name = ''
        if is_personel_thread:
            from apps.personel.domain.models import Personel

            personel = Personel.objects.filter(
                id=int(req_personel_id), kurum_id=kurum_id,
            ).first()
            if not personel:
                return Response({'error': 'Personel bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
            personel_display_name = (personel.tam_ad or f'{personel.ad} {personel.soyad}').strip()
            from apps.communication.infrastructure.repository import ContactIdentityRepository
            from apps.kimlik.application.kisi_service import KisiService

            identity, _ = ContactIdentityRepository.update_or_create(
                kurum_id,
                e164,
                defaults={
                    'personel_id': personel.id,
                    'label': personel_display_name,
                    'kisi_id': KisiService.resolve_kisi_id_for_entity(personel_id=personel.id),
                },
            )
            resolved.identity = identity
            veli_id = None
            ogrenci_id = None
            is_veli_thread = False
        else:
            # - veli_id → veli sohbeti
            # - ogrenci_id + öğrencinin kendi telefonu → öğrenci sohbeti
            #   (aynı kişi identity veli’ye bağlı olsa bile)
            # - ogrenci_id + veli telefonu (veli_id yok) → resolver ile veli sohbeti
            # - ikisi de yok → ContactResolver
            from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli

            if req_veli_id:
                veli_id = int(req_veli_id)
            elif req_ogrenci_id and not req_veli_id:
                student_phone = Ogrenci.objects.filter(
                    id=int(req_ogrenci_id),
                ).values_list('telefon', flat=True).first()
                student_e164 = None
                if student_phone:
                    try:
                        student_e164 = ContactResolver.normalize(student_phone)
                    except Exception:
                        student_e164 = None
                if student_e164 and e164 == student_e164:
                    veli_id = None
                elif resolved.veli_id and resolved.contact_type == RecipientType.VELI:
                    veli_id = resolved.veli_id
                else:
                    veli_id = None
            elif resolved.veli_id and resolved.contact_type == RecipientType.VELI:
                veli_id = resolved.veli_id
            else:
                veli_id = None

            if veli_id:
                veli = OgrenciVeli.objects.filter(id=veli_id).select_related('ogrenci').first()
                ogrenci_id = veli.ogrenci_id if veli else resolved.ogrenci_id
                if veli and veli.ogrenci and veli.ogrenci.sube_id != sube_id:
                    return Response({'error': 'Kayıt bu şubeye ait değil.'}, status=status.HTTP_403_FORBIDDEN)
            else:
                ogrenci_id = int(req_ogrenci_id) if req_ogrenci_id else resolved.ogrenci_id

            if ogrenci_id:
                student_sube_id = Ogrenci.objects.filter(id=ogrenci_id).values_list('sube_id', flat=True).first()
                if student_sube_id and int(student_sube_id) != int(sube_id):
                    return Response({'error': 'Kayıt bu şubeye ait değil.'}, status=status.HTTP_403_FORBIDDEN)

            is_veli_thread = bool(veli_id)

        from apps.communication.application.account_resolver import (
            AccountResolveError,
            AccountResolver,
        )
        from apps.communication.application.conversation_phone_sync import sync_conversation_linked_phone
        from apps.communication.application.debug_trace import debug_trace, mask_phone
        preferred_account_id = request.data.get('channel_config_id') or request.data.get('account_id')
        from apps.communication.domain.models import CommunicationChannelConfig
        has_accounts = CommunicationChannelConfig.objects.filter(
            kurum_id=kurum_id, channel=Channel.WHATSAPP, is_active=True,
        ).exists()
        try:
            channel_config = AccountResolver.resolve(
                kurum_id=kurum_id,
                user=request.user,
                sube_id=sube_id,
                preferred_id=preferred_account_id,
                # Hesap tanımlıysa zorunlu; yoksa eski davranış (test / tek token)
                raise_if_missing=has_accounts or bool(preferred_account_id),
            )
        except AccountResolveError as exc:
            return Response(
                {'error': exc.message, 'code': exc.code},
                status=status.HTTP_403_FORBIDDEN if exc.code == 'forbidden_account' else status.HTTP_400_BAD_REQUEST,
            )

        cfg_id = channel_config.id if channel_config else None
        from apps.communication.application.coach_scope import visible_departments_for_user
        from apps.communication.application.notification_dispatcher import (
            department_for_sender,
        )
        from apps.communication.domain.enums import CommunicationDepartment

        requested = (request.data.get('department') or '').strip().upper()
        depts = visible_departments_for_user(request.user)
        open_dept = None
        if requested and requested in CommunicationDepartment.values:
            if depts is None or requested in depts:
                open_dept = requested
        if open_dept is None:
            sender_dept = department_for_sender(request.user)
            if sender_dept and (depts is None or sender_dept in depts):
                open_dept = sender_dept
        if open_dept is None and depts is not None:
            if (
                CommunicationDepartment.ACCOUNTING in depts
                and CommunicationDepartment.COACHING not in depts
            ):
                open_dept = CommunicationDepartment.ACCOUNTING
            else:
                open_dept = CommunicationDepartment.COACHING

        def _find_thread(dept):
            found = None
            if veli_id:
                found = ConversationRepository.find_latest_for_veli(
                    kurum_id, veli_id, channel=Channel.WHATSAPP,
                    channel_config_id=cfg_id, department=dept,
                )
            elif req_ogrenci_id:
                from apps.communication.domain.models import Conversation

                ogr_qs = Conversation.objects.filter(
                    kurum_id=kurum_id,
                    channel=Channel.WHATSAPP,
                    ogrenci_id=ogrenci_id,
                    veli_id__isnull=True,
                )
                if dept:
                    ogr_qs = ogr_qs.filter(department=dept)
                if cfg_id:
                    preferred = ogr_qs.filter(channel_config_id=cfg_id).order_by(
                        '-last_message_at', '-updated_at',
                    ).first()
                    found = preferred or ogr_qs.order_by(
                        '-last_message_at', '-updated_at',
                    ).first()
                else:
                    found = ogr_qs.order_by('-last_message_at', '-updated_at').first()
            if not found:
                found = ConversationRepository.find_by_phone(
                    kurum_id, Channel.WHATSAPP, e164,
                    channel_config_id=cfg_id, department=dept,
                )
                # Öğrenci ikonundan açılışta mevcut veli thread’ini çalma — ayrı öğrenci sohbeti kur.
                if (
                    found
                    and not is_personel_thread
                    and not is_veli_thread
                    and req_ogrenci_id
                    and (
                        found.contact_type == RecipientType.VELI
                        or found.veli_id is not None
                    )
                ):
                    found = None
            return found

        conversation = _find_thread(open_dept)

        if conversation:
            from apps.communication.application.coach_scope import user_can_access_conversation

            if not is_personel_thread:
                gate = assert_conversation_sube_access(request, kurum_id, conversation)
                if gate:
                    return gate
            if not user_can_access_conversation(request.user, conversation):
                return Response(
                    {'error': 'Bu sohbete erişim yetkiniz yok.'},
                    status=status.HTTP_403_FORBIDDEN,
                )

            conversation = sync_conversation_linked_phone(conversation)
            # Listeden kaldırılmış thread yeniden açılıyorsa görünür olsun (K-08)
            update_fields = ConversationRepository.revive_fields(conversation)
            if cfg_id and not conversation.channel_config_id:
                conversation.channel_config_id = cfg_id
                update_fields.append('channel_config_id')
            if is_personel_thread:
                if conversation.contact_type != RecipientType.PERSONEL:
                    conversation.contact_type = RecipientType.PERSONEL
                    update_fields.append('contact_type')
                if personel_display_name and conversation.subject != personel_display_name:
                    conversation.subject = personel_display_name
                    update_fields.append('subject')
                if resolved.identity and conversation.contact_identity_id != resolved.identity.id:
                    conversation.contact_identity = resolved.identity
                    update_fields.append('contact_identity')
                # Paylaşılan numarada eski öğrenci/veli bağını temizle — outbound telefon
                # çözümlemesi personel contact_phone / identity üzerinden kalsın.
                if conversation.ogrenci_id is not None:
                    conversation.ogrenci_id = None
                    update_fields.append('ogrenci_id')
                if conversation.veli_id is not None:
                    conversation.veli_id = None
                    update_fields.append('veli_id')
            else:
                if ogrenci_id and conversation.ogrenci_id != ogrenci_id:
                    conversation.ogrenci_id = ogrenci_id
                    update_fields.append('ogrenci_id')
                elif ogrenci_id and not conversation.ogrenci_id:
                    conversation.ogrenci_id = ogrenci_id
                    update_fields.append('ogrenci_id')
                if is_veli_thread and veli_id:
                    conversation.veli_id = veli_id
                    conversation.contact_type = RecipientType.VELI
                    update_fields.extend(['veli_id', 'contact_type'])
                elif not is_veli_thread and (req_ogrenci_id or ogrenci_id):
                    # Öğrenci WhatsApp'ından açılış → sohbet_kocluk_ogrenci tercihi
                    if conversation.contact_type != RecipientType.OGRENCI:
                        conversation.contact_type = RecipientType.OGRENCI
                        update_fields.append('contact_type')
                    if conversation.veli_id is not None:
                        conversation.veli_id = None
                        update_fields.append('veli_id')

            # Personel thread'i her açılışta şube değiştirmez; yalnız şubesizse yazılır (M-04).
            if conversation.sube_id != sube_id and (
                not is_personel_thread or conversation.sube_id is None
            ):
                conversation.sube_id = sube_id
                update_fields.append('sube_id')
            if update_fields:
                update_fields.append('updated_at')
                conversation.save(update_fields=update_fields)
        else:
            if is_personel_thread:
                contact_type = RecipientType.PERSONEL
            elif is_veli_thread:
                contact_type = RecipientType.VELI
            elif req_ogrenci_id or ogrenci_id:
                contact_type = RecipientType.OGRENCI
            else:
                contact_type = resolved.contact_type

            conversation, created = ConversationRepository.get_or_create_for_contact(
                kurum_id=kurum_id,
                channel=Channel.WHATSAPP,
                contact_phone=e164,
                contact_type=contact_type,
                contact_identity=resolved.identity,
                ogrenci_id=None if is_personel_thread else ogrenci_id,
                veli_id=None if is_personel_thread else veli_id,
                channel_config=channel_config,
                department=open_dept,
            )
            if created and is_personel_thread:
                conversation.contact_type = RecipientType.PERSONEL
                conversation.sube_id = sube_id
                conversation.subject = personel_display_name
                if resolved.identity:
                    conversation.contact_identity = resolved.identity
                conversation.save(update_fields=[
                    'contact_type', 'sube_id', 'subject', 'contact_identity', 'updated_at',
                ])
            elif is_personel_thread:
                update_fields = []
                if conversation.contact_type != RecipientType.PERSONEL:
                    conversation.contact_type = RecipientType.PERSONEL
                    update_fields.append('contact_type')
                if personel_display_name and conversation.subject != personel_display_name:
                    conversation.subject = personel_display_name
                    update_fields.append('subject')
                if resolved.identity and conversation.contact_identity_id != getattr(resolved.identity, 'id', None):
                    conversation.contact_identity = resolved.identity
                    update_fields.append('contact_identity')
                if conversation.ogrenci_id is not None:
                    conversation.ogrenci_id = None
                    update_fields.append('ogrenci_id')
                if conversation.veli_id is not None:
                    conversation.veli_id = None
                    update_fields.append('veli_id')
                if conversation.sube_id is None:
                    conversation.sube_id = sube_id
                    update_fields.append('sube_id')
                if update_fields:
                    update_fields.append('updated_at')
                    conversation.save(update_fields=update_fields)
            elif created and req_ogrenci_id and not is_veli_thread:
                conversation.veli_id = None
                conversation.contact_type = RecipientType.OGRENCI
                conversation.sube_id = sube_id
                conversation.save(update_fields=['veli_id', 'contact_type', 'sube_id', 'updated_at'])
            elif conversation.sube_id != sube_id:
                conversation.sube_id = sube_id
                conversation.save(update_fields=['sube_id', 'updated_at'])
            conversation = sync_conversation_linked_phone(conversation)

        from apps.coaching.services.coach_access import get_coach_profile, user_can_access_student
        from apps.communication.application.coach_scope import user_can_access_conversation

        if not user_can_access_conversation(request.user, conversation):
            return Response(
                {'error': 'Bu konuşmaya erişim yetkiniz yok.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        coach_profile = get_coach_profile(request.user)
        if coach_profile is not None and not is_personel_thread:
            sid = conversation.ogrenci_id or ogrenci_id
            if sid and not user_can_access_student(request.user, int(sid)):
                return Response(
                    {'error': 'Bu öğrenciye mesaj gönderme yetkiniz yok.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
            update_fields = []
            if sid and not conversation.ogrenci_id:
                conversation.ogrenci_id = int(sid)
                update_fields.append('ogrenci_id')
            if not conversation.assigned_coach_id:
                conversation.assigned_coach = coach_profile
                update_fields.append('assigned_coach')
            if update_fields:
                update_fields.append('updated_at')
                conversation.save(update_fields=update_fields)

        debug_trace(
            'A',
            'conversation_open.py:post',
            'conversation_opened',
            {
                'request_phone': mask_phone(e164),
                'req_veli_id': int(req_veli_id) if req_veli_id else None,
                'resolved_veli_id': resolved.veli_id,
                'resolved_contact_type': resolved.contact_type,
                'chosen_veli_id': veli_id,
                'conversation_id': str(conversation.id),
                'conversation_phone': mask_phone(conversation.contact_phone),
                'ogrenci_id': conversation.ogrenci_id,
                'veli_id': conversation.veli_id,
            },
        )

        return Response(ConversationListSerializer(conversation).data, status=status.HTTP_200_OK)

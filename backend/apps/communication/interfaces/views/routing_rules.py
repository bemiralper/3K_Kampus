"""Departman yönlendirme kuralları CRUD."""
from __future__ import annotations

from rest_framework import status
from rest_framework.response import Response

from apps.communication.domain.enums import CommunicationDepartment, ConversationStatus
from apps.communication.domain.models import ConversationRoutingRule
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.permissions import CommunicationConfigPermission
from shared.permissions import user_has_any_permission

VALID_DEPARTMENTS = {c[0] for c in CommunicationDepartment.choices}
VALID_CONTACT_TYPES = {'RAW_PHONE', 'OGRENCI', 'VELI', 'PERSONEL'}
VALID_QUEUE_BEHAVIORS = {'unclaimed', 'assign_coach', 'needs_support'}
VALID_SET_STATUSES = {c[0] for c in ConversationStatus.choices}
MAX_PRIORITY = 32767
MAX_NAME_LEN = 120


def _parse_bool(value, *, default: bool = True) -> bool | None:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        low = value.strip().lower()
        if low in ('1', 'true', 'yes', 'evet'):
            return True
        if low in ('0', 'false', 'no', 'hayir', 'hayır'):
            return False
        return None
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    return None


def _parse_priority(raw, *, default: int | None = 100) -> tuple[int | None, str | None]:
    if raw is None or raw == '':
        return default, None
    if isinstance(raw, bool):
        return None, 'priority sayı olmalı.'
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None, 'priority sayı olmalı.'
    if value < 0 or value > MAX_PRIORITY:
        return None, f'priority 0 ile {MAX_PRIORITY} arasında olmalı.'
    return value, None


def _validate_conditions(conditions) -> str | None:
    if not isinstance(conditions, dict):
        return 'conditions nesne olmalı.'
    if 'has_coach' in conditions and not isinstance(conditions['has_coach'], bool):
        return 'conditions.has_coach boolean olmalı.'
    if 'contact_types' in conditions:
        ct = conditions['contact_types']
        if not isinstance(ct, list) or not all(isinstance(x, str) and x in VALID_CONTACT_TYPES for x in ct):
            return 'conditions.contact_types geçersiz.'
    return None


def _validate_actions(actions) -> str | None:
    if not isinstance(actions, dict):
        return 'actions nesne olmalı.'
    if 'queue_behavior' in actions and actions['queue_behavior']:
        if actions['queue_behavior'] not in VALID_QUEUE_BEHAVIORS:
            return 'actions.queue_behavior geçersiz.'
    if 'set_status' in actions and actions['set_status']:
        if actions['set_status'] not in VALID_SET_STATUSES:
            return 'actions.set_status geçersiz.'
    if 'set_department' in actions and actions['set_department']:
        if actions['set_department'] not in VALID_DEPARTMENTS:
            return 'actions.set_department geçersiz.'
    return None


def _serialize_rule(r: ConversationRoutingRule) -> dict:
    return {
        'id': str(r.id),
        'name': r.name,
        'department': r.department,
        'is_active': r.is_active,
        'priority': r.priority,
        'conditions': r.conditions or {},
        'actions': r.actions or {},
    }


class RoutingRuleListCreateView(CommunicationAPIView):
    permission_classes = [CommunicationConfigPermission]

    def get(self, request):
        kurum_id, _, err = resolve_kurum_and_sube(request)
        if err:
            return err
        rules = ConversationRoutingRule.objects.filter(kurum_id=kurum_id).order_by('priority', 'name')
        return Response({'rules': [_serialize_rule(r) for r in rules]})

    def post(self, request):
        kurum_id, _, err = resolve_kurum_and_sube(request)
        if err:
            return err
        if not user_has_any_permission(request.user, 'communication.config', 'communication.manage'):
            return Response({'error': 'Yetkiniz yok.'}, status=403)
        name = (request.data.get('name') or '').strip()
        if not name:
            return Response({'error': 'name gerekli.'}, status=400)
        if len(name) > MAX_NAME_LEN:
            return Response({'error': f'name en fazla {MAX_NAME_LEN} karakter olabilir.'}, status=400)
        department = request.data.get('department') or CommunicationDepartment.COACHING
        if department not in VALID_DEPARTMENTS:
            return Response({'error': 'Geçersiz departman.'}, status=400)
        priority, prio_err = _parse_priority(request.data.get('priority'), default=100)
        if prio_err:
            return Response({'error': prio_err}, status=400)
        is_active = _parse_bool(request.data.get('is_active'), default=True)
        if is_active is None:
            return Response({'error': 'is_active boolean olmalı.'}, status=400)
        conditions = request.data.get('conditions')
        if conditions is None:
            conditions = {}
        cond_err = _validate_conditions(conditions)
        if cond_err:
            return Response({'error': cond_err}, status=400)
        actions = request.data.get('actions')
        if actions is None:
            actions = {}
        act_err = _validate_actions(actions)
        if act_err:
            return Response({'error': act_err}, status=400)
        rule = ConversationRoutingRule.objects.create(
            kurum_id=kurum_id,
            name=name,
            department=department,
            is_active=is_active,
            priority=priority,
            conditions=conditions,
            actions=actions,
        )
        return Response(_serialize_rule(rule), status=status.HTTP_201_CREATED)


class RoutingRuleDetailView(CommunicationAPIView):
    permission_classes = [CommunicationConfigPermission]

    def get(self, request, rule_id):
        kurum_id, _, err = resolve_kurum_and_sube(request)
        if err:
            return err
        try:
            rule = ConversationRoutingRule.objects.get(kurum_id=kurum_id, pk=rule_id)
        except ConversationRoutingRule.DoesNotExist:
            return Response({'error': 'Kural bulunamadı.'}, status=404)
        return Response(_serialize_rule(rule))

    def patch(self, request, rule_id):
        kurum_id, _, err = resolve_kurum_and_sube(request)
        if err:
            return err
        try:
            rule = ConversationRoutingRule.objects.get(kurum_id=kurum_id, pk=rule_id)
        except ConversationRoutingRule.DoesNotExist:
            return Response({'error': 'Kural bulunamadı.'}, status=404)
        if 'name' in request.data:
            name = (request.data.get('name') or '').strip()
            if not name:
                return Response({'error': 'name gerekli.'}, status=400)
            if len(name) > MAX_NAME_LEN:
                return Response({'error': f'name en fazla {MAX_NAME_LEN} karakter olabilir.'}, status=400)
            rule.name = name
        if 'department' in request.data:
            department = request.data.get('department')
            if department not in VALID_DEPARTMENTS:
                return Response({'error': 'Geçersiz departman.'}, status=400)
            rule.department = department
        if 'is_active' in request.data:
            is_active = _parse_bool(request.data['is_active'], default=rule.is_active)
            if is_active is None:
                return Response({'error': 'is_active boolean olmalı.'}, status=400)
            rule.is_active = is_active
        if 'priority' in request.data:
            priority, prio_err = _parse_priority(request.data['priority'], default=rule.priority)
            if prio_err:
                return Response({'error': prio_err}, status=400)
            rule.priority = priority
        if 'conditions' in request.data:
            cond_err = _validate_conditions(request.data['conditions'])
            if cond_err:
                return Response({'error': cond_err}, status=400)
            rule.conditions = request.data['conditions']
        if 'actions' in request.data:
            act_err = _validate_actions(request.data['actions'])
            if act_err:
                return Response({'error': act_err}, status=400)
            rule.actions = request.data['actions']
        rule.save()
        return Response(_serialize_rule(rule))

    def delete(self, request, rule_id):
        kurum_id, _, err = resolve_kurum_and_sube(request)
        if err:
            return err
        deleted, _ = ConversationRoutingRule.objects.filter(kurum_id=kurum_id, pk=rule_id).delete()
        if not deleted:
            return Response({'error': 'Kural bulunamadı.'}, status=404)
        return Response({'ok': True})

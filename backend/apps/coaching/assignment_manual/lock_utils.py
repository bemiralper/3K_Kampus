"""Ödev kontrol kilidi — kontrol günü bittikten sonra düzenleme/silme engeli."""

from datetime import date, timedelta

from django.utils import timezone

from .models import AssignmentTask, ManualAssignment

CONTROL_LOCK_MESSAGE = (
    'Kontrol günü sona erdiği için bu ödev kilitlidir. Yönetici kilidi açmadan düzenlenemez veya silinemez.'
)

CONTROL_LOCK_OVERRIDE_ROLES = frozenset({
    'super_admin',
    'admin',
    'kurum_yoneticisi',
    'sube_yoneticisi',
    'egitim_yoneticisi',
    'mudur',
    'mudir_yardimcisi',
    'sube_muduru',
})


def can_override_assignment_control_lock(user) -> bool:
    """
    Yönetici, kontrol günü geçmiş ödevi düzenleyebilir / yeniden aktif edebilir.

    Koç profili olsa bile rol/süper kullanıcı yeterlidir — unutulan
    ertelemede sonraki haftanın işini yeniden girmek zorunda kalmasınlar.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if getattr(user, 'is_superuser', False):
        return True
    try:
        role_code = user.user_role.role.code
    except Exception:
        return False
    return role_code in CONTROL_LOCK_OVERRIDE_ROLES


def assignment_due_local_date(assignment) -> date | None:
    if not assignment.due_date:
        return None
    if timezone.is_aware(assignment.due_date):
        return timezone.localtime(assignment.due_date).date()
    return assignment.due_date.date()


def assignment_has_control_evaluation(assignment, *, use_prefetch: bool = False) -> bool:
    """
    En az bir görev değerlendirilmiş veya ödev getirilmedi işaretlenmiş.

    `use_prefetch=True` — çağıran taraf `lessons`/`lessons__tasks` ilişkilerini
    zaten `prefetch_related` ile yüklediyse (örn. liste serializer'ı), bellekteki
    prefetch cache üzerinden hesaplar ve ek bir DB sorgusu yapmaz (N+1 önlenir).
    Varsayılan `False` — tek kayıt (detay/aksiyon) senaryolarında güvenli DB sorgusu.
    """
    if assignment.non_submission_reason:
        return True
    annotated_eval = getattr(assignment, '_evaluated_task_count', None)
    if annotated_eval is not None:
        return int(annotated_eval) > 0
    if use_prefetch:
        return any(
            task.completion_status != AssignmentTask.CompletionStatus.PENDING
            for lesson in assignment.lessons.all()
            for task in lesson.tasks.all()
        )
    return AssignmentTask.objects.filter(
        lesson_block__assignment=assignment,
    ).exclude(
        completion_status=AssignmentTask.CompletionStatus.PENDING,
    ).exists()


def get_control_lock_grace_days(kurum_id: int | None) -> int:
    """Kurum bazlı ödev kontrol kilit toleransı (gün). Ayar yoksa 0 (anında kilit)."""
    if not kurum_id:
        return 0
    from apps.coaching.models import AssignmentControlLockSetting

    setting = (
        AssignmentControlLockSetting.objects.filter(kurum_id=kurum_id)
        .values_list('grace_days', flat=True)
        .first()
    )
    return int(setting) if setting is not None else 0


def assignment_control_date_passed(assignment, *, grace_days: int | None = None) -> bool:
    """Kontrol günü + tolerans süresi bugünden önceyse True."""
    due = assignment_due_local_date(assignment)
    if not due:
        return False
    if grace_days is None:
        student = getattr(assignment, 'student', None)
        kurum_id = getattr(student, 'kurum_id', None) if student is not None else None
        grace_days = get_control_lock_grace_days(kurum_id)
    deadline = due + timedelta(days=max(0, int(grace_days)))
    return timezone.localdate() > deadline


def is_assignment_control_locked(
    assignment,
    *,
    use_prefetch: bool = False,
    grace_days: int | None = None,
) -> bool:
    """
    Kontrol günü (+ varsa kurum tolerans süresi) geçmiş tüm ödevler (taslak hariç)
    doğrudan kilitlenir — ilk görev işaretlenene kadar beklenmez.
    Yönetici kilidi açsa bile (`control_opened_for_coach=True`) yeni kontrol tarihi
    belirlenene kadar değerlendirme kilitli kalır.
    """
    if getattr(assignment, 'status', None) == ManualAssignment.Status.DRAFT:
        return False
    return assignment_control_date_passed(assignment, grace_days=grace_days)


def can_request_assignment_unlock(assignment, user, *, grace_days: int | None = None) -> bool:
    """Koç, kilitli ve henüz açılmamış / talep gönderilmemiş ödev için açma talebi gönderebilir."""
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if can_override_assignment_control_lock(user):
        return False
    if getattr(assignment, 'control_opened_for_coach', False):
        return False
    if getattr(assignment, 'unlock_requested_at', None):
        return False
    return is_assignment_control_locked(assignment, grace_days=grace_days)


def can_open_assignment_for_coach(assignment, user, *, grace_days: int | None = None) -> bool:
    """Yönetici, kontrol tarihi geçmiş ve henüz koça açılmamış ödevi açabilir."""
    if not can_override_assignment_control_lock(user):
        return False
    if getattr(assignment, 'control_opened_for_coach', False):
        return False
    return assignment_control_date_passed(assignment, grace_days=grace_days)


def can_set_new_control_date(assignment, user, *, grace_days: int | None = None) -> bool:
    """
    Koç: yalnızca yönetici ödevi açtıysa yeni kontrol tarihi belirleyebilir.
    Yönetici: kontrol tarihi geçmiş veya koça açık ödevde tarihi kendisi de verebilir.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if getattr(assignment, 'control_opened_for_coach', False):
        return True
    if not can_override_assignment_control_lock(user):
        return False
    return assignment_control_date_passed(assignment, grace_days=grace_days)


def clear_unlock_request(assignment) -> None:
    """Kilit açıldığında veya yeni kontrol tarihi verildiğinde bekleyen talebi temizler."""
    assignment.unlock_requested_at = None
    assignment.unlock_requested_by = None
    assignment.unlock_request_reason = ''


def apply_new_control_date(assignment, parsed_date, reason=''):
    """
    Yeni kontrol günü yaz. Erteleme hakkını tüketmez.
    Koça-açık bayrağını ve bekleyen açma talebini kapatır; COMPLETED/OVERDUE ise yeniden açar.
    """
    if not assignment.original_due_date:
        assignment.original_due_date = assignment.due_date

    assignment.due_date = parsed_date
    if reason:
        assignment.postpone_reason = reason

    assignment.control_opened_for_coach = False
    clear_unlock_request(assignment)

    if assignment.status in (
        ManualAssignment.Status.COMPLETED,
        ManualAssignment.Status.OVERDUE,
        ManualAssignment.Status.CANCELLED,
    ):
        assignment.status = (
            ManualAssignment.Status.IN_PROGRESS
            if assignment.completion_percent > 0
            else ManualAssignment.Status.ASSIGNED
        )
        if assignment.completed_date:
            assignment.completed_date = None

    if assignment.non_submission_reason:
        assignment.non_submission_reason = ''
        assignment.non_submission_note = ''

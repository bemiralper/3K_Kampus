from django.apps import AppConfig


class StudentPortalConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.student_portal'
    label = 'student_portal'
    verbose_name = 'Öğrenci Portalı'

    def ready(self):
        from . import signals  # noqa: F401

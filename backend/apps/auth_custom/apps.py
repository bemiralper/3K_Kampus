from django.apps import AppConfig


class AuthCustomConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.auth_custom'
    verbose_name = 'Kimlik ve Oturum Yönetimi'

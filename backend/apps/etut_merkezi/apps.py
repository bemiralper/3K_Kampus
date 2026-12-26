from django.apps import AppConfig


class EtutMerkeziConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.etut_merkezi'
    verbose_name = 'Etüt Merkezi v2'

    def ready(self):
        try:
            from apps.yedekleme.registry import register_resources
            from .backup_resources import RESOURCES
            register_resources(self.label, RESOURCES)
        except Exception:
            # Partial boot / migrate sırasında yedekleme kayıt defteri hazır olmayabilir.
            pass

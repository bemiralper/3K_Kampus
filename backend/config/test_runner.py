"""
Proje test runner'ı.

`backend/apps` bir namespace paketidir (`__init__.py` yok). Keşif `apps/<app>`
yolundan başlatıldığında unittest üst dizin olarak `apps/` seçer ve modülleri
`coaching.x` gibi ikinci bir isimle import eder. Aynı model dosyası hem
`apps.coaching.x` hem `coaching.x` altında yüklenince Django uygulama kaydı
"Conflicting models" hatası verir. Keşif kökünü sabitleyerek modül adlarının
gerçek import yoluyla (`apps.*`) aynı kalmasını sağlıyoruz.
"""
from pathlib import Path

from django.conf import settings
from django.test.runner import DiscoverRunner


class LmsTestRunner(DiscoverRunner):
    def __init__(self, *args, top_level=None, **kwargs):
        super().__init__(
            *args,
            top_level=top_level or str(settings.BASE_DIR),
            **kwargs,
        )

    def load_tests_for_label(self, label, discover_kwargs):
        # Bazı uygulamalar namespace paketi, test klasörleri ise normal paket.
        # unittest Python 3.13'te namespace dizinini keşif başlangıcı kabul etmez.
        root = Path(self.top_level).resolve()
        app_path = Path(label).resolve()
        if label.startswith('apps.') and '/' not in label:
            app_path = root.joinpath(*label.split('.'))
        tests_path = app_path / 'tests'
        if (
            app_path.parent == root / 'apps'
            and not (app_path / '__init__.py').is_file()
            and (tests_path / '__init__.py').is_file()
        ):
            label = str(tests_path)
        return super().load_tests_for_label(label, discover_kwargs)

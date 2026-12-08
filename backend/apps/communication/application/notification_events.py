"""
Bildirim olayı katalogu.

Her LMS modülü mesaj gönderirken bir olay anahtarı (`odev.plan` gibi) kullanır.
Hangi şablonun kullanılacağı kodda değil, `NotificationTemplateBinding` kayıtlarında
tutulur; bu katalog yalnızca olayın kimliğini, alıcı rollerini, kullanılabilir
değişkenleri ve şablon bağlanmadığındaki varsayılan metni tanımlar.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Mapping

from apps.communication.domain.enums import RecipientType

MODULE_ODEV = 'odev'
MODULE_YOKLAMA = 'yoklama'
MODULE_ODEME = 'odeme'
MODULE_GORUSME = 'gorusme'
MODULE_SINAV = 'sinav'
MODULE_TAKVIM = 'takvim'
MODULE_DEVAMSIZLIK = 'devamsizlik'
MODULE_FINANS = 'finans'
MODULE_DUYURU = 'duyuru'
MODULE_OGRENCI = 'ogrenci'
MODULE_AKADEMIK = 'akademik'
MODULE_KOC = 'koc'
MODULE_OZEL_DERS = 'ozel_ders'

MODULE_LABELS: Mapping[str, str] = MappingProxyType({
    MODULE_ODEV: 'Ödev',
    MODULE_YOKLAMA: 'Yoklama',
    MODULE_ODEME: 'Ödeme',
    MODULE_GORUSME: 'Görüşme',
    MODULE_SINAV: 'Sınav',
    MODULE_TAKVIM: 'Takvim',
    MODULE_DEVAMSIZLIK: 'Devamsızlık',
    MODULE_FINANS: 'Finans',
    MODULE_DUYURU: 'Duyuru',
    MODULE_OGRENCI: 'Öğrenci',
    MODULE_AKADEMIK: 'Akademik',
    MODULE_KOC: 'Koçluk',
    MODULE_OZEL_DERS: 'Özel Ders',
})

YOKLAMA_GROUP_LABELS: Mapping[str, str] = MappingProxyType({
    'kutuphane': 'Yoklama — Kütüphane',
    'sinif': 'Yoklama — Sınıf',
})


def template_group_for_event(event: 'NotificationEvent | None') -> str:
    """Bildirim olayının yerel şablon grubu anahtarı (`yoklama:kutuphane`, `akademik:sinif_programi`)."""
    if event is None:
        return ''
    if event.group:
        return f'{event.module}:{event.group}'
    return event.module or ''


def template_group_for_event_key(event_key: str | None) -> str:
    if not event_key:
        return ''
    return template_group_for_event(get_event(event_key))


def template_group_label(group_key: str | None) -> str:
    key = (group_key or '').strip()
    if not key:
        return 'Genel'
    if ':' in key:
        module, suffix = key.split(':', 1)
        if module == MODULE_YOKLAMA:
            return YOKLAMA_GROUP_LABELS.get(
                suffix, f'{MODULE_LABELS.get(MODULE_YOKLAMA, MODULE_YOKLAMA)} — {suffix}',
            )
        for event in NOTIFICATION_EVENTS:
            if event.hidden_in_ui:
                continue
            if event.module == module and event.group == suffix:
                prefix = MODULE_LABELS.get(module, module)
                label = event.group_label or suffix
                return f'{prefix} — {label}'
        prefix = MODULE_LABELS.get(module, module)
        return f'{prefix} — {suffix}'
    return MODULE_LABELS.get(key, key)


def list_template_groups() -> list[dict[str, str]]:
    """UI filtreleri için benzersiz şablon grupları."""
    seen: set[str] = set()
    items: list[dict[str, str]] = []
    for event in NOTIFICATION_EVENTS:
        if event.hidden_in_ui:
            continue
        key = template_group_for_event(event)
        if not key or key in seen:
            continue
        seen.add(key)
        items.append({'key': key, 'label': template_group_label(key)})
    return items

COMMON_VARIABLES = ('kurum_ad', 'sube', 'sinif')
KUTUPHANE_ETUT_VARIABLES = (
    'ilk_etut_saati',
    'son_etut_cikis_saati',
)


@dataclass(frozen=True)
class NotificationEvent:
    """Şablon bağlanabilir tek bir bildirim olayı."""

    key: str
    module: str
    label: str
    recipients: tuple[str, ...]
    opt_in_category: str
    variables: tuple[str, ...]
    meta_name_base: str
    default_bodies: Mapping[str, str]
    has_document: bool = False
    # IMAGE header Meta şablonu + runtime görsel eki (doğum günü vb.)
    has_image: bool = False
    description: str = ''
    # Bildirim Şablonları'nda aynı modül altında alt başlık (ör. Yoklama → Kütüphane / Sınıf).
    group: str = ''
    group_label: str = ''
    # True ise Bildirim Şablonları UI/katalogundan gizlenir; dispatch/hook çalışmaya devam eder.
    hidden_in_ui: bool = False
    legacy_meta_names: Mapping[str, tuple[str, ...]] = field(
        default_factory=lambda: MappingProxyType({}),
    )

    @property
    def module_label(self) -> str:
        return MODULE_LABELS.get(self.module, self.module)

    def suggested_meta_name(self, recipient_type: str) -> str:
        return f'{self.meta_name_base}_{(recipient_type or "").lower()}'

    def meta_name_candidates(self, recipient_type: str) -> tuple[str, ...]:
        """Otomatik keşif için aranacak Meta şablon adları (öncelik sırasıyla)."""
        names = [self.suggested_meta_name(recipient_type)]
        names.extend(self.legacy_meta_names.get(recipient_type, ()))
        return tuple(dict.fromkeys(n for n in names if n))

    def default_body(self, recipient_type: str) -> str:
        return self.default_bodies.get(recipient_type) or self.default_bodies.get('*', '')

    def supports(self, recipient_type: str) -> bool:
        return recipient_type in self.recipients

    def all_variables(self) -> tuple[str, ...]:
        return tuple(dict.fromkeys((*self.variables, *COMMON_VARIABLES)))


VELI = RecipientType.VELI
OGRENCI = RecipientType.OGRENCI
PERSONEL = RecipientType.PERSONEL


NOTIFICATION_EVENTS: tuple[NotificationEvent, ...] = (
    NotificationEvent(
        key='odev.plan',
        module=MODULE_ODEV,
        label='Haftalık ödev planı (PDF)',
        description='Haftalık ödev planı PDF olarak veliye/öğrenciye gönderilir.',
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'hafta', 'hafta_no', 'teslim_tarihi', 'pdf_baslik'),
        meta_name_base='odev_plani',
        legacy_meta_names=MappingProxyType({
            VELI: ('haftalik_odev_plani_veli',),
            OGRENCI: ('haftalik_odev_plani_ogrenci',),
        }),
        default_bodies=MappingProxyType({
            VELI: '{{ogrenci_ad}} — Ödev planı ektedir.',
            OGRENCI: 'Ödev planı ektedir.',
        }),
    ),
    NotificationEvent(
        key='odev.rapor',
        module=MODULE_ODEV,
        label='Ödev kontrol raporu (PDF)',
        description='Haftalık ödev kontrol raporu PDF olarak gönderilir.',
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'hafta', 'hafta_no', 'pdf_baslik'),
        meta_name_base='odev_raporu',
        legacy_meta_names=MappingProxyType({
            VELI: ('haftalik_odev_raporu_veli',),
            OGRENCI: ('haftalik_odev_raporu_ogrenci',),
        }),
        default_bodies=MappingProxyType({
            VELI: '{{ogrenci_ad}} — Ödev kontrol raporu ektedir.',
            OGRENCI: 'Ödev kontrol raporu ektedir.',
        }),
    ),
    NotificationEvent(
        key='odev.atama',
        module=MODULE_ODEV,
        label='Yeni ödev atandı',
        recipients=(VELI,),
        opt_in_category='duyuru',
        variables=('ogrenci_ad', 'veli_ad', 'odev_baslik', 'teslim_tarihi'),
        meta_name_base='odev_atama',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} için yeni ödev atandı: {{odev_baslik}}. '
                'Teslim tarihi: {{teslim_tarihi}}. Bilgilerinize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='yoklama.gelmedi',
        module=MODULE_YOKLAMA,
        label='Kütüphane — gelmedi',
        group='kutuphane',
        group_label='Kütüphane',
        description='Kütüphane / etüt salonu yoklamasında öğrenci gelmedi bildirimi (veli).',
        recipients=(VELI, OGRENCI),
        opt_in_category='devamsizlik',
        variables=(
            'ogrenci_ad', 'veli_ad', 'tarih', 'saat',
            'yoklama_tarihi', 'oturum_ad', 'giris_saati', 'cikis_saati',
            'salon_ad', 'ders_no', *KUTUPHANE_ETUT_VARIABLES,
        ),
        meta_name_base='yoklama_gelmedi',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'yoklama_devamsizlik_veli',
                'kutuphane_yoklama_veli_gelmedi',
            ),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} bugün {{yoklama_tarihi}} tarihinde '
                '{{oturum_ad}} oturumuna {{salon_ad}} salonunda gelmemiştir. '
                '{{kurum_ad}} bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, {{yoklama_tarihi}} tarihinde {{oturum_ad}} '
                'oturumuna gelmedi olarak işlendi. Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='yoklama.gec',
        module=MODULE_YOKLAMA,
        label='Kütüphane — geç kalma',
        group='kutuphane',
        group_label='Kütüphane',
        description='Kütüphane / etüt salonu yoklamasında geç giriş bildirimi.',
        recipients=(VELI, OGRENCI),
        opt_in_category='devamsizlik',
        variables=(
            'ogrenci_ad', 'veli_ad', 'tarih', 'saat',
            'yoklama_tarihi', 'oturum_ad', 'giris_saati', 'cikis_saati',
            'salon_ad', 'ders_no', *KUTUPHANE_ETUT_VARIABLES,
        ),
        meta_name_base='yoklama_gec',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'kutuphane_yoklama_veli_gec_v2',
                'kutuphane_yoklama_veli_gec',
            ),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} bugün {{oturum_ad}} oturumuna '
                '{{giris_saati}} saatinde geç giriş yapmıştır. '
                '({{salon_ad}} — {{yoklama_tarihi}}) {{kurum_ad}} bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, {{yoklama_tarihi}} tarihinde yoklama kaydın '
                'geç olarak işlendi. Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='yoklama.cikis',
        module=MODULE_YOKLAMA,
        label='Kütüphane — çıkış',
        group='kutuphane',
        group_label='Kütüphane',
        description='Kütüphane / etüt salonu yoklamasında çıkış bildirimi.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'ogrenci_ad', 'veli_ad', 'tarih', 'saat',
            'yoklama_tarihi', 'oturum_ad', 'giris_saati', 'cikis_saati',
            'salon_ad', 'ders_no', *KUTUPHANE_ETUT_VARIABLES,
        ),
        meta_name_base='yoklama_cikis',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'kutuphane_yoklama_veli_cks',
                'kutuphane_yoklama_veli_cikis',
            ),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} öğrencisi {{oturum_ad}} oturumunda '
                '{{cikis_saati}} saatinde çıkış yapmıştır. '
                '({{salon_ad}}, {{yoklama_tarihi}}) {{kurum_ad}} bilgilerinize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinif.yoklama.gelmedi',
        module=MODULE_YOKLAMA,
        label='Sınıf — gelmedi',
        group='sinif',
        group_label='Sınıf',
        description='Sınıf ders / günlük yoklamasında öğrenci gelmedi bildirimi.',
        recipients=(VELI, OGRENCI),
        opt_in_category='devamsizlik',
        variables=('ogrenci_ad', 'veli_ad', 'tarih', 'saat', 'sinif', 'oturum_ad', 'giris_saati'),
        meta_name_base='sinif_yoklama_gelmedi',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'gunluk_ders_yoklama_veli',
                'gunluk_ders_yoklama_veli_gelmedi',
                'sinif_yoklama_gelmedi',
            ),
            OGRENCI: ('sinif_yoklama_gelmedi',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                '*Değerli Velimiz,*\n'
                'Öğrencimiz {{ogrenci_ad}}’ın {{tarih}} tarihinde gerçekleştirilen '
                '{{sinif}} sınıfı derslerine katılım sağlamadığı ve yoklama durumunun '
                '*“Gelmedi” *olarak sisteme kaydedildiği bilgilerinize sunarız.\n'
                'Öğrencimizin ders devamlılığını düzenli şekilde sürdürmesini önemle rica ederiz.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, {{tarih}} tarihinde {{sinif}} sınıfı '
                'yoklamasında gelmedi olarak işlendi. Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinif.yoklama.gunluk_ozet',
        module=MODULE_YOKLAMA,
        label='Sınıf — günlük devamsızlık özeti',
        group='sinif',
        group_label='Sınıf',
        description='Gün içinde katılım sağlanmayan sınıf periyotlarının veli özeti.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=('ogrenci_ad', 'tarih', 'oturumlar'),
        meta_name_base='sinif_yoklama_gunluk_ozet',
        default_bodies=MappingProxyType({
            VELI: '{{ogrenci_ad}} adlı öğrencimizin {{tarih}} tarihinde katılmadığı periyotlar: {{oturumlar}}.',
        }),
    ),
    NotificationEvent(
        key='sinif.yoklama.gec',
        module=MODULE_YOKLAMA,
        label='Sınıf — geç kalma',
        group='sinif',
        group_label='Sınıf',
        description='Sınıf ders / günlük yoklamasında geç giriş bildirimi.',
        recipients=(VELI, OGRENCI),
        opt_in_category='devamsizlik',
        variables=('ogrenci_ad', 'veli_ad', 'tarih', 'saat', 'sinif', 'oturum_ad', 'giris_saati'),
        meta_name_base='sinif_yoklama_gec',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'gunluk_ders_yoklama_veli_gec',
                'sinif_yoklama_gec',
            ),
            OGRENCI: ('sinif_yoklama_gec',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                '*Değerli Velimiz,*\n\n'
                'Öğrencimiz {{ogrenci_ad}}’ın {{tarih}} tarihinde gerçekleştirilen '
                '{{sinif}} sınıfı derslerine *{{saat}} itibarıyla katılım sağladığı* '
                've yoklama durumunun *“Geç”* olarak sisteme kaydedildiği bilgilerinize sunarız.\n\n'
                'Öğrencimizin derslere zamanında katılım göstermesini önemle rica ederiz.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, {{tarih}} tarihinde {{sinif}} sınıfı '
                'yoklamasında geç olarak işlendi. Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='odeme.hatirlatma',
        module=MODULE_ODEME,
        label='Ödeme hatırlatma',
        description=(
            'Vadesi yaklaşan taksit hatırlatması (cron / manuel). '
            'Muhasebe WhatsApp hattı üzerinden veliye gider.'
        ),
        recipients=(VELI,),
        opt_in_category='odeme',
        variables=(
            'ogrenci_ad', 'veli_ad', 'taksit_no', 'vade_tarihi',
            'kalan_tutar', 'taksit_tutar', 'sozlesme_no',
        ),
        meta_name_base='odeme_hatirlatma',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} öğrencisi için {{taksit_no}}. '
                'taksit ödemesinin vadesi {{vade_tarihi}} tarihidir. '
                'Kalan tutar {{kalan_tutar}} TL. Sözleşme no: {{sozlesme_no}}. '
                'Bilgilerinize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='odeme.gecikme',
        module=MODULE_ODEME,
        label='Ödeme gecikme',
        description=(
            'Gecikmiş taksit bildirimi (tekil veya toplu). '
            'Meta gövdesinde çok satırlı taksit listesi kullanılmaz; '
            'özet tutar alanları tercih edilir.'
        ),
        recipients=(VELI,),
        opt_in_category='odeme',
        variables=(
            'ogrenci_ad', 'veli_ad', 'taksit_no', 'vade_tarihi', 'kalan_tutar',
            'taksit_tutar', 'gecikme_gunu', 'toplam_gecikmis_tutar', 'sozlesme_no',
            'taksit_detay_listesi', 'taksit_sayisi', 'max_gecikme_gunu',
        ),
        meta_name_base='odeme_gecikme',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} için gecikmiş taksit ödemesi '
                'bulunmaktadır (taksit: {{taksit_no}}). Gecikme {{gecikme_gunu}} gündür. '
                'Kalan tutar {{kalan_tutar}} TL, toplam gecikmiş tutar '
                '{{toplam_gecikmis_tutar}} TL. Sözleşme no: {{sozlesme_no}}. '
                'Lütfen en kısa sürede ödeme yapınız.'
            ),
        }),
    ),
    NotificationEvent(
        key='odeme.plan',
        module=MODULE_ODEME,
        label='Ödeme planı (PDF)',
        description='Ödeme planı PDF olarak gönderilir (DOCUMENT header Meta şablonu gerekir).',
        recipients=(VELI, OGRENCI),
        opt_in_category='genel',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'sozlesme_no', 'pdf_baslik'),
        meta_name_base='odeme_plani',
        legacy_meta_names=MappingProxyType({
            VELI: ('odeme_plan_veli',),
            OGRENCI: ('odeme_plan_ogrenci', 'odeme_plan_veli'),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} için ödeme planı ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, ödeme planı ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='odeme.makbuz',
        module=MODULE_ODEME,
        label='Tahsilat makbuzu (PDF)',
        description='Tahsilat makbuzu PDF olarak gönderilir (DOCUMENT header Meta şablonu gerekir).',
        recipients=(VELI, OGRENCI),
        opt_in_category='genel',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'sozlesme_no', 'pdf_baslik'),
        meta_name_base='odeme_makbuzu',
        legacy_meta_names=MappingProxyType({
            VELI: ('tahsilat_makbuzu_veli',),
            OGRENCI: ('tahsilat_makbuzu_ogrenci', 'tahsilat_makbuzu_veli'),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} için tahsilat makbuzu ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, tahsilat makbuzu ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='odeme.sozlesme',
        module=MODULE_ODEME,
        label='Sözleşme belgesi (PDF)',
        description='Sözleşme PDF olarak gönderilir (DOCUMENT header Meta şablonu gerekir).',
        recipients=(VELI, OGRENCI),
        opt_in_category='genel',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'sozlesme_no', 'pdf_baslik'),
        meta_name_base='odeme_sozlesmesi',
        legacy_meta_names=MappingProxyType({
            VELI: (
                'szleme_belgesi_veli',
                'sozlesme_belgesi_veli',
            ),
            OGRENCI: (
                'szleme_belgesi_ogrenci',
                'szleme_belgesi_veli',
                'sozlesme_belgesi_ogrenci',
            ),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}}, {{ogrenci_ad}} için sözleşme belgesi ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, sözleşme belgesi ektedir. '
                'Sözleşme no: {{sozlesme_no}}. İyi günler dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='gorusme.hatirlatma',
        module=MODULE_GORUSME,
        label='Görüşme hatırlatma',
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        variables=('ogrenci_ad', 'veli_ad', 'koc_ad', 'tarih', 'saat', 'konu'),
        meta_name_base='gorusme_hatirlatma',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} için {{tarih}} {{saat}} tarihinde '
                '{{koc_ad}} ile planlanmış görüşme bulunmaktadır. Konu: {{konu}}.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, {{tarih}} {{saat}} tarihinde {{koc_ad}} ile '
                'görüşmeniz planlandı. Konu: {{konu}}.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.sonuc',
        module=MODULE_SINAV,
        label='Sınav sonucu yayınlandı',
        recipients=(VELI,),
        opt_in_category='duyuru',
        variables=('ogrenci_ad', 'veli_ad', 'sinav_ad'),
        meta_name_base='sinav_sonuc',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, "{{sinav_ad}}" sınav sonuçları yayınlandı. '
                'Öğrencinizin sonuçlarını panelden görüntüleyebilirsiniz.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.hatirlatma',
        module=MODULE_SINAV,
        label='Sınav bilgilendirmesi (salon / sıra)',
        description=(
            'Ölçme → Katılımcılar ekranından öğrenci ve veliye salon, sıra, '
            'tarih ve saat bilgisiyle sınav mesajı gönderilir.'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        variables=(
            'ogrenci_ad', 'veli_ad',
            'sinav_adi', 'sinav_tarihi', 'baslama_saati', 'bitis_saati',
            'sinav_salonu', 'sira_no',
            'sinav_ad', 'tarih', 'salon_ad', 'sira',
        ),
        meta_name_base='sinav_hatirlatma',
        default_bodies=MappingProxyType({
            VELI: (
                '*Sınav Bilgilendirmesi*\n'
                '\n'
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin sınav bilgileri aşağıdaki gibidir:\n'
                '\n'
                '📝 *Sınav:* {{sinav_adi}}\n'
                '📅 *Tarih:* {{sinav_tarihi}}\n'
                '🕐 *Başlama:* {{baslama_saati}}\n'
                '🕐 *Bitiş:* {{bitis_saati}}\n'
                '🏫 *Salon:* {{sinav_salonu}}\n'
                '💺 *Sıra No:* {{sira_no}}\n'
                '\n'
                '⚠️ *Önemli:* Sınav başladıktan sonra salona öğrenci alınmayacaktır. '
                'Öğrencimizin sınav saatinden önce belirtilen salonda ve sıra numarasında '
                'hazır bulunmasını rica ederiz.\n'
                '\n'
                '*Başarılar dileriz!* 🌟\n'
                '\n'
                '{{kurum_ad}}'
            ),
            OGRENCI: (
                '*Sınav Bilgilendirmesi*\n'
                '\n'
                'Sevgili Öğrencimiz,\n'
                '\n'
                'Sınav bilgilerin aşağıdaki gibidir:\n'
                '\n'
                '📝 *Sınav:* {{sinav_adi}}\n'
                '📅 *Tarih:* {{sinav_tarihi}}\n'
                '🕐 *Başlama:* {{baslama_saati}}\n'
                '🕐 *Bitiş:* {{bitis_saati}}\n'
                '🏫 *Salon:* {{sinav_salonu}}\n'
                '💺 *Sıra No:* {{sira_no}}\n'
                '\n'
                '⚠️ *Önemli:* Sınav başladıktan sonra salona öğrenci alınmayacaktır. '
                'Bu nedenle sınav saatinden önce belirtilen salonda ve sıra numaranda '
                'hazır bulunman gerekmektedir.\n'
                '\n'
                '*Başarılar dileriz!* 🌟\n'
                '\n'
                '{{kurum_ad}}'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.yoklama',
        module=MODULE_SINAV,
        label='Sınav yoklama — katılmadı',
        description=(
            'Ölçme → Katılımcılar yoklamasında gelmedi işaretlenen öğrenci '
            've velisine katılmama bildirimi gönderilir.'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='devamsizlik',
        variables=(
            'ogrenci_ad', 'veli_ad',
            'sinav_adi', 'sinav_tarihi', 'baslama_saati', 'bitis_saati',
            'sinav_salonu', 'sira_no',
            'sinav_ad', 'tarih', 'salon_ad', 'sira',
        ),
        meta_name_base='sinav_yoklama',
        default_bodies=MappingProxyType({
            VELI: (
                '*Sınav Yoklama Bilgilendirmesi*\n'
                '\n'
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{sinav_adi}}* sınavına katılım '
                'sağlamadığı tespit edilmiştir.\n'
                '\n'
                '📅 *Sınav Tarihi:* {{sinav_tarihi}}\n'
                '🕐 *Sınav Saati:* {{baslama_saati}} – {{bitis_saati}}\n'
                '\n'
                'Sınav yoklamasında öğrencimiz *katılmadı* olarak kaydedilmiştir.\n'
                '\n'
                'Bilginize sunarız.\n'
                '\n'
                '{{kurum_ad}}'
            ),
            OGRENCI: (
                '*Sınav Yoklama Bilgilendirmesi*\n'
                '\n'
                'Sevgili Öğrencimiz,\n'
                '\n'
                '*{{sinav_adi}}* sınavına katılım sağlamadığın tespit edilmiştir.\n'
                '\n'
                '📅 *Sınav Tarihi:* {{sinav_tarihi}}\n'
                '🕐 *Sınav Saati:* {{baslama_saati}} – {{bitis_saati}}\n'
                '\n'
                'Sınav yoklamasında *katılmadı* olarak kaydedildin.\n'
                '\n'
                'Bilgin olsun.\n'
                '\n'
                '{{kurum_ad}}'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.karne',
        module=MODULE_SINAV,
        label='Sınav karnesi (PDF)',
        description=(
            'Ölçme → öğrenci listesinden sınav sonuç belgesi (karne) PDF olarak '
            'veliye ve öğrenciye WhatsApp ile gönderilir '
            '(DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=(
            'ogrenci_ad', 'veli_ad',
            'sinav_ad', 'sinav_adi', 'sinav_tarihi', 'tarih',
            'baslama_saati', 'bitis_saati', 'oturum_ad',
            'puan', 'net', 'pdf_baslik',
        ),
        meta_name_base='sinav_karne',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} öğrencimizin "{{sinav_ad}}" '
                'sınav sonuç belgesi ektedir. Puan: {{puan}}, net: {{net}}.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, "{{sinav_ad}}" sınav sonuç belgen ektedir. '
                'Puan: {{puan}}, net: {{net}}.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.giris_belgesi',
        module=MODULE_SINAV,
        label='Sınav giriş belgesi (PDF)',
        description=(
            'Tek deneme kaydı sonunda seçilen öğrenciye veya veliye sınav giriş '
            'belgesi PDF olarak gönderilir. Metin Bildirim Şablonları’ndan '
            'değiştirilebilir. Gönderim sohbetlerde görünür.'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=(
            'ogrenci_ad', 'veli_ad',
            'sinav_adi', 'sinav_ad', 'sinav_tarihi', 'tarih',
            'baslama_saati', 'bitis_saati', 'hazir_bulunma',
            'sinav_salonu', 'sira_no', 'sure',
        ),
        meta_name_base='sinav_giris_belgesi',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} öğrencimizin "{{sinav_adi}}" '
                'sınav giriş belgesi ektedir. Tarih: {{sinav_tarihi}}. '
                'Saat: {{baslama_saati}}–{{bitis_saati}}. '
                'Salon: {{sinav_salonu}}, sıra: {{sira_no}}. '
                'Sınavdan 15 dakika önce ({{hazir_bulunma}}) hazır bulunulmalıdır. '
                '{{kurum_ad}} ölçme birimi.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, "{{sinav_adi}}" sınav giriş belgen ektedir. '
                'Tarih: {{sinav_tarihi}}. Saat: {{baslama_saati}}–{{bitis_saati}}. '
                'Salon: {{sinav_salonu}}, sıra: {{sira_no}}. '
                'Sınavdan 15 dakika önce ({{hazir_bulunma}}) salonda hazır ol. '
                '{{kurum_ad}} ölçme birimi.'
            ),
        }),
    ),
    NotificationEvent(
        key='sinav.cevap_anahtari',
        module=MODULE_SINAV,
        label='Sınav cevap anahtarı (PDF)',
        description=(
            'Yayın saatinde sınava giren öğrenci ve veliye cevap anahtarı PDF olarak '
            'gönderilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=(
            'ogrenci_ad', 'veli_ad',
            'sinav_ad', 'sinav_adi', 'sinav_tarihi', 'tarih',
            'baslama_saati', 'bitis_saati',
            'pdf_baslik',
        ),
        meta_name_base='sinav_cevap_anahtari',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} öğrencimizin "{{sinav_ad}}" '
                'sınav cevap anahtarı ektedir.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, "{{sinav_ad}}" sınav cevap anahtarın ektedir.'
            ),
        }),
    ),
    NotificationEvent(
        key='takvim.etkinlik',
        module=MODULE_TAKVIM,
        label='Takvim etkinliği bildirimi',
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        variables=('ogrenci_ad', 'veli_ad', 'baslik', 'tarih', 'saat', 'aciklama'),
        meta_name_base='takvim_etkinlik',
        default_bodies=MappingProxyType({
            '*': 'Sayın velimiz, {{baslik}} etkinliği {{tarih}} tarihindedir. {{aciklama}}',
        }),
    ),
    NotificationEvent(
        key='akademik.sinif_programi',
        module=MODULE_AKADEMIK,
        group='sinif_programi',
        group_label='Sınıf Programı',
        label='Sınıf Programı',
        description=(
            'Görüntüleme → Sınıf Programı ekranından haftalık program PDF olarak '
            'veliye ve öğrenciye WhatsApp ile gönderilir. Metin Bildirim Şablonları’ndan '
            'değiştirilebilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'sinif', 'donem', 'pdf_baslik'),
        meta_name_base='sinif_programi',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}},\n\n'
                '{{sube}} şubesinde {{ogrenci_ad}} ({{sinif}}) öğrencimizin '
                '{{donem}} dönemi haftalık ders programı ektedir.\n\n'
                'Bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                '{{sube}} — {{sinif}} sınıfının {{donem}} dönemi haftalık '
                'ders programın ektedir.\n\n'
                'Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='akademik.ogretmen_programi',
        module=MODULE_AKADEMIK,
        group='ogretmen_programi',
        group_label='Öğretmen Programı',
        label='Öğretmen Programı',
        description=(
            'Görüntüleme → Öğretmen Programı ekranından öğretmenin haftalık '
            'programı PDF olarak kendisine WhatsApp ile gönderilir. Metin '
            'Bildirim Şablonları’ndan değiştirilebilir '
            '(DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(PERSONEL,),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogretmen_ad', 'donem', 'pdf_baslik'),
        meta_name_base='ogretmen_programi',
        default_bodies=MappingProxyType({
            PERSONEL: (
                'Merhaba {{ogretmen_ad}},\n\n'
                '{{sube}} şubesi {{donem}} dönemi haftalık ders programınız ektedir.\n\n'
                'İyi çalışmalar dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='koc.calisma_programi',
        module=MODULE_KOC,
        label='Haftalık çalışma programı (PDF)',
        description=(
            'Koç çalışma programı çıktısı PDF olarak veliye ve öğrenciye '
            'WhatsApp ile gönderilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'hafta', 'koc_ad', 'pdf_baslik'),
        meta_name_base='calisma_programi',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}},\n\n'
                '{{ogrenci_ad}} öğrencimizin {{hafta}} haftalık çalışma programı ektedir.\n\n'
                'Bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                '{{hafta}} haftalık çalışma programın ektedir.\n\n'
                'Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='devamsizlik.takvim',
        module=MODULE_DEVAMSIZLIK,
        label='Devamsızlık takvimi (PDF)',
        description=(
            'Devamsızlık Takibi öğrenci panelinden seçilen tarih aralığının '
            'aylık takvim PDF’i veliye ve öğrenciye WhatsApp ile gönderilir '
            '(DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=(
            'ogrenci_ad', 'veli_ad',
            'baslangic_tarihi', 'bitis_tarihi',
            'gec_geldigi_gun_sayisi', 'gelmedigi_gun_sayisi',
            'pdf_baslik',
        ),
        meta_name_base='devamsizlik_takvim',
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n\n'
                'Öğrencimizin {{baslangic_tarihi}} – {{bitis_tarihi}} tarihleri '
                'arasındaki devamsızlık durumu aşağıdaki gibidir:\n\n'
                'Geç geldiği gün sayısı: {{gec_geldigi_gun_sayisi}} gün\n\n'
                'Gelmediği gün sayısı: {{gelmedigi_gun_sayisi}} gün\n\n'
                'Devamsızlık yapılan günlerin tarihleri ve ayrıntılı bilgileri için '
                'ekte gönderilen PDF raporunu incelemenizi rica ederiz.'
            ),
            OGRENCI: (
                'Sevgili Öğrencimiz,\n\n'
                '{{baslangic_tarihi}} – {{bitis_tarihi}} tarihleri arasındaki '
                'devamsızlık durumun aşağıdaki gibidir:\n\n'
                'Geç geldiğin gün sayısı: {{gec_geldigi_gun_sayisi}} gün\n\n'
                'Gelmediğin gün sayısı: {{gelmedigi_gun_sayisi}} gün\n\n'
                'Hangi günlerde geç kaldığını veya gelmediğini ve diğer ayrıntıları '
                'görmek için ekte gönderilen PDF raporunu incelemeni rica ederiz.'
            ),
        }),
    ),
    NotificationEvent(
        key='devamsizlik.bildirim',
        module=MODULE_DEVAMSIZLIK,
        label='Devamsızlık bildirimi',
        description=(
            'Legacy / kullanılmayan olay. Canlı sistem Yoklama (gelmedi/geç/çıkış) '
            'olaylarını kullanır; bu kayıt UI’da gizlidir.'
        ),
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=('ogrenci_ad', 'veli_ad', 'tarih', 'aciklama'),
        meta_name_base='devamsizlik_bildirim',
        hidden_in_ui=True,
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın velimiz, {{ogrenci_ad}} {{tarih}} tarihinde devamsızlık kaydı '
                'oluşturulmuştur. Bilgilerinize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='finans.gun_sonu',
        module=MODULE_FINANS,
        label='Gün sonu raporları (PDF)',
        description=(
            'Özet sayfasından gün sonu, detay sayfasından detay PDF’i '
            'ayrı gönderilir. Otomatik ayarda hangisinin gideceği seçilir. '
            'Tek Meta şablonunda {{rapor_ad}}, {{toplam_giren}}, '
            '{{toplam_cikan}} kullanılır. DOCUMENT header gerekir.'
        ),
        recipients=(PERSONEL,),
        opt_in_category='genel',
        has_document=True,
        variables=(
            'tarih', 'rapor_ad', 'pdf_baslik', 'personel_ad',
            'toplam_giren', 'toplam_cikan',
        ),
        meta_name_base='gun_sonu_raporu',
        default_bodies=MappingProxyType({
            PERSONEL: (
                'Değerli Yetkilimiz,\n'
                '{{tarih}} tarihine ait {{rapor_ad}} ekte PDF olarak '
                'bilgilerinize sunulmuştur.\n\n'
                'Kuruma giren: {{toplam_giren}} TL\n'
                'Kurumdan çıkan: {{toplam_cikan}} TL\n\n'
                'İyi çalışmalar dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='duyuru.genel',
        module=MODULE_DUYURU,
        label='Genel duyuru',
        recipients=(VELI, OGRENCI, PERSONEL),
        opt_in_category='duyuru',
        variables=('ogrenci_ad', 'veli_ad', 'personel_ad', 'baslik', 'mesaj'),
        meta_name_base='genel_duyuru',
        default_bodies=MappingProxyType({
            '*': '{{mesaj}}',
        }),
    ),
    NotificationEvent(
        key='ogrenci.dogum_gunu',
        module=MODULE_OGRENCI,
        label='Doğum günü kutlaması',
        description=(
            'Her gece 00:01’de doğum günü olan aktif öğrenciye WhatsApp ile '
            'görsel + mesaj gönderilir. Görseller Doğum Günü havuzundan seçilir.'
        ),
        recipients=(OGRENCI,),
        opt_in_category='duyuru',
        has_image=True,
        variables=('ogrenci_ad', 'yas', 'kurum_ad', 'sube', 'sinif'),
        meta_name_base='dogum_gunu',
        legacy_meta_names=MappingProxyType({
            OGRENCI: ('dogum_gunu_ogrenci', 'birthday_student'),
        }),
        default_bodies=MappingProxyType({
            OGRENCI: (
                'Merhaba {{ogrenci_ad}}, doğum günün kutlu olsun! '
                '{{yas}}. yaşın sağlık ve başarı getirsin.'
            ),
        }),
    ),
    NotificationEvent(
        key='ogrenci.hosgeldin',
        module=MODULE_OGRENCI,
        label='Hoş geldin mesajı (öğrenci)',
        description=(
            'Sözleşme aktif edilince öğrencinin WhatsApp (cep) numarası varsa '
            'muhasebe hattından otomatik hoş geldin mesajı gider. Numara yoksa atlanır.'
        ),
        recipients=(OGRENCI,),
        opt_in_category='duyuru',
        variables=(
            'ogrenci_ad', 'sinif_seviyesi', 'egitim_paketleri',
            'kayit_tarihi', 'sozlesme_no',
        ),
        meta_name_base='hosgeldin_mesaji',
        legacy_meta_names=MappingProxyType({
            OGRENCI: (
                'hogeldin_mesaji_ogrenci',
                'hosgeldin_ogrenci',
                'hosgeldin',
            ),
        }),
        default_bodies=MappingProxyType({
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                '{{kurum_ad}} ailesine hoş geldin. Şuben {{sube}}.\n\n'
                'Başarılar dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='ogrenci.kayit_sozlesme',
        module=MODULE_OGRENCI,
        label='Yeni kayıt sözleşmesi (yönetici)',
        description=(
            'Sözleşme aktif edilince önceden seçilmiş kurum / şube / eğitim '
            'yöneticilerine WhatsApp özeti gider. Alıcılar bu ekrandan işaretlenir.'
        ),
        recipients=(PERSONEL,),
        opt_in_category='genel',
        variables=(
            'ogrenci_ad', 'sinif_seviyesi', 'egitim_paketleri',
            'kayit_tarihi', 'kayit_yapan', 'personel_ad', 'sozlesme_no',
        ),
        meta_name_base='ogrenci_kayit_sozlesme',
        default_bodies=MappingProxyType({
            PERSONEL: (
                'Sisteme yeni bir öğrenci kaydı oluşturuldu.\n'
                '\n'
                'Öğrenci Bilgileri\n'
                'Öğrenci: {{ogrenci_ad}}\n'
                'Sınıf Seviyesi: {{sinif_seviyesi}}\n'
                'Paketler: {{egitim_paketleri}}\n'
                '\n'
                'Kayıt Bilgileri\n'
                'Kayıt Tarihi: {{kayit_tarihi}}\n'
                'Kayıt Yapan: {{kayit_yapan}}\n'
                '\n'
                'Bilginize sunarız.'
            ),
        }),
    ),
    # ── Özel ders (her olayın kendi Meta şablonu) ──
    NotificationEvent(
        key='ozel_ders.ogretmen_gelmedi',
        module=MODULE_OZEL_DERS,
        label='Özel ders — öğretmen gelmedi',
        description='Özel ders yoklamasında öğretmen gelmedi; telafi cümlesi şablonda sabittir.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
        ),
        meta_name_base='ozel_ders_ogretmen_gelmedi',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te {{ders_adi}} özel dersi*, öğretmenimizin katılım '
                'sağlayamaması nedeniyle yapılamamıştır.\n'
                '\n'
                'Dersin *telafisi yapılacaktır.* Telafi tarihi ve saati kesinleştiğinde '
                'tarafınıza ayrıca bilgi verilecektir.\n'
                '\n'
                'Anlayışınız için teşekkür ederiz.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.ogrenci_gelmedi',
        module=MODULE_OZEL_DERS,
        label='Özel ders — öğrenci gelmedi',
        description='Öğrenci gelmedi, telafi gerekmiyor. Telafi bekleniyorsa ayrı olay kullanılır.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
        ),
        meta_name_base='ozel_ders_ogrenci_gelmedi',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli', 'ozel_ders_ogrenci_gelmedi_v2_veli'),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te {{ders_adi}} özel dersine katılım sağlanamamıştır.*\n'
                '\n'
                'Bilginize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.ogrenci_gelmedi_telafi',
        module=MODULE_OZEL_DERS,
        label='Özel ders — öğrenci gelmedi (telafi)',
        description='Öğrenci gelmedi ve telafi bekleniyor. Telafi cümlesi şablonda sabittir.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
        ),
        meta_name_base='ozel_ders_ogrenci_gelmedi_telafi',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te {{ders_adi}} özel dersine katılım sağlanamamıştır.*\n'
                '\n'
                'Ders *telafi edilecektir.* Telafi tarihi ve saati kesinleştiğinde '
                'tarafınıza ayrıca bilgi verilecektir.\n'
                '\n'
                'Bilginize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.iptal',
        module=MODULE_OZEL_DERS,
        label='Özel ders — iptal',
        description='Özel ders iptal bildirimi.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
        ),
        meta_name_base='ozel_ders_iptal',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te yapılması planlanan {{ders_adi}} özel dersi* '
                'iptal edilmiştir.\n'
                '\n'
                '*İptal nedeni:* {{sebep}}\n'
                '\n'
                'Ek bilgi: {{ek_bilgi}}\n'
                '\n'
                'Bilginize sunar, anlayışınız için teşekkür ederiz.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.telafi_planlandi',
        module=MODULE_OZEL_DERS,
        label='Özel ders — telafi planlandı',
        description=(
            'Telafi dersi oluşturulduğunda veliye bildirim. '
            'Mesajda orijinal ders tarihi/saati ve telafi tarihi/saati yer alır.'
        ),
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
            'telafi_tarihi', 'telafi_saati',
        ),
        meta_name_base='ozel_ders_telafi',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te yapılamayan {{ders_adi}} özel dersinin telafisi '
                'planlanmıştır.*\n'
                '\n'
                '*Telafi Tarihi:* {{telafi_tarihi}}\n'
                '*Telafi Saati:* {{telafi_saati}}\n'
                '\n'
                'Ek bilgi: {{ek_bilgi}}\n'
                '\n'
                'Bilginize sunar, öğrencimize verimli bir ders dileriz.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.islendi',
        module=MODULE_OZEL_DERS,
        label='Özel ders — işlendi (opt-in)',
        description='Normal ders sonrası veli bildirimi; varsayılan kapalı, kullanıcı isterse açar.',
        recipients=(VELI,),
        opt_in_category='devamsizlik',
        variables=(
            'veli_ad', 'ogrenci_ad', 'ders_tarihi', 'ders_saati', 'ders_adi',
            'ogretmen_ad', 'ders_durumu', 'sebep', 'ek_bilgi',
        ),
        meta_name_base='ozel_ders_islendi',
        legacy_meta_names=MappingProxyType({
            VELI: ('ozel_ders_bilgi_veli',),
        }),
        default_bodies=MappingProxyType({
            VELI: (
                'Değerli Velimiz,\n'
                '\n'
                '{{ogrenci_ad}} öğrencimizin *{{ders_tarihi}} tarihinde saat '
                '{{ders_saati}}’te {{ders_adi}} özel dersi gerçekleştirilmiştir.*\n'
                '\n'
                'Bilginize sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.haftalik_program',
        module=MODULE_OZEL_DERS,
        label='Özel ders haftalık program (PDF)',
        description=(
            'Öğrenci özel ders haftalık şablonu PDF olarak veliye ve öğrenciye '
            'WhatsApp ile gönderilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'pdf_baslik', 'paketler'),
        meta_name_base='ozel_ders_haftalik_program',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}},\n\n'
                '{{ogrenci_ad}} öğrencimizin özel ders haftalık programı ektedir.\n\n'
                'Bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                'Özel ders haftalık programın ektedir.\n\n'
                'Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.ders_ozeti',
        module=MODULE_OZEL_DERS,
        label='Özel ders özeti (PDF)',
        description=(
            'Öğrencinin derslere göre özel ders özeti PDF olarak veliye ve öğrenciye '
            'WhatsApp ile gönderilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'pdf_baslik', 'paketler', 'donem'),
        meta_name_base='ozel_ders_ders_ozeti',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}},\n\n'
                '{{ogrenci_ad}} öğrencimizin özel ders özeti ektedir.\n\n'
                'Bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                'Özel ders özetin ektedir.\n\n'
                'Bilgine sunarız.'
            ),
        }),
    ),
    NotificationEvent(
        key='ozel_ders.ders_gecmisi',
        module=MODULE_OZEL_DERS,
        label='Özel ders geçmişi (PDF)',
        description=(
            'Seçilen dersin tarih tarih kaydı PDF olarak veliye ve öğrenciye '
            'WhatsApp ile gönderilir (DOCUMENT header Meta şablonu gerekir).'
        ),
        recipients=(VELI, OGRENCI),
        opt_in_category='duyuru',
        has_document=True,
        variables=('ogrenci_ad', 'veli_ad', 'pdf_baslik', 'paketler', 'donem', 'ders_ad', 'ders_adi'),
        meta_name_base='ozel_ders_ders_gecmisi',
        default_bodies=MappingProxyType({
            VELI: (
                'Sayın {{veli_ad}},\n\n'
                '{{ogrenci_ad}} öğrencimizin {{ders_ad}} ders geçmişi ektedir.\n\n'
                'Bilgilerinize sunarız.'
            ),
            OGRENCI: (
                'Merhaba {{ogrenci_ad}},\n\n'
                '{{ders_ad}} ders geçmişin ektedir.\n\n'
                'Bilgine sunarız.'
            ),
        }),
    ),
)


_VAR_TOKEN_RE = re.compile(r'\{\{\s*\w+\s*\}\}')

_EXAMPLE_PREFIXES: Mapping[str, str] = MappingProxyType({
    VELI: 'Sayın velimiz, ',
    OGRENCI: 'Merhaba, ',
    PERSONEL: 'Bilgilendirme: ',
})

_EXAMPLE_SUFFIX = ' Bilgilerinize sunarız.'


def build_meta_example_body(event: NotificationEvent, recipient_type: str) -> str:
    """
    Meta şablon taslağı için kurallara uygun örnek gövde.

    Meta gövdenin değişkenle başlamasına veya bitmesine izin vermez; katalogdaki
    varsayılan metin bu kurallara uymuyorsa sabit metinle tamamlanır.
    """
    body = (event.default_body(recipient_type) or '').strip()
    if not body:
        return ''
    if _VAR_TOKEN_RE.match(body):
        body = _EXAMPLE_PREFIXES.get(recipient_type, 'Bilgilendirme: ') + body
    matches = list(_VAR_TOKEN_RE.finditer(body))
    if matches and matches[-1].end() == len(body):
        body += _EXAMPLE_SUFFIX
    return body


_EVENTS_BY_KEY: Mapping[str, NotificationEvent] = MappingProxyType(
    {event.key: event for event in NOTIFICATION_EVENTS},
)


def get_event(event_key: str) -> NotificationEvent | None:
    return _EVENTS_BY_KEY.get(event_key)


def require_event(event_key: str) -> NotificationEvent:
    event = _EVENTS_BY_KEY.get(event_key)
    if event is None:
        raise KeyError(f'Bilinmeyen bildirim olayı: {event_key}')
    return event


def event_keys() -> tuple[str, ...]:
    return tuple(_EVENTS_BY_KEY)


def events_by_module() -> dict[str, list[NotificationEvent]]:
    grouped: dict[str, list[NotificationEvent]] = {}
    for event in NOTIFICATION_EVENTS:
        grouped.setdefault(event.module, []).append(event)
    return grouped

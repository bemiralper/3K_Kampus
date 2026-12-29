"""
Doğum günü WhatsApp kutlaması.

Gece 00:01 cron'u aktif öğrencileri tarar; görsel havuzundan deterministik seçim
yapar ve `ogrenci.dogum_gunu` bildirimiyle tek tek kuyruğa yazar.
"""
from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass, field
from datetime import date

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from apps.communication.application.communication_service import MessageSource, SendResult
from apps.communication.application.notification_dispatcher import (
    NotificationAttachment,
    NotificationRecipient,
    dispatch_event,
)
from apps.communication.domain.models import BirthdayMediaAsset, BirthdayWishLog

logger = logging.getLogger(__name__)

EVENT_KEY = 'ogrenci.dogum_gunu'


@dataclass
class BirthdayWishRunResult:
    date: str
    scanned: int = 0
    sent: int = 0
    skipped: int = 0
    failed: int = 0
    details: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            'date': self.date,
            'scanned': self.scanned,
            'sent': self.sent,
            'skipped': self.skipped,
            'failed': self.failed,
            'details': self.details,
        }


def select_birthday_media(
    assets: list[BirthdayMediaAsset],
    *,
    ogrenci_id: int,
    year: int,
) -> BirthdayMediaAsset | None:
    """Öğrenci+yıl hash'i ile havuzdan sabit seçim (aynı gün yeniden koşunca aynı görsel)."""
    if not assets:
        return None
    digest = hashlib.sha256(f'{ogrenci_id}:{year}'.encode()).hexdigest()
    idx = int(digest[:8], 16) % len(assets)
    return assets[idx]


def _active_media(kurum_id: int, sube_id: int | None) -> list[BirthdayMediaAsset]:
    qs = BirthdayMediaAsset.objects.filter(kurum_id=kurum_id, is_active=True)
    if sube_id:
        qs = qs.filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True))
    else:
        qs = qs.filter(sube_id__isnull=True)
    return list(qs.order_by('sort_order', 'created_at'))


def _birthday_students(kurum_id: int, today: date, *, sube_id: int | None = None):
    from apps.ogrenci.domain.models import OgrenciKayit
    from apps.ogrenci.services.kayit_turu import (
        GUNU_BIRLIK_CODE,
        is_deneme_kulubu_kayit,
        is_gunu_birlik_kayit,
    )

    qs = (
        OgrenciKayit.objects.filter(
            kurum_id=kurum_id,
            aktif_mi=True,
            ogrenci__aktif_mi=True,
            ogrenci__dogum_tarihi__isnull=False,
            ogrenci__dogum_tarihi__month=today.month,
            ogrenci__dogum_tarihi__day=today.day,
        )
        .exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
        .select_related('ogrenci', 'sinif', 'sube')
    )
    if sube_id:
        qs = qs.filter(sube_id=sube_id)
    return [
        k for k in qs
        if not is_deneme_kulubu_kayit(k.ogrenci) and not is_gunu_birlik_kayit(k.ogrenci)
    ]


def _next_birthday(dogum: date, ref: date) -> date:
    try:
        candidate = dogum.replace(year=ref.year)
    except ValueError:
        candidate = date(ref.year, 2, 28)
    if candidate < ref:
        try:
            return dogum.replace(year=ref.year + 1)
        except ValueError:
            return date(ref.year + 1, 2, 28)
    return candidate


def _birthday_label(days_left: int) -> str:
    if days_left == 0:
        return 'Bugün'
    if days_left == 1:
        return 'Yarın'
    if days_left == -1:
        return 'Dün'
    if days_left < 0:
        return f'{abs(days_left)} gün önce'
    return f'{days_left} gün sonra'


def _year_birthday(dogum: date, year: int) -> date:
    try:
        return dogum.replace(year=year)
    except ValueError:
        return date(year, 2, 28)


def list_staff_birthdays(
    kurum_id: int,
    *,
    on_date: date | None = None,
    days: int = 30,
    past_days: int = 7,
    focus_date: date | None = None,
) -> list[dict]:
    """Kurumdaki doğum günleri: bugün, son günler ve yaklaşanlar.

    focus_date, bildirimin işaret ettiği günü pencerenin dışındaysa da ekler.
    """
    from apps.ogrenci.domain.models import OgrenciKayit
    from apps.ogrenci.services.kayit_turu import (
        GUNU_BIRLIK_CODE,
        deneme_kulubu_codes,
        is_deneme_kulubu_kayit,
        is_gunu_birlik_kayit,
    )

    today = on_date or timezone.localdate()
    deneme_codes = deneme_kulubu_codes()
    kayitlar = (
        OgrenciKayit.objects.filter(
            kurum_id=kurum_id,
            aktif_mi=True,
            ogrenci__aktif_mi=True,
            ogrenci__dogum_tarihi__isnull=False,
        )
        .exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
        .select_related('ogrenci', 'sinif')
        .order_by('ogrenci__ad', 'ogrenci__soyad')
    )
    by_student: dict[int, dict] = {}
    for kayit in kayitlar:
        ogrenci = kayit.ogrenci
        if (
            is_deneme_kulubu_kayit(ogrenci, deneme_codes=deneme_codes)
            or is_gunu_birlik_kayit(ogrenci)
            or not ogrenci.dogum_tarihi
        ):
            continue
        sonraki = _next_birthday(ogrenci.dogum_tarihi, today)
        kalan = (sonraki - today).days
        tarih = sonraki
        offset = kalan
        if kalan > days:
            onceki = _year_birthday(ogrenci.dogum_tarihi, sonraki.year - 1)
            gecen = (today - onceki).days
            focus_hit = (
                focus_date is not None
                and ogrenci.dogum_tarihi.month == focus_date.month
                and ogrenci.dogum_tarihi.day == focus_date.day
            )
            if 0 < gecen <= past_days:
                tarih = onceki
                offset = -gecen
            elif focus_hit:
                tarih = _year_birthday(ogrenci.dogum_tarihi, focus_date.year)
                offset = (tarih - today).days
            else:
                continue
        sinif = kayit.sinif.ad if kayit.sinif_id and getattr(kayit.sinif, 'ad', None) else ''
        current = by_student.get(ogrenci.id)
        if current and current['sinif'] and not sinif:
            continue
        by_student[ogrenci.id] = {
            'ogrenci_id': ogrenci.id,
            'ad_soyad': f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
            'sinif': sinif or (current or {}).get('sinif') or '',
            'yas': tarih.year - ogrenci.dogum_tarihi.year,
            'kalan_gun': offset,
            'etiket': _birthday_label(offset),
            'tarih': tarih.isoformat(),
        }
    return sorted(by_student.values(), key=lambda row: (row['kalan_gun'], row['ad_soyad']))


def _context_for(kayit, today: date) -> dict:
    ogrenci = kayit.ogrenci
    dogum = ogrenci.dogum_tarihi
    yas = today.year - dogum.year if dogum else ''
    sinif = ''
    if kayit.sinif_id and getattr(kayit.sinif, 'ad', None):
        sinif = kayit.sinif.ad
    return {
        'ogrenci_ad': f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
        'yas': str(yas),
        'kurum_ad': getattr(getattr(kayit, 'kurum', None), 'ad', '') or '',
        'sube': getattr(getattr(kayit, 'sube', None), 'ad', '') or '',
        'sinif': sinif,
    }


def send_birthday_wishes_for_kurum(
    kurum_id: int,
    *,
    sube_id: int | None = None,
    on_date: date | None = None,
    dry_run: bool = False,
) -> BirthdayWishRunResult:
    today = on_date or timezone.localdate()
    result = BirthdayWishRunResult(date=today.isoformat())
    media_cache: dict[int | None, list[BirthdayMediaAsset]] = {}
    pending: list = []

    for kayit in _birthday_students(kurum_id, today, sube_id=sube_id):
        result.scanned += 1
        ogrenci = kayit.ogrenci
        scope_sube = kayit.sube_id
        if scope_sube not in media_cache:
            media_cache[scope_sube] = _active_media(kurum_id, scope_sube)
        assets = media_cache[scope_sube]
        asset = select_birthday_media(assets, ogrenci_id=ogrenci.id, year=today.year)

        detail = {
            'ogrenci_id': ogrenci.id,
            'ad': f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
            'sube_id': scope_sube,
        }

        if BirthdayWishLog.objects.filter(
            kurum_id=kurum_id, ogrenci_id=ogrenci.id, year=today.year,
        ).exists():
            result.skipped += 1
            detail['status'] = 'already_sent'
            result.details.append(detail)
            continue

        if not (ogrenci.telefon or '').strip():
            result.skipped += 1
            detail['status'] = 'no_phone'
            result.details.append(detail)
            continue

        if not getattr(ogrenci, 'whatsapp_uygun', True):
            result.skipped += 1
            detail['status'] = 'feature_phone'
            result.details.append(detail)
            continue

        if asset is None:
            result.skipped += 1
            detail['status'] = 'no_media'
            result.details.append(detail)
            continue

        context = _context_for(kayit, today)
        # kurum_ad kayit üzerinden gelmeyebilir
        if not context.get('kurum_ad'):
            from apps.kurum.domain.models import Kurum
            kurum = Kurum.objects.filter(id=kurum_id).first()
            context['kurum_ad'] = kurum.ad if kurum else ''

        attachment = NotificationAttachment(
            filename=asset.original_name or f'birthday-{asset.id}.jpg',
            file_path=asset.file.name if asset.file else None,
            mime_type=asset.mime_type or '',
        )
        if attachment.is_empty:
            result.failed += 1
            detail['status'] = 'media_missing_file'
            result.details.append(detail)
            continue

        if dry_run:
            preview = dispatch_event(
                kurum_id,
                EVENT_KEY,
                recipient=NotificationRecipient.ogrenci(ogrenci.id),
                context=context,
                attachment=attachment,
                source=MessageSource(module='ogrenci', ref_id=f'bday-{ogrenci.id}-{today.year}'),
                sube_id=scope_sube,
                dry_run=True,
            )
            result.sent += 1
            detail['status'] = 'dry_run'
            detail['preview'] = preview.as_dict() if hasattr(preview, 'as_dict') else str(preview)
            detail['media_id'] = str(asset.id)
            result.details.append(detail)
            continue

        try:
            with transaction.atomic():
                log = BirthdayWishLog.objects.create(
                    kurum_id=kurum_id,
                    ogrenci_id=ogrenci.id,
                    year=today.year,
                    media_asset=asset,
                    status='sending',
                )
        except IntegrityError:
            result.skipped += 1
            detail['status'] = 'already_sent'
            result.details.append(detail)
            continue

        pending.append((log, detail, asset, lambda ogrenci=ogrenci, context=context, attachment=attachment, scope_sube=scope_sube: dispatch_event(
            kurum_id,
            EVENT_KEY,
            recipient=NotificationRecipient.ogrenci(ogrenci.id),
            context=context,
            attachment=attachment,
            source=MessageSource(module='ogrenci', ref_id=f'bday-{ogrenci.id}-{today.year}'),
            sube_id=scope_sube,
        )))

    from apps.communication.application.bulk_dispatch import map_bulk

    for (log, detail, asset, _fn), send_result in zip(
        pending, map_bulk([fn for *_meta, fn in pending]),
    ):
        if isinstance(send_result, SendResult) and send_result.success:
            result.sent += 1
            log.status = 'sent'
            log.message_id = send_result.message_id or None
            log.detail = ''
            log.save(update_fields=['status', 'message_id', 'detail'])
            detail['status'] = 'sent'
            detail['message_id'] = send_result.message_id
        else:
            result.failed += 1
            errors = (
                list(send_result.errors)
                if isinstance(send_result, SendResult) and send_result.errors
                else ['Gönderim başarısız']
            )
            # Başarısızsa logu sil — aynı gün cron/manuel tekrar deneyebilsin
            log.delete()
            detail['status'] = 'failed'
            detail['errors'] = list(errors)
        detail['media_id'] = str(asset.id)
        result.details.append(detail)

    try:
        notify_staff_birthdays(kurum_id, on_date=today, sube_id=sube_id)
    except Exception:
        logger.exception('Doğum günü personel hatırlatması yazılamadı (kurum=%s)', kurum_id)

    return result


def send_birthday_wishes_all(
    *,
    kurum_id: int | None = None,
    sube_id: int | None = None,
    on_date: date | None = None,
    dry_run: bool = False,
) -> list[dict]:
    from apps.kurum.domain.models import Kurum

    if kurum_id:
        kurumlar = Kurum.objects.filter(id=kurum_id)
    else:
        kurumlar = Kurum.objects.all().order_by('id')

    out = []
    for kurum in kurumlar.iterator():
        run = send_birthday_wishes_for_kurum(
            kurum.id,
            sube_id=sube_id,
            on_date=on_date,
            dry_run=dry_run,
        )
        payload = run.as_dict()
        payload['kurum_id'] = kurum.id
        payload['kurum_ad'] = kurum.ad
        out.append(payload)
        logger.info(
            'Doğum günü: kurum=%s scanned=%s sent=%s skipped=%s failed=%s',
            kurum.id, run.scanned, run.sent, run.skipped, run.failed,
        )
    return out


BIRTHDAY_REMINDER_URL_PREFIX = '/ogrenciler?dogum-gunu='


def _staff_user_ids(kurum_id: int) -> list[int]:
    from apps.personel.domain.models import Personel

    return list(
        Personel.objects.filter(
            kurum_id=kurum_id,
            aktif_mi=True,
            user_id__isnull=False,
        ).values_list('user_id', flat=True).distinct()
    )


def notify_staff_birthdays(
    kurum_id: int,
    *,
    on_date: date | None = None,
    sube_id: int | None = None,
) -> int:
    """Bugünkü doğum günlerini tüm personel/yöneticilere in-app + ekran mesajı olarak yazar."""
    from apps.takvim.domain.enums import RecipientType
    from apps.takvim.infrastructure.repository import AppNotificationRepository

    today = on_date or timezone.localdate()
    kayitlar = _birthday_students(kurum_id, today, sube_id=sube_id)
    if not kayitlar:
        return 0

    names = []
    for kayit in kayitlar:
        ogrenci = kayit.ogrenci
        ad = f'{ogrenci.ad} {ogrenci.soyad}'.strip()
        sinif = ''
        if kayit.sinif_id and getattr(kayit.sinif, 'ad', None):
            sinif = kayit.sinif.ad
        names.append(f'{ad} ({sinif})' if sinif else ad)

    if len(names) == 1:
        baslik = f'Bugün doğum günü: {names[0].split(" (")[0]}'
        mesaj = f'Bugün {names[0]} doğum gününü kutluyor.'
    else:
        shown = ', '.join(names[:8])
        extra = len(names) - 8
        if extra > 0:
            shown = f'{shown} ve {extra} öğrenci daha'
        baslik = f'Bugün {len(names)} öğrencinin doğum günü'
        mesaj = shown

    url = f'{BIRTHDAY_REMINDER_URL_PREFIX}{today.isoformat()}'
    repo = AppNotificationRepository()
    created = 0
    from apps.takvim.domain.models import AppNotification

    for user_id in _staff_user_ids(kurum_id):
        if AppNotification.objects.filter(
            user_id=user_id,
            kurum_id=kurum_id,
            url=url,
        ).exists():
            continue
        try:
            repo.create({
                'kurum_id': kurum_id,
                'user_id': user_id,
                'alici_tip': RecipientType.PERSONEL,
                'baslik': baslik,
                'mesaj': mesaj,
                'ikon': '🎂',
                'renk': '#DB2777',
                'url': url,
                'ekran_mesaji': True,
            })
            created += 1
        except Exception:
            logger.exception('Doğum günü hatırlatması yazılamadı (user_id=%s)', user_id)
    return created

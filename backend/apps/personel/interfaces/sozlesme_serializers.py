"""Personel sözleşmesi API serialize / parse yardımcıları."""
import hashlib
import hmac

from datetime import date, time
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.conf import settings

from apps.personel.application.contract_calc_service import (
    calc_ozet_metrikleri,
    is_ogretmen_sozlesmesi,
    sozlesme_belge_basligi,
)
from apps.personel.domain.sozlesme_models import UcretTipi
from apps.kurum.branding import _media_url


def _dogrulama_kodu(sozlesme_no: str, sozlesme_id: int) -> str:
    payload = f'{sozlesme_no}:{sozlesme_id}'
    digest = hmac.new(
        settings.SECRET_KEY.encode(),
        payload.encode(),
        hashlib.sha256,
    ).hexdigest()
    return digest[:12].upper()


_GUN_ADLARI_TR = {
    1: 'Pazartesi',
    2: 'Salı',
    3: 'Çarşamba',
    4: 'Perşembe',
    5: 'Cuma',
    6: 'Cumartesi',
    7: 'Pazar',
}


def _parse_izin_gunleri(raw) -> list[int]:
    if raw is None or raw == '':
        return []
    if not isinstance(raw, (list, tuple)):
        raise ValueError('Haftalık izin günleri liste olmalıdır.')
    days: set[int] = set()
    for item in raw:
        if isinstance(item, bool):
            raise ValueError('Haftalık izin günü 1 ile 7 arasında olmalıdır.')
        try:
            gun = int(item)
        except (TypeError, ValueError):
            raise ValueError('Haftalık izin günü 1 ile 7 arasında olmalıdır.')
        if gun < 1 or gun > 7:
            raise ValueError('Haftalık izin günü 1 ile 7 arasında olmalıdır.')
        days.add(gun)
    return sorted(days)


def _time_str(t):
    if not t:
        return None
    return t.strftime('%H:%M')


def _effective_sube_id(s) -> int | None:
    if getattr(s, 'sube_id', None):
        return s.sube_id
    gorev = getattr(s, 'gorevlendirme', None)
    if gorev and getattr(gorev, 'gorev_sube_id', None):
        return gorev.gorev_sube_id
    personel = getattr(s, 'personel', None)
    if personel and getattr(personel, 'sube_id', None):
        return personel.sube_id
    return None


def _sube_for_logo(s):
    sube = getattr(s, 'sube', None)
    if sube:
        return sube
    sube_id = _effective_sube_id(s)
    if not sube_id:
        return None
    try:
        from apps.sube.domain.models import Sube
        return Sube.objects.filter(id=sube_id).first()
    except Exception:
        return None


def _login_logo_url(s) -> str | None:
    """Yalnızca şube logosu — login_logo, yoksa app_logo."""
    sube = _sube_for_logo(s)
    if not sube:
        return None
    version = int(sube.updated_at.timestamp()) if getattr(sube, 'updated_at', None) else None
    for field in ('login_logo', 'app_logo'):
        url = _media_url(None, getattr(sube, field, None), cache_bust=version)
        if url:
            return url
    return None


def serialize_sozlesme_list_item(s):
    lowest = s.plan_en_dusuk_net
    highest = s.plan_en_yuksek_net
    return {
        'id': s.pk,
        'sozlesme_no': s.sozlesme_no or '',
        'personel_ad': s.personel.tam_ad,
        'personel_foto': s.personel.fotograf.url if s.personel.fotograf else None,
        'brans_snapshot': s.brans_snapshot,
        'gorev_snapshot': s.gorev_snapshot,
        'egitim_yili_display': str(s.egitim_yili),
        'sozlesme_turu': s.sozlesme_turu,
        'durum': s.durum,
        'baslangic_tarihi': s.baslangic_tarihi.isoformat() if s.baslangic_tarihi else None,
        'bitis_tarihi': s.bitis_tarihi.isoformat() if s.bitis_tarihi else None,
        'net_maas': float(s.net_maas),
        'plan_donem_sayisi': s.plan_donem_sayisi,
        'plan_en_dusuk_net': float(lowest) if lowest is not None else None,
        'plan_en_yuksek_net': float(highest) if highest is not None else None,
        'ders_ucreti_aktif': s.ders_ucreti_aktif,
        'ders_birim_ucret': float(s.ders_birim_ucret or 0),
        'ders_ucret_tipi': s.ders_ucret_tipi or '',
        'brans_tarifesi_var': s.brans_tarifesi_var,
    }


def serialize_sozlesme(s):
    mesai = list(s.mesai_saatleri.all())
    plan = sorted(s.maas_plani.all(), key=lambda row: row.sira_no)
    ozet = calc_ozet_metrikleri(
        maas_plani=[
            {
                'maas': row.maas,
                'baslangic_tarihi': row.baslangic_tarihi,
                'bitis_tarihi': row.bitis_tarihi,
            }
            for row in plan
        ],
        mesai_saatleri=[
            {
                'baslangic': _time_str(row.baslangic),
                'bitis': _time_str(row.bitis),
                'mola_dakika': row.mola_dakika,
                'aktif': row.aktif,
            }
            for row in mesai
        ],
        ders_birim_ucret=s.ders_birim_ucret,
        ders_ucret_tipi=s.ders_ucret_tipi or '',
        sgk_gun=s.sgk_gun,
        haftalik_calisma_gun=float(s.haftalik_calisma_gun_sayisi),
        baslangic_tarihi=s.baslangic_tarihi,
        bitis_tarihi=s.bitis_tarihi,
    )
    rol_kodu = ''
    rol_ad = ''
    if s.gorevlendirme_id and getattr(s.gorevlendirme, 'rol', None):
        rol = s.gorevlendirme.rol
        rol_kodu = getattr(rol, 'code', None) or getattr(rol, 'kod', None) or ''
        rol_ad = getattr(rol, 'name', None) or getattr(rol, 'ad', None) or ''
    ogretmen = is_ogretmen_sozlesmesi(
        gorev_snapshot=s.gorev_snapshot or '',
        brans_snapshot=s.brans_snapshot or '',
        rol_kodu=rol_kodu,
        rol_ad=rol_ad,
    )
    belge_basligi = sozlesme_belge_basligi(
        gorev_snapshot=s.gorev_snapshot or '',
        brans_snapshot=s.brans_snapshot or '',
        rol_kodu=rol_kodu,
        rol_ad=rol_ad,
    )
    return {
        'id': s.id,
        'sozlesme_no': s.sozlesme_no or '',
        'dogrulama_kodu': _dogrulama_kodu(s.sozlesme_no or '', s.id),
        'is_ogretmen': ogretmen,
        'belge_basligi': belge_basligi,
        'kurum_id': s.kurum_id,
        'personel_id': s.personel_id,
        'personel_ad': s.personel.tam_ad,
        'personel_tc': s.personel.tc_kimlik_no or '',
        'personel_iban': getattr(s.personel, 'iban', '') or '',
        'personel_iban_ad': getattr(s.personel, 'iban_ad', '') or '',
        'personel_iban_soyad': getattr(s.personel, 'iban_soyad', '') or '',
        'personel_foto': s.personel.fotograf.url if s.personel.fotograf else None,
        'personel_no_snapshot': s.personel_no_snapshot,
        'brans_snapshot': s.brans_snapshot,
        'gorev_snapshot': s.gorev_snapshot,
        'departman_snapshot': s.departman_snapshot,
        'egitim_yili_id': s.egitim_yili_id,
        'egitim_yili_display': str(s.egitim_yili),
        'sube_id': s.sube_id or _effective_sube_id(s),
        'sube_ad': (s.sube.ad if s.sube_id else None) or (
            getattr(_sube_for_logo(s), 'ad', None)
        ),
        'gorevlendirme_id': s.gorevlendirme_id,
        'rol_kodu': rol_kodu,
        'rol_ad': rol_ad,
        'sozlesme_turu': s.sozlesme_turu,
        'sozlesme_turu_display': s.get_sozlesme_turu_display(),
        'durum': s.durum,
        'durum_display': s.get_durum_display(),
        'duzenlenme_tarihi': s.duzenlenme_tarihi.isoformat() if s.duzenlenme_tarihi else None,
        'baslangic_tarihi': s.baslangic_tarihi.isoformat() if s.baslangic_tarihi else None,
        'bitis_tarihi': s.bitis_tarihi.isoformat() if s.bitis_tarihi else None,
        'brut_maas': float(s.brut_maas),
        'net_maas': float(s.net_maas),
        'sgk_gun': s.sgk_gun,
        'haftalik_calisma_gun_sayisi': float(s.haftalik_calisma_gun_sayisi),
        'haftalik_izin_gunleri': s.haftalik_izin_gunleri or [],
        'ders_ucreti_aktif': s.ders_ucreti_aktif,
        'ders_ucret_tipi': s.ders_ucret_tipi or '',
        'ders_birim_ucret': float(s.ders_birim_ucret or 0),
        'toplam_calisma_suresi_ay': ozet['toplam_calisma_suresi_ay'],
        'toplam_sozlesme_bedeli': ozet['toplam_maas'],
        'auto_save_rev': s.auto_save_rev,
        'notlar': s.notlar,
        'sozlesme_dosya': s.sozlesme_dosya.url if s.sozlesme_dosya else None,
        'fesih_tarihi': s.fesih_tarihi.isoformat() if s.fesih_tarihi else None,
        'fesih_sebebi': s.fesih_sebebi or '',
        'ders_ucretleri': [
            {
                'id': du.id,
                'brans_id': du.brans_id,
                'brans_ad': du.brans.ad if du.brans else 'Genel',
                'ucret_tipi': du.ucret_tipi,
                'ucret_tipi_display': du.get_ucret_tipi_display(),
                'birim_ucret': float(du.birim_ucret),
                'haftalik_saat': float(du.haftalik_saat),
                'min_saat': float(du.min_saat) if du.min_saat else None,
                'max_saat': float(du.max_saat) if du.max_saat else None,
                'notlar': du.notlar,
            }
            for du in s.ders_ucretleri.all()
        ],
        'ucret_donemleri': [
            {
                'id': ud.id,
                'baslangic_ay': ud.baslangic_ay,
                'bitis_ay': ud.bitis_ay,
                'brut_maas': float(ud.brut_maas),
                'net_maas': float(ud.net_maas),
                'aciklama': ud.aciklama,
            }
            for ud in s.ucret_donemleri.all()
        ],
        'maas_plani': [
            {
                'id': row.id,
                'sira_no': row.sira_no,
                'baslangic_tarihi': row.baslangic_tarihi.isoformat(),
                'bitis_tarihi': row.bitis_tarihi.isoformat(),
                'calisilan_gun': row.calisilan_gun,
                'maas': float(row.maas),
                'aciklama': row.aciklama,
            }
            for row in plan
        ],
        'mesai_saatleri': [
            {
                'id': row.id,
                'gun': row.gun,
                'baslangic': _time_str(row.baslangic),
                'bitis': _time_str(row.bitis),
                'mola_dakika': row.mola_dakika,
                'aktif': row.aktif,
            }
            for row in mesai
        ],
        'maddeler': [
            {'id': m.id, 'sira': m.sira, 'metin': m.metin}
            for m in s.maddeler.all()
        ],
        'ozet': ozet,
        'kurum': {
            'ad': s.kurum.ad if s.kurum_id else None,
            'adres': getattr(s.kurum, 'adres', None) or '',
            'telefon_sabit': getattr(s.kurum, 'telefon_sabit', None) or '',
        } if s.kurum_id else None,
        'login_logo_url': _login_logo_url(s),
        'created_at': s.created_at.isoformat() if s.created_at else None,
    }


def parse_haftalik_calisma_gun(value, default=Decimal('5')) -> Decimal:
    """Tam veya yarım gün. 2.5 ve '2,5' kabul edilir; adım 0,5, aralık 0,5–7."""
    if value in (None, ''):
        return Decimal(default)
    raw = value.strip().replace(',', '.') if isinstance(value, str) else value
    if raw == '':
        return Decimal(default)
    try:
        n = Decimal(str(raw))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError('Haftalık çalışma günü sayı olmalıdır (ör. 2,5).') from exc
    n = n.quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)
    doubled = n * 2
    if doubled != doubled.to_integral_value():
        raise ValueError('Haftalık çalışma günü yarım gün adımlarıyla girilmelidir (ör. 2,5).')
    if n < Decimal('0.5') or n > Decimal('7'):
        raise ValueError('Haftalık çalışma günü 0,5 ile 7 arasında olmalıdır.')
    return n


def _dec(val, default='0.00'):
    try:
        return Decimal(str(val)) if val not in (None, '') else Decimal(default)
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError(f'Geçersiz sayısal değer: {val!r}.') from exc


def _bool(val, default=True):
    if val in (None, ''):
        return default
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)) and val in (0, 1):
        return bool(val)
    if isinstance(val, str):
        normalized = val.strip().lower()
        if normalized in ('1', 'true', 'yes', 'evet'):
            return True
        if normalized in ('0', 'false', 'no', 'hayir', 'hayır'):
            return False
    raise ValueError(f'Geçersiz boolean değer: {val!r}.')


def _iso_date(val, label):
    if not val:
        return None
    try:
        return val if isinstance(val, date) else date.fromisoformat(str(val)[:10])
    except (TypeError, ValueError) as exc:
        raise ValueError(f'{label} geçerli bir tarih olmalıdır.') from exc


def _iso_time(val, label):
    if not val:
        return None
    try:
        return val if isinstance(val, time) else time.fromisoformat(str(val)[:8])
    except (TypeError, ValueError) as exc:
        raise ValueError(f'{label} geçerli bir saat olmalıdır.') from exc


def _int(val, label: str, *, default=None):
    if val in (None, ''):
        if default is not None:
            return default
        raise ValueError(f'{label} zorunludur.')
    if isinstance(val, bool):
        raise ValueError(f'{label} geçerli bir tam sayı olmalıdır.')
    try:
        return int(val)
    except (TypeError, ValueError) as exc:
        raise ValueError(f'{label} geçerli bir tam sayı olmalıdır.') from exc


def parse_sozlesme_body(body, kurum_id, ey_id, *, taslak=False, partial=False):
    if not isinstance(body, dict):
        raise ValueError('Geçersiz istek gövdesi.')
    all_data = {}
    if not partial or 'personel_id' in body:
        all_data['personel_id'] = body.get('personel_id')
    if kurum_id is not None:
        all_data['kurum_id'] = kurum_id
    if ey_id is not None:
        all_data['egitim_yili_id'] = ey_id

    sgk_gun = _int(body.get('sgk_gun'), 'SGK gün sayısı', default=30) if (not partial or 'sgk_gun' in body) else 30
    if not 0 <= sgk_gun <= 30:
        raise ValueError('SGK gün sayısı 0 ile 30 arasında olmalıdır.')
    baslangic = _iso_date(body.get('baslangic_tarihi'), 'Başlangıç tarihi')
    bitis = _iso_date(body.get('bitis_tarihi'), 'Bitiş tarihi')
    if baslangic and bitis and baslangic > bitis:
        raise ValueError('Sözleşme başlangıç tarihi bitiş tarihinden sonra olamaz.')

    scalar_fields = {
        'sozlesme_turu': ('sozlesme_turu', body.get('sozlesme_turu', 'TAM_ZAMANLI')),
        'durum': ('durum', body.get('durum', 'TASLAK' if taslak else body.get('durum', 'TASLAK'))),
        'baslangic_tarihi': ('baslangic_tarihi', body.get('baslangic_tarihi')),
        'bitis_tarihi': ('bitis_tarihi', body.get('bitis_tarihi')),
        'duzenlenme_tarihi': ('duzenlenme_tarihi', body.get('duzenlenme_tarihi')),
        'brut_maas': ('brut_maas', _dec(body.get('brut_maas'))),
        'net_maas': ('net_maas', _dec(body.get('net_maas'))),
        'sgk_gun': ('sgk_gun', sgk_gun),
        'ders_ucreti_aktif': ('ders_ucreti_aktif', _bool(body.get('ders_ucreti_aktif'), False)),
        'notlar': ('notlar', body.get('notlar', '')),
        'sube_id': ('sube_id', body.get('sube_id')),
        'gorevlendirme_id': ('gorevlendirme_id', body.get('gorevlendirme_id')),
        'personel_no_snapshot': ('personel_no_snapshot', body.get('personel_no_snapshot', '')),
        'brans_snapshot': ('brans_snapshot', body.get('brans_snapshot', '')),
        'gorev_snapshot': ('gorev_snapshot', body.get('gorev_snapshot', '')),
        'departman_snapshot': ('departman_snapshot', body.get('departman_snapshot', '')),
        'haftalik_calisma_gun_sayisi': (
            'haftalik_calisma_gun_sayisi',
            parse_haftalik_calisma_gun(body.get('haftalik_calisma_gun_sayisi', 5)),
        ),
        'haftalik_izin_gunleri': (
            'haftalik_izin_gunleri',
            _parse_izin_gunleri(body.get('haftalik_izin_gunleri', [])),
        ),
        'ders_ucret_tipi': (
            'ders_ucret_tipi',
            'DERS_BASI' if body.get('ders_ucret_tipi') == 'SAAT_BASI' else body.get('ders_ucret_tipi', ''),
        ),
        'ders_birim_ucret': ('ders_birim_ucret', _dec(body.get('ders_birim_ucret'))),
        'auto_save_rev': ('auto_save_rev', _int(body.get('auto_save_rev'), 'Revizyon', default=0)),
    }
    for key, (field, val) in scalar_fields.items():
        if not partial or key in body:
            all_data[field] = val

    iban_payload = {
        key: body[key]
        for key in ('iban', 'iban_ad', 'iban_soyad')
        if key in body
    }
    if iban_payload:
        if taslak and 'iban' in iban_payload:
            from apps.personel.application.iban import normalize_tr_iban, validate_tr_iban
            raw_iban = normalize_tr_iban(iban_payload.get('iban'))
            if raw_iban and validate_tr_iban(raw_iban):
                # Yarım/geçersiz IBAN taslak otomatik kaydını engellemesin.
                # Hesap sahibi alanları bağımsız olarak kaydedilmeye devam etsin.
                iban_payload.pop('iban', None)
        if iban_payload:
            all_data['personel_iban_payload'] = iban_payload

    if not partial or 'ders_ucretleri' in body:
        ders_ucretleri = []
        for du in body.get('ders_ucretleri', []):
            min_saat = _dec(du.get('min_saat')) if du.get('min_saat') not in (None, '') else None
            max_saat = _dec(du.get('max_saat')) if du.get('max_saat') not in (None, '') else None
            if min_saat is not None and max_saat is not None and min_saat > max_saat:
                raise ValueError('Ders ücreti minimum saati maksimum saatten büyük olamaz.')
            ders_ucretleri.append({
                'brans_id': du.get('brans_id') or None,
                'ucret_tipi': (
                    UcretTipi.DERS_BASI
                    if du.get('ucret_tipi') in (None, '', 'SAAT_BASI')
                    else du.get('ucret_tipi')
                ),
                'birim_ucret': _dec(du.get('birim_ucret'), '0.01'),
                'haftalik_saat': _dec(du.get('haftalik_saat'), '0.0'),
                'min_saat': min_saat,
                'max_saat': max_saat,
                'notlar': du.get('notlar', ''),
            })
        all_data['ders_ucretleri'] = ders_ucretleri

    if not partial or 'ucret_donemleri' in body:
        ucret_donemleri = []
        for ud in body.get('ucret_donemleri', []):
            baslangic_ay = _int(ud.get('baslangic_ay'), 'Başlangıç ayı', default=1)
            bitis_ay = _int(ud.get('bitis_ay'), 'Bitiş ayı', default=0)
            if baslangic_ay < 1 or bitis_ay < 0 or (bitis_ay != 0 and bitis_ay < baslangic_ay):
                raise ValueError('Ücret dönemi başlangıç/bitiş ayları geçersizdir.')
            ucret_donemleri.append({
                'baslangic_ay': baslangic_ay,
                'bitis_ay': bitis_ay,
                'brut_maas': _dec(ud.get('brut_maas')),
                'net_maas': _dec(ud.get('net_maas')),
                'aciklama': ud.get('aciklama', ''),
            })
        all_data['ucret_donemleri'] = ucret_donemleri

    if not partial or 'maas_plani' in body:
        maas_plani = []
        for row in body.get('maas_plani', []):
            row_start = _iso_date(row.get('baslangic_tarihi'), 'Maaş planı başlangıç tarihi')
            row_end = _iso_date(row.get('bitis_tarihi'), 'Maaş planı bitiş tarihi')
            if row_start and row_end and row_start > row_end:
                raise ValueError('Maaş planı başlangıç tarihi bitiş tarihinden sonra olamaz.')
            if baslangic and row_start and row_start < baslangic:
                raise ValueError('Maaş planı sözleşme başlangıcından önce başlayamaz.')
            if bitis and row_end and row_end > bitis:
                raise ValueError('Maaş planı sözleşme bitişinden sonra bitemez.')
            maas_plani.append({
                'sira_no': int(row.get('sira_no', len(maas_plani) + 1)),
                'baslangic_tarihi': row.get('baslangic_tarihi'),
                'bitis_tarihi': row.get('bitis_tarihi'),
                'calisilan_gun': int(row.get('calisilan_gun', 0)),
                'maas': _dec(row.get('maas')),
                'aciklama': row.get('aciklama', ''),
            })
        dated_rows = sorted(
            (r for r in maas_plani if r['baslangic_tarihi'] and r['bitis_tarihi']),
            key=lambda r: r['baslangic_tarihi'],
        )
        for previous, current in zip(dated_rows, dated_rows[1:]):
            if _iso_date(current['baslangic_tarihi'], 'Maaş planı başlangıcı') <= _iso_date(
                previous['bitis_tarihi'], 'Maaş planı bitişi'
            ):
                raise ValueError('Maaş planı tarih aralıkları çakışamaz.')
        all_data['maas_plani'] = maas_plani

    if not partial or 'mesai_saatleri' in body:
        mesai_saatleri = []
        for row in body.get('mesai_saatleri', []):
            gun = int(row.get('gun'))
            if gun < 1 or gun > 7:
                raise ValueError('Mesai günü 1 ile 7 arasında olmalıdır.')
            start_time = _iso_time(row.get('baslangic'), 'Mesai başlangıcı')
            end_time = _iso_time(row.get('bitis'), 'Mesai bitişi')
            mola = int(row.get('mola_dakika', 0))
            if start_time and end_time:
                if start_time >= end_time:
                    raise ValueError('Mesai başlangıcı bitiş saatinden önce olmalıdır.')
                shift_minutes = (
                    end_time.hour * 60 + end_time.minute
                    - start_time.hour * 60 - start_time.minute
                )
                if mola < 0 or mola >= shift_minutes:
                    raise ValueError('Mola süresi mesai süresinden kısa ve negatif olmayan bir değer olmalıdır.')
            mesai_saatleri.append({
                'gun': gun,
                'baslangic': row.get('baslangic'),
                'bitis': row.get('bitis'),
                'mola_dakika': mola,
                'aktif': _bool(row.get('aktif'), True),
            })
        all_data['mesai_saatleri'] = mesai_saatleri

    if (
        not partial
        and all_data.get('sozlesme_turu') != 'DERS_UCRETLI'
        and all_data.get('mesai_saatleri')
    ):
        if 'haftalik_izin_gunleri' not in body:
            all_data['haftalik_izin_gunleri'] = sorted({
                row['gun']
                for row in all_data['mesai_saatleri']
                if not bool(row['aktif'])
            })
        else:
            izin_set = set(all_data.get('haftalik_izin_gunleri') or [])
            conflicts = sorted({
                row['gun']
                for row in all_data['mesai_saatleri']
                if (row['gun'] in izin_set) == bool(row['aktif'])
            })
            if conflicts:
                day_names = ', '.join(_GUN_ADLARI_TR[d] for d in conflicts)
                raise ValueError(
                    f'Haftalık izin günleri ile mesai saatleri çelişiyor ({day_names}). '
                    'İzinli günlerde mesai kapalı, çalışma günlerinde açık olmalıdır.'
                )

    if not partial or 'maddeler' in body:
        maddeler = []
        for i, row in enumerate(body.get('maddeler', []), start=1):
            maddeler.append({
                'sira': int(row.get('sira', i)),
                'metin': row.get('metin', ''),
            })
        all_data['maddeler'] = maddeler

    return all_data

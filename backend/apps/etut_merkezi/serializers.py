"""Etüt Merkezi v2 — gerçek Ogrenci şemasıyla uyumlu, sözleşme/ödeme alanlarından arındırılmış serializer'lar."""
from __future__ import annotations

from apps.ogrenci.domain.models import Ogrenci


def _photo_url(val) -> str:
    if not val:
        return ''
    s = str(val).strip()
    if not s:
        return ''
    if s.startswith('http://') or s.startswith('https://') or s.startswith('/'):
        return s
    return f'/media/{s.lstrip("/")}'


def student_summary_map(student_ids: set[int]) -> dict[int, dict]:
    if not student_ids:
        return {}
    rows = (
        Ogrenci.objects.filter(id__in=student_ids)
        .values('id', 'ad', 'soyad', 'profil_foto', 'telefon', 'veli_ad_soyad', 'veli_telefon')
    )
    out = {}
    for r in rows:
        full_name = f"{r['ad'] or ''} {r['soyad'] or ''}".strip() or f"Öğrenci #{r['id']}"
        photo = _photo_url(r['profil_foto'])
        out[r['id']] = {
            'id': r['id'],
            'ad_soyad': full_name,
            'has_photo': bool(photo),
            'fotograf': photo,
            'telefon': r['telefon'] or '',
            'veli_ad_soyad': r['veli_ad_soyad'] or '',
            'veli_telefon': r['veli_telefon'] or '',
        }
    return out


def serialize_hall(h, *, stats: dict | None = None) -> dict:
    s = stats or {}
    toplam_masa = s.get('toplam_masa', 0)
    aktif_masa = s.get('aktif_masa', 0)
    dolu_masa = s.get('dolu_masa', 0)
    bos_masa = s.get('bos_masa', 0)
    gecici_masa = s.get('gecici_masa', 0)
    oran = round((dolu_masa / aktif_masa) * 100) if aktif_masa else 0
    return {
        'id': str(h.id),
        'ad': h.ad,
        'kod': h.kod,
        'aciklama': h.aciklama,
        'kapasite': h.kapasite,
        'durum': h.durum,
        'durum_label': h.get_durum_display(),
        'kurallar': h.kurallar,
        'calisma_saatleri': h.calisma_saatleri,
        'max_gecici_sure_saat': h.max_gecici_sure_saat,
        'toplam_masa': toplam_masa,
        'aktif_masa': aktif_masa,
        'dolu_masa': dolu_masa,
        'bos_masa': bos_masa,
        'gecici_masa': gecici_masa,
        'doluluk_orani': max(0, min(100, oran)),
        'aktif_oturum_sayisi': s.get('aktif_oturum_sayisi', 0),
        'created_at': h.created_at.isoformat() if h.created_at else None,
        'updated_at': h.updated_at.isoformat() if h.updated_at else None,
    }


def serialize_seat(seat, *, active_assignment=None, student_map: dict | None = None) -> dict:
    smap = student_map or {}
    atama = None
    if active_assignment:
        st = smap.get(active_assignment.ogrenci_id, {})
        atama = {
            'id': str(active_assignment.id),
            'ogrenci_id': active_assignment.ogrenci_id,
            'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{active_assignment.ogrenci_id}'),
            'atama_tipi': active_assignment.atama_tipi,
            'atama_tipi_label': active_assignment.get_atama_tipi_display(),
            'baslangic_tarihi': active_assignment.baslangic_tarihi.isoformat(),
        }
    return {
        'id': str(seat.id),
        'hall_id': str(seat.hall_id),
        'masa_no': seat.masa_no,
        'etiket': seat.etiket,
        'bolge': seat.bolge,
        'masa_tipi': seat.masa_tipi,
        'masa_tipi_label': seat.get_masa_tipi_display(),
        'priz_var_mi': bool(seat.priz_var_mi),
        'lamba_var_mi': bool(seat.lamba_var_mi),
        'pozisyon_x': seat.pozisyon_x,
        'pozisyon_y': seat.pozisyon_y,
        'pozisyon_w': seat.pozisyon_w,
        'pozisyon_h': seat.pozisyon_h,
        'sira': seat.sira,
        'durum': seat.durum,
        'durum_label': seat.get_durum_display(),
        'aktif_atama': atama,
    }


def serialize_locker(locker, *, active_assignment=None, student_map: dict | None = None) -> dict:
    smap = student_map or {}
    atama = None
    if active_assignment:
        st = smap.get(active_assignment.ogrenci_id, {})
        atama = {
            'id': str(active_assignment.id),
            'ogrenci_id': active_assignment.ogrenci_id,
            'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{active_assignment.ogrenci_id}'),
            'has_photo': st.get('has_photo', False),
            'fotograf': st.get('fotograf', ''),
            'atama_tipi': active_assignment.atama_tipi,
            'atama_tipi_label': active_assignment.get_atama_tipi_display(),
            'anahtar_durumu': active_assignment.anahtar_durumu,
            'anahtar_durumu_label': active_assignment.get_anahtar_durumu_display(),
            'anahtar_no': active_assignment.anahtar_no or '',
            'depozit_odendi': float(active_assignment.depozit_odendi or 0),
            'depozit_iade_edildi': bool(active_assignment.depozit_iade_edildi),
            'depozit_iade_tarihi': (
                active_assignment.depozit_iade_tarihi.isoformat()
                if active_assignment.depozit_iade_tarihi else None
            ),
            'anahtar_son_islem_at': (
                active_assignment.anahtar_son_islem_at.isoformat()
                if active_assignment.anahtar_son_islem_at else None
            ),
            'baslangic_tarihi': active_assignment.baslangic_tarihi.isoformat(),
        }
    return {
        'id': str(locker.id),
        'blok': locker.blok,
        'dolap_no': locker.dolap_no,
        'boyut': locker.boyut,
        'boyut_label': locker.get_boyut_display(),
        'kilit_tipi': locker.kilit_tipi,
        'kilit_tipi_label': locker.get_kilit_tipi_display(),
        'anahtar_no': locker.anahtar_no or '',
        'durum': locker.durum,
        'durum_label': locker.get_durum_display(),
        'notlar': locker.notlar,
        'aktif_atama': atama,
    }


def serialize_temp_seating(ts, *, student_map: dict | None = None) -> dict:
    st = (student_map or {}).get(ts.ogrenci_id, {})
    return {
        'id': str(ts.id),
        'hall_id': str(ts.hall_id),
        'hall_adi': ts.hall.ad if ts.hall_id else '',
        'seat_id': str(ts.seat_id),
        'masa_no': ts.seat.masa_no if ts.seat_id else '',
        'ogrenci_id': ts.ogrenci_id,
        'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{ts.ogrenci_id}'),
        'sebep': ts.sebep,
        'durum': ts.durum,
        'durum_label': ts.get_durum_display(),
        'baslangic_zamani': ts.baslangic_zamani.isoformat(),
        'beklenen_bitis_zamani': ts.beklenen_bitis_zamani.isoformat(),
        'bitis_zamani': ts.bitis_zamani.isoformat() if ts.bitis_zamani else None,
        'notlar': ts.notlar,
    }


def serialize_schedule(s) -> dict:
    return {
        'id': str(s.id),
        'ad': s.ad,
        'haftalik_plan': s.haftalik_plan,
        'aktif_mi': s.aktif_mi,
        'updated_at': s.updated_at.isoformat() if s.updated_at else None,
    }


def serialize_schedule_template(t) -> dict:
    return {
        'id': str(t.id),
        'ad': t.ad,
        'aciklama': t.aciklama,
        'haftalik_plan': t.haftalik_plan,
        'updated_at': t.updated_at.isoformat() if t.updated_at else None,
    }


def serialize_exemption(ex, *, student_map: dict | None = None) -> dict:
    st = (student_map or {}).get(ex.ogrenci_id, {})
    return {
        'id': str(ex.id),
        'ogrenci_id': ex.ogrenci_id,
        'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{ex.ogrenci_id}'),
        'tekrar_modu': ex.tekrar_modu,
        'tekrar_modu_label': ex.get_tekrar_modu_display(),
        'gunler': ex.gunler,
        'periyotlar': ex.periyotlar,
        'baslangic_tarihi': ex.baslangic_tarihi.isoformat(),
        'bitis_tarihi': ex.bitis_tarihi.isoformat() if ex.bitis_tarihi else None,
        'suresiz': ex.suresiz,
        'sebep': ex.sebep,
        'notlar': ex.notlar,
        'aktif_mi': ex.aktif_mi,
    }


def serialize_session(sess, *, counts: dict | None = None) -> dict:
    c = counts or {}
    return {
        'id': str(sess.id),
        'hall_id': str(sess.hall_id),
        'hall_adi': sess.hall.ad if sess.hall_id else '',
        'tarih': sess.tarih.isoformat(),
        'tip': sess.tip,
        'tip_label': sess.get_tip_display(),
        'periyot_kodu': sess.periyot_kodu,
        'ders_no': sess.ders_no,
        'baslik': sess.baslik,
        'baslangic_saati': sess.baslangic_saati.strftime('%H:%M') if sess.baslangic_saati else None,
        'bitis_saati': sess.bitis_saati.strftime('%H:%M') if sess.bitis_saati else None,
        'durum': sess.durum,
        'durum_label': sess.get_durum_display(),
        'notlar': sess.notlar,
        'acan_id': sess.acan_id,
        'kapatan_id': sess.kapatan_id,
        'counts': {
            'PRESENT': c.get('PRESENT', 0),
            'LATE': c.get('LATE', 0),
            'ABSENT': c.get('ABSENT', 0),
            'EXCUSED': c.get('EXCUSED', 0),
            'NOT_AT_DESK': c.get('NOT_AT_DESK', 0),
        },
    }


def serialize_attendance_record(rec, *, student_map: dict | None = None) -> dict:
    st = (student_map or {}).get(rec.ogrenci_id, {})
    return {
        'id': str(rec.id),
        'session_id': str(rec.session_id),
        'ogrenci_id': rec.ogrenci_id,
        'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{rec.ogrenci_id}'),
        'has_photo': st.get('has_photo', False),
        'fotograf': st.get('fotograf', ''),
        'durum': rec.durum,
        'durum_label': rec.get_durum_display(),
        'giris_saati': rec.giris_saati.strftime('%H:%M') if rec.giris_saati else None,
        'cikis_saati': rec.cikis_saati.strftime('%H:%M') if rec.cikis_saati else None,
        'notlar': rec.notlar,
        'updated_at': rec.updated_at.isoformat() if rec.updated_at else None,
    }


def serialize_audit_log(log) -> dict:
    return {
        'id': str(log.id),
        'entity_type': log.entity_type,
        'entity_id': str(log.entity_id) if log.entity_id else None,
        'action': log.action,
        'action_label': log.get_action_display(),
        'summary': log.summary,
        'meta': log.meta,
        'actor_id': log.actor_id,
        'actor_name': log.actor_name or (f'Kullanıcı #{log.actor_id}' if log.actor_id else 'Sistem'),
        'created_at': log.created_at.isoformat() if log.created_at else None,
    }

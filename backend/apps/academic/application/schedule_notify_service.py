"""
Sınıf ders programı WhatsApp bildirimi — fingerprint, PDF, preview/send.
"""
from __future__ import annotations

import hashlib
import html
import logging
import re
import time
import uuid
from datetime import timedelta
from typing import Any

from django.db import close_old_connections, transaction
from django.db.models import Prefetch
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.academic.domain.class_schedule_notify_log import (
    ClassScheduleNotifyLog,
    ClassScheduleNotifyStatus,
)
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.student_class_placement import StudentClassPlacement
from apps.academic.services.schedule_export_service import (
    ScheduleExportError,
    apply_teacher_display,
    build_classroom_schedule_payload,
    occupied_day_columns,
    pretty_class_label,
    schedule_cell_palette,
)
from apps.communication.application.communication_service import MessageSource, SendResult
from apps.communication.application.notification_dispatcher import (
    NotificationAttachment,
    NotificationRecipient,
    dispatch_event,
)
from apps.ogrenci.application.veli_contact import effective_veli_phone
from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli
from apps.sinif.domain.models import Sinif
from apps.term.domain.models import Term

logger = logging.getLogger(__name__)

EVENT_KEY = 'akademik.sinif_programi'
TEACHER_EVENT_KEY = 'akademik.ogretmen_programi'


class ScheduleNotifyError(Exception):
    def __init__(self, message: str, *, field: str | None = None):
        self.message = message
        self.field = field
        super().__init__(message)


def compute_grid_fingerprint(version_id: int, sinif_id: int) -> str:
    """Sınıf × versiyon grid durumunun kanonik SHA256 özeti."""
    rows = (
        ProgramGridCell.objects.filter(
            schedule_version_id=version_id,
            sinif_id=sinif_id,
            is_active=True,
        )
        .order_by('weekly_day_id', 'timeslot_id', 'id')
        .values_list(
            'weekly_day_id',
            'timeslot_id',
            'ders_id',
            'ogretmen_id',
            'status',
        )
    )
    parts = [
        f'{day}:{slot}:{ders or 0}:{ogretmen or 0}:{status}'
        for day, slot, ders, ogretmen, status in rows
    ]
    raw = '|'.join(parts).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()


def _filled_cell_count(version_id: int, sinif_id: int) -> int:
    return ProgramGridCell.objects.filter(
        schedule_version_id=version_id,
        sinif_id=sinif_id,
        is_active=True,
        status=CellStatus.FILLED,
    ).count()


def _last_notify_log(version_id: int, sinif_id: int) -> ClassScheduleNotifyLog | None:
    return (
        ClassScheduleNotifyLog.objects.filter(
            schedule_version_id=version_id,
            sinif_id=sinif_id,
            status__in=(
                ClassScheduleNotifyStatus.SENT,
                ClassScheduleNotifyStatus.PARTIAL,
            ),
        )
        .order_by('-sent_at', '-id')
        .first()
    )


def _student_row(student: Ogrenci) -> dict[str, Any]:
    phone = (student.telefon or '').strip()
    return {
        'id': student.id,
        'name': f'{student.ad} {student.soyad}'.strip(),
        'phone': phone,
        'has_phone': bool(phone),
    }


def _veli_row(veli: OgrenciVeli, student: Ogrenci, phone: str) -> dict[str, Any]:
    return {
        'id': veli.id,
        'name': f'{veli.ad} {veli.soyad}'.strip(),
        'phone': phone or '',
        'has_phone': bool(phone),
        'ogrenci_id': student.id,
        'ogrenci_ad': f'{student.ad} {student.soyad}'.strip(),
    }


def _resolve_recipients(term_id: int, sinif_id: int) -> dict[str, Any]:
    placements = (
        StudentClassPlacement.objects.filter(
            term_id=term_id,
            classroom_id=sinif_id,
            is_active=True,
            student__aktif_mi=True,
        )
        .select_related('student')
        .prefetch_related(
            Prefetch(
                'student__veliler',
                queryset=OgrenciVeli.objects.all(),
            ),
        )
    )
    students: list[Ogrenci] = []
    veli_targets: list[tuple[OgrenciVeli, Ogrenci]] = []
    student_rows: list[dict[str, Any]] = []
    veli_rows: list[dict[str, Any]] = []
    students_no_phone = 0
    veliler_no_phone = 0

    for p in placements:
        student = p.student
        students.append(student)
        student_rows.append(_student_row(student))
        if not (student.telefon or '').strip():
            students_no_phone += 1
        veliler = list(student.veliler.all())
        if not veliler:
            continue
        for veli in veliler:
            phone = effective_veli_phone(veli, student)
            veli_rows.append(_veli_row(veli, student, phone or ''))
            if phone:
                veli_targets.append((veli, student))
            else:
                veliler_no_phone += 1

    return {
        'students': students,
        'veli_targets': veli_targets,
        'student_rows': student_rows,
        'veli_rows': veli_rows,
        'student_count': len(students),
        'veli_count': len(veli_targets),
        'students_with_phone': sum(1 for s in students if (s.telefon or '').strip()),
        'students_no_phone': students_no_phone,
        'veliler_no_phone': veliler_no_phone,
    }


def preview_classes(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    version_id: int,
    sinif_ids: list[int],
) -> dict[str, Any]:
    term = Term.objects.filter(pk=term_id, sube_id=sube_id, kurum_id=kurum_id).first()
    if not term:
        raise ScheduleNotifyError('Dönem bulunamadı.', field='term_id')
    version = (
        ScheduleVersion.objects.select_related('weekly_cycle')
        .filter(pk=version_id, term_id=term_id)
        .first()
    )
    if not version:
        raise ScheduleNotifyError('Program bulunamadı.', field='version_id')

    siniflar = list(
        Sinif.objects.filter(
            id__in=sinif_ids,
            sube_id=sube_id,
            kurum_id=kurum_id,
            aktif_mi=True,
        ).order_by('ad')
    )
    found_ids = {s.id for s in siniflar}
    missing = [i for i in sinif_ids if i not in found_ids]
    if missing:
        raise ScheduleNotifyError(f'Sınıf bulunamadı: {missing}', field='sinif_ids')

    from apps.academic.services.grid_engine import class_schedule_version_id

    classes = []
    for sinif in siniflar:
        class_version_id = class_schedule_version_id(term_id, sinif.id) or version_id
        fp = compute_grid_fingerprint(class_version_id, sinif.id)
        last = _last_notify_log(class_version_id, sinif.id)
        has_changes = True if last is None else (last.grid_fingerprint != fp)
        filled = _filled_cell_count(class_version_id, sinif.id)
        recipients = _resolve_recipients(term_id, sinif.id)
        warning = None
        if filled == 0:
            warning = 'Bu sınıfın ders programı boş — mesaj gönderilmez.'
        elif not has_changes:
            warning = 'Son gönderimden beri değişiklik yok — mesaj gerekmez.'

        classes.append({
            'sinif_id': sinif.id,
            'sinif_ad': sinif.ad,
            'version_id': class_version_id,
            'has_changes': has_changes,
            'empty_grid': filled == 0,
            'filled_count': filled,
            'last_sent_at': last.sent_at.isoformat() if last else None,
            'student_count': recipients['student_count'],
            'veli_count': recipients['veli_count'],
            'students_with_phone': recipients['students_with_phone'],
            'students_no_phone': recipients['students_no_phone'],
            'veliler_no_phone': recipients['veliler_no_phone'],
            'students': recipients['student_rows'],
            'veliler': recipients['veli_rows'],
            'warning': warning,
            'default_selected': has_changes and filled > 0,
        })

    return {
        'term_id': term_id,
        'term_name': term.name,
        'version_id': version_id,
        'calendar_name': version.weekly_cycle.name if version.weekly_cycle_id else None,
        'classes': classes,
    }


def _safe_filename_part(value: str) -> str:
    cleaned = re.sub(r'[^\w\-]+', '_', (value or '').strip(), flags=re.UNICODE)
    return cleaned.strip('_')[:40] or 'sinif'


def _schedule_gap_label(prev_end: str, next_start: str) -> str | None:
    def minutes(value: str) -> int | None:
        parts = (value or '').split(':')
        if len(parts) < 2:
            return None
        try:
            return int(parts[0]) * 60 + int(parts[1])
        except ValueError:
            return None

    end = minutes(prev_end)
    start = minutes(next_start)
    if end is None or start is None or start - end < 40:
        return None
    diff = start - end
    if end <= 13 * 60 and start >= 13 * 60:
        return f'Öğle Arası · {diff} dk'
    return f'Ara · {diff} dk'


def _logo_data_uri() -> str:
    from pathlib import Path

    from django.conf import settings

    candidates = [
        Path(settings.BASE_DIR) / 'static' / 'img' / 'beyaz-logo.png',
        Path(settings.BASE_DIR).parent / 'frontend' / 'public' / 'img' / 'beyaz-logo.png',
    ]
    for path in candidates:
        if path.is_file():
            import base64
            encoded = base64.b64encode(path.read_bytes()).decode('ascii')
            return f'data:image/png;base64,{encoded}'
    return ''


def _embedded_font_css() -> str:
    """Yerel Türkçe fontları (Inter / Roboto) PDF HTML içine base64 olarak gömer."""
    import base64
    from pathlib import Path
    from django.conf import settings

    cached = getattr(_embedded_font_css, '_cache', None)
    if cached is not None:
        return cached

    base = Path(settings.BASE_DIR)
    candidates = [
        ('Inter', 400, base / 'static' / 'fonts' / 'karne' / 'Inter-Regular.ttf'),
        ('Inter', 600, base / 'static' / 'fonts' / 'karne' / 'Inter-SemiBold.ttf'),
        ('Inter', 700, base / 'static' / 'fonts' / 'karne' / 'Inter-Bold.ttf'),
    ]
    if not all(p.is_file() for _, _, p in candidates):
        candidates = [
            ('Roboto', 400, base / 'static' / 'fonts' / 'Roboto-Regular.ttf'),
            ('Roboto', 700, base / 'static' / 'fonts' / 'Roboto-Bold.ttf'),
        ]
    rules = []
    for family, weight, path in candidates:
        if not path.is_file():
            continue
        encoded = base64.b64encode(path.read_bytes()).decode('ascii')
        rules.append(
            f"@font-face {{ font-family: '{family}'; font-style: normal; "
            f"font-weight: {weight}; src: url(data:font/ttf;base64,{encoded}) format('truetype'); }}"
        )
    result = '\n'.join(rules)
    _embedded_font_css._cache = result  # type: ignore[attr-defined]
    return result


def _card_palette(card: dict[str, Any], *, subject_kind: str, color_by: str) -> dict[str, str] | None:
    if color_by == 'none':
        return None
    if subject_kind == 'teacher' or color_by == 'classroom':
        entity = card.get('classroom_id') or card.get('teacher_id') or card.get('lesson_id')
        lname = None
    elif color_by == 'ogretmen':
        entity = card.get('teacher_id') or card.get('lesson_id') or card.get('classroom_id')
        lname = None
    else:
        entity = card.get('lesson_id') or card.get('teacher_id') or card.get('classroom_id')
        lname = card.get('lesson') or None
    return schedule_cell_palette(entity, lesson_name=lname)


def _card_who(card: dict[str, Any], *, subject_kind: str) -> str:
    if subject_kind == 'teacher':
        return pretty_class_label(card.get('classroom') or card.get('teacher') or '')
    if subject_kind == 'student':
        return ' · '.join(
            part for part in (
                pretty_class_label(card.get('teacher') or ''),
                pretty_class_label(card.get('classroom') or ''),
                (card.get('status') or '').strip(),
            ) if part
        )
    return pretty_class_label(card.get('teacher') or '')


def _html_schedule_card(
    card: dict[str, Any],
    order: int,
    *,
    subject_kind: str,
    color_by: str = 'ders',
    table_like: bool = True,
) -> str:
    pal = _card_palette(card, subject_kind=subject_kind, color_by=color_by)
    if pal:
        accent = f"#{pal['accent']}"
        card_style = f"border-left-color:{accent}"
        dot_html = (
            f'<i class="who-dot" style="background:{accent}"></i>'
            if color_by == 'ogretmen'
            else ''
        )
    else:
        card_style = 'border-left-color:#94a3b8'
        dot_html = ''
    start = html.escape((card.get('start') or '').strip())
    end = html.escape((card.get('end') or '').strip())
    lesson = html.escape((card.get('lesson') or '').strip())
    who = html.escape(_card_who(card, subject_kind=subject_kind))
    who_html = f'<span class="who">{dot_html}<span>{who}</span></span>' if who else ''
    return (
        f'<div class="card{" is-neutral" if not pal else ""}" style="{card_style}">'
        f'<div class="rail"><em>{start}</em><em class="end">{end}</em></div>'
        '<div class="main">'
        f'<div class="main-top"><strong>{lesson}</strong><span class="badge">{order}. Ders</span></div>'
        f'{who_html}'
        '</div></div>'
    )


def _program_label(payload: dict[str, Any]) -> str:
    kind = payload.get('subject_kind') or ''
    if kind == 'student':
        return 'ÖZEL DERS PROGRAMI'
    if kind == 'teacher' or payload.get('layout_kind') == 'day_cards':
        return 'ÖĞRETMEN PROGRAMI'
    return payload.get('report_title') or 'SINIF PROGRAMI'


def build_schedule_pdf_html(
    payload: dict[str, Any],
    *,
    color_by: str = 'ders',
    layout: str = 'per_class_sheet',
) -> str:
    """Sınıf, öğretmen ve birebir: kurumsal sol şeritli 3K Kampüs A4 yatay şablonu."""
    body_class = ' class="is-stacked"' if layout == 'stacked' else ''
    days = payload.get('days') or []
    groups = payload.get('groups') or []
    subject_kind = payload.get('subject_kind') or (
        'teacher' if payload.get('layout_kind') == 'day_cards' else 'class'
    )
    show_gaps = subject_kind == 'class'
    program_label = html.escape(_program_label(payload))
    kurum_ad = html.escape((payload.get('kurum_ad') or '').strip())
    sube_ad = html.escape((payload.get('sube_ad') or '').strip())
    term = html.escape((payload.get('term') or {}).get('name') or '')
    year = html.escape(payload.get('egitim_yili') or '')
    today = timezone.localdate().strftime('%d.%m.%Y')
    meta_parts = [p for p in (sube_ad, year, term, today) if p]
    meta = ' · '.join(meta_parts)
    foot_left = ' · '.join(p for p in (kurum_ad or '3K Kampüs', sube_ad, today) if p)
    logo = _logo_data_uri()
    logo_html = f'<img class="logo" src="{logo}" alt="">' if logo else '<div class="logo-fallback">3K</div>'
    font_css = _embedded_font_css()
    week_cols = 1
    for group in groups:
        week_cols = max(week_cols, len(occupied_day_columns(days, group)))

    total_pages = len(groups) or 1
    sections = []
    stack_gap = 1.2
    gap_row = 4.2
    for g_idx, group in enumerate(groups, 1):
        cname = html.escape(pretty_class_label(group.get('classroom_name') or ''))
        visible = occupied_day_columns(days, group)
        total_lessons = sum(len(cards) for _, cards in visible)
        cols_html = []
        page_cards = 1
        page_gaps = 0
        for day, cards in visible:
            day_name = html.escape(day.get('name') or day.get('short_name') or '')
            items = []
            gap_rows = 0
            for order, card in enumerate(cards, 1):
                prev = cards[order - 2] if order > 1 else None
                if prev and show_gaps:
                    gap = _schedule_gap_label(prev.get('end') or '', card.get('start') or '')
                    if gap:
                        gap_rows += 1
                        items.append(f'<div class="gap"><span>{html.escape(gap)}</span></div>')
                items.append(
                    _html_schedule_card(
                        card, order, subject_kind=subject_kind, color_by=color_by,
                    ),
                )
            page_cards = max(page_cards, len(cards) or 1)
            page_gaps = max(page_gaps, gap_rows)
            count_txt = f'{len(cards)} ders' if cards else ''
            cols_html.append(
                f'<section class="day-col">'
                f'<header><strong>{day_name}</strong><em>{count_txt}</em></header>'
                f'<div class="day-stack">{"".join(items)}</div>'
                f'</section>'
            )
        page_class = {
            'teacher': 'teacher-page',
            'student': 'student-page',
        }.get(subject_kind, 'class-page')
        board = (
            f'<div class="week-board">{"".join(cols_html)}</div>'
            if cols_html
            else '<div class="empty">Bu programda ders bulunmuyor.</div>'
        )
        printable = 210 - 30
        chrome = 20 + 8 + 8 + 5
        between = max(0, page_cards - 1) * stack_gap + page_gaps * (gap_row + stack_gap)
        card_mm = (printable - chrome - between) / max(page_cards, 1)
        card_mm = max(9.5, min(17.5, card_mm))
        title_px = 11 if card_mm >= 12.5 else 9.5
        who_px = 9 if card_mm >= 12.5 else 8
        page_meta = f'Sayfa {g_idx} / {total_pages}' if layout != 'stacked' else ''
        foot_html = (
            f'<footer class="pdf-foot">'
            f'<span>{foot_left}</span>'
            f'<strong>{page_meta}</strong>'
            f'</footer>'
        )
        sections.append(
            f'<section class="{page_class}" style="--card-h:{card_mm:.2f}mm;--title-px:{title_px}px;--who-px:{who_px}px">'
            f'<header class="brand">'
            f'<div class="brand-left">'
            f'{logo_html}'
            f'<div class="brand-div"></div>'
            f'<div class="brand-text">'
            f'<em>{program_label}</em>'
            f'<h1>{cname}</h1>'
            f'<span>{meta}</span>'
            f'</div></div>'
            f'<div class="brand-stat">'
            f'<strong>{total_lessons}</strong>'
            f'<span>saat / hafta</span>'
            f'</div></header>'
            f'{board}'
            f'{foot_html}'
            f'</section>'
        )

    return f"""<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8">
<style>
  {font_css}
  @page {{ size: A4 landscape; margin: 0; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; }}
  body {{
    font-family: 'Inter', 'Roboto', Arial, Helvetica, sans-serif;
    color: #0f172a;
    background: #f4f7fb;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  .teacher-page, .class-page, .student-page {{
    display: flex;
    flex-direction: column;
    min-height: 210mm;
    padding: 0 9mm 5mm;
    break-after: page;
    page-break-after: always;
  }}
  .teacher-page:last-child, .class-page:last-child, .student-page:last-child {{
    break-after: auto; page-break-after: auto;
  }}
  body.is-stacked .teacher-page,
  body.is-stacked .class-page,
  body.is-stacked .student-page {{
    min-height: 0;
    padding-bottom: 7mm;
    break-after: auto; page-break-after: auto;
    break-inside: avoid; page-break-inside: avoid;
  }}
  .brand {{
    display: flex; align-items: center; justify-content: space-between; gap: 14px;
    margin: 0 -9mm 4mm; padding: 10px 9mm;
    background: linear-gradient(135deg, #004e87 0%, #0061a6 58%, #0284c7 100%);
    color: #fff;
  }}
  .brand-left {{ display: flex; align-items: center; gap: 12px; min-width: 0; }}
  .logo {{ height: 30px; width: auto; display: block; }}
  .logo-fallback {{
    width: 34px; height: 34px; border-radius: 9px;
    border: 1.5px solid rgba(255,255,255,.45);
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 12px;
  }}
  .brand-div {{ width: 1px; height: 30px; background: rgba(255,255,255,.28); }}
  .brand-text {{ min-width: 0; }}
  .brand-text em {{
    display: block; font-style: normal; font-size: 8px; font-weight: 700;
    letter-spacing: .1em; opacity: .82;
  }}
  .brand-text h1 {{
    margin: 1px 0 0; font-size: 15px; font-weight: 700; line-height: 1.15; color: #fff;
  }}
  .brand-text span {{ display: block; margin-top: 2px; font-size: 8.5px; opacity: .86; }}
  .brand-stat {{
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    min-width: 72px; padding: 5px 11px;
    border-radius: 10px;
    background: rgba(255,255,255,.16);
    border: 1px solid rgba(255,255,255,.24);
    text-align: center;
    flex-shrink: 0;
  }}
  .brand-stat strong {{ font-size: 15px; font-weight: 700; line-height: 1.05; }}
  .brand-stat span {{ font-size: 7.5px; font-weight: 600; opacity: .88; letter-spacing: .02em; }}
  .week-board {{
    display: grid;
    grid-template-columns: repeat({week_cols}, minmax(0, 1fr));
    gap: 8px;
    background: #ffffff;
    border: 1px solid #dbe4ef;
    border-radius: 12px;
    padding: 8px;
    flex: 1 0 auto;
  }}
  body.is-stacked .week-board {{ flex: 0 0 auto; }}
  .day-col header {{
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    background: #f1f5f9;
    border: 1px solid #dce5f0;
    border-top: 3px solid #0061a6;
    border-radius: 8px;
    padding: 5px 8px;
    margin-bottom: 5px;
    color: #0f172a;
  }}
  .day-col header strong {{ font-size: 10.5px; font-weight: 700; }}
  .day-col header em {{
    font-style: normal; font-size: 8px; font-weight: 600; color: #64748b;
    font-variant-numeric: tabular-nums;
  }}
  .day-stack {{ display: flex; flex-direction: column; gap: {stack_gap}mm; }}
  .card {{
    display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 7px;
    align-items: stretch;
    min-height: var(--card-h, 13mm);
    padding: 4px 7px 4px 6px;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-left: 3.5px solid #0061a6;
    border-radius: 8px;
  }}
  .card.is-neutral {{
    border-color: #cbd5e1;
    border-left-width: 1px;
  }}
  .rail {{
    display: flex; flex-direction: column; align-items: flex-end;
    justify-content: center; gap: 2px;
    padding-right: 6px;
    border-right: 1px solid #e2e8f0;
  }}
  .rail em {{
    font-style: normal; font-size: 8.5px; font-weight: 700; color: #0f172a;
    font-variant-numeric: tabular-nums; line-height: 1.05;
  }}
  .rail em.end {{
    font-weight: 600; color: #64748b; font-size: 7.8px;
  }}
  .main {{
    display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0;
  }}
  .main-top {{
    display: flex; align-items: flex-start; justify-content: space-between; gap: 5px;
    min-width: 0;
  }}
  .main strong {{
    font-size: var(--title-px, 10.5px); font-weight: 700; color: #0f172a;
    line-height: 1.18; overflow-wrap: break-word;
  }}
  .badge {{
    flex-shrink: 0;
    min-width: 14px; height: 14px; padding: 0 4.5px;
    border-radius: 999px;
    background: #f1f5f9; color: #64748b;
    font-size: 6.8px; font-weight: 700;
    white-space: nowrap;
    display: inline-flex; align-items: center; justify-content: center;
    font-variant-numeric: tabular-nums;
  }}
  .who {{
    display: inline-flex; align-items: center; gap: 4px;
    font-size: var(--who-px, 8.5px); font-weight: 600; color: #475569;
    line-height: 1.15;
  }}
  .who-dot {{
    width: 6px; height: 6px; border-radius: 999px; flex-shrink: 0;
  }}
  .gap {{
    display: flex; align-items: center; gap: 6px;
    height: {gap_row}mm;
    font-size: 7.5px; font-weight: 700;
    letter-spacing: .04em; text-transform: uppercase; color: #0061a6;
  }}
  .gap span {{
    padding: 1px 7px; border-radius: 999px; background: #eff6fc;
    white-space: nowrap;
  }}
  .gap::before, .gap::after {{
    content: ''; height: 1px; flex: 1; background: #dbeafe;
  }}
  .pdf-foot {{
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    margin-top: auto; padding-top: 3mm;
    font-size: 7.8px; color: #64748b;
    border-top: 1px solid #e2e8f0;
  }}
  body.is-stacked .pdf-foot {{ margin-top: 2.5mm; }}
  .pdf-foot strong {{ font-weight: 700; color: #475569; font-variant-numeric: tabular-nums; }}
  .empty {{ color: #94a3b8; text-align: center; padding: 28px 0; font-size: 11px; }}
</style></head><body{body_class}>
  {''.join(sections)}
</body></html>"""


def render_class_schedule_pdf(
    *,
    term_id: int,
    version_id: int,
    sinif_id: int,
    sube_id: int,
) -> tuple[bytes, str, str]:
    """PDF bytes, filename, pdf_baslik."""
    payload = build_classroom_schedule_payload(
        term_id=term_id,
        version_id=version_id,
        classroom_ids=[sinif_id],
        sube_id=sube_id,
    )
    payload = apply_teacher_display(payload, 'full')
    group = (payload.get('groups') or [{}])[0]
    sinif_ad = group.get('classroom_name') or 'sinif'
    term_name = (payload.get('term') or {}).get('name') or ''
    pdf_baslik = f'{sinif_ad} Ders Programı'
    filename = (
        f'ders_programi_{_safe_filename_part(sinif_ad)}_'
        f'{_safe_filename_part(term_name)}.pdf'
    )

    html_doc = build_schedule_pdf_html(payload)
    try:
        from apps.communication.application.html_to_pdf import render_html_to_pdf
        pdf_bytes = render_html_to_pdf(html_doc, landscape=True)
    except Exception as exc:
        logger.warning('Playwright PDF başarısız, reportlab fallback: %s', exc)
        from apps.communication.application.pdf_render_service import PdfRenderService

        lines = [pdf_baslik, term_name, '']
        for row in group.get('rows') or []:
            parts = [row.get('slot_name') or '']
            for cell in row.get('cells') or []:
                if cell and cell.get('lesson'):
                    parts.append(cell['lesson'])
            lines.append(' | '.join(parts))
        pdf_bytes = PdfRenderService.render_simple_text_pdf(pdf_baslik, '\n'.join(lines))

    return pdf_bytes, filename, pdf_baslik


def _filter_recipient_ids(
    all_ids: list[int],
    *,
    include_ids: list[int] | None,
    exclude_ids: list[int] | None,
) -> set[int]:
    allowed = set(all_ids)
    if include_ids is not None:
        allowed &= set(include_ids)
    if exclude_ids:
        allowed -= set(exclude_ids)
    return allowed


def _recipient_row(
    *,
    kind: str,
    person_id: int,
    name: str,
    phone: str,
    status: str,
    error: str = '',
    sinif_ad: str = '',
) -> dict[str, Any]:
    return {
        'kind': kind,
        'id': person_id,
        'name': name,
        'phone': phone,
        'status': status,
        'error': error,
        'sinif_ad': sinif_ad,
    }


def _write_notify_log(
    *,
    kurum_id: int,
    term_id: int,
    class_version_id: int | None,
    sinif_id: int | None,
    fingerprint: str,
    veli_ok: int,
    ogrenci_ok: int,
    status: str,
    recipients: list[dict[str, Any]],
    errors: list[str],
    batch_id: str,
    target_kind: str,
    title: str,
    user,
) -> None:
    ClassScheduleNotifyLog.objects.create(
        kurum_id=kurum_id,
        term_id=term_id,
        schedule_version_id=class_version_id,
        sinif_id=sinif_id,
        target_kind=target_kind,
        batch_id=(batch_id or '')[:64],
        grid_fingerprint=fingerprint,
        veli_count=veli_ok,
        ogrenci_count=ogrenci_ok,
        status=status,
        detail={
            'errors': errors[:50],
            'recipients': recipients[:400],
            'title': title,
            'batch_id': batch_id or '',
        },
        sent_by=user if user and getattr(user, 'is_authenticated', False) else None,
    )


def list_notify_history(
    *,
    kurum_id: int,
    term_id: int,
    target_kind: str | None = None,
    limit: int = 80,
) -> dict[str, Any]:
    qs = ClassScheduleNotifyLog.objects.filter(
        kurum_id=kurum_id,
        term_id=term_id,
    ).select_related('sinif', 'sent_by')
    if target_kind in ('class', 'teacher'):
        qs = qs.filter(target_kind=target_kind)
    items = []
    for log in qs.order_by('-sent_at', '-id')[:limit]:
        detail = log.detail if isinstance(log.detail, dict) else {}
        title = ''
        if log.sinif_id and log.sinif:
            title = log.sinif.ad
        title = title or detail.get('title') or ''
        sent_by = ''
        if log.sent_by_id and log.sent_by:
            sent_by = (
                log.sent_by.get_full_name()
                or getattr(log.sent_by, 'username', '')
                or ''
            ).strip()
        items.append({
            'id': log.id,
            'batch_id': log.batch_id or detail.get('batch_id') or '',
            'target_kind': log.target_kind,
            'title': title,
            'status': log.status,
            'veli_count': log.veli_count,
            'ogrenci_count': log.ogrenci_count,
            'sent_at': log.sent_at.isoformat() if log.sent_at else None,
            'sent_by': sent_by,
            'recipients': detail.get('recipients') or [],
            'errors': detail.get('errors') or [],
        })
    return {'term_id': term_id, 'items': items}


_CLAIM_STALE = timedelta(minutes=3)
_DONE_RECIPIENT = {'sent', 'failed', 'skipped'}


def _kick_schedule_notify(batch_id: str) -> None:
    """PDF ve WhatsApp işini HTTP isteğinin dışında çalıştırır."""

    def run() -> None:
        close_old_connections()
        try:
            process_schedule_notify_batch(batch_id)
        except Exception:
            logger.exception('Program bildirimi arka planı başarısız batch=%s', batch_id)
        finally:
            close_old_connections()

    import threading

    threading.Thread(
        target=run,
        name=f'schedule-notify-{batch_id[:8]}',
        daemon=True,
    ).start()


def _heartbeat_is_live(job: dict[str, Any], now=None) -> bool:
    raw = (job or {}).get('heartbeat') or ''
    parsed = parse_datetime(raw) if raw else None
    if parsed is None:
        return False
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return (now or timezone.now()) - parsed < _CLAIM_STALE


def _planned_class_recipients(
    cls_row: dict[str, Any],
    *,
    send_veli: bool,
    send_ogrenci: bool,
    include_ogrenci_ids: list[int] | None,
    include_veli_ids: list[int] | None,
    exclude_ogrenci_ids: list[int] | None,
    exclude_veli_ids: list[int] | None,
) -> list[dict[str, Any]]:
    sinif_ad = cls_row['sinif_ad']
    rows: list[dict[str, Any]] = []
    if send_veli:
        allowed = _filter_recipient_ids(
            [v['id'] for v in cls_row.get('veliler') or [] if v.get('has_phone')],
            include_ids=include_veli_ids,
            exclude_ids=exclude_veli_ids,
        )
        for veli in cls_row.get('veliler') or []:
            if veli.get('id') not in allowed or not veli.get('has_phone'):
                continue
            rows.append({
                'kind': 'veli',
                'id': veli['id'],
                'name': veli.get('name') or '',
                'phone': veli.get('phone') or '',
                'status': 'pending',
                'error': '',
                'sinif_ad': sinif_ad,
                'ogrenci_ad': veli.get('ogrenci_ad') or '',
            })
    if send_ogrenci:
        allowed = _filter_recipient_ids(
            [s['id'] for s in cls_row.get('students') or [] if s.get('has_phone')],
            include_ids=include_ogrenci_ids,
            exclude_ids=exclude_ogrenci_ids,
        )
        for student in cls_row.get('students') or []:
            if student.get('id') not in allowed or not student.get('has_phone'):
                continue
            rows.append({
                'kind': 'ogrenci',
                'id': student['id'],
                'name': student.get('name') or '',
                'phone': student.get('phone') or '',
                'status': 'pending',
                'error': '',
                'sinif_ad': sinif_ad,
                'ogrenci_ad': student.get('name') or '',
            })
    return rows


def _count_sent(recipients: list[dict[str, Any]]) -> tuple[int, int]:
    veli = sum(1 for row in recipients if row.get('kind') == 'veli' and row.get('status') == 'sent')
    ogrenci = sum(1 for row in recipients if row.get('kind') == 'ogrenci' and row.get('status') == 'sent')
    return veli, ogrenci


def _snapshot(logs: list[ClassScheduleNotifyLog], *, term_id: int | None = None) -> dict[str, Any]:
    recipients: list[dict[str, Any]] = []
    for log in logs:
        detail = log.detail if isinstance(log.detail, dict) else {}
        recipients.extend(detail.get('recipients') or [])
    done = sum(1 for row in recipients if row.get('status') in _DONE_RECIPIENT)
    sent = sum(1 for row in recipients if row.get('status') == 'sent')
    failed = sum(1 for row in recipients if row.get('status') == 'failed')
    skipped = sum(1 for row in recipients if row.get('status') == 'skipped')
    label = ''
    for row in recipients:
        if row.get('status') in ('sending', 'pending'):
            label = row.get('name') or row.get('sinif_ad') or ''
            break
    sent_veli, sent_ogrenci = _count_sent(recipients)
    running = any(log.status == ClassScheduleNotifyStatus.RUNNING for log in logs)
    first = logs[0] if logs else None
    return {
        'batch_id': first.batch_id if first else '',
        'term_id': term_id if term_id is not None else (first.term_id if first else None),
        'state': 'running' if running else 'done',
        'total': len(recipients),
        'done': done,
        'sent': sent,
        'failed': failed,
        'skipped': skipped,
        'label': label,
        'recipients': recipients,
        'total_veli_sent': sent_veli,
        'total_ogrenci_sent': sent_ogrenci,
        'total_skipped': sum(1 for log in logs if log.status == ClassScheduleNotifyStatus.SKIPPED),
        'total_errors': failed,
        'results': [],
        'sent_at': first.sent_at.isoformat() if first and first.sent_at else None,
    }


def schedule_notify_progress(*, kurum_id: int, batch_id: str) -> dict[str, Any] | None:
    logs = list(
        ClassScheduleNotifyLog.objects.filter(
            kurum_id=kurum_id,
            batch_id=batch_id,
        ).order_by('id')
    )
    if not logs:
        return None
    return _snapshot(logs)


def _create_notify_job_log(
    *,
    kurum_id: int,
    term_id: int,
    batch_id: str,
    target_kind: str,
    title: str,
    status: str,
    recipients: list[dict[str, Any]],
    errors: list[str],
    job: dict[str, Any] | None,
    user,
    sinif_id: int | None = None,
    version_id: int | None = None,
    fingerprint: str = '',
) -> ClassScheduleNotifyLog:
    veli_ok, ogrenci_ok = _count_sent(recipients)
    return ClassScheduleNotifyLog.objects.create(
        kurum_id=kurum_id,
        term_id=term_id,
        schedule_version_id=version_id,
        sinif_id=sinif_id,
        target_kind=target_kind,
        batch_id=batch_id[:64],
        grid_fingerprint=fingerprint,
        veli_count=veli_ok,
        ogrenci_count=ogrenci_ok,
        status=status,
        detail={
            'errors': errors[:50],
            'recipients': recipients[:400],
            'title': title,
            'batch_id': batch_id,
            'job': job or {},
        },
        sent_by=user if user and getattr(user, 'is_authenticated', False) else None,
    )


def enqueue_class_schedules(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    version_id: int,
    sinif_ids: list[int],
    force_unchanged_ids: list[int] | None = None,
    send_to: list[str] | None = None,
    exclude_ogrenci_ids: list[int] | None = None,
    exclude_veli_ids: list[int] | None = None,
    include_ogrenci_ids: list[int] | None = None,
    include_veli_ids: list[int] | None = None,
    batch_id: str | None = None,
    user=None,
) -> dict[str, Any]:
    """Gönderimi kayda yazar ve HTTP dışında işler. Pencere kapanınca da sürer."""
    targets = send_to or ['veli', 'ogrenci']
    send_veli = 'veli' in targets
    send_ogrenci = 'ogrenci' in targets
    if not send_veli and not send_ogrenci:
        raise ScheduleNotifyError('En az bir alıcı tipi seçin (veli/öğrenci).', field='send_to')

    preview = preview_classes(
        kurum_id=kurum_id,
        sube_id=sube_id,
        term_id=term_id,
        version_id=version_id,
        sinif_ids=sinif_ids,
    )
    force_set = set(force_unchanged_ids or [])
    batch_id = (batch_id or str(uuid.uuid4()))[:64]
    if ClassScheduleNotifyLog.objects.filter(batch_id=batch_id).exists():
        batch_id = str(uuid.uuid4())
    now_iso = timezone.now().isoformat()
    user_id = getattr(user, 'id', None)

    with transaction.atomic():
        for cls_row in preview['classes']:
            sid = cls_row['sinif_id']
            class_version_id = cls_row.get('version_id') or version_id
            fingerprint = compute_grid_fingerprint(class_version_id, sid)
            if cls_row['empty_grid']:
                _create_notify_job_log(
                    kurum_id=kurum_id,
                    term_id=term_id,
                    batch_id=batch_id,
                    target_kind='class',
                    title=cls_row['sinif_ad'],
                    status=ClassScheduleNotifyStatus.SKIPPED,
                    recipients=[{
                        'kind': 'sinif',
                        'id': sid,
                        'name': cls_row['sinif_ad'],
                        'phone': '',
                        'status': 'skipped',
                        'error': cls_row['warning'] or 'Boş program',
                        'sinif_ad': cls_row['sinif_ad'],
                    }],
                    errors=[cls_row['warning'] or 'Boş program'],
                    job=None,
                    user=user,
                    sinif_id=sid,
                    version_id=class_version_id,
                    fingerprint=fingerprint,
                )
                continue
            if not cls_row['has_changes'] and sid not in force_set:
                _create_notify_job_log(
                    kurum_id=kurum_id,
                    term_id=term_id,
                    batch_id=batch_id,
                    target_kind='class',
                    title=cls_row['sinif_ad'],
                    status=ClassScheduleNotifyStatus.SKIPPED,
                    recipients=[{
                        'kind': 'sinif',
                        'id': sid,
                        'name': cls_row['sinif_ad'],
                        'phone': '',
                        'status': 'skipped',
                        'error': cls_row['warning'] or 'Değişiklik yok',
                        'sinif_ad': cls_row['sinif_ad'],
                    }],
                    errors=[cls_row['warning'] or 'Değişiklik yok'],
                    job=None,
                    user=user,
                    sinif_id=sid,
                    version_id=class_version_id,
                    fingerprint=fingerprint,
                )
                continue
            recipients = _planned_class_recipients(
                cls_row,
                send_veli=send_veli,
                send_ogrenci=send_ogrenci,
                include_ogrenci_ids=include_ogrenci_ids,
                include_veli_ids=include_veli_ids,
                exclude_ogrenci_ids=exclude_ogrenci_ids,
                exclude_veli_ids=exclude_veli_ids,
            )
            if not recipients:
                _create_notify_job_log(
                    kurum_id=kurum_id,
                    term_id=term_id,
                    batch_id=batch_id,
                    target_kind='class',
                    title=cls_row['sinif_ad'],
                    status=ClassScheduleNotifyStatus.SKIPPED,
                    recipients=[{
                        'kind': 'sinif',
                        'id': sid,
                        'name': cls_row['sinif_ad'],
                        'phone': '',
                        'status': 'skipped',
                        'error': 'Seçili alıcı yok',
                        'sinif_ad': cls_row['sinif_ad'],
                    }],
                    errors=['Seçili alıcı yok'],
                    job=None,
                    user=user,
                    sinif_id=sid,
                    version_id=class_version_id,
                    fingerprint=fingerprint,
                )
                continue
            _create_notify_job_log(
                kurum_id=kurum_id,
                term_id=term_id,
                batch_id=batch_id,
                target_kind='class',
                title=cls_row['sinif_ad'],
                status=ClassScheduleNotifyStatus.RUNNING,
                recipients=recipients,
                errors=[],
                job={
                    'target': 'class',
                    'kurum_id': kurum_id,
                    'sube_id': sube_id,
                    'term_id': term_id,
                    'version_id': class_version_id,
                    'sinif_id': sid,
                    'sinif_ad': cls_row['sinif_ad'],
                    'term_name': preview['term_name'],
                    'user_id': user_id,
                    'owner': 'starting',
                    'heartbeat': now_iso,
                },
                user=user,
                sinif_id=sid,
                version_id=class_version_id,
                fingerprint=fingerprint,
            )
        has_running = ClassScheduleNotifyLog.objects.filter(
            batch_id=batch_id,
            status=ClassScheduleNotifyStatus.RUNNING,
        ).exists()
        if has_running:
            transaction.on_commit(lambda: _kick_schedule_notify(batch_id))

    logs = list(ClassScheduleNotifyLog.objects.filter(batch_id=batch_id).order_by('id'))
    return _snapshot(logs, term_id=term_id)


def enqueue_teacher_schedules(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    teacher_ids: list[int],
    exclude_teacher_ids: list[int] | None = None,
    include_teacher_ids: list[int] | None = None,
    batch_id: str | None = None,
    user=None,
) -> dict[str, Any]:
    preview = preview_teachers(
        kurum_id=kurum_id,
        sube_id=sube_id,
        term_id=term_id,
        teacher_ids=teacher_ids,
    )
    allowed = _filter_recipient_ids(
        [row['teacher_id'] for row in preview['teachers']],
        include_ids=include_teacher_ids,
        exclude_ids=exclude_teacher_ids,
    )
    batch_id = (batch_id or str(uuid.uuid4()))[:64]
    if ClassScheduleNotifyLog.objects.filter(batch_id=batch_id).exists():
        batch_id = str(uuid.uuid4())
    now_iso = timezone.now().isoformat()
    user_id = getattr(user, 'id', None)

    with transaction.atomic():
        for row in preview['teachers']:
            tid = row['teacher_id']
            if tid not in allowed or row['empty_grid'] or not row['has_phone']:
                reason = row['warning'] or (
                    'Seçilmedi' if tid not in allowed else 'Gönderilemez'
                )
                _create_notify_job_log(
                    kurum_id=kurum_id,
                    term_id=term_id,
                    batch_id=batch_id,
                    target_kind='teacher',
                    title=row['teacher_name'],
                    status=ClassScheduleNotifyStatus.SKIPPED if tid not in allowed or row['empty_grid'] else ClassScheduleNotifyStatus.FAILED,
                    recipients=[{
                        'kind': 'ogretmen',
                        'id': tid,
                        'name': row['teacher_name'],
                        'phone': row.get('phone') or '',
                        'status': 'skipped' if tid not in allowed or row['empty_grid'] else 'failed',
                        'error': reason,
                        'sinif_ad': '',
                    }],
                    errors=[reason] if reason else [],
                    job=None,
                    user=user,
                )
                continue
            _create_notify_job_log(
                kurum_id=kurum_id,
                term_id=term_id,
                batch_id=batch_id,
                target_kind='teacher',
                title=row['teacher_name'],
                status=ClassScheduleNotifyStatus.RUNNING,
                recipients=[{
                    'kind': 'ogretmen',
                    'id': tid,
                    'name': row['teacher_name'],
                    'phone': row.get('phone') or '',
                    'status': 'pending',
                    'error': '',
                    'sinif_ad': '',
                }],
                errors=[],
                job={
                    'target': 'teacher',
                    'kurum_id': kurum_id,
                    'sube_id': sube_id,
                    'term_id': term_id,
                    'teacher_id': tid,
                    'teacher_name': row['teacher_name'],
                    'term_name': preview['term_name'],
                    'user_id': user_id,
                    'owner': 'starting',
                    'heartbeat': now_iso,
                },
                user=user,
            )
        has_running = ClassScheduleNotifyLog.objects.filter(
            batch_id=batch_id,
            status=ClassScheduleNotifyStatus.RUNNING,
        ).exists()
        if has_running:
            transaction.on_commit(lambda: _kick_schedule_notify(batch_id))

    logs = list(ClassScheduleNotifyLog.objects.filter(batch_id=batch_id).order_by('id'))
    return _snapshot(logs, term_id=term_id)


def process_schedule_notify_batch(
    batch_id: str | None = None,
    *,
    max_seconds: float | None = None,
    max_recipients: int | None = None,
    reclaim_only_stale: bool = False,
) -> int:
    """RUNNING kayıtları kişi kişi işler. Dönüş: bu çağrıda tamamlanan alıcı sayısı."""
    started = time.monotonic()
    qs = ClassScheduleNotifyLog.objects.filter(status=ClassScheduleNotifyStatus.RUNNING)
    if batch_id:
        qs = qs.filter(batch_id=batch_id)
    processed = 0
    for log_id in list(qs.order_by('id').values_list('id', flat=True)):
        if max_seconds is not None and time.monotonic() - started >= max_seconds:
            break
        if max_recipients is not None and processed >= max_recipients:
            break
        remaining = None
        if max_recipients is not None:
            remaining = max_recipients - processed
        processed += _process_notify_log(
            log_id,
            deadline=(started + max_seconds) if max_seconds is not None else None,
            max_recipients=remaining,
            reclaim_only_stale=reclaim_only_stale,
        )
    return processed


def resume_stale_schedule_notify_jobs(*, max_seconds: float = 20) -> int:
    """Worker düşerse dakikalık kuyruk cron'u yarım kalan gönderimi sürdürür."""
    return process_schedule_notify_batch(
        max_seconds=max_seconds,
        reclaim_only_stale=True,
    )


def _process_notify_log(
    log_id: int,
    *,
    deadline: float | None,
    max_recipients: int | None,
    reclaim_only_stale: bool,
) -> int:
    owner = uuid.uuid4().hex
    if not _claim_notify_log(log_id, owner, reclaim_only_stale=reclaim_only_stale):
        return 0
    try:
        pdf_bytes, filename, base_ctx, event_key, source_ref = _prepare_notify_pdf(log_id)
    except Exception as exc:
        logger.exception('Program PDF üretilemedi log=%s', log_id)
        _fail_pending(log_id, owner, str(exc) or 'PDF oluşturulamadı')
        return 0

    done = 0
    while True:
        if deadline is not None and time.monotonic() >= deadline:
            _release_notify_claim(log_id, owner)
            return done
        if max_recipients is not None and done >= max_recipients:
            _release_notify_claim(log_id, owner)
            return done
        taken = _mark_next_sending(log_id, owner)
        if taken is None:
            if _ready_to_finalize(log_id, owner):
                _finalize_notify_log(log_id)
            return done
        index, person = taken
        try:
            status, error = _dispatch_planned_recipient(
                person,
                pdf_bytes=pdf_bytes,
                filename=filename,
                base_ctx=base_ctx,
                event_key=event_key,
                source_ref=source_ref,
                log_id=log_id,
            )
        except Exception as exc:
            logger.exception('Program alıcısı gönderilemedi log=%s', log_id)
            status, error = 'failed', str(exc) or 'Gönderim başarısız'
        _set_recipient_status(log_id, index, status, error, owner)
        done += 1


def _claim_notify_log(log_id: int, owner: str, *, reclaim_only_stale: bool) -> bool:
    now = timezone.now()
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id, status=ClassScheduleNotifyStatus.RUNNING)
            .first()
        )
        if log is None:
            return False
        detail = dict(log.detail or {})
        job = dict(detail.get('job') or {})
        live = _heartbeat_is_live(job, now)
        current = job.get('owner') or ''
        if reclaim_only_stale and live:
            return False
        if live and current not in ('', 'starting') and current != owner:
            return False
        recipients = list(detail.get('recipients') or [])
        for row in recipients:
            if row.get('status') == 'sending':
                row['status'] = 'pending'
        job['owner'] = owner
        job['heartbeat'] = now.isoformat()
        detail['job'] = job
        detail['recipients'] = recipients
        log.detail = detail
        log.save(update_fields=['detail'])
        return True


def _release_notify_claim(log_id: int, owner: str) -> None:
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id, status=ClassScheduleNotifyStatus.RUNNING)
            .first()
        )
        if log is None:
            return
        detail = dict(log.detail or {})
        job = dict(detail.get('job') or {})
        if job.get('owner') != owner:
            return
        recipients = list(detail.get('recipients') or [])
        for row in recipients:
            if row.get('status') == 'sending':
                row['status'] = 'pending'
        job['owner'] = ''
        job['heartbeat'] = ''
        detail['job'] = job
        detail['recipients'] = recipients
        log.detail = detail
        log.save(update_fields=['detail'])


def _mark_next_sending(log_id: int, owner: str) -> tuple[int, dict[str, Any]] | None:
    now = timezone.now()
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id, status=ClassScheduleNotifyStatus.RUNNING)
            .first()
        )
        if log is None:
            return None
        detail = dict(log.detail or {})
        job = dict(detail.get('job') or {})
        if job.get('owner') != owner:
            return None
        recipients = list(detail.get('recipients') or [])
        index = next((i for i, row in enumerate(recipients) if row.get('status') == 'pending'), None)
        if index is None:
            return None
        recipients[index]['status'] = 'sending'
        job['heartbeat'] = now.isoformat()
        detail['job'] = job
        detail['recipients'] = recipients
        log.detail = detail
        log.save(update_fields=['detail'])
        return index, dict(recipients[index])


def _set_recipient_status(log_id: int, index: int, status: str, error: str, owner: str) -> None:
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id)
            .first()
        )
        if log is None:
            return
        detail = dict(log.detail or {})
        recipients = list(detail.get('recipients') or [])
        if index >= len(recipients):
            return
        recipients[index]['status'] = status
        recipients[index]['error'] = (error or '')[:300]
        detail['recipients'] = recipients
        errors = [
            row['error'] for row in recipients
            if row.get('status') == 'failed' and row.get('error')
        ]
        detail['errors'] = errors[:50]
        job = dict(detail.get('job') or {})
        if job.get('owner') == owner:
            job['heartbeat'] = timezone.now().isoformat()
            detail['job'] = job
        log.detail = detail
        veli_ok, ogrenci_ok = _count_sent(recipients)
        log.veli_count = veli_ok
        log.ogrenci_count = ogrenci_ok
        log.save(update_fields=['detail', 'veli_count', 'ogrenci_count'])


def _ready_to_finalize(log_id: int, owner: str) -> bool:
    log = ClassScheduleNotifyLog.objects.filter(
        pk=log_id,
        status=ClassScheduleNotifyStatus.RUNNING,
    ).first()
    if log is None:
        return False
    detail = log.detail if isinstance(log.detail, dict) else {}
    job = detail.get('job') or {}
    if job.get('owner') != owner:
        return False
    recipients = detail.get('recipients') or []
    return all(row.get('status') not in ('pending', 'sending') for row in recipients)


def _finalize_notify_log(log_id: int) -> None:
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id, status=ClassScheduleNotifyStatus.RUNNING)
            .first()
        )
        if log is None:
            return
        detail = dict(log.detail or {})
        recipients = list(detail.get('recipients') or [])
        if any(row.get('status') in ('pending', 'sending') for row in recipients):
            return
        sent = sum(1 for row in recipients if row.get('status') == 'sent')
        failed = sum(1 for row in recipients if row.get('status') == 'failed')
        if sent and failed:
            status = ClassScheduleNotifyStatus.PARTIAL
        elif sent:
            status = ClassScheduleNotifyStatus.SENT
        else:
            status = ClassScheduleNotifyStatus.FAILED
        errors = [
            row['error'] for row in recipients
            if row.get('status') == 'failed' and row.get('error')
        ]
        detail['errors'] = (errors or detail.get('errors') or [])[:50]
        job = dict(detail.get('job') or {})
        job['owner'] = ''
        job['heartbeat'] = ''
        detail['job'] = job
        log.detail = detail
        log.status = status
        veli_ok, ogrenci_ok = _count_sent(recipients)
        log.veli_count = veli_ok
        log.ogrenci_count = ogrenci_ok
        log.save(update_fields=['detail', 'status', 'veli_count', 'ogrenci_count'])


def _fail_pending(log_id: int, owner: str, message: str) -> None:
    with transaction.atomic():
        log = (
            ClassScheduleNotifyLog.objects.select_for_update(skip_locked=True)
            .filter(pk=log_id, status=ClassScheduleNotifyStatus.RUNNING)
            .first()
        )
        if log is None:
            return
        detail = dict(log.detail or {})
        job = dict(detail.get('job') or {})
        if job.get('owner') not in (owner, '', 'starting'):
            return
        recipients = list(detail.get('recipients') or [])
        for row in recipients:
            if row.get('status') in ('pending', 'sending'):
                row['status'] = 'failed'
                row['error'] = message[:300]
        detail['recipients'] = recipients
        detail['errors'] = [message[:300]]
        job['owner'] = ''
        job['heartbeat'] = ''
        detail['job'] = job
        log.detail = detail
        log.status = ClassScheduleNotifyStatus.FAILED
        log.save(update_fields=['detail', 'status'])


def _prepare_notify_pdf(log_id: int):
    log = ClassScheduleNotifyLog.objects.filter(pk=log_id).first()
    if log is None:
        raise ScheduleNotifyError('Gönderim kaydı yok.')
    detail = log.detail if isinstance(log.detail, dict) else {}
    job = detail.get('job') or {}
    term = Term.objects.select_related('kurum', 'sube').filter(pk=job.get('term_id') or log.term_id).first()
    kurum_ad = term.kurum.ad if term and term.kurum_id else ''
    sube_ad = term.sube.ad if term and term.sube_id else ''
    term_name = job.get('term_name') or (term.name if term else '')
    if job.get('target') == 'teacher':
        pdf_bytes, filename, pdf_baslik = render_teacher_schedule_pdf(
            term_id=int(job['term_id']),
            teacher_id=int(job['teacher_id']),
            sube_id=int(job['sube_id']),
        )
        base_ctx = {
            'ogretmen_ad': job.get('teacher_name') or '',
            'donem': term_name,
            'pdf_baslik': pdf_baslik,
            'kurum_ad': kurum_ad,
            'sube': sube_ad,
        }
        source_ref = f"teacher-schedule:{job['term_id']}:{job['teacher_id']}"
        return pdf_bytes, filename, base_ctx, TEACHER_EVENT_KEY, source_ref

    pdf_bytes, filename, pdf_baslik = render_class_schedule_pdf(
        term_id=int(job['term_id']),
        version_id=int(job['version_id']),
        sinif_id=int(job['sinif_id']),
        sube_id=int(job['sube_id']),
    )
    base_ctx = {
        'sinif': job.get('sinif_ad') or '',
        'donem': term_name,
        'pdf_baslik': pdf_baslik,
        'kurum_ad': kurum_ad,
        'sube': sube_ad,
    }
    source_ref = f"schedule:{job['version_id']}:{job['sinif_id']}"
    return pdf_bytes, filename, base_ctx, EVENT_KEY, source_ref


def _dispatch_planned_recipient(
    person: dict[str, Any],
    *,
    pdf_bytes: bytes,
    filename: str,
    base_ctx: dict[str, Any],
    event_key: str,
    source_ref: str,
    log_id: int,
) -> tuple[str, str]:
    log = ClassScheduleNotifyLog.objects.filter(pk=log_id).only('id', 'detail').first()
    job = ((log.detail if log and isinstance(log.detail, dict) else {}) or {}).get('job') or {}
    kind = person.get('kind')
    if kind == 'veli':
        recipient = NotificationRecipient.veli(int(person['id']))
        ctx = {
            **base_ctx,
            'ogrenci_ad': person.get('ogrenci_ad') or '',
            'veli_ad': person.get('name') or '',
        }
    elif kind == 'ogrenci':
        recipient = NotificationRecipient.ogrenci(int(person['id']))
        ctx = {
            **base_ctx,
            'ogrenci_ad': person.get('name') or '',
            'veli_ad': '',
        }
    elif kind == 'ogretmen':
        recipient = NotificationRecipient.personel(int(person['id']))
        ctx = {
            **base_ctx,
            'ogretmen_ad': person.get('name') or base_ctx.get('ogretmen_ad') or '',
        }
    else:
        return 'failed', 'Alıcı tipi geçersiz'

    result = dispatch_event(
        int(job.get('kurum_id') or 0),
        event_key,
        recipient=recipient,
        context=ctx,
        attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
        source=MessageSource(module='akademik', ref_id=source_ref),
        sube_id=job.get('sube_id'),
        sent_by_user_id=job.get('user_id'),
    )
    if isinstance(result, SendResult) and result.success:
        return 'sent', ''
    err = (
        '; '.join(result.errors)
        if isinstance(result, SendResult) and result.errors
        else 'Gönderim başarısız'
    )
    return 'failed', err


def send_class_schedules(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    version_id: int,
    sinif_ids: list[int],
    force_unchanged_ids: list[int] | None = None,
    send_to: list[str] | None = None,
    exclude_ogrenci_ids: list[int] | None = None,
    exclude_veli_ids: list[int] | None = None,
    include_ogrenci_ids: list[int] | None = None,
    include_veli_ids: list[int] | None = None,
    batch_id: str | None = None,
    user=None,
) -> dict[str, Any]:
    force_set = set(force_unchanged_ids or [])
    targets = send_to or ['veli', 'ogrenci']
    send_veli = 'veli' in targets
    send_ogrenci = 'ogrenci' in targets
    if not send_veli and not send_ogrenci:
        raise ScheduleNotifyError('En az bir alıcı tipi seçin (veli/öğrenci).', field='send_to')

    preview = preview_classes(
        kurum_id=kurum_id,
        sube_id=sube_id,
        term_id=term_id,
        version_id=version_id,
        sinif_ids=sinif_ids,
    )

    results = []
    total_veli = 0
    total_ogrenci = 0
    total_skipped = 0
    total_errors = 0

    for cls_row in preview['classes']:
        sid = cls_row['sinif_id']
        if cls_row['empty_grid']:
            results.append({
                'sinif_id': sid,
                'sinif_ad': cls_row['sinif_ad'],
                'status': 'skipped',
                'reason': 'empty_grid',
                'veli_sent': 0,
                'ogrenci_sent': 0,
                'errors': [cls_row['warning'] or 'Boş program'],
                'recipients': [],
            })
            total_skipped += 1
            continue

        if not cls_row['has_changes'] and sid not in force_set:
            results.append({
                'sinif_id': sid,
                'sinif_ad': cls_row['sinif_ad'],
                'status': 'skipped',
                'reason': 'unchanged',
                'veli_sent': 0,
                'ogrenci_sent': 0,
                'errors': [cls_row['warning'] or 'Değişiklik yok'],
                'recipients': [],
            })
            total_skipped += 1
            continue

        class_version_id = cls_row.get('version_id') or version_id
        try:
            pdf_bytes, filename, pdf_baslik = render_class_schedule_pdf(
                term_id=term_id,
                version_id=class_version_id,
                sinif_id=sid,
                sube_id=sube_id,
            )
        except ScheduleExportError as exc:
            results.append({
                'sinif_id': sid,
                'sinif_ad': cls_row['sinif_ad'],
                'status': 'failed',
                'reason': 'pdf',
                'veli_sent': 0,
                'ogrenci_sent': 0,
                'errors': [exc.message],
                'recipients': [],
            })
            total_errors += 1
            continue

        recipients = _resolve_recipients(term_id, sid)
        fp = compute_grid_fingerprint(class_version_id, sid)
        errors: list[str] = []
        delivered: list[dict[str, Any]] = []
        veli_ok = 0
        ogrenci_ok = 0

        base_ctx = {
            'sinif': cls_row['sinif_ad'],
            'donem': preview['term_name'],
            'pdf_baslik': pdf_baslik,
            'kurum_ad': '',
            'sube': '',
        }
        term = Term.objects.select_related('kurum', 'sube').filter(pk=term_id).first()
        if term:
            base_ctx['kurum_ad'] = term.kurum.ad if term.kurum_id else ''
            base_ctx['sube'] = term.sube.ad if term.sube_id else ''

        attachment = NotificationAttachment(filename=filename, file_bytes=pdf_bytes)
        source = MessageSource(module='akademik', ref_id=f'schedule:{class_version_id}:{sid}')
        sent_by = getattr(user, 'id', None)

        allowed_students = _filter_recipient_ids(
            [s.id for s in recipients['students']],
            include_ids=include_ogrenci_ids,
            exclude_ids=exclude_ogrenci_ids,
        )
        allowed_veliler = _filter_recipient_ids(
            [v.id for v, _ in recipients['veli_targets']],
            include_ids=include_veli_ids,
            exclude_ids=exclude_veli_ids,
        )

        from apps.communication.application.bulk_dispatch import map_bulk

        send_jobs = []
        if send_veli:
            for veli, student in recipients['veli_targets']:
                if veli.id not in allowed_veliler:
                    continue
                ctx = {
                    **base_ctx,
                    'ogrenci_ad': f'{student.ad} {student.soyad}'.strip(),
                    'veli_ad': f'{veli.ad} {veli.soyad}'.strip(),
                }
                veli_name = f'{veli.ad} {veli.soyad}'.strip()
                phone = effective_veli_phone(veli, student) or ''
                send_jobs.append(('veli', veli.id, veli_name, phone, lambda veli=veli, ctx=ctx: dispatch_event(
                    kurum_id,
                    EVENT_KEY,
                    recipient=NotificationRecipient.veli(veli.id),
                    context=ctx,
                    attachment=attachment,
                    source=source,
                    sube_id=sube_id,
                    sent_by_user_id=sent_by,
                )))

        if send_ogrenci:
            for student in recipients['students']:
                if student.id not in allowed_students:
                    continue
                if not (student.telefon or '').strip():
                    continue
                ctx = {
                    **base_ctx,
                    'ogrenci_ad': f'{student.ad} {student.soyad}'.strip(),
                    'veli_ad': '',
                }
                student_name = f'{student.ad} {student.soyad}'.strip()
                phone = student.telefon or ''
                send_jobs.append(('ogrenci', student.id, student_name, phone, lambda student=student, ctx=ctx: dispatch_event(
                    kurum_id,
                    EVENT_KEY,
                    recipient=NotificationRecipient.ogrenci(student.id),
                    context=ctx,
                    attachment=attachment,
                    source=source,
                    sube_id=sube_id,
                    sent_by_user_id=sent_by,
                )))

        outcomes = map_bulk([fn for *_meta, fn in send_jobs])
        for (kind, person_id, name, phone, _fn), result in zip(send_jobs, outcomes):
            ok = isinstance(result, SendResult) and result.success
            err = ''
            if ok and kind == 'veli':
                veli_ok += 1
            elif ok:
                ogrenci_ok += 1
            else:
                err = (
                    '; '.join(result.errors)
                    if isinstance(result, SendResult) and result.errors
                    else ('Veli gönderimi başarısız' if kind == 'veli' else 'Öğrenci gönderimi başarısız')
                )
                errors.append(f'{kind}:{person_id}: {err}')
            delivered.append(_recipient_row(
                kind=kind,
                person_id=person_id,
                name=name,
                phone=phone,
                status='sent' if ok else 'failed',
                error=err,
                sinif_ad=cls_row['sinif_ad'],
            ))

        if veli_ok or ogrenci_ok:
            status = (
                ClassScheduleNotifyStatus.PARTIAL
                if errors
                else ClassScheduleNotifyStatus.SENT
            )
            _write_notify_log(
                kurum_id=kurum_id,
                term_id=term_id,
                class_version_id=class_version_id,
                sinif_id=sid,
                fingerprint=fp,
                veli_ok=veli_ok,
                ogrenci_ok=ogrenci_ok,
                status=status,
                recipients=delivered,
                errors=errors,
                batch_id=batch_id or '',
                target_kind='class',
                title=cls_row['sinif_ad'],
                user=user,
            )
            results.append({
                'sinif_id': sid,
                'sinif_ad': cls_row['sinif_ad'],
                'status': 'sent' if not errors else 'partial',
                'reason': None,
                'veli_sent': veli_ok,
                'ogrenci_sent': ogrenci_ok,
                'errors': errors[:20],
                'recipients': delivered,
            })
            total_veli += veli_ok
            total_ogrenci += ogrenci_ok
            if errors:
                total_errors += len(errors)
        else:
            fail_errors = errors or ['Alıcı yok veya gönderim başarısız']
            _write_notify_log(
                kurum_id=kurum_id,
                term_id=term_id,
                class_version_id=class_version_id,
                sinif_id=sid,
                fingerprint=fp,
                veli_ok=0,
                ogrenci_ok=0,
                status=ClassScheduleNotifyStatus.FAILED,
                recipients=delivered,
                errors=fail_errors,
                batch_id=batch_id or '',
                target_kind='class',
                title=cls_row['sinif_ad'],
                user=user,
            )
            results.append({
                'sinif_id': sid,
                'sinif_ad': cls_row['sinif_ad'],
                'status': 'failed',
                'reason': 'no_recipients' if not errors else 'dispatch',
                'veli_sent': 0,
                'ogrenci_sent': 0,
                'errors': fail_errors[:20],
                'recipients': delivered,
            })
            total_errors += 1

    return {
        'term_id': term_id,
        'version_id': version_id,
        'total_veli_sent': total_veli,
        'total_ogrenci_sent': total_ogrenci,
        'total_skipped': total_skipped,
        'total_errors': total_errors,
        'results': results,
        'sent_at': timezone.now().isoformat(),
    }


def _teacher_phone(teacher) -> str:
    return (getattr(teacher, 'cep_telefon', None) or getattr(teacher, 'telefon', None) or '').strip()


def _teacher_filled_count(term_id: int, teacher_id: int) -> int:
    from django.db.models import Q
    from apps.ozel_ders.services.slot_service import list_active_teacher_slots

    group_count = ProgramGridCell.objects.filter(
        schedule_version__term_id=term_id,
        is_active=True,
        status=CellStatus.FILLED,
    ).filter(
        Q(ogretmen_id=teacher_id) | Q(class_lesson_plan__ogretmen_id=teacher_id)
    ).count()
    term = Term.objects.filter(pk=term_id).only('kurum_id', 'sube_id', 'egitim_yili_id').first()
    if not term or not term.egitim_yili_id:
        return group_count
    private_count = len(list_active_teacher_slots(
        teacher_id=teacher_id,
        kurum_id=term.kurum_id,
        sube_id=term.sube_id,
        egitim_yili_id=term.egitim_yili_id,
        select_related=('program',),
    ))
    return group_count + private_count


def render_teacher_schedule_pdf(
    *,
    term_id: int,
    teacher_id: int,
    sube_id: int,
) -> tuple[bytes, str, str]:
    from apps.academic.services.schedule_export_service import build_teacher_schedule_payload

    payload = build_teacher_schedule_payload(
        term_id=term_id,
        teacher_id=teacher_id,
        sube_id=sube_id,
    )
    payload = apply_teacher_display(payload, 'full')
    group = (payload.get('groups') or [{}])[0]
    teacher_ad = group.get('classroom_name') or 'ogretmen'
    term_name = (payload.get('term') or {}).get('name') or ''
    pdf_baslik = f'{teacher_ad} Ders Programı'
    filename = (
        f'ogretmen_programi_{_safe_filename_part(teacher_ad)}_'
        f'{_safe_filename_part(term_name)}.pdf'
    )
    html_doc = build_schedule_pdf_html(payload)
    try:
        from apps.communication.application.html_to_pdf import render_html_to_pdf
        pdf_bytes = render_html_to_pdf(html_doc, landscape=True)
    except Exception as exc:
        logger.warning('Playwright PDF başarısız, reportlab fallback: %s', exc)
        from apps.communication.application.pdf_render_service import PdfRenderService

        lines = [pdf_baslik, term_name, '']
        for row in group.get('rows') or []:
            parts = [row.get('slot_name') or '']
            for cell in row.get('cells') or []:
                if cell and cell.get('lesson'):
                    parts.append(cell['lesson'])
            lines.append(' | '.join(parts))
        pdf_bytes = PdfRenderService.render_simple_text_pdf(pdf_baslik, '\n'.join(lines))
    return pdf_bytes, filename, pdf_baslik


def preview_teachers(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    teacher_ids: list[int],
) -> dict[str, Any]:
    from apps.personel.domain.models import Personel

    term = Term.objects.filter(pk=term_id, sube_id=sube_id, kurum_id=kurum_id).first()
    if not term:
        raise ScheduleNotifyError('Dönem bulunamadı.', field='term_id')

    teachers = list(
        Personel.objects.filter(
            id__in=teacher_ids,
            kurum_id=kurum_id,
            aktif_mi=True,
        ).order_by('ad', 'soyad')
    )
    found = {t.id for t in teachers}
    missing = [i for i in teacher_ids if i not in found]
    if missing:
        raise ScheduleNotifyError(f'Öğretmen bulunamadı: {missing}', field='teacher_ids')

    rows = []
    for teacher in teachers:
        phone = _teacher_phone(teacher)
        filled = _teacher_filled_count(term_id, teacher.id)
        warning = None
        if filled == 0:
            warning = 'Seçili dönemde program yok — mesaj gönderilmez.'
        elif not phone:
            warning = 'Öğretmenin telefonu yok — WhatsApp gönderilemez.'
        rows.append({
            'teacher_id': teacher.id,
            'teacher_name': f'{teacher.ad} {teacher.soyad}'.strip(),
            'phone': phone,
            'has_phone': bool(phone),
            'empty_grid': filled == 0,
            'filled_count': filled,
            'warning': warning,
            'default_selected': filled > 0 and bool(phone),
        })

    return {
        'term_id': term_id,
        'term_name': term.name,
        'teachers': rows,
    }


def send_teacher_schedules(
    *,
    kurum_id: int,
    sube_id: int,
    term_id: int,
    teacher_ids: list[int],
    exclude_teacher_ids: list[int] | None = None,
    include_teacher_ids: list[int] | None = None,
    batch_id: str | None = None,
    user=None,
) -> dict[str, Any]:
    preview = preview_teachers(
        kurum_id=kurum_id,
        sube_id=sube_id,
        term_id=term_id,
        teacher_ids=teacher_ids,
    )
    allowed = _filter_recipient_ids(
        [t['teacher_id'] for t in preview['teachers']],
        include_ids=include_teacher_ids,
        exclude_ids=exclude_teacher_ids,
    )

    results = []
    total_sent = 0
    total_skipped = 0
    total_errors = 0
    sent_by = getattr(user, 'id', None)
    send_jobs = []

    for row in preview['teachers']:
        tid = row['teacher_id']
        if tid not in allowed:
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'skipped',
                'reason': 'excluded',
                'sent': 0,
                'errors': [],
            })
            total_skipped += 1
            continue
        if row['empty_grid']:
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'skipped',
                'reason': 'empty_grid',
                'sent': 0,
                'errors': [row['warning'] or 'Boş program'],
            })
            total_skipped += 1
            continue
        if not row['has_phone']:
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'failed',
                'reason': 'no_phone',
                'sent': 0,
                'errors': [row['warning'] or 'Telefon yok'],
            })
            total_errors += 1
            continue

        try:
            pdf_bytes, filename, pdf_baslik = render_teacher_schedule_pdf(
                term_id=term_id,
                teacher_id=tid,
                sube_id=sube_id,
            )
        except ScheduleExportError as exc:
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'failed',
                'reason': 'pdf',
                'sent': 0,
                'errors': [exc.message],
            })
            total_errors += 1
            continue

        ctx = {
            'ogretmen_ad': row['teacher_name'],
            'donem': preview['term_name'],
            'pdf_baslik': pdf_baslik,
            'kurum_ad': '',
            'sube': '',
        }
        term = Term.objects.select_related('kurum', 'sube').filter(pk=term_id).first()
        if term:
            ctx['kurum_ad'] = term.kurum.ad if term.kurum_id else ''
            ctx['sube'] = term.sube.ad if term.sube_id else ''

        send_jobs.append((tid, row, ctx, filename, pdf_bytes))

    from apps.communication.application.bulk_dispatch import map_bulk

    outcomes = map_bulk([
        lambda tid=tid, ctx=ctx, filename=filename, pdf_bytes=pdf_bytes: dispatch_event(
            kurum_id,
            TEACHER_EVENT_KEY,
            recipient=NotificationRecipient.personel(tid),
            context=ctx,
            attachment=NotificationAttachment(filename=filename, file_bytes=pdf_bytes),
            source=MessageSource(module='akademik', ref_id=f'teacher-schedule:{term_id}:{tid}'),
            sube_id=sube_id,
            sent_by_user_id=sent_by,
        )
        for tid, _row, ctx, filename, pdf_bytes in send_jobs
    ])
    for (tid, row, _ctx, _filename, _pdf), result in zip(send_jobs, outcomes):
        if isinstance(result, SendResult) and result.success:
            person = _recipient_row(
                kind='ogretmen',
                person_id=tid,
                name=row['teacher_name'],
                phone=row.get('phone') or '',
                status='sent',
            )
            _write_notify_log(
                kurum_id=kurum_id,
                term_id=term_id,
                class_version_id=None,
                sinif_id=None,
                fingerprint='',
                veli_ok=0,
                ogrenci_ok=0,
                status=ClassScheduleNotifyStatus.SENT,
                recipients=[person],
                errors=[],
                batch_id=batch_id or '',
                target_kind='teacher',
                title=row['teacher_name'],
                user=user,
            )
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'sent',
                'reason': None,
                'sent': 1,
                'errors': [],
                'recipients': [person],
            })
            total_sent += 1
        else:
            err = (
                '; '.join(result.errors)
                if isinstance(result, SendResult) and result.errors
                else 'Öğretmen gönderimi başarısız'
            )
            person = _recipient_row(
                kind='ogretmen',
                person_id=tid,
                name=row['teacher_name'],
                phone=row.get('phone') or '',
                status='failed',
                error=err,
            )
            _write_notify_log(
                kurum_id=kurum_id,
                term_id=term_id,
                class_version_id=None,
                sinif_id=None,
                fingerprint='',
                veli_ok=0,
                ogrenci_ok=0,
                status=ClassScheduleNotifyStatus.FAILED,
                recipients=[person],
                errors=[err],
                batch_id=batch_id or '',
                target_kind='teacher',
                title=row['teacher_name'],
                user=user,
            )
            results.append({
                'teacher_id': tid,
                'teacher_name': row['teacher_name'],
                'status': 'failed',
                'reason': 'dispatch',
                'sent': 0,
                'errors': [err],
                'recipients': [person],
            })
            total_errors += 1

    return {
        'term_id': term_id,
        'total_sent': total_sent,
        'total_skipped': total_skipped,
        'total_errors': total_errors,
        'results': results,
        'sent_at': timezone.now().isoformat(),
    }

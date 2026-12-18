"""
3K Kampüs — Veri Güdümlü Başarı Kataloğu (1.000+ Başarıya Ölçeklenebilir Mimari)

- Tüm YKS (TYT + SAY / EA / SÖZ / DİL) ve LGS branşlarında ÖSYM tam soru sayısına kadar
  kademeli hedefler ("Full / Tam İsabet" dahil).
- 100 Deneme maratonu + Haftada 6 gün × 9 saat (09:00–21:00) kampüs temposu +
  şube bazlı tatil günü korumalı 6/6 kampüs haftası zincirleri.
- Eski rozet kodlarının tamamı geriye uyumlu olarak korunur (sıfır veri kaybı).
"""
from __future__ import annotations

from datetime import date

from .study_service import TR_WEEKDAY_NAMES

# 100 Seviyeli tam sezon (Eylül → Haziran) 11 Rütbe basamağı
RANK_TIERS_100: list[tuple[int, str, str]] = [
    (1, 'Başlangıç Adayı', '🌱'),
    (10, 'Odak Çırağı', '⚡'),
    (20, 'Plan Takipçisi', '🧭'),
    (30, 'Soru Avcısı', '🏹'),
    (40, 'Branş Ustası', '🎯'),
    (50, 'Kampüs Ustası', '🛡️'),
    (60, 'Zirve Koşucusu', '🚀'),
    (70, 'Kampüs Eliti', '💎'),
    (80, 'Derece Adayı', '🔥'),
    (90, 'Maraton Gladyatörü', '⚔️'),
    (100, 'YKS / LGS Efsanesi', '👑'),
]

MAX_PORTAL_LEVEL = 100

TIER_NAMES_BY_LEN: dict[int, tuple[str, ...]] = {
    3: ('Bronz', 'Altın', 'Efsane'),
    4: ('Bronz', 'Gümüş', 'Altın', 'Efsane'),
    5: ('Bronz', 'Gümüş', 'Altın', 'Elmas', 'Efsane'),
    6: ('Başlangıç', 'Bronz', 'Gümüş', 'Altın', 'Elmas', 'Efsane'),
    7: ('Başlangıç', 'Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas', 'Efsane'),
    8: ('Başlangıç', 'Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas', 'Usta', 'Efsane'),
    9: ('Başlangıç', 'Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas', 'Usta', 'Zirve', 'Efsane'),
    10: ('Başlangıç', 'Bronz', 'Gümüş', 'Altın', 'Platin', 'Elmas', 'Usta', 'Şampiyon', 'Zirve', 'Efsane'),
}

RARITY_BY_PROGRESS = ('common', 'rare', 'epic', 'legendary', 'mythic')


def _rarity_for_index(idx: int, total: int) -> str:
    if total <= 1:
        return 'epic'
    if idx == total - 1:
        return 'mythic'
    if idx == total - 2 and total >= 5:
        return 'legendary'
    ratio = idx / max(1, total - 1)
    if ratio < 0.28:
        return 'common'
    if ratio < 0.55:
        return 'rare'
    if ratio < 0.8:
        return 'epic'
    return 'legendary'


def _xp_for_index(idx: int, total: int, base: int = 60, top: int = 650) -> int:
    if total <= 1:
        return top
    ratio = idx / max(1, total - 1)
    val = base + (top - base) * (ratio ** 1.6)
    return int(round(val / 10.0) * 10)


def resolve_level_and_rank_100(total_xp: int) -> dict:
    """
    100 Seviyeli Tam Sezon XP Eğrisi (~280.000 XP'de Seviye 100):
    Seviye 1→2: 180 XP, her seviyede kademeli artış (`180 + (lvl - 1) * 53`).
    Eylül'den Haziran'a kadar her hafta düzenli ilerleme sağlar; Mart'ta tıkanmaz.
    """
    safe_xp = max(0, int(total_xp))
    level = 1
    floor_xp = 0
    step = 180

    while safe_xp >= floor_xp + step and level < MAX_PORTAL_LEVEL:
        floor_xp += step
        level += 1
        step = 180 + (level - 1) * 53

    next_level_xp = floor_xp + step
    in_level_xp = safe_xp - floor_xp
    needed_in_level = max(1, next_level_xp - floor_xp)
    progress_pct = (
        100 if level >= MAX_PORTAL_LEVEL else min(100, round((in_level_xp / needed_in_level) * 100))
    )

    rank_title = RANK_TIERS_100[0][1]
    rank_icon = RANK_TIERS_100[0][2]
    next_rank_title = None
    next_rank_level = None
    for min_lvl, title, icon in RANK_TIERS_100:
        if level >= min_lvl:
            rank_title = title
            rank_icon = icon
        elif next_rank_title is None:
            next_rank_title = title
            next_rank_level = min_lvl

    return {
        'level': level,
        'max_level': MAX_PORTAL_LEVEL,
        'total_xp': safe_xp,
        'current_level_xp': in_level_xp,
        'next_level_xp_span': needed_in_level,
        'xp_to_next_level': 0 if level >= MAX_PORTAL_LEVEL else max(0, next_level_xp - safe_xp),
        'level_progress_percent': progress_pct,
        'rank_title': rank_title,
        'rank_icon': rank_icon,
        'next_rank_title': next_rank_title,
        'next_rank_level': next_rank_level,
    }


def build_four_season_passport(metrics: dict, today: date) -> list[dict]:
    """
    9-10 aylık YKS/LGS maratonunu 4 canlı mevsime bölen Dönem Pasaportu:
    Sonbahar (Eyl–Kas) → Kış (Ara–Şub) → Bahar (Mar–May) → Final (Haz).
    """
    m = today.month
    phases = [
        {
            'code': 'SONBAHAR',
            'label': 'Temel Atma',
            'months': 'Eyl – Kas',
            'icon': '🍂',
            'active_months': {9, 10, 11},
            'passed_months': {12, 1, 2, 3, 4, 5, 6, 7, 8},
            'exam_target': 20,
            'focus_hours_target': 300,
        },
        {
            'code': 'KIS',
            'label': 'Yükleme Kampı',
            'months': 'Ara – Şub',
            'icon': '❄️',
            'active_months': {12, 1, 2},
            'passed_months': {3, 4, 5, 6, 7, 8},
            'exam_target': 50,
            'focus_hours_target': 800,
        },
        {
            'code': 'BAHAR',
            'label': 'Seri Deneme',
            'months': 'Mar – May',
            'icon': '🌸',
            'active_months': {3, 4, 5},
            'passed_months': {6, 7, 8},
            'exam_target': 85,
            'focus_hours_target': 1500,
        },
        {
            'code': 'FINAL',
            'label': 'Final Kampı',
            'months': 'Haziran',
            'icon': '🏆',
            'active_months': {6, 7, 8},
            'passed_months': set(),
            'exam_target': 100,
            'focus_hours_target': 2000,
        },
    ]

    exam_count = int(metrics.get('exam_count') or 0)
    focus_hours = round(float(metrics.get('total_focus_minutes') or 0) / 60.0, 1)

    out = []
    for p in phases:
        status = (
            'active'
            if m in p['active_months']
            else 'completed'
            if (m in p['passed_months'] or (exam_count >= p['exam_target'] and focus_hours >= p['focus_hours_target']))
            else 'upcoming'
        )
        exam_pct = min(100, round((exam_count / max(1, p['exam_target'])) * 100))
        out.append({
            'code': p['code'],
            'label': p['label'],
            'months': p['months'],
            'icon': p['icon'],
            'status': status,
            'exam_current': min(exam_count, p['exam_target']),
            'exam_target': p['exam_target'],
            'focus_hours_target': p['focus_hours_target'],
            'progress_percent': exam_pct,
        })
    return out


def build_calibrated_catalog(
    metrics: dict,
    unlocked_history: dict[str, str],
    today_iso: str,
) -> list[dict]:
    """
    3K Kampüs tam sezon başarı kataloğunu (100 deneme, 6×9 kampüs temposu,
    tüm alanlarda ÖSYM maksimum soru sayılarına kadar Full hedefleri) üretir.
    """
    study_badges: dict[str, str] = metrics['study_badges']
    track = metrics['track']
    track_code = track['code']
    track_cat_label = track['tab_label']
    rest_day_name = TR_WEEKDAY_NAMES.get(int(metrics.get('rest_weekday', 0)), 'Pazartesi')

    def _entry(
        *,
        code: str,
        category: str,
        category_label: str,
        rarity: str,
        xp_reward: int,
        icon: str,
        title: str,
        description: str,
        current: float,
        target: float,
        unit: str,
        hint_when_locked: str,
        force_unlocked: bool = False,
        tier_group: str | None = None,
        tier_level: int | None = None,
        tier_total: int | None = None,
        tier_label: str | None = None,
        track_badge_label: str | None = None,
        subject_tag: str | None = None,
    ) -> dict:
        already_earned_date = unlocked_history.get(code) or study_badges.get(code)
        is_unlocked = bool(force_unlocked or already_earned_date or current >= target)
        shown_current = target if is_unlocked else min(target, max(0.0, float(current)))
        pct = 100 if is_unlocked else min(99, round((shown_current / max(1.0, float(target))) * 100))
        remaining = max(0.0, round(float(target) - shown_current, 1))
        rem_disp = int(remaining) if remaining.is_integer() else remaining
        cur_disp = int(shown_current) if float(shown_current).is_integer() else round(shown_current, 1)
        targ_disp = int(target) if float(target).is_integer() else target

        return {
            'code': code,
            'category': category,
            'category_label': category_label,
            'rarity': rarity,
            'xp_reward': xp_reward,
            'icon': icon,
            'title': title,
            'description': description,
            'is_unlocked': is_unlocked,
            'earned_at': already_earned_date or (today_iso if is_unlocked else None),
            'current_value': cur_disp,
            'target_value': targ_disp,
            'remaining_value': 0 if is_unlocked else rem_disp,
            'unit': unit,
            'progress_percent': pct,
            'motivation_text': (
                'Kazanıldı! Profilinde gururla sergileyebilirsin.'
                if is_unlocked
                else hint_when_locked.format(
                    remaining=rem_disp,
                    current=cur_disp,
                    target=targ_disp,
                    unit=unit,
                )
            ),
            'tier_group': tier_group,
            'tier_level': tier_level,
            'tier_total': tier_total,
            'tier_label': tier_label,
            'is_active_tier': True,
            'track_badge_label': track_badge_label,
            'subject_tag': subject_tag,
        }

    def _chain(
        *,
        group_code: str,
        category: str,
        category_label: str,
        current: float,
        unit: str,
        steps: list[tuple[str, str, str, int, str, str, str, float, str]],
        track_badge_label: str | None = None,
        subject_tag: str | None = None,
    ) -> list[dict]:
        total = len(steps)
        out = []
        for idx, (code, t_label, rarity, xp, icon, title, desc, target, hint) in enumerate(steps, start=1):
            out.append(
                _entry(
                    code=code,
                    category=category,
                    category_label=category_label,
                    rarity=rarity,
                    xp_reward=xp,
                    icon=icon,
                    title=title,
                    description=desc,
                    current=current,
                    target=target,
                    unit=unit,
                    hint_when_locked=hint,
                    tier_group=group_code,
                    tier_level=idx,
                    tier_total=total,
                    tier_label=t_label,
                    track_badge_label=track_badge_label,
                    subject_tag=subject_tag,
                )
            )
        return out

    def _subject_net_chain(
        *,
        code_prefix: str,
        group_code: str,
        label: str,
        max_q: int,
        icon: str,
        current: float,
        thresholds: tuple[int, ...],
        track_badge_label: str,
        subject_tag: str,
        legacy_codes: dict[int, tuple[str, str, int]] | None = None,
        base_xp: int = 70,
        top_xp: int = 720,
    ) -> list[dict]:
        """ÖSYM ders soru sayısına (Full / Tam İsabet dahil) kadar standart zincir üretir."""
        total = len(thresholds)
        tier_names = TIER_NAMES_BY_LEN.get(total) or tuple(f'Kademe {i + 1}' for i in range(total))
        steps = []
        for idx, th in enumerate(thresholds):
            is_full = th == max_q
            leg = (legacy_codes or {}).get(th)
            code = leg[0] if leg else f'{code_prefix}_{th}'
            title = (
                leg[1]
                if leg
                else (
                    f'{label} {max_q}/{max_q} Full!'
                    if is_full
                    else f'{label} · {th}+ Net'
                )
            )
            xp = leg[2] if leg else _xp_for_index(idx, total, base=base_xp, top=top_xp)
            rarity = _rarity_for_index(idx, total)
            t_label = tier_names[idx] if idx < len(tier_names) else f'Kademe {idx + 1}'
            desc = (
                f'{max_q} soruluk {label} testini sıfır hata ve sıfır boşla {max_q}/{max_q} tam kapat!'
                if is_full
                else f'{max_q} soruluk {label} testinde tek sınavda {th} ve üzeri nete ulaş.'
            )
            hint = (
                f'En iyi {label} netin {{current}}/{max_q} · Full rekora {{remaining}} net kaldı!'
                if is_full
                else f'En iyi {label} netin {{current}}/{max_q} · {th} nete {{remaining}} net kaldı!'
            )
            steps.append((code, t_label, rarity, xp, '👑' if is_full else icon, title, desc, th, hint))
        return _chain(
            group_code=group_code,
            category='track_exam',
            category_label=track_cat_label,
            current=current,
            unit='net',
            track_badge_label=track_badge_label,
            subject_tag=subject_tag,
            steps=steps,
        )

    def _badge_steps(code, label, icon, thresholds, unit, condition, rewards=None):
        total = len(thresholds)
        tier_names = TIER_NAMES_BY_LEN.get(total) or tuple(f'Kademe {i + 1}' for i in range(total))
        out = []
        for idx, threshold in enumerate(thresholds):
            xp = rewards[idx] if rewards and idx < len(rewards) else _xp_for_index(idx, total, base=60, top=650)
            out.append((
                f'{code}_{threshold}',
                tier_names[idx],
                _rarity_for_index(idx, total),
                xp,
                '👑' if idx == total - 1 and total >= 5 else icon,
                f'{label} · {threshold} {unit}',
                condition.format(target=threshold),
                threshold,
                '{remaining} ' + unit + ' kaldı.',
            ))
        return out

    catalog: list[dict] = []

    # ═══════════════════════════════════════════════════════════════════════════
    # 1. İSTİKRAR & 6/6 KAMPÜS SERİSİ (Şube Tatil Günü Korumalı)
    # ═══════════════════════════════════════════════════════════════════════════
    catalog.extend(
        _chain(
            group_code='FULL_DAYS_CHAIN',
            category='streak',
            category_label='İstikrar & Seri',
            current=metrics['full_days_count'],
            unit='gün',
            steps=[
                ('EKSIKSIZ_GUN', 'Bronz', 'common', 60, '⚡', 'İlk Kıvılcım (1 Eksiksiz Gün)', 'Bir günün tüm çalışma görevlerini %100 tamamla.', 1, 'Bugünkü görevlerinin tamamını bitirdiğinde açılır!'),
                ('EKSIKSIZ_GUN_15', 'Gümüş', 'rare', 160, '🌟', '15 Eksiksiz Gün', 'Toplam 15 farklı günde günlük planını %100 bitir.', 15, '15 eksiksiz güne {remaining} gün kaldı!'),
                ('EKSIKSIZ_GUN_45', 'Altın', 'epic', 320, '🏅', '45 Eksiksiz Gün Ustası', 'Dönem boyunca toplam 45 günü %100 tamamlamayla kapat.', 45, '{remaining} eksiksiz gün daha tamamladığında Altın kademe senin!'),
                ('EKSIKSIZ_GUN_100', 'Platin', 'legendary', 580, '💎', '100 Eksiksiz Gün (Yüzler Kulübü)', 'Sınav maratonunda tam 100 günü eksiksiz tamamla.', 100, 'Yüzler Kulübü’ne {remaining} gün kaldı.'),
                ('EKSIKSIZ_GUN_180', 'Elmas', 'mythic', 950, '🛡️', '180 Eksiksiz Gün', 'Tam 180 çalışma gününü %100 tamamlamayla bitir.', 180, '180 tam güne {remaining} gün kaldı!'),
                ('EKSIKSIZ_GUN_240', 'Efsane', 'mythic', 1400, '👑', '240 Eksiksiz Gün (Tam Sezon Hakimi)', 'Haftada 6 günlük tam sezonda 240 eksiksiz çalışma gününe ulaş!', 240, 'Tam Sezon Hakimi olmaya {remaining} gün kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='STREAK_CHAIN',
            category='streak',
            category_label='İstikrar & Seri',
            current=metrics['best_streak'],
            unit='gün',
            steps=[
                ('SERI_3', 'Bronz', 'common', 90, '🔥', '3 Günlük Ateş', f'Arka arkaya 3 iş günü planını eksiksiz tamamla ({rest_day_name} tatil korumalı).', 3, 'Sadece {remaining} gün kaldı!'),
                ('SERI_6', 'Gümüş', 'rare', 160, '💥', '6/6 Tam Kampüs Haftası', f'Bir kampüs haftasının 6 çalışma gününü eksiksiz tamamla ({rest_day_name} dinlenme korumalı).', 6, '{remaining} gün daha tamamla!'),
                ('SERI_12', 'Altın', 'epic', 280, '🛡️', '12 İş Günü Demir İrade', '2 tam kampüs haftası boyunca serini koru.', 12, '{remaining} gün kaldı!'),
                ('SERI_30', 'Platin', 'legendary', 580, '💎', '30 İş Günü Çelik Disiplin', '5 hafta boyunca tek bir gün bile kopmadan serini koru.', 30, '30 güne {remaining} gün kaldı!'),
                ('SERI_60', 'Elmas', 'mythic', 950, '🌋', '60 İş Günü Durdurulamaz', '10 kampüs haftası kesintisiz disiplin serisi yakala.', 60, '60 güne {remaining} gün kaldı!'),
                ('SERI_100', 'Usta', 'mythic', 1400, '⚔️', '100 Gün Maraton Efsanesi', '100 iş günü kesintisiz seriyle adını zirveye yazdır.', 100, '100 güne {remaining} gün kaldı!'),
                ('SERI_180', 'Efsane', 'mythic', 2000, '👑', '180 Gün Tam Sezon İradesi', '30 kampüs haftası kesintisiz çalışma serisine ulaş!', 180, '180 günlük zirveye {remaining} gün kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='CAMPUS_WEEK_CHAIN',
            category='streak',
            category_label='İstikrar & Seri',
            current=metrics['active_campus_weeks'],
            unit='hafta',
            steps=_badge_steps(
                'KAMPUS_HAFTASI', '6/6 Kampüs Haftası', '📅',
                (1, 4, 8, 16, 24, 36), 'hafta',
                f'{{target}} farklı haftada ({rest_day_name} tatili hariç) en az 5–6 gün aktif çalışma kaydet.',
                rewards=(90, 220, 420, 750, 1150, 1700),
            ),
        )
    )

    catalog.append(
        _entry(
            code='HAFTA_SAMPIYONU',
            category='streak',
            category_label='İstikrar & Seri',
            rarity='epic',
            xp_reward=200,
            icon='🏆',
            title='Hafta Şampiyonu (%90+)',
            description='Haftalık çalışma programını en az %90 oranında tamamla.',
            current=metrics['best_week_pct'],
            target=90,
            unit='%',
            hint_when_locked='Haftalık tamamlamada %{target} hedefine %{remaining} kaldı!',
        )
    )

    # ═══════════════════════════════════════════════════════════════════════════
    # 2. 6×9 KAMPÜS ODAK & SORU MARATONU (9 Saat/Gün · 2.000 Saat · 150.000 Soru)
    # ═══════════════════════════════════════════════════════════════════════════
    catalog.extend(
        _chain(
            group_code='DAILY_FOCUS_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['max_single_day_focus'],
            unit='dk',
            steps=[
                ('DERIN_ODAK_120', 'Bronz', 'common', 140, '🧘', 'Derin Odak (2 Saat · 120 dk)', 'Tek günde 2 saat (120 dk) kayıtlı odak süresine ulaş.', 120, '2 saatlik odak hedefine {remaining} dk kaldı!'),
                ('DERIN_ODAK_240', 'Gümüş', 'rare', 260, '🔥', 'Yarım Kampüs Günü (4 Saat · 240 dk)', 'Tek günde 4 saat (240 dk) odaklanarak çalış.', 240, 'En yüksek günün {current} dk · 4 saate {remaining} dk kaldı!'),
                ('DERIN_ODAK_360', 'Altın', 'epic', 420, '⚡', 'Güçlü Mesai (6 Saat · 360 dk)', 'Tek günde 6 saat (360 dk) kayıtlı odak barajını aş.', 360, '6 saatlik mesaiye {remaining} dk kaldı!'),
                ('DERIN_ODAK_450', 'Elmas', 'legendary', 650, '💎', 'İleri Kampüs Günü (7.5 Saat · 450 dk)', 'Tek günde 7.5 saat (450 dk) aktif çalışma barajına ulaş.', 450, '7.5 saatlik kademeye {remaining} dk kaldı!'),
                ('DERIN_ODAK_540', 'Efsane', 'mythic', 1000, '👑', 'Tam Kampüs Günü (9 Saat · 540 dk)', '09:00–21:00 temposunda tam 9 saat (540 dk) aktif odak kaydet!', 540, '9 saatlik Tam Kampüs Gününe {remaining} dk kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='TOTAL_FOCUS_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['total_focus_minutes'],
            unit='dk',
            steps=[
                ('ODAK_500', 'Başlangıç', 'common', 150, '⏱️', '500 Dakika (~8 Saat)', 'Portalda toplam 500 dakika odaklanarak çalış.', 500, '500 dakikaya {remaining} dk kaldı!'),
                ('ODAK_1500', 'Bronz', 'common', 280, '🧭', '25 Saat Odak (1.500 dk)', 'Toplam 25 saat kayıtlı odak barajını aş.', 1500, '25 saate {remaining} dk kaldı!'),
                ('ODAK_3000', 'Gümüş', 'rare', 420, '🛡️', '50 Saat Odak (3.000 dk)', 'Toplam 50 saat kayıtlı odak süresini tamamla.', 3000, '50 saate {remaining} dk kaldı!'),
                ('ODAK_6000', 'Altın', 'epic', 620, '💎', '100 Saat Odak (6.000 dk)', 'Toplam 100 saat odaklanarak ilk büyük barajı devir.', 6000, '100 saate {remaining} dk kaldı!'),
                ('ODAK_15000', 'Platin', 'epic', 900, '🚀', '250 Saat Odak (15.000 dk)', 'Dönem boyunca 250 saat odaklan.', 15000, '250 saate {remaining} dk kaldı!'),
                ('ODAK_30000', 'Elmas', 'legendary', 1300, '⚡', '500 Saat Odak (30.000 dk)', '500 saat odak barajını devir.', 30000, '500 saate {remaining} dk kaldı!'),
                ('ODAK_45000', 'Usta', 'legendary', 1650, '🔥', '750 Saat Odak (45.000 dk)', '750 saat aktif kampüs odağına ulaş.', 45000, '750 saate {remaining} dk kaldı!'),
                ('ODAK_60000', 'Şampiyon', 'mythic', 2100, '⚔️', '1.000 Saat Kulübü (60.000 dk)', 'Sınav sezonunda tam 1.000 saat odak barajına ulaş!', 60000, '1.000 Saat Kulübüne {remaining} dk kaldı!'),
                ('ODAK_90000', 'Zirve', 'mythic', 2600, '🌟', '1.500 Saat Maraton Eliti (90.000 dk)', 'Tam 1.500 saat kayıtlı odakla zirve grubuna gir!', 90000, '1.500 saate {remaining} dk kaldı!'),
                ('ODAK_120000', 'Efsane', 'mythic', 3500, '👑', '2.000 Saat Tam Sezon Efsanesi (120.000 dk)', '6×9 tam sezon temposunda 2.000 saat odakla efsaneleş!', 120000, '2.000 saatlik Efsane barajına {remaining} dk kaldı!'),
            ],
        )
    )

    # Kurum 09:00–21:00 Sağlıklı Ritim Zincirleri
    catalog.extend(
        _chain(
            group_code='CAMPUS_OPENING_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['opening_discipline_days'],
            unit='gün',
            steps=_badge_steps(
                'SABAH_ACILIS', '09:00 Açılış Disiplini', '🌅',
                (1, 10, 30, 75, 150), 'gün',
                '{target} farklı günde 08:30–10:30 arasında günün ilk odak oturumunu tamamla.',
                rewards=(80, 200, 420, 750, 1250),
            ),
        )
    )
    catalog.extend(
        _chain(
            group_code='CAMPUS_CLOSING_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['closing_discipline_days'],
            unit='gün',
            steps=_badge_steps(
                'AKSAM_KAPANIS', 'Akşam Etüt İradesi', '🌆',
                (1, 10, 30, 75, 150), 'gün',
                '{target} farklı günde 18:30–21:00 akşam etüdünde odak oturumu tamamla.',
                rewards=(80, 200, 420, 750, 1250),
            ),
        )
    )
    catalog.extend(
        _chain(
            group_code='FULL_DAY_THREE_BLOCKS_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['three_block_days'],
            unit='gün',
            steps=_badge_steps(
                'TAM_GUN_UC_BLOK', 'Tam Gün 3-Blok (Sabah+Öğle+Akşam)', '🏛️',
                (1, 5, 15, 40, 100), 'gün',
                '{target} farklı günde sabah, öğle ve akşam üç zaman diliminde de odak kaydet.',
                rewards=(120, 280, 520, 900, 1500),
            ),
        )
    )

    # Eski Erken Kuş / Gece Baykuşu rozetlerini yalnızca önceden kazanmış öğrencilerde koru
    if 'ERKEN_KUSU' in unlocked_history or 'ERKEN_KUSU' in study_badges:
        catalog.append(
            _entry(
                code='ERKEN_KUSU',
                category='focus',
                category_label='Odak & Maraton',
                rarity='rare',
                xp_reward=100,
                icon='🌅',
                title='Erken Kuşu (Arşiv)',
                description='Sabah 08:00’den önce odak oturumu tamamlandı.',
                current=1,
                target=1,
                unit='oturum',
                hint_when_locked='',
                force_unlocked=True,
            )
        )
    if 'GECE_BAYKUSU' in unlocked_history or 'GECE_BAYKUSU' in study_badges:
        catalog.append(
            _entry(
                code='GECE_BAYKUSU',
                category='focus',
                category_label='Odak & Maraton',
                rarity='rare',
                xp_reward=100,
                icon='🦉',
                title='Gece Baykuşu (Arşiv)',
                description='21:30 sonrası odak oturumu tamamlandı.',
                current=1,
                target=1,
                unit='oturum',
                hint_when_locked='',
                force_unlocked=True,
            )
        )

    catalog.extend(
        _chain(
            group_code='WEEKLY_QUESTION_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['effective_weekly_questions'],
            unit='soru',
            steps=[
                ('SORU_AVCISI', 'Bronz', 'common', 180, '🏹', 'Haftalık 500 Soru', 'Bir haftada toplam 500 soru barajını geç.', 500, '500 soruya {remaining} soru kaldı!'),
                ('HAFTALIK_SORU_1000', 'Gümüş', 'rare', 320, '🎯', 'Haftalık 1.000 Soru', 'Tek bir haftada 1.000 soru çözerek vites yükselt.', 1000, '1.000 soruya {remaining} soru kaldı!'),
                ('HAFTALIK_SORU_1750', 'Altın', 'epic', 520, '🔥', 'Haftalık 1.750 Soru', 'Tek bir haftada 1.750 soru çözerek kamp temposuna çık.', 1750, '1.750 soruya {remaining} soru kaldı!'),
                ('HAFTALIK_SORU_2500', 'Elmas', 'legendary', 800, '💎', 'Haftalık 2.500 Soru Fırtınası', '6×9 temposunda haftada 2.500 soru çöz!', 2500, '2.500 soruya {remaining} soru kaldı!'),
                ('HAFTALIK_SORU_3000', 'Efsane', 'mythic', 1200, '👑', 'Haftalık 3.000 Soru Efsanesi', 'Tek bir haftada 3.000 soru barajını devir!', 3000, '3.000 soruya {remaining} soru kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='SEASON_QUESTIONS_CHAIN',
            category='focus',
            category_label='Odak & Maraton',
            current=metrics['total_season_questions'],
            unit='soru',
            steps=[
                ('SEZON_SORU_1000', 'Başlangıç', 'common', 100, '📘', '1.000 Soru Başlangıcı', 'Sezon boyunca toplam 1.000 soru çöz.', 1000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_5000', 'Bronz', 'common', 220, '📗', '5.000 Soru Temposu', 'Sezon boyunca toplam 5.000 soru çöz.', 5000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_10000', 'Gümüş', 'rare', 380, '📙', '10.000 Soru Barajı', 'Sezon boyunca 10.000 soru çöz.', 10000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_25000', 'Altın', 'epic', 620, '🔥', '25.000 Soru Maratonu', 'Sezon boyunca 25.000 soru barajını geç.', 25000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_50000', 'Platin', 'legendary', 980, '💎', '50.000 Soru Ustası', 'Sezon boyunca 50.000 soru çöz.', 50000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_75000', 'Elmas', 'legendary', 1350, '⚔️', '75.000 Soru Gladyatörü', 'Sezon boyunca 75.000 soru çöz.', 75000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_100000', 'Zirve', 'mythic', 1900, '🚀', '100.000 Soru Efsanesi', 'Sınav maratonunda tam 100.000 soru çöz!', 100000, '{remaining} soru kaldı.'),
                ('SEZON_SORU_150000', 'Efsane', 'mythic', 2800, '👑', '150.000 Soru İmparatoru', 'Tam sezonda 150.000 soru barajını devir!', 150000, '{remaining} soru kaldı.'),
            ],
        )
    )

    # ═══════════════════════════════════════════════════════════════════════════
    # 3. KOÇ ÖDEVİ & 3K SİSTEMİ
    # ═══════════════════════════════════════════════════════════════════════════
    catalog.extend(
        _chain(
            group_code='HOMEWORK_COUNT_CHAIN',
            category='homework',
            category_label='Koç Ödev & 3K',
            current=metrics['completed_hw_count'],
            unit='ödev',
            steps=_badge_steps(
                'ODEV', 'Koç Ödevi Ustası', '📕',
                (1, 5, 12, 25, 40, 60), 'ödev',
                'Koçunun verdiği {target} ödevi eksiksiz (%90+) tamamla.',
                rewards=(80, 190, 360, 620, 950, 1400),
            ),
        )
    )
    catalog.extend(
        _chain(
            group_code='ONTIME_HW_CHAIN',
            category='homework',
            category_label='Koç Ödev & 3K',
            current=metrics['ontime_full_streak'],
            unit='ödev',
            steps=_badge_steps(
                'SIFIR_ROTAR', 'Sıfır Rötar Serisi', '⏰',
                (3, 6, 12, 20, 35), 'ödev',
                'Arka arkaya {target} koç ödevini kontrol gününe kadar %90+ tamamla.',
                rewards=(140, 280, 500, 840, 1300),
            ),
        )
    )
    catalog.extend(
        _chain(
            group_code='K3_HIZLAN_CHAIN',
            category='homework',
            category_label='Koç Ödev & 3K',
            current=metrics['hizlan_focus_count'],
            unit='görev',
            steps=_badge_steps(
                'K3_HIZLAN', '3K Hızlan Uzmanı', '⚡',
                (1, 5, 15, 35, 75), 'görev',
                '3K Hızlan modundaki {target} ödev görevini odak sayacıyla tamamla.',
                rewards=(80, 180, 360, 650, 1100),
            ),
        )
    )

    study_families = (
        ('ONAYLI_TEKRAR', 'Koç Onaylı Tekrar', '🔁', 'homework', 'verified_review_tasks',
         (1, 3, 8, 15, 30), 'görev', 'Koçunun tamamlandı olarak değerlendirdiği {target} tekrar görevine ulaş.'),
        ('PLANLI_HAFTA', 'Planlı Hafta', '📅', 'streak', 'plan_weeks',
         (1, 2, 4, 8, 16, 28), 'hafta', 'Kapanan {target} haftada planındaki görevlerin en az %80’ini tamamla.'),
        ('KISISEL_SORU_HEDEFI', 'Kişisel Soru Hedefi', '🎯', 'focus', 'question_weeks',
         (1, 2, 4, 8, 16, 28), 'hafta', 'Kapanan {target} haftada kendi çalışma planındaki soru hedefine ulaş.'),
        ('PLANLI_ODAK', 'Planlı Odak', '⏱️', 'focus', 'planned_focus_days',
         (1, 3, 7, 15, 45, 100), 'gün', '{target} farklı günde bir plan görevi için en az 5 dakika doğrulanmış odak kaydet.'),
    )
    for code, title, icon, category, metric, thresholds, unit, condition in study_families:
        catalog.extend(_chain(
            group_code=f'{code}_CHAIN',
            category=category,
            category_label='Koç Ödev & 3K' if category == 'homework' else ('İstikrar & Seri' if category == 'streak' else 'Odak & Maraton'),
            current=metrics[metric],
            unit=unit,
            steps=_badge_steps(code, title, icon, thresholds, unit, condition),
        ))

    # ═══════════════════════════════════════════════════════════════════════════
    # 4. ALAN & DERS BAZLI MAKSİMUM NET ZİNCİRLERİ (`track_exam`)
    # ═══════════════════════════════════════════════════════════════════════════
    if track_code == 'LGS':
        catalog.extend(
            _subject_net_chain(
                code_prefix='LGS_NET', group_code='LGS_NET_CHAIN',
                label='LGS Genel Net', max_q=90, icon='🎯',
                current=metrics['max_lgs_net'],
                thresholds=(45, 65, 75, 82, 87, 90),
                track_badge_label='LGS', subject_tag='Genel',
                legacy_codes={
                    65: ('LGS_NET_65', 'LGS 65+ Net Barajı', 180),
                    75: ('LGS_NET_75', 'LGS 75+ Net Kulübü', 300),
                    82: ('LGS_NET_82', 'LGS 82+ Net (%2 Dilim)', 480),
                    87: ('LGS_NET_87', 'LGS 87+ Net (Zirve Bandı)', 850),
                },
                top_xp=1400,
            )
        )
        catalog.extend(
            _chain(
                group_code='LGS_PUAN_CHAIN',
                category='track_exam',
                category_label=track_cat_label,
                current=metrics['max_lgs_puan'],
                unit='puan',
                track_badge_label='LGS',
                subject_tag='Puan',
                steps=[
                    ('LGS_PUAN_420', 'Bronz', 'rare', 220, '🏅', 'LGS 420+ Puan', 'LGS denemesinde 420 puan barajını aş.', 420, '420 puana {remaining} puan kaldı!'),
                    ('LGS_PUAN_450', 'Altın', 'epic', 380, '🌟', 'LGS 450+ Puan Kulübü', 'LGS denemesinde 450+ puana ulaş.', 450, '450 puana {remaining} puan kaldı!'),
                    ('LGS_PUAN_480', 'Elmas', 'legendary', 750, '💎', 'LGS 480+ Puan (%1 Dilim)', 'LGS denemesinde 480+ puan al.', 480, '480 puana {remaining} puan kaldı!'),
                    ('LGS_PUAN_500', 'Efsane', 'mythic', 1500, '👑', 'LGS 500 Tam Puan!', 'LGS denemesinde 500 tam puana ulaş!', 500, '500 tam puana {remaining} puan kaldı!'),
                ],
            )
        )
        for prefix, label, max_q, icon, m_key, subj, leg in (
            ('LGS_TURKCE', 'LGS Türkçe', 20, '📖', 'max_lgs_turkce', 'Türkçe', {18: ('LGS_TURKCE_18', 'LGS Türkçe Ustası (18+/20)', 280)}),
            ('LGS_MAT', 'LGS Matematik', 20, '📐', 'max_lgs_mat', 'Matematik', {18: ('LGS_MAT_18', 'LGS Matematik Kalesi (18+/20)', 340)}),
            ('LGS_FEN', 'LGS Fen Bilimleri', 20, '🔬', 'max_lgs_fen', 'Fen Bilimleri', {18: ('LGS_FEN_18', 'LGS Fen Bilimleri Ustası (18+/20)', 320)}),
            ('LGS_INKILAP', 'LGS İnkılap Tarihi', 10, '🏛️', 'max_lgs_inkilap', 'İnkılap Tarihi', None),
            ('LGS_DIN', 'LGS Din Kültürü', 10, '🕊️', 'max_lgs_din', 'Din Kültürü', None),
            ('LGS_ING', 'LGS İngilizce', 10, '🌐', 'max_lgs_ing', 'İngilizce', None),
        ):
            ths = (10, 14, 18, 20) if max_q == 20 else (5, 7, 9, 10)
            catalog.extend(
                _subject_net_chain(
                    code_prefix=prefix, group_code=f'{prefix}_CHAIN',
                    label=label, max_q=max_q, icon=icon,
                    current=metrics.get(m_key, 0.0),
                    thresholds=ths,
                    track_badge_label='LGS Branş', subject_tag=subj,
                    legacy_codes=leg,
                )
            )
    else:
        # ── 100 Denemeye Kalibre TYT & Alan Katılım/Ortalama/Gelişim/Puan ───
        exam_profiles = [('TYT', 'TYT', metrics['tyt_series'], (40, 55, 75, 95, 110), metrics['best_tyt_score'])]
        if track_code in ('SAYISAL', 'ESIT_AGIRLIK', 'SOZEL'):
            exam_profiles.append((
                f'AYT_{track_code}', f"AYT {metrics['track']['short_label']}",
                metrics['ayt_series'], (25, 40, 55, 70, 76), metrics['best_ayt_score'],
            ))
        elif track_code == 'DIL':
            exam_profiles.append((
                'YDT', 'YDT',
                metrics['ydt_series'], (35, 50, 65, 74, 78), metrics['best_ydt_score'],
            ))

        for prefix, label, series, average_thresholds, best_score in exam_profiles:
            families = [
                ('KATILIM', 'Deneme Maratonu', '🗓️', series['count'], (1, 5, 12, 25, 40, 50), 'deneme',
                 f'Sonucu yayımlanan {{target}} farklı {label} denemesini tamamla.'),
                ('ORTALAMA', 'Beş Deneme Ortalaması', '📊', series['best_average'], average_thresholds, 'net',
                 f'Art arda beş tam kapsamlı {label} denemesinde ortalama {{target}} nete ulaş.'),
                ('GELISIM', 'Kalıcı Net Gelişimi', '📈', series['best_growth'], (3, 6, 10, 15, 22), 'net',
                 f'İlk üç {label} denemene göre sonraki üç denemenin ortalamasını {{target}} net yükselt.'),
                ('ARTIS', 'En Büyük Net Artışı', '⚡', series['best_jump'], (3, 6, 10, 15, 20), 'net',
                 f'Ardışık iki {label} denemesi arasında netini {{target}} artır.'),
                ('PUAN', 'Puan Hedefi', '🎯', best_score, (250, 300, 350, 420, 470, 500), 'puan',
                 f'Yayımlanan bir {label} denemesinde en az {{target}} puan al.'),
            ]
            for suffix, family, icon, current, thresholds, unit, condition in families:
                code = f'{prefix}_{suffix}'
                catalog.extend(_chain(
                    group_code=f'{code}_CHAIN',
                    category='track_exam',
                    category_label=track_cat_label,
                    current=current,
                    unit=unit,
                    track_badge_label=label,
                    subject_tag='Genel',
                    steps=_badge_steps(code, f'{label} {family}', icon, thresholds, unit, condition),
                ))

        # ── YKS Ortak TYT Tam Merdiveni (120/120'ye Kadar + Tüm 13 Branş) ───
        catalog.extend(
            _chain(
                group_code='TYT_NET_CHAIN',
                category='track_exam',
                category_label=track_cat_label,
                current=metrics['max_tyt_net'],
                unit='net',
                track_badge_label='TYT Ortak',
                subject_tag='TYT Genel',
                steps=[
                    ('TYT_NET_30', 'Başlangıç', 'common', 50, '🧭', 'TYT Genel Net 30+ Net', '120 soruluk TYT denemesinde 30 nete ulaş.', 30, '{remaining} net kaldı.'),
                    ('TYT_NET_55', 'Bronz', 'common', 160, '🧭', 'TYT 55+ Net Barajı', 'TYT denemesinde 55 ve üzeri nete ulaş.', 55, 'En yüksek TYT netin {current}/120 · {remaining} net kaldı!'),
                    ('TYT_NET_70', 'Gümüş', 'rare', 260, '⚡', 'TYT 70+ Net İvmesi', 'TYT denemesinde 70 net barajını aş.', 70, 'TYT 70+ Net için {remaining} net kaldı!'),
                    ('TYT_NET_85', 'Altın', 'epic', 420, '🔥', 'TYT 85+ Net Kulübü', 'TYT denemesinde 85 ve üzeri net yakala.', 85, 'TYT 85+ Net Kulübüne {remaining} net kaldı!'),
                    ('TYT_NET_95', 'Platin', 'legendary', 600, '🛡️', 'TYT 95+ Net (İlk 25 Bin Ruhu)', 'TYT denemesinde 95 net barajını geç.', 95, 'TYT 95+ Net hedefine {remaining} net kaldı!'),
                    ('TYT_NET_105', 'Elmas', 'legendary', 850, '💎', 'TYT 105+ Net (İlk 5 Bin Bandı)', 'TYT denemesinde 105+ netle elit kulübe gir.', 105, 'TYT 105+ Elmas kademeye {remaining} net kaldı!'),
                    ('TYT_NET_112', 'Usta', 'mythic', 1200, '🚀', 'TYT 112+ Net (Türkiye Derece Bandı)', '120 soruluk TYT’de 112+ net yap.', 112, '112+ nete {remaining} net kaldı!'),
                    ('TYT_NET_116', 'Zirve', 'mythic', 1600, '⚔️', 'TYT 116+ Net (İlk 500 Bandı)', '120 soruluk TYT’de 116 ve üzeri net yakala!', 116, '116+ nete {remaining} net kaldı!'),
                    ('TYT_NET_120', 'Efsane', 'mythic', 2500, '👑', 'TYT 120/120 Kusursuz Full!', '120 soruluk TYT denemesini sıfır hata ve sıfır boşla tam kapat!', 120, '120/120 Full rekora {remaining} net kaldı!'),
                ],
            )
        )

        # TYT Türkçe (40) & TYT Temel Matematik (40) + Alt Branşlar (Mat 30, Geo 10)
        catalog.extend(
            _subject_net_chain(
                code_prefix='TYT_TURKCE', group_code='TYT_TURKCE_CHAIN',
                label='TYT Türkçe', max_q=40, icon='📖',
                current=metrics['max_tyt_turkce'],
                thresholds=(15, 25, 32, 36, 38, 40),
                track_badge_label='TYT Branş', subject_tag='Türkçe',
                legacy_codes={
                    15: ('TYT_TURKCE_15', 'TYT Türkçe 15+ Net', 50),
                    32: ('TYT_TURKCE_32', 'Paragraf Avcısı (TYT Türkçe 32+)', 220),
                    36: ('TYT_TURKCE_36', 'Dil & Anlam Ustası (TYT Türkçe 36+)', 380),
                    40: ('TYT_TURKCE_40', 'TYT Türkçe 40/40 Full!', 750),
                },
                top_xp=750,
            )
        )
        catalog.extend(
            _subject_net_chain(
                code_prefix='TYT_MAT', group_code='TYT_MAT_CHAIN',
                label='TYT Matematik', max_q=40, icon='📐',
                current=metrics['max_tyt_mat'],
                thresholds=(5, 15, 25, 33, 38, 40),
                track_badge_label='TYT Branş', subject_tag='Matematik',
                legacy_codes={
                    5: ('TYT_MAT_5', 'TYT Matematik 5+ Net', 50),
                    25: ('TYT_MAT_25', 'Problem Çözücü (TYT Mat 25+)', 220),
                    33: ('TYT_MAT_33', 'Sayısal Zeka (TYT Mat 33+)', 400),
                    38: ('TYT_MAT_38', 'TYT Matematik Kalesi (38+/40)', 700),
                },
                top_xp=950,
            )
        )
        catalog.extend(
            _subject_net_chain(
                code_prefix='TYT_GEO', group_code='TYT_GEO_CHAIN',
                label='TYT Geometri', max_q=10, icon='📏',
                current=metrics['max_tyt_geo'],
                thresholds=(2, 4, 6, 8, 9, 10),
                track_badge_label='TYT Alt Branş', subject_tag='Geometri',
                top_xp=620,
            )
        )

        # TYT Fen (20) + Fizik (7), Kimya (7), Biyoloji (6)
        catalog.extend(
            _subject_net_chain(
                code_prefix='TYT_FEN', group_code='TYT_FEN_CHAIN',
                label='TYT Fen', max_q=20, icon='🧪',
                current=metrics['max_tyt_fen'],
                thresholds=(5, 10, 16, 19, 20),
                track_badge_label='TYT Branş', subject_tag='Fen Bilimleri',
                legacy_codes={
                    5: ('TYT_FEN_5', 'TYT Fen · 5 net', 60),
                    10: ('TYT_FEN_10', 'TYT Fen · 10 net', 140),
                    16: ('TYT_FEN_16', 'TYT Fen · 16 net', 300),
                    19: ('TYT_FEN_19', 'TYT Fen · 19 net', 420),
                },
                top_xp=680,
            )
        )
        for prefix, label, max_q, icon, m_key, subj, ths in (
            ('TYT_FIZIK', 'TYT Fizik', 7, '⚛️', 'max_tyt_fizik', 'Fizik', (2, 4, 5, 6, 7)),
            ('TYT_KIMYA', 'TYT Kimya', 7, '🧪', 'max_tyt_kimya', 'Kimya', (2, 4, 5, 6, 7)),
            ('TYT_BIYOLOJI', 'TYT Biyoloji', 6, '🧬', 'max_tyt_biyoloji', 'Biyoloji', (2, 3, 4, 5, 6)),
        ):
            catalog.extend(
                _subject_net_chain(
                    code_prefix=prefix, group_code=f'{prefix}_CHAIN',
                    label=label, max_q=max_q, icon=icon,
                    current=metrics[m_key],
                    thresholds=ths,
                    track_badge_label='TYT Alt Branş', subject_tag=subj,
                    top_xp=480,
                )
            )

        # TYT Sosyal (20) + Tarih (5), Coğrafya (5), Felsefe (5), Din (5)
        catalog.extend(
            _subject_net_chain(
                code_prefix='TYT_SOSYAL', group_code='TYT_SOSYAL_CHAIN',
                label='TYT Sosyal', max_q=20, icon='🌍',
                current=metrics['max_tyt_sosyal'],
                thresholds=(5, 10, 16, 19, 20),
                track_badge_label='TYT Branş', subject_tag='Sosyal Bilimler',
                legacy_codes={
                    5: ('TYT_SOSYAL_5', 'TYT Sosyal · 5 net', 60),
                    10: ('TYT_SOSYAL_10', 'TYT Sosyal · 10 net', 140),
                    16: ('TYT_SOSYAL_16', 'TYT Sosyal · 16 net', 280),
                    19: ('TYT_SOSYAL_19', 'TYT Sosyal · 19 net', 420),
                },
                top_xp=680,
            )
        )
        for prefix, label, icon, m_key, subj in (
            ('TYT_TARIH', 'TYT Tarih', '🏛️', 'max_tyt_tarih', 'Tarih'),
            ('TYT_COGRAFYA', 'TYT Coğrafya', '🗺️', 'max_tyt_cografya', 'Coğrafya'),
            ('TYT_FELSEFE', 'TYT Felsefe', '💭', 'max_tyt_felsefe', 'Felsefe'),
            ('TYT_DIN', 'TYT Din Kültürü', '🕊️', 'max_tyt_din', 'Din Kültürü'),
        ):
            catalog.extend(
                _subject_net_chain(
                    code_prefix=prefix, group_code=f'{prefix}_CHAIN',
                    label=label, max_q=5, icon=icon,
                    current=metrics[m_key],
                    thresholds=(2, 3, 4, 5),
                    track_badge_label='TYT Alt Branş', subject_tag=subj,
                    top_xp=420,
                )
            )

        # ── AYT SAYISAL (`SAY` — 80/80'e Kadar Tüm Dersler) ─────────────────
        if track_code == 'SAYISAL':
            catalog.extend(
                _chain(
                    group_code='AYT_SAY_NET_CHAIN',
                    category='track_exam',
                    category_label=track_cat_label,
                    current=metrics['max_ayt_say_net'],
                    unit='net',
                    track_badge_label='AYT SAY',
                    subject_tag='AYT Genel',
                    steps=[
                        ('AYT_SAY_20', 'Başlangıç', 'common', 80, '🎯', 'AYT Sayısal 20+ Net', 'Alan testlerinde toplam 20 nete ulaş.', 20, '{remaining} net kaldı.'),
                        ('AYT_SAY_35', 'Bronz', 'common', 200, '🔬', 'AYT Sayısal 35+ Net', '80 soruluk AYT Sayısalda 35+ nete ulaş.', 35, 'En iyi AYT SAY netin {current}/80 · {remaining} net kaldı!'),
                        ('AYT_SAY_50', 'Gümüş', 'rare', 340, '⚙️', 'AYT Sayısal 50+ Net', 'AYT Sayısalda 50 net barajını devir.', 50, '{remaining} net kaldı!'),
                        ('AYT_SAY_62', 'Altın', 'epic', 520, '🚀', 'AYT Sayısal 62+ Net (Mühendislik/Tıp)', 'AYT Sayısalda 62+ net yakala.', 62, '{remaining} net kaldı!'),
                        ('AYT_SAY_70', 'Platin', 'legendary', 800, '💎', 'AYT Sayısal 70+ Net (Derece Kulvarı)', '80 soruda 70+ AYT Sayısal netine ulaş.', 70, '{remaining} net kaldı!'),
                        ('AYT_SAY_76', 'Elmas', 'mythic', 1300, '⚔️', 'AYT Sayısal 76+/80 (Türkiye Zirvesi)', '80 soruda 76+ netle efsaneleş!', 76, '{remaining} net kaldı!'),
                        ('AYT_SAY_78', 'Zirve', 'mythic', 1750, '🌟', 'AYT Sayısal 78+/80', '80 soruda 78 ve üzeri net yakala!', 78, '{remaining} net kaldı!'),
                        ('AYT_SAY_80', 'Efsane', 'mythic', 2500, '👑', 'AYT Sayısal 80/80 Kusursuz Full!', '80 soruluk AYT Sayısalı sıfır hatayla 80/80 tam kapat!', 80, '80/80 Full rekora {remaining} net kaldı!'),
                    ],
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_MAT', group_code='AYT_MAT_SAY_CHAIN',
                    label='AYT Matematik', max_q=40, icon='∫',
                    current=metrics['max_ayt_mat'],
                    thresholds=(10, 18, 25, 33, 38, 40),
                    track_badge_label='AYT SAY Branş', subject_tag='Matematik',
                    legacy_codes={
                        25: ('AYT_MAT_25', 'AYT Matematik 25+ Net', 240),
                        33: ('AYT_MAT_33', 'AYT Matematik Duayeni (33+/40)', 440),
                        38: ('AYT_MAT_38', 'AYT Matematik İmparatoru (38+/40)', 820),
                    },
                    top_xp=1100,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_GEO_SAY', group_code='AYT_GEO_SAY_CHAIN',
                    label='AYT Geometri', max_q=10, icon='📏',
                    current=metrics['max_ayt_geo'],
                    thresholds=(2, 4, 6, 8, 9, 10),
                    track_badge_label='AYT SAY Branş', subject_tag='Geometri',
                    top_xp=680,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_FEN_SAY', group_code='AYT_FEN_SAY_CHAIN',
                    label='AYT Fen Bilimleri', max_q=40, icon='🔬',
                    current=metrics['max_ayt_fen_total'],
                    thresholds=(10, 18, 25, 32, 36, 38, 40),
                    track_badge_label='AYT SAY Branş', subject_tag='Fen Bilimleri',
                    top_xp=1100,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_FIZIK', group_code='AYT_FIZIK_CHAIN',
                    label='AYT Fizik', max_q=14, icon='⚛️',
                    current=metrics['max_ayt_fizik'],
                    thresholds=(4, 7, 10, 12, 13, 14),
                    track_badge_label='AYT SAY Branş', subject_tag='Fizik',
                    legacy_codes={12: ('AYT_FIZIK_12', 'Fizik Ustası (12+/14 Net)', 340)},
                    top_xp=720,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_KIMYA', group_code='AYT_KIMYA_CHAIN',
                    label='AYT Kimya', max_q=13, icon='🧪',
                    current=metrics['max_ayt_kimya'],
                    thresholds=(4, 7, 9, 11, 12, 13),
                    track_badge_label='AYT SAY Branş', subject_tag='Kimya',
                    legacy_codes={11: ('AYT_KIMYA_11', 'Kimya Ustası (11+/13 Net)', 320)},
                    top_xp=700,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_BIYOLOJI', group_code='AYT_BIYOLOJI_CHAIN',
                    label='AYT Biyoloji', max_q=13, icon='🧬',
                    current=metrics['max_ayt_biyoloji'],
                    thresholds=(4, 7, 9, 11, 12, 13),
                    track_badge_label='AYT SAY Branş', subject_tag='Biyoloji',
                    legacy_codes={11: ('AYT_BIYOLOJI_11', 'Biyoloji Ustası (11+/13 Net)', 320)},
                    top_xp=700,
                )
            )
            catalog.append(
                _entry(
                    code='FEN_TRIATLONU',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='mythic',
                    xp_reward=900,
                    icon='🔱',
                    title='Fen Triatlonu (Aynı Sınavda 3/3 Branş)',
                    description='Tek AYT sınavında Fizik (12+), Kimya (11+) ve Biyoloji (11+) barajlarının üçünü birden aş!',
                    current=metrics['best_fen_triatlon_parts'],
                    target=3,
                    unit='branş',
                    hint_when_locked='Tek sınavda en iyi {current}/3 fen branşı barajını aştın · {remaining} branş kaldı!',
                    track_badge_label='AYT SAY Özel',
                    subject_tag='Fen Bilimleri',
                )
            )

        # ── AYT EŞİT AĞIRLIK (`EA` — 80/80'e Kadar Tüm Dersler) ─────────────
        elif track_code == 'ESIT_AGIRLIK':
            catalog.extend(
                _chain(
                    group_code='AYT_EA_NET_CHAIN',
                    category='track_exam',
                    category_label=track_cat_label,
                    current=metrics['max_ayt_ea_net'],
                    unit='net',
                    track_badge_label='AYT EA',
                    subject_tag='AYT Genel',
                    steps=[
                        ('AYT_EA_20', 'Başlangıç', 'common', 80, '🎯', 'AYT Eşit Ağırlık 20+ Net', 'Alan testlerinde toplam 20 nete ulaş.', 20, '{remaining} net kaldı.'),
                        ('AYT_EA_35', 'Bronz', 'common', 200, '⚖️', 'AYT Eşit Ağırlık 35+ Net', '80 soruluk AYT EA alanında 35+ nete ulaş.', 35, '{remaining} net kaldı!'),
                        ('AYT_EA_50', 'Gümüş', 'rare', 340, '🏛️', 'AYT Eşit Ağırlık 50+ Net', 'AYT EA alanında 50 net barajını aş.', 50, '{remaining} net kaldı!'),
                        ('AYT_EA_62', 'Altın', 'epic', 520, '🚀', 'AYT EA 62+ Net (Hukuk/İktisat)', 'AYT EA alanında 62+ net yakala.', 62, '{remaining} net kaldı!'),
                        ('AYT_EA_70', 'Platin', 'legendary', 800, '💎', 'AYT EA 70+ Net (Derece Kulvarı)', '80 soruda 70+ AYT EA netine ulaş.', 70, '{remaining} net kaldı!'),
                        ('AYT_EA_76', 'Elmas', 'mythic', 1300, '⚔️', 'AYT EA 76+/80 (Türkiye Zirvesi)', '80 soruda 76+ netle efsaneleş!', 76, '{remaining} net kaldı!'),
                        ('AYT_EA_78', 'Zirve', 'mythic', 1750, '🌟', 'AYT EA 78+/80', '80 soruda 78+ net yakala!', 78, '{remaining} net kaldı!'),
                        ('AYT_EA_80', 'Efsane', 'mythic', 2500, '👑', 'AYT EA 80/80 Kusursuz Full!', '80 soruluk AYT EA’yı sıfır hatayla 80/80 tam kapat!', 80, '80/80 Full rekora {remaining} net kaldı!'),
                    ],
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_EA_MAT', group_code='AYT_MAT_EA_CHAIN',
                    label='AYT Matematik', max_q=40, icon='📐',
                    current=metrics['max_ayt_mat'],
                    thresholds=(10, 18, 25, 33, 38, 40),
                    track_badge_label='AYT EA Branş', subject_tag='Matematik',
                    legacy_codes={
                        25: ('AYT_EA_MAT_25', 'EA Matematik Lokomotifi (25+/40)', 250),
                        33: ('AYT_EA_MAT_33', 'EA Matematik Gücü (33+/40)', 460),
                        38: ('AYT_EA_MAT_38', 'EA Matematik Şampiyonu (38+/40)', 850),
                    },
                    top_xp=1100,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_GEO_EA', group_code='AYT_GEO_EA_CHAIN',
                    label='AYT Geometri', max_q=10, icon='📏',
                    current=metrics['max_ayt_geo'],
                    thresholds=(2, 4, 6, 8, 9, 10),
                    track_badge_label='AYT EA Branş', subject_tag='Geometri',
                    top_xp=680,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_EDEBIYAT', group_code='AYT_EDEBIYAT_CHAIN',
                    label='AYT Edebiyat', max_q=24, icon='📜',
                    current=metrics['max_ayt_edebiyat'],
                    thresholds=(8, 13, 17, 21, 23, 24),
                    track_badge_label='AYT EA Branş', subject_tag='Edebiyat',
                    legacy_codes={21: ('AYT_EDEBIYAT_21', 'Edebiyat Kalemi (21+/24 Net)', 340)},
                    top_xp=780,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_TAR1', group_code='AYT_TAR1_CHAIN',
                    label='AYT Tarih-1', max_q=10, icon='🏛️',
                    current=metrics['max_ayt_tar1'],
                    thresholds=(3, 5, 7, 9, 10),
                    track_badge_label='AYT EA Branş', subject_tag='Tarih',
                    top_xp=560,
                )
            )
            catalog.extend(
                _subject_net_chain(
                    code_prefix='AYT_COG1', group_code='AYT_COG1_CHAIN',
                    label='AYT Coğrafya-1', max_q=6, icon='🗺️',
                    current=metrics['max_ayt_cog1'],
                    thresholds=(2, 3, 4, 5, 6),
                    track_badge_label='AYT EA Branş', subject_tag='Coğrafya',
                    top_xp=480,
                )
            )
            catalog.extend([
                _entry(
                    code='AYT_TAR1_COG1_13',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='rare',
                    xp_reward=280,
                    icon='🗺️',
                    title='Tarih-1 & Coğrafya-1 Hakimi (13+/16)',
                    description='Tarih-1 (10) ve Coğrafya-1 (6) toplamında en az 13 nete ulaş.',
                    current=metrics['max_ayt_tar1_cog1'],
                    target=13,
                    unit='net',
                    hint_when_locked='En iyi Sos-1 (Tar1+Coğ1) netin {current}/16 · {remaining} net kaldı!',
                    track_badge_label='AYT EA Branş',
                    subject_tag='Tarih',
                ),
                _entry(
                    code='TM_DENGE_USTASI',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='mythic',
                    xp_reward=900,
                    icon='⚖️',
                    title='TM Denge Ustası (Mat 30+ & Ed-Sos1 32+)',
                    description='Tek AYT sınavında hem Matematik 30+ hem Edebiyat-Sos1 32+ barajını aynı anda geç!',
                    current=metrics['best_ea_balance_parts'],
                    target=2,
                    unit='blok',
                    hint_when_locked='Aynı sınavda {current}/2 blok barajı aşıldı!',
                    track_badge_label='AYT EA Özel',
                    subject_tag='AYT Genel',
                ),
            ])

        # ── AYT SÖZEL (`SÖZ` — 80/80'e Kadar Tüm Dersler) ───────────────────
        elif track_code == 'SOZEL':
            catalog.extend(
                _chain(
                    group_code='AYT_SOZ_NET_CHAIN',
                    category='track_exam',
                    category_label=track_cat_label,
                    current=metrics['max_ayt_soz_net'],
                    unit='net',
                    track_badge_label='AYT SÖZ',
                    subject_tag='AYT Genel',
                    steps=[
                        ('AYT_SOZ_20', 'Başlangıç', 'common', 80, '🎯', 'AYT Sözel 20+ Net', 'Alan testlerinde toplam 20 nete ulaş.', 20, '{remaining} net kaldı.'),
                        ('AYT_SOZ_40', 'Bronz', 'common', 200, '📜', 'AYT Sözel 40+ Net', '80 soruluk AYT Sözelde 40+ nete ulaş.', 40, '{remaining} net kaldı!'),
                        ('AYT_SOZ_55', 'Gümüş', 'rare', 350, '🏛️', 'AYT Sözel 55+ Net', 'AYT Sözelde 55 net barajını aş.', 55, '{remaining} net kaldı!'),
                        ('AYT_SOZ_66', 'Altın', 'epic', 560, '💎', 'AYT Sözel 66+ Net (Derece Rotası)', 'AYT Sözelde 66+ net yakala.', 66, '{remaining} net kaldı!'),
                        ('AYT_SOZ_74', 'Elmas', 'mythic', 1200, '⚔️', 'AYT Sözel 74+/80', '80 soruluk AYT Sözelde 74+ net yap!', 74, '{remaining} net kaldı!'),
                        ('AYT_SOZ_78', 'Zirve', 'mythic', 1750, '🌟', 'AYT Sözel 78+/80', '80 soruda 78+ net yakala!', 78, '{remaining} net kaldı!'),
                        ('AYT_SOZ_80', 'Efsane', 'mythic', 2500, '👑', 'AYT Sözel 80/80 Kusursuz Full!', '80 soruluk AYT Sözeli sıfır hatayla 80/80 tam kapat!', 80, '80/80 Full rekora {remaining} net kaldı!'),
                    ],
                )
            )
            for prefix, label, max_q, icon, m_key, subj, ths, leg in (
                ('AYT_EDEBIYAT', 'AYT Edebiyat', 24, '📜', 'max_ayt_edebiyat', 'Edebiyat', (8, 13, 17, 21, 23, 24), {21: ('AYT_EDEBIYAT_21', 'Edebiyat Kalemi (21+/24 Net)', 340)}),
                ('AYT_TAR1', 'AYT Tarih-1', 10, '🏛️', 'max_ayt_tar1', 'Tarih', (3, 5, 7, 9, 10), None),
                ('AYT_COG1', 'AYT Coğrafya-1', 6, '🗺️', 'max_ayt_cog1', 'Coğrafya', (2, 3, 4, 5, 6), None),
                ('AYT_TAR2', 'AYT Tarih-2', 11, '🏺', 'max_ayt_tar2', 'Tarih', (3, 5, 7, 9, 10, 11), None),
                ('AYT_COG2', 'AYT Coğrafya-2', 11, '🧭', 'max_ayt_cog2', 'Coğrafya', (3, 5, 7, 9, 10, 11), None),
                ('AYT_FEL_GRUBU', 'AYT Felsefe Grubu', 12, '💭', 'max_ayt_felsefe_grubu', 'Felsefe', (4, 6, 8, 10, 11, 12), None),
                ('AYT_DKAB', 'AYT Din Kültürü', 6, '🕊️', 'max_ayt_dkab', 'Din Kültürü', (2, 3, 4, 5, 6), None),
            ):
                catalog.extend(
                    _subject_net_chain(
                        code_prefix=prefix, group_code=f'{prefix}_CHAIN',
                        label=label, max_q=max_q, icon=icon,
                        current=metrics[m_key],
                        thresholds=ths,
                        track_badge_label='AYT SÖZ Branş', subject_tag=subj,
                        legacy_codes=leg,
                        top_xp=620,
                    )
                )
            catalog.extend([
                _entry(
                    code='AYT_SOZ_EDSOS1_34',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='epic',
                    xp_reward=380,
                    icon='🖋️',
                    title='Edebiyat & Sosyal-1 Ustası (34+/40)',
                    description='40 soruluk Edebiyat + Tarih-1 + Coğrafya-1 testinde 34+ net yap.',
                    current=metrics['max_ayt_ed_sos1'],
                    target=34,
                    unit='net',
                    hint_when_locked='En iyi Ed-Sos1 netin {current}/40 · {remaining} net kaldı!',
                    track_badge_label='AYT SÖZ Branş',
                    subject_tag='Edebiyat',
                ),
                _entry(
                    code='AYT_SOZ_SOS2_34',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='epic',
                    xp_reward=380,
                    icon='🌍',
                    title='Sosyal-2 Ansiklopedisi (34+/40)',
                    description='40 soruluk Sosyal Bilimler-2 testinde 34+ net yap.',
                    current=metrics['max_ayt_sos2'],
                    target=34,
                    unit='net',
                    hint_when_locked='En iyi Sosyal-2 netin {current}/40 · {remaining} net kaldı!',
                    track_badge_label='AYT SÖZ Branş',
                    subject_tag='Sosyal Bilimler',
                ),
                _entry(
                    code='SOZEL_TAM_SAHA',
                    category='track_exam',
                    category_label=track_cat_label,
                    rarity='mythic',
                    xp_reward=900,
                    icon='👑',
                    title='Sözel Tam Saha (Ed-Sos1 34+ & Sos2 34+)',
                    description='Tek AYT sınavında hem Ed-Sos1 hem Sosyal-2 testlerinde 34+ neti aynı anda yakala!',
                    current=metrics['best_soz_full_parts'],
                    target=2,
                    unit='blok',
                    hint_when_locked='Tek sınavda {current}/2 sözel blok barajı aşıldı!',
                    track_badge_label='AYT SÖZ Özel',
                    subject_tag='AYT Genel',
                ),
            ])

        # ── YDT / DİL (80/80'e Kadar) ───────────────────────────────────────
        elif track_code == 'DIL':
            catalog.extend(
                _subject_net_chain(
                    code_prefix='YDT_NET', group_code='YDT_NET_CHAIN',
                    label='YDT Yabancı Dil', max_q=80, icon='🌐',
                    current=metrics['max_ydt_net'],
                    thresholds=(25, 40, 52, 62, 70, 75, 78, 80),
                    track_badge_label='YDT DİL', subject_tag='Yabancı Dil',
                    top_xp=2200,
                )
            )

    # ═══════════════════════════════════════════════════════════════════════════
    # 5. 100 DENEME MARATONU, STRATEJİ, KÜRSÜ & KAMPÜS
    # ═══════════════════════════════════════════════════════════════════════════
    catalog.extend(
        _chain(
            group_code='EXAM_PARTICIPATION_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=metrics['exam_count'],
            unit='deneme',
            steps=[
                ('ILK_DENEME', 'Başlangıç', 'common', 70, '🧭', 'Sahnede İlk Adım', 'İlk kurumsal deneme sınavını tamamla.', 1, 'İlk denemen açıklandığında açılır!'),
                ('DENEME_5', 'Bronz', 'common', 150, '📝', '5 Deneme Tecrübesi', '5 kurumsal deneme sınavını tamamla.', 5, '5. denemeye {remaining} sınav kaldı!'),
                ('DENEME_15', 'Gümüş', 'rare', 280, '📊', '15 Deneme Maratoncusu', '15 kurumsal denemeyle sınav kondisyonunu oturt.', 15, '15 denemeye {remaining} sınav kaldı!'),
                ('DENEME_30', 'Altın', 'epic', 480, '🛡️', '30 Deneme Gladyatörü', '30 kurumsal denemeyi geride bırak.', 30, '30 denemeye {remaining} sınav kaldı!'),
                ('DENEME_50', 'Platin', 'legendary', 800, '🚀', '50 Deneme (Yarı Maraton)', 'Sezonda 50 kurumsal denemeye katıl.', 50, '50 denemeye {remaining} sınav kaldı!'),
                ('DENEME_70', 'Elmas', 'legendary', 1150, '💎', '70 Deneme Ustası', '70 kurumsal denemeyle çelik sınav refleksi kazan.', 70, '70 denemeye {remaining} sınav kaldı!'),
                ('DENEME_85', 'Zirve', 'mythic', 1550, '⚔️', '85 Deneme Şampiyonu', '85 kurumsal deneme barajını aş.', 85, '85 denemeye {remaining} sınav kaldı!'),
                ('DENEME_100', 'Efsane', 'mythic', 2400, '👑', '100 Deneme Yüzler Efsanesi', 'Tam sezonda 100 kurumsal deneme sınavını tamamla!', 100, '100 Deneme Efsanesi olmaya {remaining} sınav kaldı!'),
            ],
        )
    )

    catalog.append(
        _entry(
            code='KISISEL_REKOR',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            rarity='epic',
            xp_reward=250,
            icon='🚀',
            title='Kişisel Rekor (PR)',
            description='Yeni bir denemede kendi sınav türündeki en yüksek net rekorunu kır.',
            current=1 if metrics['beat_prev_best'] else 0,
            target=1,
            unit='rekor',
            hint_when_locked='Sıradaki denemede en yüksek netini geçerek bu rozeti kap!',
            force_unlocked=metrics['beat_prev_best'],
        )
    )

    catalog.extend(
        _chain(
            group_code='NET_JUMP_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=max(0.0, metrics['max_net_jump']),
            unit='net',
            steps=[
                ('NET_SICRAMA_5', 'Bronz', 'rare', 240, '📈', 'Sıçrama Tahtası (+5 Net)', 'Aynı sınav türünde bir önceki denemeye göre +5.0 net artışı yakala.', 5.0, 'En iyi sıçraman +{current} net · {remaining} net kaldı!'),
                ('NET_SICRAMA_10', 'Altın', 'epic', 450, '🚀', 'Büyük Patlama (+10 Net)', 'Bir önceki denemeye göre tek seferde +10.0 net sıçrama yap.', 10.0, 'En iyi sıçraman +{current} net · {remaining} net kaldı!'),
                ('NET_SICRAMA_15', 'Elmas', 'legendary', 780, '☄️', 'Süpernova (+15 Net)', 'Tek bir denemede +15.0 net sıçrama yakala!', 15.0, 'En iyi sıçraman +{current} net · {remaining} net kaldı!'),
                ('NET_SICRAMA_20', 'Efsane', 'mythic', 1200, '👑', 'Efsane Geri Dönüş (+20 Net)', 'Tek denemede +20.0 net sıçrama yaparak tarih yaz!', 20.0, 'En iyi sıçraman +{current} net · {remaining} net kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='COMEBACK_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=max(0.0, metrics['best_comeback_jump']),
            unit='net',
            steps=[
                ('GERI_DONUS_5', 'Bronz', 'rare', 220, '🔄', 'Düşüşten Dönüş (+5 Net)', 'Düşüş yaşadığın bir denemenin hemen ardından +5 net toparla.', 5.0, 'Düşüş sonrası en iyi toparlanman +{current} net · {remaining} net kaldı!'),
                ('GERI_DONUS_10', 'Altın', 'epic', 480, '🦅', 'Anka Kuşu (+10 Net)', 'Düşüş sonrası hemen bir sonraki denemede +10 net geri dön!', 10.0, 'Anka Kuşu için {remaining} net kaldı!'),
                ('GERI_DONUS_15', 'Efsane', 'mythic', 880, '👑', 'Efsane Toparlanma (+15 Net)', 'Düşüşten sonra +15 netle güçlü geri dönüş yap!', 15.0, 'Efsane geri dönüşe {remaining} net kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='RISING_STREAK_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=metrics['max_rising_exam_streak'],
            unit='artış',
            steps=[
                ('YUKSELIS_SERISI_2', 'Bronz', 'rare', 220, '📊', 'İstikrarlı Tırmanış (2 Artış)', 'Aynı sınav türünde arka arkaya 2 denemede netini artır.', 2, '{remaining} yükseliş kaldı!'),
                ('YUKSELIS_SERISI_3', 'Altın', 'epic', 420, '🔥', 'Durdurulamaz İvme (3 Artış)', 'Arka arkaya 3 denemede hiç düşmeden netini yükselt.', 3, '{remaining} adım kaldı!'),
                ('YUKSELIS_SERISI_5', 'Efsane', 'mythic', 850, '👑', 'Kusursuz Trend (5 Artış)', 'Arka arkaya 5 deneme boyunca netini sürekli artır!', 5, '{remaining} adım kaldı!'),
            ],
        )
    )

    catalog.extend(
        _chain(
            group_code='ZERO_ERROR_SUBJECT_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=metrics['zero_error_subject_hits'],
            unit='ders',
            steps=_badge_steps(
                'SIFIR_YANLIS_DERS', 'Kusursuz Ders (0 Yanlış / 0 Boş)', '✨',
                (1, 5, 15, 30, 50), 'ders',
                'Denemelerde toplam {target} kez bir dersi sıfır yanlış ve sıfır boşla tam kapat.',
                rewards=(140, 320, 620, 1050, 1650),
            ),
        )
    )

    catalog.extend(
        _chain(
            group_code='ACCURACY_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=metrics['best_accuracy_pct'],
            unit='%',
            steps=[
                ('KESKIN_NISANCI_85', 'Bronz', 'rare', 180, '🎯', 'İsabetli Çözüm (%85+)', 'En az 50 soru işaretlediğin bir denemede %85+ doğruluk yakala.', 85.0, 'En yüksek isabetin %{current} · %{remaining} kaldı!'),
                ('KESKIN_NISANCI_92', 'Altın', 'legendary', 420, '🎯', 'Keskin Nişancı (%92+ İsabet)', 'En az 50 soru işaretlediğin bir denemede %92 ve üzeri doğruluk yakala.', 92.0, 'En yüksek isabetin %{current} · %{remaining} kaldı!'),
                ('KESKIN_NISANCI_96', 'Elmas', 'mythic', 780, '💎', 'Lazer İsabet (%96+)', 'En az 50 soru işaretlediğin bir denemede %96+ doğruluk yakala.', 96.0, 'En yüksek isabetin %{current} · %{remaining} kaldı!'),
                ('KESKIN_NISANCI_100', 'Efsane', 'mythic', 1500, '👑', 'Sıfır Hata (%100 İsabet)', 'En az 50 soru işaretlediğin bir denemede tek yanlış bile yapma!', 100.0, 'En yüksek isabetin %{current} · %{remaining} kaldı!'),
            ],
        )
    )

    best_rank = metrics['best_kurum_rank']
    podium_items = [
        _entry(
            code='KAMPUS_ILK_10',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            rarity='epic',
            xp_reward=350,
            icon='🏅',
            title='Kampüs İlk 10',
            description='Kendi puan türünde bir kurumsal denemede ilk 10 sıraya gir.',
            current=1 if (best_rank is not None and best_rank <= 10) else 0,
            target=1,
            unit='kürsü',
            hint_when_locked=f'En iyi kurum sıran #{best_rank} · İlk 10 potasına yakınsın!' if best_rank else 'İlk kurumsal denemede ilk 10’u hedefle!',
            force_unlocked=bool(best_rank is not None and best_rank <= 10),
            tier_group='CAMPUS_PODIUM_CHAIN',
            tier_level=1,
            tier_total=3,
            tier_label='Gümüş',
        ),
        _entry(
            code='KAMPUS_ILK_3',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            rarity='legendary',
            xp_reward=600,
            icon='🥈',
            title='Kampüs Kürsüsü (İlk 3)',
            description='Kendi puan türünde bir kurumsal denemede ilk 3 kürsüsüne çık.',
            current=1 if (best_rank is not None and best_rank <= 3) else 0,
            target=1,
            unit='kürsü',
            hint_when_locked=f'En iyi kurum sıran #{best_rank} · Kürsüye çok az kaldı!' if best_rank else 'Denemede ilk 3 kürsüsüne çıktığında açılır!',
            force_unlocked=bool(best_rank is not None and best_rank <= 3),
            tier_group='CAMPUS_PODIUM_CHAIN',
            tier_level=2,
            tier_total=3,
            tier_label='Elmas',
        ),
        _entry(
            code='KAMPUS_SAMPIYONU_1',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            rarity='mythic',
            xp_reward=1100,
            icon='🥇',
            title='Kampüs Şampiyonu (#1)',
            description='Kendi alanında kurumsal bir denemede 1. olarak zirveye adını yazdır!',
            current=1 if best_rank == 1 else 0,
            target=1,
            unit='zirve',
            hint_when_locked=f'En iyi kurum sıran #{best_rank} · #1 Şampiyonluk seni bekliyor!' if best_rank else 'Denemede #1 olduğunda efsane rozet açılır!',
            force_unlocked=(best_rank == 1),
            tier_group='CAMPUS_PODIUM_CHAIN',
            tier_level=3,
            tier_total=3,
            tier_label='Efsane',
        ),
    ]
    catalog.extend(podium_items)

    catalog.extend(
        _chain(
            group_code='MULTI_CHAMPION_CHAIN',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            current=metrics['first_place_count'],
            unit='birincilik',
            steps=_badge_steps(
                'COKLU_SAMPIYON', 'Seri Şampiyon (#1)', '👑',
                (3, 5, 10, 20), 'birincilik',
                'Kurumsal denemelerde toplam {target} kez #1 ol!',
                rewards=(600, 1000, 1800, 3000),
            ),
        )
    )

    catalog.append(
        _entry(
            code='TAM_KADRO',
            category='exam',
            category_label='Sınav Strateji & Kampüs',
            rarity='rare',
            xp_reward=180,
            icon='🏫',
            title='Tam Kadro (%95+ Devam)',
            description='En az 5 yoklama kaydında %95 ve üzeri ders/etüt katılımını koru.',
            current=metrics['att_rate'] if metrics['att_total'] >= 5 else metrics['att_total'],
            target=95 if metrics['att_total'] >= 5 else 5,
            unit='%' if metrics['att_total'] >= 5 else 'yoklama',
            hint_when_locked=(
                'Devam oranını %95 üzerine çıkarmak için ders kaçırma!'
                if metrics['att_total'] >= 5
                else '{remaining} yoklama kaydı daha eklendiğinde değerlendirilecek.'
            ),
            force_unlocked=(metrics['att_total'] >= 5 and metrics['att_rate'] >= 95.0),
        )
    )

    # Kademeli zincirlerde yalnızca ilk kilitli basamak `is_active_tier=True` işaretlenir.
    seen_locked_group: set[str] = set()
    for item in catalog:
        grp = item.get('tier_group')
        if not grp or item['is_unlocked']:
            item['is_active_tier'] = True
            continue
        if grp not in seen_locked_group:
            item['is_active_tier'] = True
            seen_locked_group.add(grp)
        else:
            item['is_active_tier'] = False

    return catalog

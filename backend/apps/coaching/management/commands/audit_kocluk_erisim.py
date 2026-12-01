"""Koçluk hakkı ile CoachStudentAssignment tutarlılığını denetler.

Varsayılan tamamen salt okunurdur (JSON rapor üretir, veri değiştirmez):
  - hakki_var_atamasi_dusmus: Aktif koçluk hakkı bulunduğu halde son ataması
    GECERLI_SOZLESME_YOK ile düşmüş ve açık koçu olmayan öğrenciler
    (otomatik atama açılmaz, yönetici incelemesi için raporlanır).
  - hakki_yok_atamasi_acik: Taslak dışı sözleşmesi olup koçluk hakkı kalmadığı
    halde açık koç ataması devam eden öğrenciler.

Yalnızca açıkça `--close-stale-assignments --apply --journal <yol>` verildiğinde
`hakki_yok_atamasi_acik` grubunu önceki/sonraki durum günlüğüyle kapatır.

Örnekler:
    python manage.py audit_kocluk_erisim --kurum-id 1 --sube-id 1
    python manage.py audit_kocluk_erisim --kurum-id 1 --close-stale-assignments --apply --journal /tmp/kocluk-onarim.json
"""
import json
import os
import uuid
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.coaching.models import CoachStudentAssignment
from apps.coaching.services.coach_change import sync_student_assigned_coach
from apps.coaching.services.eligibility import get_kocluk_ogrenci_ids
from apps.odeme_takip.domain.enums import SozlesmeDurum
from apps.odeme_takip.domain.models import Sozlesme
from apps.ogrenci.domain.models import Ogrenci


def _write_journal(path: Path, payload: dict) -> None:
    """Journal'ı aynı dizinde fsync + atomik rename ile yayımla."""
    tmp = path.with_name(f'.{path.name}.{uuid.uuid4().hex}.tmp')
    try:
        with tmp.open('w', encoding='utf-8') as stream:
            json.dump(payload, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


class Command(BaseCommand):
    help = 'Koçluk hakkı ile koç atamaları arasındaki uyumsuzlukları salt okunur raporlar; opsiyonel journal ile kapatır'

    def add_arguments(self, parser):
        parser.add_argument('--kurum-id', type=int, default=None)
        parser.add_argument('--sube-id', type=int, default=None)
        parser.add_argument('--egitim-yili-id', type=int, default=None)
        parser.add_argument(
            '--close-stale-assignments',
            action='store_true',
            help='Koçluk hakkı kalmamış sözleşmeli öğrencilerin açık koç atamalarını kapatma modunu seçer (--apply ve --journal gerektirir).',
        )
        parser.add_argument(
            '--apply',
            action='store_true',
            help='Değişiklikleri uygular. Verilmezse salt okunurdur.',
        )
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Uyumluluk seçeneği; değişiklik yapmadan raporlar (varsayılan davranış).',
        )
        parser.add_argument(
            '--journal',
            default='',
            help='--apply ile yazılan önceki/sonraki koç ataması kaydı dosyası.',
        )

    def handle(self, *args, **options):
        kurum_id = options['kurum_id']
        sube_id = options['sube_id']
        egitim_yili_id = options['egitim_yili_id']
        apply_changes = bool(options['apply'])
        dry_run = bool(options['dry_run'])
        close_stale = bool(options['close_stale_assignments'])
        journal_path = (options.get('journal') or '').strip()

        if apply_changes and dry_run:
            raise CommandError('--apply ve --dry-run birlikte kullanılamaz.')
        if apply_changes and not close_stale:
            raise CommandError('--apply yalnızca --close-stale-assignments ile birlikte kullanılabilir.')
        if apply_changes and not journal_path:
            raise CommandError('--apply günlük dosyası olmadan çalışmaz. --journal dosya/yolu verin.')
        journal_file = Path(journal_path) if journal_path else None
        if journal_file is not None:
            if not journal_file.parent.exists():
                raise CommandError(f'Journal dizini bulunamadı: {journal_file.parent}')
            if journal_file.exists():
                raise CommandError(f'Mevcut journal dosyasının üzerine yazılmaz: {journal_file}')
            probe = journal_file.with_name(f'.{journal_file.name}.{uuid.uuid4().hex}.probe')
            try:
                with probe.open('x', encoding='utf-8') as stream:
                    stream.write('')
                    stream.flush()
                    os.fsync(stream.fileno())
            except OSError as exc:
                raise CommandError(f'Journal dizinine yazılamıyor: {exc}') from exc
            finally:
                if probe.exists():
                    probe.unlink()

        eligible_ids = get_kocluk_ogrenci_ids(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
        )

        student_qs = Ogrenci.objects.filter(aktif_mi=True)
        if kurum_id:
            student_qs = student_qs.filter(kurum_id=kurum_id)
        if sube_id:
            student_qs = student_qs.filter(sube_id=sube_id)
        scoped_student_ids = set(student_qs.values_list('id', flat=True))

        # Snapshot hedefi koçluk içerdiği halde canlı OgrenciEkHizmet satırı
        # eksikse bunu "hakkı yok" sayıp atamayı kapatmak veri kaybı olur.
        # Salt okunur denetimde ayrı raporla; erişim senkron komutu onarır.
        from apps.coaching.services.eligibility import _kocluk_ek_hizmet_ids
        from apps.odeme_takip.application.services.sozlesme_erisim_sync import (
            _desired_from_contract, _snapshot_for,
        )
        coaching_service_ids = set(_kocluk_ek_hizmet_ids())
        expected_contract_coaching_ids = set()
        granting_contracts = Sozlesme.objects.filter(
            ogrenci_id__in=scoped_student_ids,
            durum__in=(
                SozlesmeDurum.AKTIF,
                SozlesmeDurum.TAMAMLANDI,
                SozlesmeDurum.DONDURULMUS,
            ),
        )
        if egitim_yili_id:
            granting_contracts = granting_contracts.filter(
                egitim_yili_id=egitim_yili_id,
            )
        for contract in granting_contracts.prefetch_related('kalemler'):
            _packages, services = _desired_from_contract(
                contract, _snapshot_for(contract, False),
            )
            if coaching_service_ids.intersection(services):
                expected_contract_coaching_ids.add(contract.ogrenci_id)
        eksik_canli_erisim_ids = expected_contract_coaching_ids - eligible_ids

        open_assignments = list(
            CoachStudentAssignment.objects.filter(
                student_id__in=scoped_student_ids,
                end_date__isnull=True,
            ).select_related('student', 'coach', 'coach__teacher')
        )
        open_student_ids = {a.student_id for a in open_assignments}

        non_draft_contract_student_ids = set(
            Sozlesme.objects.filter(
                ogrenci_id__in=scoped_student_ids,
            ).exclude(durum=SozlesmeDurum.TASLAK).values_list('ogrenci_id', flat=True)
        )

        # 1. Hakkı var ama açık ataması yok ve son kapanan ataması GECERLI_SOZLESME_YOK
        dropped_candidates = eligible_ids - open_student_ids
        hakki_var_atamasi_dusmus = []
        if dropped_candidates:
            closed_qs = (
                CoachStudentAssignment.objects.filter(
                    student_id__in=dropped_candidates,
                    end_date__isnull=False,
                )
                .select_related('student', 'coach', 'coach__teacher')
                .order_by('student_id', '-end_date', '-id')
            )
            seen_students = set()
            for a in closed_qs:
                if a.student_id in seen_students:
                    continue
                seen_students.add(a.student_id)
                if a.end_reason != CoachStudentAssignment.EndReason.GECERLI_SOZLESME_YOK:
                    continue
                hakki_var_atamasi_dusmus.append({
                    'ogrenci_id': a.student_id,
                    'ogrenci_ad': a.student.tam_ad,
                    'son_atama_id': a.id,
                    'son_koc_id': a.coach_id,
                    'son_koc_ad': str(a.coach),
                    'end_date': a.end_date.isoformat() if a.end_date else None,
                    'end_reason': a.end_reason,
                })

        # 2. Taslak dışı sözleşmesi var, koçluk hakkı yok ama açık ataması var
        hakki_yok_atamasi_acik = []
        stale_assignment_objs = []
        for a in open_assignments:
            if a.student_id in eligible_ids:
                continue
            if a.student_id in expected_contract_coaching_ids:
                continue
            if a.student_id not in non_draft_contract_student_ids:
                continue
            stale_assignment_objs.append(a)
            hakki_yok_atamasi_acik.append({
                'assignment_id': a.id,
                'ogrenci_id': a.student_id,
                'ogrenci_ad': a.student.tam_ad,
                'koc_id': a.coach_id,
                'koc_ad': str(a.coach),
                'is_primary': a.is_primary,
            })

        islem_id = uuid.uuid4().hex
        closed_count = 0
        journal = []

        if apply_changes and close_stale and stale_assignment_objs:
            today = timezone.localdate()
            stale_ids = [a.id for a in stale_assignment_objs]
            with transaction.atomic():
                locked_assignments = list(
                    CoachStudentAssignment.objects.select_for_update()
                    .filter(id__in=stale_ids, end_date__isnull=True)
                    .select_related('student', 'coach')
                    .order_by('id')
                )
                affected_students = set()
                for a in locked_assignments:
                    once = {
                        'assignment_id': a.id,
                        'student_id': a.student_id,
                        'coach_id': a.coach_id,
                        'end_date': a.end_date.isoformat() if a.end_date else None,
                        'end_reason': a.end_reason,
                    }
                    journal.append({
                        'islem_id': islem_id,
                        'once': once,
                        'sonra': {
                            'assignment_id': a.id,
                            'student_id': a.student_id,
                            'coach_id': a.coach_id,
                            'end_date': today.isoformat(),
                            'end_reason': CoachStudentAssignment.EndReason.GECERLI_SOZLESME_YOK,
                        },
                    })
                # DB değişikliklerinden önce kalıcı bir "prepared" journal bulunur.
                # Sonraki DB hatasında dosya prepared kalır ve uygulanmış sayılmaz.
                _write_journal(journal_file, {
                    'durum': 'prepared',
                    'islem_id': islem_id,
                    'degisiklikler': journal,
                })
                for a in locked_assignments:
                    a.end_date = today
                    a.end_reason = CoachStudentAssignment.EndReason.GECERLI_SOZLESME_YOK
                    a.save(update_fields=['end_date', 'end_reason'])
                    closed_count += 1
                    affected_students.add(a.student_id)
                for sid in affected_students:
                    sync_student_assigned_coach(sid)

            try:
                _write_journal(journal_file, {
                    'durum': 'committed',
                    'islem_id': islem_id,
                    'degisiklikler': journal,
                })
            except OSError as exc:
                self.stderr.write(
                    self.style.WARNING(
                        f'DB işlemi tamamlandı; journal prepared durumda kaldı: {exc}'
                    )
                )

        payload = {
            'salt_okunur': not apply_changes,
            'islem_id': islem_id,
            'filtre': {
                'kurum_id': kurum_id,
                'sube_id': sube_id,
                'egitim_yili_id': egitim_yili_id,
            },
            'ozet': {
                'hakki_var_atamasi_dusmus_sayisi': len(hakki_var_atamasi_dusmus),
                'hakki_yok_atamasi_acik_sayisi': len(hakki_yok_atamasi_acik),
                'kapatilan_atama_sayisi': closed_count,
                'eksik_canli_kocluk_erisimi_sayisi': len(eksik_canli_erisim_ids),
            },
            'hakki_var_atamasi_dusmus': hakki_var_atamasi_dusmus,
            'hakki_yok_atamasi_acik': hakki_yok_atamasi_acik,
            'eksik_canli_kocluk_erisimi': sorted(eksik_canli_erisim_ids),
        }
        self.stdout.write(json.dumps(payload, ensure_ascii=False, indent=2))

"""
Kütüphane Service
Business logic layer following Service Pattern
"""
import logging
from typing import List, Optional, Dict, Any
from datetime import date, datetime, timedelta
from django.db import IntegrityError, transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

from apps.kutuphane.infrastructure.repository import (
    LibraryRepository, SeatRepository, LockerRepository,
    SessionDefinitionRepository, SeatAssignmentRepository,
    LockerAssignmentRepository, AttendanceRepository,
    TemporarySeatingRepository,
    AuditLogRepository,
    SubeDersProgramiRepository, DersProgramiSablonuRepository, OgrenciIzinRepository
)
from apps.kutuphane.domain.models import (
    Library, Seat, Locker, SeatAssignment, LockerAssignment,
    AttendanceSession, AttendanceRecord, TemporarySeating,
    SubeDersProgrami, DersProgramiSablonu, OgrenciIzin,
    SeatStatus, LockerStatus, AssignmentStatus,
    AttendanceSessionStatus, TemporarySeatingStatus,
    LibraryStatus, AuditAction, AttendanceStatus,
    AttendanceType, ExemptionType, SessionCode,
    IzinTekrarModu, IzinSebepKodu,
)


class LibraryService:
    """Kütüphane Salonu iş mantığı"""

    def __init__(self):
        self.repo = LibraryRepository()

    def list_libraries(self, kurum_id: int, sube_id: int) -> list:
        return list(self.repo.get_with_stats(kurum_id, sube_id))

    def get_library(self, library_id) -> Optional[Library]:
        return self.repo.get_by_id(library_id)

    @transaction.atomic
    def create_library(self, kurum_id: int, sube_id: int, data: dict, user_id: int) -> Library:
        self._validate_library_data(kurum_id, sube_id, data)
        data['kurum_id'] = kurum_id
        data['sube_id'] = sube_id
        data['created_by'] = user_id
        library = self.repo.create(data)
        AuditLogRepository.create({
            'entity_type': 'Library',
            'entity_id': library.id,
            'action': AuditAction.CREATE,
            'new_values': data,
            'performed_by': user_id,
            'description': f"Kütüphane '{library.ad}' oluşturuldu"
        })
        return library

    @transaction.atomic
    def update_library(self, library_id, data: dict, user_id: int) -> Optional[Library]:
        library = self.repo.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        self._validate_library_data(library.kurum_id, library.sube_id, data, exclude_id=library_id)

        # Kapasite düşürme kontrolü
        if 'kapasite' in data:
            aktif_masa = SeatRepository.count_active(library_id)
            if data['kapasite'] < aktif_masa:
                raise ValueError(
                    f"Aktif masa sayısı ({aktif_masa}) yeni kapasiteden ({data['kapasite']}) büyük"
                )

        old_values = {
            'ad': library.ad, 'kod': library.kod,
            'durum': library.durum, 'kapasite': library.kapasite
        }

        updated = self.repo.update(library_id, data)
        AuditLogRepository.create({
            'entity_type': 'Library',
            'entity_id': library_id,
            'action': AuditAction.UPDATE,
            'old_values': old_values,
            'new_values': data,
            'performed_by': user_id,
            'description': f"Kütüphane '{library.ad}' güncellendi"
        })
        return updated

    @transaction.atomic
    def delete_library(self, library_id, user_id: int) -> bool:
        library = self.repo.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        # Bağımlılık kontrolü
        aktif_masa_atama = SeatAssignmentRepository.count_active(library_id)
        if aktif_masa_atama > 0:
            raise ValueError(f"{aktif_masa_atama} aktif masa ataması var, silinemez")

        open_sessions = AttendanceRepository.get_open_sessions(library_id)
        if open_sessions.exists():
            raise ValueError("Devam eden yoklama oturumu var, silinemez")

        result = self.repo.soft_delete(library_id)
        AuditLogRepository.create({
            'entity_type': 'Library',
            'entity_id': library_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"Kütüphane '{library.ad}' silindi"
        })
        return result

    @transaction.atomic
    def change_status(self, library_id, new_status: str, user_id: int) -> Library:
        library = self.repo.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        old_status = library.durum

        # ACTIVE → INACTIVE ise açık oturum kontrolü
        if new_status == LibraryStatus.INACTIVE:
            open_sessions = AttendanceRepository.get_open_sessions(library_id)
            if open_sessions.exists():
                raise ValueError("Aktif yoklama oturumu var, pasife alınamaz")

        updated = self.repo.update(library_id, {'durum': new_status})
        AuditLogRepository.create({
            'entity_type': 'Library',
            'entity_id': library_id,
            'action': AuditAction.STATUS_CHANGE,
            'old_values': {'durum': old_status},
            'new_values': {'durum': new_status},
            'performed_by': user_id,
            'description': f"Durum değişikliği: {old_status} → {new_status}"
        })
        return updated

    def get_dashboard_stats(self, kurum_id: int, sube_id: int) -> dict:
        """Dashboard KPI verileri"""
        libraries = self.repo.get_with_stats(kurum_id, sube_id)
        toplam_salon = libraries.count()
        aktif_salon = libraries.filter(durum='ACTIVE').count()
        toplam_masa = sum(getattr(l, 'toplam_masa', 0) for l in libraries)
        dolu_masa = sum(getattr(l, 'dolu_masa', 0) for l in libraries)
        aktif_atama_toplam = sum(getattr(l, 'aktif_atama', 0) for l in libraries)
        doluluk = round((dolu_masa / toplam_masa * 100), 1) if toplam_masa > 0 else 0

        # Dolap istatistikleri (şube bazlı)
        toplam_dolap = Locker.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, is_deleted=False,
        ).count()
        dolu_dolap = Locker.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, is_deleted=False,
            durum=LockerStatus.ASSIGNED,
        ).count()
        musait_dolap = Locker.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, is_deleted=False,
            durum=LockerStatus.AVAILABLE,
        ).count()

        gecici_oturma = TemporarySeating.objects.filter(
            library__kurum_id=kurum_id,
            library__sube_id=sube_id,
            library__is_deleted=False,
            durum=TemporarySeatingStatus.ACTIVE
        ).count()

        toplam_kapasite = sum(l.kapasite for l in libraries)

        return {
            'toplam_salon': toplam_salon,
            'aktif_salon': aktif_salon,
            'toplam_masa': toplam_masa,
            'dolu_masa': dolu_masa,
            'toplam_dolap': toplam_dolap,
            'dolu_dolap': dolu_dolap,
            'musait_dolap': musait_dolap,
            'gecici_oturma': gecici_oturma,
            'doluluk_orani': doluluk,
            'aktif_atama': aktif_atama_toplam,
            'toplam_kapasite': toplam_kapasite,
            'salonlar': [
                {
                    'id': str(l.id),
                    'ad': l.ad,
                    'kod': l.kod,
                    'durum': l.durum,
                    'kapasite': l.kapasite,
                    'toplam_masa': getattr(l, 'toplam_masa', 0),
                    'aktif_masa': getattr(l, 'toplam_masa', 0) - getattr(l, 'arizali_masa', 0),
                    'aktif_atama': getattr(l, 'aktif_atama', 0),
                    'dolu_masa': getattr(l, 'dolu_masa', 0),
                    'bos_masa': getattr(l, 'bos_masa', 0),
                    'doluluk_orani': round(
                        (getattr(l, 'aktif_atama', 0) / max(getattr(l, 'toplam_masa', 0), 1) * 100), 1
                    ) if getattr(l, 'toplam_masa', 0) > 0 else 0,
                }
                for l in libraries
            ]
        }

    def _validate_library_data(self, kurum_id: int, sube_id: int, data: dict, exclude_id=None):
        if 'ad' in data and not data['ad'].strip():
            raise ValueError("Salon adı boş olamaz")
        if 'kod' in data and not data['kod'].strip():
            raise ValueError("Salon kodu boş olamaz")
        if 'kapasite' in data and data['kapasite'] < 1:
            raise ValueError("Kapasite en az 1 olmalıdır")

        if 'kod' in data:
            if self.repo.exists_by_kod(kurum_id, sube_id, data['kod'], exclude_id):
                raise ValueError(f"Bu salon kodu zaten kullanılıyor: {data['kod']}")
        if 'ad' in data:
            if self.repo.exists_by_ad(kurum_id, sube_id, data['ad'], exclude_id):
                raise ValueError(f"Bu salon adı zaten kullanılıyor: {data['ad']}")

        if 'dolap_var_mi' in data and data['dolap_var_mi']:
            dolap_sayisi = data.get('dolap_sayisi', 0)
            if dolap_sayisi < 1:
                raise ValueError("Dolap alanı açıksa dolap sayısı belirtilmelidir")

        # Çalışma saatleri validasyonu
        if 'calisma_saatleri' in data and data['calisma_saatleri']:
            hours = data['calisma_saatleri']
            has_open_day = False
            for day, info in hours.items():
                if info.get('is_open'):
                    has_open_day = True
                    if info.get('close') and info.get('open'):
                        if info['close'] <= info['open']:
                            raise ValueError(f"{day}: Kapanış saati açılıştan sonra olmalıdır")
            if not has_open_day:
                raise ValueError("En az bir gün açık olmalıdır")


class SeatService:
    """Masa iş mantığı"""

    def __init__(self):
        self.repo = SeatRepository()

    def list_seats(self, library_id) -> list:
        return list(self.repo.get_with_assignments(library_id))

    def get_seat(self, seat_id) -> Optional[Seat]:
        return self.repo.get_by_id(seat_id)

    @transaction.atomic
    def create_seat(self, library_id, data: dict, user_id: int) -> Seat:
        library = LibraryRepository.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")
        if library.durum == LibraryStatus.INACTIVE:
            raise ValueError("Kütüphane aktif değil, masa eklenemez")

        # Kapasite kontrolü
        current_count = self.repo.count_active(library_id)
        if current_count >= library.kapasite:
            raise ValueError(f"Kapasite dolu ({current_count}/{library.kapasite})")

        # Numara benzersizlik
        if self.repo.exists_by_no(library_id, data.get('masa_no', '')):
            raise ValueError(f"Bu masa numarası zaten mevcut: {data['masa_no']}")

        data['library_id'] = library_id
        seat = self.repo.create(data)
        AuditLogRepository.create({
            'entity_type': 'Seat',
            'entity_id': seat.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Masa {seat.masa_no} oluşturuldu"
        })
        return seat

    @transaction.atomic
    def bulk_create_seats(self, library_id, prefix: str, start: int, count: int,
                          defaults: dict, user_id: int) -> dict:
        library = LibraryRepository.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        current_count = self.repo.count_active(library_id)
        remaining = library.kapasite - current_count
        if count > remaining:
            raise ValueError(f"Kapasite aşılıyor. Maks {remaining} masa eklenebilir")

        created = []
        skipped = []
        for i in range(count):
            no = f"{prefix}{start + i:02d}"
            if self.repo.exists_by_no(library_id, no):
                skipped.append(no)
                continue
            seat_data = {**defaults, 'library_id': library_id, 'masa_no': no}
            created.append(seat_data)

        if created:
            seats = self.repo.bulk_create(created)
            AuditLogRepository.create({
                'entity_type': 'Seat',
                'entity_id': library_id,
                'action': AuditAction.CREATE,
                'performed_by': user_id,
                'description': f"{len(seats)} masa toplu oluşturuldu"
            })

        return {
            'created_count': len(created),
            'skipped_count': len(skipped),
            'skipped_numbers': skipped
        }

    @transaction.atomic
    def update_seat(self, seat_id, data: dict, user_id: int) -> Optional[Seat]:
        seat = self.repo.get_by_id(seat_id)
        if not seat:
            raise ValueError("Masa bulunamadı")

        if 'masa_no' in data and data['masa_no'] != seat.masa_no:
            if self.repo.exists_by_no(seat.library_id, data['masa_no'], exclude_id=seat_id):
                raise ValueError(f"Bu masa numarası zaten mevcut: {data['masa_no']}")

        updated = self.repo.update(seat_id, data)
        AuditLogRepository.create({
            'entity_type': 'Seat',
            'entity_id': seat_id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Masa {seat.masa_no} güncellendi"
        })
        return updated

    @transaction.atomic
    def change_seat_status(self, seat_id, new_status: str, user_id: int) -> Seat:
        seat = self.repo.get_by_id(seat_id)
        if not seat:
            raise ValueError("Masa bulunamadı")

        old_status = seat.durum
        # OUT_OF_SERVICE yaparken aktif atama kontrolü
        if new_status == SeatStatus.OUT_OF_SERVICE:
            if SeatAssignmentRepository.has_active_for_seat(seat_id):
                raise ValueError("Bu masada aktif atama var, önce yer değiştirme yapılmalı")

        updated = self.repo.update(seat_id, {'durum': new_status})
        AuditLogRepository.create({
            'entity_type': 'Seat',
            'entity_id': seat_id,
            'action': AuditAction.STATUS_CHANGE,
            'old_values': {'durum': old_status},
            'new_values': {'durum': new_status},
            'performed_by': user_id,
            'description': f"Masa {seat.masa_no} durumu: {old_status} → {new_status}"
        })
        return updated

    @transaction.atomic
    def delete_seat(self, seat_id, user_id: int) -> bool:
        seat = self.repo.get_by_id(seat_id)
        if not seat:
            raise ValueError("Masa bulunamadı")
        if SeatAssignmentRepository.has_active_for_seat(seat_id):
            raise ValueError("Aktif atama var, silinemez")

        result = self.repo.soft_delete(seat_id)
        AuditLogRepository.create({
            'entity_type': 'Seat',
            'entity_id': seat_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"Masa {seat.masa_no} silindi"
        })
        return result


class LockerService:
    """Dolap iş mantığı — Kurum bazlı"""

    def __init__(self):
        self.repo = LockerRepository()

    def list_lockers(self, kurum_id: int, sube_id: int) -> list:
        return list(self.repo.get_all(kurum_id, sube_id))

    def get_locker(self, locker_id) -> Optional[Locker]:
        return self.repo.get_by_id(locker_id)

    @transaction.atomic
    def create_locker(self, kurum_id: int, sube_id: int, data: dict, user_id: int) -> Locker:
        data['kurum_id'] = kurum_id
        data['sube_id'] = sube_id
        locker = self.repo.create(data)
        AuditLogRepository.create({
            'entity_type': 'Locker',
            'entity_id': locker.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Dolap {locker.dolap_no} oluşturuldu"
        })
        return locker

    @transaction.atomic
    def delete_locker(self, locker_id, user_id: int) -> bool:
        locker = self.repo.get_by_id(locker_id)
        if not locker:
            raise ValueError("Dolap bulunamadı")
        if LockerAssignmentRepository.has_active_for_locker(locker_id):
            raise ValueError("Aktif dolap ataması var, silinemez")

        result = self.repo.soft_delete(locker_id)
        AuditLogRepository.create({
            'entity_type': 'Locker',
            'entity_id': locker_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"Dolap {locker.dolap_no} silindi"
        })
        return result


class AssignmentService:
    """Masa & Dolap Atama iş mantığı"""

    @staticmethod
    def _require_kutuphane_hizmeti(ogrenci_id, *, kurum_id, sube_id, egitim_yili_id=None):
        """Yeni atama yalnızca güncel kütüphane hizmeti olan öğrenciye yapılır.

        Mevcut atama ve geçmiş yoklama bu kontrolden geçmez; hizmet kalkınca
        masa kendiliğinden silinmez.
        """
        from apps.ogrenci.services.hizmet_erisim import student_has_hizmet_turu

        if student_has_hizmet_turu(
            ogrenci_id,
            'kutuphane',
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
        ):
            return
        raise ValueError(
            'Bu öğrencinin seçili eğitim yılında kütüphane hizmeti yok. '
            'Atama için önce sözleşmeye kütüphane hizmeti eklenmeli.'
        )

    @transaction.atomic
    def create_seat_assignment(self, data: dict, user_id: int) -> SeatAssignment:
        seat = SeatRepository.get_by_id(data['seat_id'])
        if not seat:
            raise ValueError("Masa bulunamadı")
        if seat.durum != SeatStatus.AVAILABLE:
            raise ValueError(f"Masa müsait değil (durum: {seat.get_durum_display()})")

        self._require_kutuphane_hizmeti(
            data['ogrenci_id'],
            kurum_id=seat.library.kurum_id,
            sube_id=seat.library.sube_id,
            egitim_yili_id=data.pop('egitim_yili_id', None),
        )

        # Aynı masada aktif atama kontrolü
        if SeatAssignmentRepository.has_active_for_seat(data['seat_id']):
            raise ValueError("Bu masada zaten aktif bir atama var")

        # Öğrenci tekrar atama kontrolü — tüm salonlarda (öğrenci yalnızca 1 masa atanabilir)
        existing = SeatAssignmentRepository.get_active_by_student(
            data['ogrenci_id']
        )
        if existing:
            salon_adi = existing.library.ad if existing.library else ''
            raise ValueError(f"Bu öğrencinin zaten aktif masa ataması var: {salon_adi} — Masa {existing.seat.masa_no}")

        data['atayan_id'] = user_id
        assignment = SeatAssignmentRepository.create(data)

        # Masa durumunu OCCUPIED yap
        SeatRepository.update(data['seat_id'], {'durum': SeatStatus.OCCUPIED})

        AuditLogRepository.create({
            'entity_type': 'SeatAssignment',
            'entity_id': assignment.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Masa {seat.masa_no} → Öğrenci #{data['ogrenci_id']} atandı"
        })
        return assignment

    @transaction.atomic
    def end_seat_assignment(self, assignment_id, reason: str, user_id: int) -> SeatAssignment:
        assignment = SeatAssignmentRepository.get_by_id(assignment_id)
        if not assignment:
            raise ValueError("Atama bulunamadı")
        if assignment.durum != AssignmentStatus.ACTIVE:
            raise ValueError("Bu atama zaten sona ermiş")

        now = timezone.now()
        SeatAssignmentRepository.update(assignment_id, {
            'durum': AssignmentStatus.ENDED,
            'sonlandiran_id': user_id,
            'sonlanma_tarihi': now,
            'sonlanma_sebebi': reason
        })

        # Masa durumunu AVAILABLE yap
        SeatRepository.update(assignment.seat_id, {'durum': SeatStatus.AVAILABLE})

        AuditLogRepository.create({
            'entity_type': 'SeatAssignment',
            'entity_id': assignment_id,
            'action': AuditAction.STATUS_CHANGE,
            'performed_by': user_id,
            'description': f"Masa {assignment.seat.masa_no} ataması sonlandırıldı: {reason}"
        })
        assignment.refresh_from_db()
        return assignment

    @transaction.atomic
    def create_locker_assignment(self, data: dict, user_id: int) -> LockerAssignment:
        locker = LockerRepository.get_by_id(data['locker_id'])
        if not locker:
            raise ValueError("Dolap bulunamadı")
        if locker.durum != LockerStatus.AVAILABLE:
            raise ValueError(f"Dolap müsait değil (durum: {locker.get_durum_display()})")

        self._require_kutuphane_hizmeti(
            data['ogrenci_id'],
            kurum_id=locker.kurum_id,
            sube_id=locker.sube_id,
            egitim_yili_id=data.pop('egitim_yili_id', None),
        )

        if LockerAssignmentRepository.has_active_for_locker(data['locker_id']):
            raise ValueError("Bu dolapta zaten aktif bir atama var")

        # Öğrenci tekrar atama kontrolü — her öğrenci yalnızca 1 dolap atanabilir
        existing_locker = LockerAssignmentRepository.get_active_by_student(data['ogrenci_id'])
        if existing_locker:
            raise ValueError(f"Bu öğrencinin zaten aktif dolap ataması var: Dolap {existing_locker.locker.dolap_no}")

        data['kurum_id'] = locker.kurum_id
        data['atayan_id'] = user_id
        assignment = LockerAssignmentRepository.create(data)

        LockerRepository.update(data['locker_id'], {'durum': LockerStatus.ASSIGNED})

        AuditLogRepository.create({
            'entity_type': 'LockerAssignment',
            'entity_id': assignment.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Dolap {locker.dolap_no} → Öğrenci #{data['ogrenci_id']} atandı"
        })
        return assignment

    @transaction.atomic
    def toggle_locker_key(self, assignment_id, user_id: int) -> LockerAssignment:
        """Anahtar verildi / geri alındı — audit ile."""
        assignment = LockerAssignmentRepository.get_by_id(assignment_id)
        if not assignment:
            raise ValueError("Atama bulunamadı")
        if assignment.durum != AssignmentStatus.ACTIVE:
            raise ValueError("Bu atama aktif değil")

        old_val = bool(assignment.anahtar_verildi)
        new_val = not old_val
        LockerAssignmentRepository.update(assignment_id, {'anahtar_verildi': new_val})

        dolap_no = assignment.locker.dolap_no if assignment.locker else '?'
        AuditLogRepository.create({
            'entity_type': 'LockerAssignment',
            'entity_id': assignment_id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'old_values': {'anahtar_verildi': old_val},
            'new_values': {'anahtar_verildi': new_val},
            'description': (
                f"Dolap {dolap_no} anahtar "
                f"{'verildi' if new_val else 'geri alındı'} "
                f"(öğrenci #{assignment.ogrenci_id})"
            ),
        })
        assignment.refresh_from_db()
        return assignment

    @transaction.atomic
    def end_locker_assignment(self, assignment_id, user_id: int) -> LockerAssignment:
        assignment = LockerAssignmentRepository.get_by_id(assignment_id)
        if not assignment:
            raise ValueError("Atama bulunamadı")
        if assignment.durum != AssignmentStatus.ACTIVE:
            raise ValueError("Bu atama zaten sona ermiş")

        # Depozit iade uyarısı
        warnings = []
        if assignment.depozit_odendi > 0 and not assignment.depozit_iade_edildi:
            warnings.append("Depozit henüz iade edilmedi")

        had_key = bool(assignment.anahtar_verildi)
        update_fields = {'durum': AssignmentStatus.ENDED}
        if had_key:
            update_fields['anahtar_verildi'] = False

        LockerAssignmentRepository.update(assignment_id, update_fields)
        LockerRepository.update(assignment.locker_id, {'durum': LockerStatus.AVAILABLE})

        dolap_no = assignment.locker.dolap_no if assignment.locker else '?'
        if had_key:
            AuditLogRepository.create({
                'entity_type': 'LockerAssignment',
                'entity_id': assignment_id,
                'action': AuditAction.UPDATE,
                'performed_by': user_id,
                'old_values': {'anahtar_verildi': True},
                'new_values': {'anahtar_verildi': False},
                'description': (
                    f"Dolap {dolap_no} anahtar teslim alındı "
                    f"(atama sonlandırma, öğrenci #{assignment.ogrenci_id})"
                ),
            })

        AuditLogRepository.create({
            'entity_type': 'LockerAssignment',
            'entity_id': assignment_id,
            'action': AuditAction.STATUS_CHANGE,
            'performed_by': user_id,
            'description': f"Dolap {dolap_no} ataması sonlandırıldı"
        })
        assignment.refresh_from_db()
        return assignment


def _active_seat_assignments_for_library(library_id):
    """Aktif masa atamaları — pasif öğrenciler hariç."""
    from apps.ogrenci.domain.models import Ogrenci

    qs = SeatAssignment.objects.filter(
        library_id=library_id,
        durum=AssignmentStatus.ACTIVE,
    ).select_related('seat')
    ogrenci_ids = list(qs.values_list('ogrenci_id', flat=True))
    if not ogrenci_ids:
        return qs.none()
    active_ids = Ogrenci.objects.filter(
        id__in=ogrenci_ids, aktif_mi=True,
    ).values_list('id', flat=True)
    return qs.filter(ogrenci_id__in=active_ids)


class AttendanceService:
    """Yoklama iş mantığı"""

    @staticmethod
    def _izinli_ogrenciler_for_session(session) -> set[int]:
        try:
            return set(
                OgrenciIzinRepository.get_exempted_students_for_session(
                    kurum_id=session.library.kurum_id,
                    gun=session.tarih.weekday(),
                    periyot_kodu=session.periyot_kodu,
                    tarih=session.tarih,
                    library_id=session.library_id,
                )
            )
        except Exception:
            return set()

    def _apply_live_izin_to_records(self, session, records, *, persist: bool = False):
        """Güncel izin tanımlarını yoklama kayıtlarına yansıtır.

        Yeni izinli öğrenciyi EXCUSED yapar. Daha önce izinli işaretlenmiş
        kaydın elle değiştirilmiş durumunu ezmez.
        """
        izinli_ogrenciler = self._izinli_ogrenciler_for_session(session)
        updated = []
        for record in records:
            is_izinli = record.ogrenci_id in izinli_ogrenciler
            changed = False
            if is_izinli:
                if not record.izinli_mi:
                    record.izinli_mi = True
                    record.durum = AttendanceStatus.EXCUSED
                    changed = True
            elif record.izinli_mi:
                record.izinli_mi = False
                changed = True
            if changed and persist:
                record.save(update_fields=['izinli_mi', 'durum'])
            updated.append(record)
        return updated

    @staticmethod
    def sync_izin_for_open_sessions(ogrenci_id: int, kurum_id: int):
        """İzin değişikliğinden sonra bugün ve sonraki oturumlardaki öğrenci kaydını günceller."""
        open_sessions = AttendanceSession.objects.filter(
            tarih__gte=timezone.localdate(),
            library__kurum_id=kurum_id,
        ).select_related('library')
        service = AttendanceService()
        for session in open_sessions:
            records = list(
                AttendanceRecord.objects.filter(
                    attendance_session_id=session.id,
                    ogrenci_id=ogrenci_id,
                )
            )
            if records:
                service._apply_live_izin_to_records(session, records, persist=True)

    @transaction.atomic
    def open_session(self, library_id, periyot_kodu: str, tarih: date, user_id: int,
                     yoklama_tipi: str = 'PERIOD', ders_no: int = None,
                     sube_ders_programi_id=None):
        """
        Yoklama oturumu aç.
        periyot_kodu: 'MORNING', 'AFTERNOON', 'EVENING' vb.
        yoklama_tipi: 'PERIOD' veya 'LESSON'
        ders_no: Ders bazlı yoklama ise ders numarası
        """
        # Çift oturum kontrolü
        if yoklama_tipi == 'PERIOD':
            if AttendanceRepository.session_exists(library_id, periyot_kodu, tarih):
                raise ValueError("Bu tarih ve periyot için zaten yoklama var")
        else:
            if ders_no is None:
                raise ValueError("Ders bazlı yoklama için ders numarası gereklidir")
            if AttendanceRepository.session_exists(library_id, periyot_kodu, tarih, ders_no):
                raise ValueError(f"Bu tarih, periyot ve {ders_no}. ders için zaten yoklama var")

        session_data = {
            'library_id': library_id,
            'periyot_kodu': periyot_kodu,
            'tarih': tarih,
            'acan_id': user_id,
            'yoklama_tipi': yoklama_tipi,
        }
        if yoklama_tipi == 'LESSON':
            session_data['ders_no'] = ders_no
        if sube_ders_programi_id:
            session_data['sube_ders_programi_id'] = sube_ders_programi_id

        try:
            session = AttendanceRepository.create_session(session_data)
        except IntegrityError as exc:
            raise ValueError("Bu tarih ve periyot için zaten yoklama var") from exc

        # ─── Otomatik yoklama kayıtları oluştur ───
        # Bu salondaki aktif masa atamalarına sahip tüm öğrenciler için
        # varsayılan PRESENT (izinli ise EXCUSED) durumunda yoklama kaydı oluştur
        aktif_atamalar = _active_seat_assignments_for_library(library_id)

        # İzinli öğrenci listesini al
        library = session.library
        gun = tarih.weekday()
        izinli_ogrenciler = set()
        try:
            izinli_ogrenciler = set(
                OgrenciIzinRepository.get_exempted_students_for_session(
                    kurum_id=library.kurum_id,
                    gun=gun,
                    periyot_kodu=periyot_kodu,
                    tarih=tarih,
                    library_id=library_id
                )
            )
        except Exception:
            pass

        records_data = []
        for atama in aktif_atamalar:
            is_izinli = atama.ogrenci_id in izinli_ogrenciler
            records_data.append({
                'attendance_session_id': session.id,
                'ogrenci_id': atama.ogrenci_id,
                'seat_id': atama.seat_id,
                'durum': AttendanceStatus.EXCUSED if is_izinli else AttendanceStatus.PRESENT,
                'izinli_mi': is_izinli,
                'kaydeden_id': user_id,
            })

        if records_data:
            AttendanceRepository.bulk_create_records(records_data)

        PERIYOT_LABELS = {'MORNING': 'Sabah', 'AFTERNOON': 'Öğle', 'EVENING': 'Akşam', 'CUSTOM': 'Özel'}
        periyot_adi = PERIYOT_LABELS.get(periyot_kodu, periyot_kodu)
        AuditLogRepository.create({
            'entity_type': 'AttendanceSession',
            'entity_id': session.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Yoklama oturumu açıldı: {tarih} - {periyot_adi} "
                          f"{'Periyot' if yoklama_tipi == 'PERIOD' else f'{ders_no}. Ders'}"
                          f" ({len(records_data)} öğrenci)"
        })
        return session

    @transaction.atomic
    def open_all_lesson_sessions(self, library_id, periyot_kodu: str, tarih: date,
                                  sube_id: int, user_id: int) -> list:
        """
        Bir periyodun tüm dersleri için yoklama oturumlarını toplu aç.
        Şubenin ders programından ders sayısını alır.
        """
        # Ders programını al
        program = SubeDersProgramiRepository.get_by_sube(sube_id)
        if not program:
            raise ValueError(f"Şube #{sube_id} için aktif ders programı bulunamadı")

        gun = tarih.weekday()
        period_data = program.get_ders_saatleri_for_period(periyot_kodu, gun)
        ders_sayisi = period_data.get('ders_sayisi', len(period_data.get('dersler', [])))

        if ders_sayisi == 0:
            raise ValueError(f"Bu periyot ({periyot_kodu}) için ders tanımı bulunamadı")

        sessions = []
        for ders in range(1, ders_sayisi + 1):
            if not AttendanceRepository.session_exists(
                library_id, periyot_kodu, tarih, ders
            ):
                session = self.open_session(
                    library_id=library_id,
                    periyot_kodu=periyot_kodu,
                    tarih=tarih,
                    user_id=user_id,
                    yoklama_tipi='LESSON',
                    ders_no=ders,
                    sube_ders_programi_id=str(program.id)
                )
                sessions.append(session)

        return sessions

    @transaction.atomic
    def close_session(self, session_id, user_id: int):
        session = AttendanceRepository.get_session_by_id(session_id)
        if not session:
            raise ValueError("Yoklama oturumu bulunamadı")
        if session.durum != AttendanceSessionStatus.OPEN:
            raise ValueError("Bu oturum zaten kapalı")

        session.durum = AttendanceSessionStatus.CLOSED
        session.kapatan_id = user_id
        session.kapanis_zamani = timezone.now()
        session.save()

        AuditLogRepository.create({
            'entity_type': 'AttendanceSession',
            'entity_id': session.id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Yoklama oturumu kapatıldı: {session.tarih}"
        })
        return session

    @transaction.atomic
    def reopen_session(self, session_id, user_id: int):
        """Kapalı yoklama oturumunu tekrar aç."""
        session = AttendanceRepository.get_session_by_id(session_id)
        if not session:
            raise ValueError("Yoklama oturumu bulunamadı")
        if session.durum != AttendanceSessionStatus.CLOSED:
            raise ValueError("Sadece kapalı oturumlar tekrar açılabilir")

        session.durum = AttendanceSessionStatus.OPEN
        session.kapatan_id = None
        session.kapanis_zamani = None
        session.save()

        AuditLogRepository.create({
            'entity_type': 'AttendanceSession',
            'entity_id': session.id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Yoklama oturumu tekrar açıldı: {session.tarih}"
        })
        return session

    @transaction.atomic
    def record_attendance(self, session_id, records: list, user_id: int):
        """Toplu yoklama kaydet — izinli öğrencileri otomatik EXCUSED yapar"""
        session = AttendanceSession.objects.select_related('library').select_for_update(of=('self',)).filter(id=session_id).first()
        if not session:
            raise ValueError("Yoklama oturumu bulunamadı")
        if session.durum == AttendanceSessionStatus.CLOSED:
            raise ValueError("Kapalı yoklama oturumunda değişiklik yapılamaz. Önce oturumu yeniden açın.")

        # user_id None ise oturumu açan kişiyi kullan
        effective_user_id = user_id or session.acan_id

        # İzinli öğrenci listesini al
        library = session.library
        periyot_kodu = session.periyot_kodu
        gun = session.tarih.weekday()

        izinli_ogrenciler = set()
        if periyot_kodu:
            izinli_ogrenciler = set(
                OgrenciIzinRepository.get_exempted_students_for_session(
                    kurum_id=library.kurum_id,
                    gun=gun,
                    periyot_kodu=periyot_kodu,
                    tarih=session.tarih,
                    library_id=library.id
                )
            )

        # Mevcut kayıtları tek sorguda çek (N+1 önlemi + bildirim değişiklik tespiti)
        existing_map = {
            r.ogrenci_id: r
            for r in AttendanceRecord.objects.filter(attendance_session_id=session_id)
        }
        import copy
        old_records = {oid: copy.copy(r) for oid, r in existing_map.items()}
        valid_statuses = set(AttendanceStatus.values)

        def _parse_time(val):
            if val and isinstance(val, str):
                try:
                    from datetime import time as dt_time
                    parts = val.strip().split(':')
                    return dt_time(int(parts[0]), int(parts[1]))
                except (ValueError, IndexError):
                    return None
            return None if (val == '' or val is None) else val

        # İstemci JSON'undan sadece izinli alanlar yazılır (mass assignment engeli)
        ALLOWED_RECORD_FIELDS = ('durum', 'seat_id', 'giris_saati', 'cikis_saati', 'notlar')
        from apps.ogrenci.domain.models import Ogrenci
        from apps.kutuphane.domain.models import Seat

        incoming_sids = []
        incoming_seats = []
        for record_data in records:
            if not isinstance(record_data, dict):
                raise ValueError("Geçersiz yoklama kaydı.")
            oid = record_data.get('ogrenci_id')
            if oid is not None:
                incoming_sids.append(int(oid))
            seat_val = record_data.get('seat_id')
            if seat_val:
                incoming_seats.append(seat_val)
        valid_ogrenciler = set(
            Ogrenci.objects.filter(id__in=incoming_sids, kurum_id=library.kurum_id).values_list('id', flat=True)
        ) if incoming_sids else set()
        valid_seats = set(
            str(s) for s in Seat.objects.filter(id__in=incoming_seats, library_id=library.id).values_list('id', flat=True)
        ) if incoming_seats else set()

        # Mevcut kayıtları güncelle veya yeni oluştur
        saved_count = 0
        for record_data in records:
            ogrenci_id = record_data.get('ogrenci_id')
            if not ogrenci_id:
                continue
            ogrenci_id = int(ogrenci_id)
            if ogrenci_id not in valid_ogrenciler:
                raise ValueError(f"Öğrenci bu kuruma ait değil: {ogrenci_id}")
            durum = record_data.get('durum')
            if durum is not None and durum not in valid_statuses:
                raise ValueError(f"Geçersiz yoklama durumu: {durum}")

            cleaned = {k: record_data[k] for k in ALLOWED_RECORD_FIELDS if k in record_data}
            if cleaned.get('seat_id') and str(cleaned['seat_id']) not in valid_seats:
                raise ValueError("Masa bu salona ait değil.")
            if 'notlar' in cleaned:
                cleaned['notlar'] = str(cleaned['notlar'] or '')[:200]
            cleaned['kaydeden_id'] = effective_user_id
            if 'giris_saati' in cleaned:
                cleaned['giris_saati'] = _parse_time(cleaned.get('giris_saati'))
            if 'cikis_saati' in cleaned:
                cleaned['cikis_saati'] = _parse_time(cleaned.get('cikis_saati'))
            cleaned['izinli_mi'] = ogrenci_id in izinli_ogrenciler

            existing = existing_map.get(ogrenci_id)
            if existing:
                update_fields = []
                for key, value in cleaned.items():
                    if hasattr(existing, key):
                        setattr(existing, key, value)
                        update_fields.append(key)
                if update_fields:
                    existing.save(update_fields=update_fields)
                saved_count += 1
            else:
                cleaned['ogrenci_id'] = ogrenci_id
                cleaned['attendance_session_id'] = session_id
                created = AttendanceRepository.create_record(cleaned)
                existing_map[ogrenci_id] = created
                saved_count += 1

        saved_records = list(existing_map.values())
        pending_notifications = []
        try:
            from apps.kutuphane.application.notification_service import AttendanceNotificationService

            pending_notifications = AttendanceNotificationService().detect_pending_after_save(
                session_id,
                old_records,
                saved_records,
            )
        except Exception:
            logger.exception('Yoklama bildirim tespiti başarısız session=%s', session_id)

        from apps.coaching.services.attendance_followup import schedule_library_followup

        schedule_library_followup(session_id)
        return {
            'records': AttendanceRepository.get_records(session_id),
            'saved': saved_count,
            'pending_notifications': pending_notifications,
        }

    def get_session_detail(self, session_id) -> dict:
        session = AttendanceRepository.get_session_by_id(session_id)
        if not session:
            return None
        records = AttendanceRepository.get_records(session_id)

        # Eğer hiç kayıt yoksa, aktif atamalardan oluştur
        if not records.exists():
            aktif_atamalar = _active_seat_assignments_for_library(session.library_id)

            # İzinli öğrenci listesini al
            izinli_ogrenciler = set()
            try:
                izinli_ogrenciler = set(
                    OgrenciIzinRepository.get_exempted_students_for_session(
                        kurum_id=session.library.kurum_id,
                        gun=session.tarih.weekday(),
                        periyot_kodu=session.periyot_kodu,
                        tarih=session.tarih,
                        library_id=session.library_id
                    )
                )
            except Exception:
                pass

            records_data = []
            for atama in aktif_atamalar:
                is_izinli = atama.ogrenci_id in izinli_ogrenciler
                records_data.append({
                    'attendance_session_id': session.id,
                    'ogrenci_id': atama.ogrenci_id,
                    'seat_id': atama.seat_id,
                    'durum': AttendanceStatus.EXCUSED if is_izinli else AttendanceStatus.PRESENT,
                    'izinli_mi': is_izinli,
                    'kaydeden_id': session.acan_id,
                })

            if records_data:
                AttendanceRepository.bulk_create_records(records_data)
                records = AttendanceRepository.get_records(session_id)

        records_list = list(records)
        if session.tarih >= timezone.localdate():
            records_list = self._apply_live_izin_to_records(session, records_list, persist=True)
        else:
            records_list = self._apply_live_izin_to_records(session, records_list, persist=False)

        return {
            'session': session,
            'records': records_list
        }

    def get_attendance_sheet_data(self, library_id, tarih: date, periyot_kodu=None) -> dict:
        """
        Yoklama kağıdı verisi — PDF/CSV/Excel export için (toplu sorgu, kronolojik sıra).
        """
        library = LibraryRepository.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        aktif_atamalar = list(
            _active_seat_assignments_for_library(library_id).select_related('seat').order_by('seat__masa_no')
        )
        if not aktif_atamalar:
            return {'library': library, 'tarih': tarih, 'students': [], 'sessions': []}

        session_filter = {'library_id': library_id, 'tarih': tarih}
        if periyot_kodu:
            session_filter['periyot_kodu'] = periyot_kodu

        period_order = {'MORNING': 0, 'AFTERNOON': 1, 'EVENING': 2, 'CUSTOM': 3}
        sessions = sorted(
            AttendanceSession.objects.select_related('library').filter(**session_filter),
            key=lambda s: (period_order.get(s.periyot_kodu, 99), s.ders_no or 0),
        )
        return self._build_sheet_payload(library, tarih, aktif_atamalar, sessions)

    def get_attendance_sheet_range(self, library_id, baslangic: date, bitis: date) -> dict:
        """Haftalık/aralık yoklama kağıdı verisi — tek istek, toplu sorgu."""
        library = LibraryRepository.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        aktif_atamalar = list(
            _active_seat_assignments_for_library(library_id).select_related('seat').order_by('seat__masa_no')
        )
        period_order = {'MORNING': 0, 'AFTERNOON': 1, 'EVENING': 2, 'CUSTOM': 3}
        sessions = sorted(
            AttendanceSession.objects.select_related('library').filter(
                library_id=library_id,
                tarih__gte=baslangic,
                tarih__lte=bitis,
            ),
            key=lambda s: (s.tarih, period_order.get(s.periyot_kodu, 99), s.ders_no or 0),
        )
        return self._build_sheet_payload(library, baslangic, aktif_atamalar, sessions)

    def _build_sheet_payload(self, library, tarih, aktif_atamalar, sessions) -> dict:
        from apps.ogrenci.domain.models import Ogrenci

        student_ids = [a.ogrenci_id for a in aktif_atamalar]
        name_map = {
            o['id']: f"{(o['ad'] or '').strip()} {(o['soyad'] or '').strip()}".strip()
            for o in Ogrenci.objects.filter(id__in=student_ids).values('id', 'ad', 'soyad')
        }
        session_ids = [s.id for s in sessions]
        records_map = {
            (r.attendance_session_id, r.ogrenci_id): r
            for r in AttendanceRecord.objects.filter(attendance_session_id__in=session_ids)
        } if session_ids else {}

        izinli_by_session = {
            s.id: self._izinli_ogrenciler_for_session(s)
            for s in sessions
        }

        students = []
        for atama in aktif_atamalar:
            yoklamalar = {}
            for session in sessions:
                record = records_map.get((session.id, atama.ogrenci_id))
                is_izinli = atama.ogrenci_id in izinli_by_session.get(session.id, set())
                if record:
                    durum = record.durum
                    izinli_mi = record.izinli_mi or is_izinli
                else:
                    durum = AttendanceStatus.EXCUSED if is_izinli else None
                    izinli_mi = is_izinli
                yoklamalar[str(session.id)] = {
                    'durum': durum,
                    'izinli_mi': izinli_mi,
                    'giris_saati': str(record.giris_saati)[:5] if record and record.giris_saati else None,
                    'cikis_saati': str(record.cikis_saati)[:5] if record and record.cikis_saati else None,
                }
            students.append({
                'ogrenci_id': atama.ogrenci_id,
                'ogrenci_adi': name_map.get(atama.ogrenci_id) or f"Öğrenci #{atama.ogrenci_id}",
                'masa_no': atama.seat.masa_no,
                'yoklamalar': yoklamalar,
            })

        return {
            'library': library,
            'tarih': tarih,
            'students': students,
            'sessions': sessions,
        }

    def _get_ogrenci_adi(self, ogrenci_id):
        try:
            from apps.ogrenci.domain.models import Ogrenci
            o = Ogrenci.objects.filter(id=ogrenci_id).values('ad', 'soyad').first()
            if o:
                return f"{o['ad'].strip()} {o['soyad'].strip()}"
        except Exception:
            pass
        return f"Öğrenci #{ogrenci_id}"


class SubeDersProgramiService:
    """Şube Ders Programı iş mantığı"""

    def __init__(self):
        self.repo = SubeDersProgramiRepository()

    def get_program_by_sube(self, sube_id: int) -> Optional[SubeDersProgrami]:
        return self.repo.get_by_sube(sube_id)

    def list_programs(self, kurum_id: int) -> list:
        return list(self.repo.get_aktif(kurum_id))

    def list_all_programs(self, kurum_id: int) -> list:
        return list(self.repo.get_all(kurum_id))

    @transaction.atomic
    def create_program(self, data: dict, user_id: int) -> SubeDersProgrami:
        """Yeni ders programı oluşturur. Aynı şubenin diğer programlarını pasife alır."""
        self._validate_program(data)

        # Mevcut aktif programı pasife al
        if data.get('aktif_mi', True):
            self.repo.deactivate_others(data['sube_id'])

        program = self.repo.create(data)

        AuditLogRepository.create({
            'entity_type': 'SubeDersProgrami',
            'entity_id': program.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Ders programı oluşturuldu: Şube #{data['sube_id']}"
        })
        return program

    @transaction.atomic
    def update_program(self, program_id, data: dict, user_id: int) -> Optional[SubeDersProgrami]:
        program = self.repo.get_by_id(program_id)
        if not program:
            raise ValueError("Ders programı bulunamadı")

        self._validate_program(data, is_update=True)

        # Aktife alınıyorsa diğerlerini pasife al
        if data.get('aktif_mi', False) and not program.aktif_mi:
            self.repo.deactivate_others(program.sube_id, exclude_id=program_id)

        updated = self.repo.update(program_id, data)

        AuditLogRepository.create({
            'entity_type': 'SubeDersProgrami',
            'entity_id': program_id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Ders programı güncellendi: Şube #{program.sube_id}"
        })
        return updated

    @transaction.atomic
    def delete_program(self, program_id, user_id: int) -> bool:
        program = self.repo.get_by_id(program_id)
        if not program:
            raise ValueError("Ders programı bulunamadı")

        # Bağlı yoklama oturumu kontrolü
        has_sessions = AttendanceSession.objects.filter(
            sube_ders_programi_id=program_id
        ).exists()
        if has_sessions:
            raise ValueError("Bu programa bağlı yoklama oturumları var, silinemez")

        result = self.repo.delete(program_id)

        AuditLogRepository.create({
            'entity_type': 'SubeDersProgrami',
            'entity_id': program_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"Ders programı silindi: Şube #{program.sube_id}"
        })
        return result

    def _validate_program(self, data: dict, is_update: bool = False):
        """Ders programı validasyonu"""
        from apps.kutuphane.ders_programi_utils import (
            derive_gun_bazli_aktiflik,
            is_v2_ders_saatleri,
            normalize_ders_saatleri,
            validate_gunluk_ders_saatleri,
        )

        ders_saatleri = data.get('ders_saatleri', {})
        gun_bazli = data.get('gun_bazli_aktiflik')

        if is_v2_ders_saatleri(ders_saatleri) or not ders_saatleri:
            gunluk = normalize_ders_saatleri(ders_saatleri, gun_bazli)
            if not is_update:
                validate_gunluk_ders_saatleri(gunluk)
            data['ders_saatleri'] = gunluk
            data['gun_bazli_aktiflik'] = derive_gun_bazli_aktiflik(gunluk)
            return

        if not is_update and not ders_saatleri:
            raise ValueError("En az bir periyot tanımlanmalıdır")

        for period_code, period_data in ders_saatleri.items():
            if period_code not in ['MORNING', 'AFTERNOON', 'EVENING', 'CUSTOM']:
                raise ValueError(f"Geçersiz periyot kodu: {period_code}")

            ders_sayisi = period_data.get('ders_sayisi', 0)
            if ders_sayisi < 1:
                raise ValueError(f"{period_code}: En az 1 ders tanımlanmalıdır")

            dersler = period_data.get('dersler', [])
            if len(dersler) != ders_sayisi:
                raise ValueError(
                    f"{period_code}: Ders sayısı ({ders_sayisi}) ile "
                    f"ders tanımı sayısı ({len(dersler)}) uyuşmuyor"
                )

            for i, ders in enumerate(dersler):
                if not ders.get('baslangic') or not ders.get('bitis'):
                    raise ValueError(f"{period_code}: {i+1}. ders için saat tanımı eksik")

                if ders['bitis'] <= ders['baslangic']:
                    raise ValueError(
                        f"{period_code}: {ders.get('ders_no', i+1)}. dersin bitiş saati "
                        f"başlangıçtan sonra olmalıdır"
                    )

        if gun_bazli:
            for gun_str, gun_info in gun_bazli.items():
                if not gun_str.isdigit() or int(gun_str) not in range(7):
                    raise ValueError(f"Geçersiz gün: {gun_str} (0-6 arası olmalı)")


class DersProgramiSablonuService:
    """Adlandırılmış ders programı şablonları iş mantığı"""

    def __init__(self):
        self.repo = DersProgramiSablonuRepository()

    def list_sablonlar(self, kurum_id: int) -> list:
        return list(self.repo.get_all(kurum_id))

    @staticmethod
    def _clean(kurum_id: int, data: dict, *, exclude_id=None) -> dict:
        """Adı ve program JSON'unu normalize eder; ad çakışmasını engeller."""
        from apps.kutuphane.ders_programi_utils import (
            derive_gun_bazli_aktiflik,
            normalize_ders_saatleri,
        )

        cleaned: dict = {}
        if 'ad' in data:
            ad = (data.get('ad') or '').strip()
            if not ad:
                raise ValueError("Şablon adı zorunludur")
            if len(ad) > 100:
                raise ValueError("Şablon adı en fazla 100 karakter olabilir")
            mevcut = DersProgramiSablonuRepository.get_by_ad(kurum_id, ad)
            if mevcut and mevcut.id != exclude_id:
                raise ValueError(f"'{ad}' adında bir şablon zaten var")
            cleaned['ad'] = ad
        if 'aciklama' in data:
            cleaned['aciklama'] = (data.get('aciklama') or '').strip()[:255]
        if 'ders_saatleri' in data:
            gunluk = normalize_ders_saatleri(data.get('ders_saatleri') or {}, data.get('gun_bazli_aktiflik'))
            cleaned['ders_saatleri'] = gunluk
            cleaned['gun_bazli_aktiflik'] = derive_gun_bazli_aktiflik(gunluk)
        return cleaned

    @transaction.atomic
    def create_sablon(self, kurum_id: int, data: dict, user_id: int) -> DersProgramiSablonu:
        payload = self._clean(kurum_id, {'ad': data.get('ad'), **data})
        if not payload.get('ders_saatleri'):
            raise ValueError("Şablon için ders saatleri gereklidir")
        payload['kurum_id'] = kurum_id
        payload['olusturan_id'] = user_id
        sablon = self.repo.create(payload)

        AuditLogRepository.create({
            'entity_type': 'DersProgramiSablonu',
            'entity_id': sablon.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Ders programı şablonu oluşturuldu: {sablon.ad}",
        })
        return sablon

    @transaction.atomic
    def update_sablon(self, kurum_id: int, sablon_id, data: dict, user_id: int) -> DersProgramiSablonu:
        sablon = self.repo.get_by_id(sablon_id, kurum_id)
        if not sablon:
            raise ValueError("Şablon bulunamadı")

        payload = self._clean(kurum_id, data, exclude_id=sablon.id)
        if not payload:
            return sablon
        updated = self.repo.update(sablon.id, payload)

        AuditLogRepository.create({
            'entity_type': 'DersProgramiSablonu',
            'entity_id': sablon.id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Ders programı şablonu güncellendi: {updated.ad}",
        })
        return updated

    @transaction.atomic
    def delete_sablon(self, kurum_id: int, sablon_id, user_id: int) -> bool:
        sablon = self.repo.get_by_id(sablon_id, kurum_id)
        if not sablon:
            raise ValueError("Şablon bulunamadı")
        ad = sablon.ad
        result = self.repo.delete(sablon.id)

        AuditLogRepository.create({
            'entity_type': 'DersProgramiSablonu',
            'entity_id': sablon_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"Ders programı şablonu silindi: {ad}",
        })
        return result


class OgrenciIzinService:
    """Öğrenci İzin iş mantığı"""

    def __init__(self):
        self.repo = OgrenciIzinRepository()

    def list_izinler(
        self,
        kurum_id: int,
        ogrenci_id: int = None,
        library_id=None,
        include_inactive: bool = False,
    ) -> list:
        """İzinleri listeler"""
        if ogrenci_id:
            return list(self.repo.get_by_ogrenci(ogrenci_id, aktif_only=not include_inactive, kurum_id=kurum_id))
        if library_id:
            return list(self.repo.get_by_library(library_id, aktif_only=not include_inactive, kurum_id=kurum_id))
        if include_inactive:
            return list(self.repo.get_all(kurum_id))
        return list(self.repo.get_aktif(kurum_id))

    def get_izin(self, izin_id) -> Optional[OgrenciIzin]:
        return self.repo.get_by_id(izin_id)

    @staticmethod
    def _sync_after_izin_change(ogrenci_id: int, kurum_id: int, extra_dates=None):
        AttendanceService.sync_izin_for_open_sessions(ogrenci_id, kurum_id)
        from apps.academic.services.kutuphane_izin import sync_academic_attendance_for_student
        days = {timezone.localdate()}
        if extra_dates:
            days.update(d for d in extra_dates if d)
        for gun in days:
            sync_academic_attendance_for_student(ogrenci_id, kurum_id, tarih=gun)

    @transaction.atomic
    def create_izin(self, data: dict, user_id: int) -> OgrenciIzin:
        """Yeni izin oluşturur"""
        self._normalize_izin(data)
        self._validate_izin(data)

        if self._check_conflict(data):
            raise ValueError(
                "Bu öğrenci için aynı tarih aralığı ve periyotta zaten izin var"
            )

        data['olusturan_id'] = user_id
        izin = self.repo.create(data)

        self._sync_after_izin_change(
            data['ogrenci_id'], data['kurum_id'],
            extra_dates=[izin.baslangic_tarihi, izin.bitis_tarihi],
        )

        AuditLogRepository.create({
            'entity_type': 'OgrenciIzin',
            'entity_id': izin.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': (
                f"İzin oluşturuldu: Öğrenci #{data['ogrenci_id']}"
            )
        })
        return izin

    @staticmethod
    def _items_conflict(a: dict, b: dict) -> bool:
        """İki normalize edilmiş izin kaydı bellek içi çakışma kontrolü."""
        if a.get('ogrenci_id') != b.get('ogrenci_id'):
            return False
        if a.get('kurum_id') and b.get('kurum_id') and a.get('kurum_id') != b.get('kurum_id'):
            return False
        lib_a, lib_b = a.get('library_id'), b.get('library_id')
        if lib_a and lib_b and lib_a != lib_b:
            return False
        tip_a = a.get('izin_tipi', ExemptionType.PERIOD)
        tip_b = b.get('izin_tipi', ExemptionType.PERIOD)
        if tip_a != ExemptionType.FULL_DAY and tip_b != ExemptionType.FULL_DAY:
            if a.get('periyot_kodu') != b.get('periyot_kodu'):
                return False
        end_a = a.get('bitis_tarihi') or date(9999, 12, 31)
        end_b = b.get('bitis_tarihi') or date(9999, 12, 31)
        if a['baslangic_tarihi'] > end_b or b['baslangic_tarihi'] > end_a:
            return False
        tek_a = a.get('tekrar_modu') or IzinTekrarModu.RANGE
        tek_b = b.get('tekrar_modu') or IzinTekrarModu.RANGE
        if tek_a == IzinTekrarModu.WEEKLY and tek_b == IzinTekrarModu.WEEKLY:
            gun_a, gun_b = a.get('gun'), b.get('gun')
            if gun_a is not None and gun_b is not None and gun_a != gun_b:
                return False
        return True

    def _validate_batch_conflicts(self, izinler_data: list):
        seen: list[dict] = []
        for data in izinler_data:
            if self._check_conflict(data):
                raise ValueError(
                    "Bu öğrenci için aynı tarih aralığı ve periyotta zaten izin var"
                )
            if any(self._items_conflict(prev, data) for prev in seen):
                raise ValueError(
                    "Toplu izin listesinde aynı tarih aralığı ve periyotta çakışan kayıtlar var"
                )
            seen.append(data)

    @transaction.atomic
    def bulk_create_izinler(self, izinler_data: list, user_id: int) -> list:
        """Toplu izin oluşturur."""
        synced = set()
        for data in izinler_data:
            self._normalize_izin(data)
            self._validate_izin(data)
            data['olusturan_id'] = user_id

        self._validate_batch_conflicts(izinler_data)

        izinler = self.repo.bulk_create(izinler_data)

        for izin in izinler:
            key = (izin.ogrenci_id, izin.kurum_id)
            if key not in synced:
                self._sync_after_izin_change(
                    izin.ogrenci_id, izin.kurum_id,
                    extra_dates=[izin.baslangic_tarihi, izin.bitis_tarihi],
                )
                synced.add(key)

        AuditLogRepository.create({
            'entity_type': 'OgrenciIzin',
            'entity_id': izinler[0].id if izinler else None,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"{len(izinler)} izin toplu oluşturuldu"
        })
        return izinler

    @transaction.atomic
    def update_izin(self, izin_id, data: dict, user_id: int) -> Optional[OgrenciIzin]:
        izin = self.repo.get_by_id(izin_id)
        if not izin:
            raise ValueError("İzin bulunamadı")

        merged = {
            'ogrenci_id': izin.ogrenci_id,
            'kurum_id': izin.kurum_id,
            'library_id': izin.library_id,
            'izin_tipi': izin.izin_tipi,
            'tekrar_modu': izin.tekrar_modu,
            'gun': izin.gun,
            'periyot_kodu': izin.periyot_kodu,
            'baslangic_tarihi': izin.baslangic_tarihi,
            'bitis_tarihi': izin.bitis_tarihi,
            'sebep_kodu': izin.sebep_kodu,
            'sebep': izin.sebep,
            'aktif_mi': izin.aktif_mi,
        }
        merged.update(data)
        self._normalize_izin(merged)
        self._validate_izin(merged)
        if self._check_conflict(merged, exclude_id=izin_id):
            raise ValueError(
                "Bu öğrenci için aynı tarih aralığı ve periyotta zaten izin var"
            )

        persist = {
            k: v for k, v in merged.items()
            if k not in ('ogrenci_id', 'kurum_id', '_suresiz')
        }
        updated = self.repo.update(izin_id, persist)

        self._sync_after_izin_change(
            izin.ogrenci_id, izin.kurum_id,
            extra_dates=[
                izin.baslangic_tarihi,
                izin.bitis_tarihi,
                persist.get('baslangic_tarihi'),
                persist.get('bitis_tarihi'),
            ],
        )

        AuditLogRepository.create({
            'entity_type': 'OgrenciIzin',
            'entity_id': izin_id,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"İzin güncellendi: Öğrenci #{izin.ogrenci_id}"
        })
        return updated

    @transaction.atomic
    def delete_izin(self, izin_id, user_id: int) -> bool:
        izin = self.repo.get_by_id(izin_id)
        if not izin:
            raise ValueError("İzin bulunamadı")

        result = self.repo.delete(izin_id)

        self._sync_after_izin_change(
            izin.ogrenci_id, izin.kurum_id,
            extra_dates=[izin.baslangic_tarihi, izin.bitis_tarihi],
        )

        AuditLogRepository.create({
            'entity_type': 'OgrenciIzin',
            'entity_id': izin_id,
            'action': AuditAction.DELETE,
            'performed_by': user_id,
            'description': f"İzin silindi: Öğrenci #{izin.ogrenci_id}"
        })
        return result

    @transaction.atomic
    def replace_student_izinler(self, ogrenci_id: int, kurum_id: int,
                                 izinler_data: list, user_id: int) -> list:
        """Haftalık (WEEKLY) izinleri değiştirir; RANGE kayıtlarına dokunmaz."""
        self.repo.deactivate_weekly_by_ogrenci(ogrenci_id)

        for data in izinler_data:
            data['ogrenci_id'] = ogrenci_id
            data['kurum_id'] = kurum_id
            data['olusturan_id'] = user_id
            data.setdefault('tekrar_modu', IzinTekrarModu.WEEKLY)
            self._normalize_izin(data)
            self._validate_izin(data)

        self._validate_batch_conflicts(izinler_data)

        izinler = self.repo.bulk_create(izinler_data)

        extra = []
        for iz in izinler:
            extra.extend([iz.baslangic_tarihi, iz.bitis_tarihi])
        self._sync_after_izin_change(ogrenci_id, kurum_id, extra_dates=extra)

        AuditLogRepository.create({
            'entity_type': 'OgrenciIzin',
            'entity_id': izinler[0].id if izinler else None,
            'action': AuditAction.UPDATE,
            'performed_by': user_id,
            'description': f"Öğrenci #{ogrenci_id} haftalık izinleri düzenlendi ({len(izinler)} izin)"
        })
        return izinler

    def is_student_exempted(
        self,
        ogrenci_id: int,
        tarih: date,
        periyot_kodu: str,
        library_id=None,
        kurum_id: int = None,
        ignore_library: bool = False,
    ) -> bool:
        """Öğrenci belirli tarih ve periyotta izinli mi?"""
        return self.get_exemption_detail(
            ogrenci_id, tarih, periyot_kodu,
            library_id=library_id,
            ignore_library=ignore_library,
        ) is not None

    def get_exemption_detail(
        self,
        ogrenci_id: int,
        tarih: date,
        periyot_kodu: str,
        library_id=None,
        ignore_library: bool = False,
    ) -> Optional[OgrenciIzin]:
        gun = tarih.weekday()
        izinler = self.repo.get_by_ogrenci_and_day(ogrenci_id, gun, tarih)
        for izin in izinler:
            if not izin.covers_period(periyot_kodu):
                continue
            if ignore_library or izin.library_id is None or izin.library_id == library_id:
                return izin
        return None

    def _normalize_izin(self, data: dict):
        tekrar = data.get('tekrar_modu') or IzinTekrarModu.RANGE
        if tekrar not in IzinTekrarModu.values:
            raise ValueError("Geçersiz tekrar modu")
        data['tekrar_modu'] = tekrar
        if tekrar == IzinTekrarModu.RANGE:
            data['gun'] = None
        if bool(data.pop('suresiz', False)):
            data['bitis_tarihi'] = None
            data['_suresiz'] = True
        sebep_kodu = data.get('sebep_kodu') or ''
        if sebep_kodu and sebep_kodu not in IzinSebepKodu.values:
            raise ValueError("Geçersiz izin sebebi")
        data['sebep_kodu'] = sebep_kodu

    def _validate_izin(self, data: dict):
        """İzin validasyonu"""
        if 'ogrenci_id' not in data:
            raise ValueError("Öğrenci ID gereklidir")
        if 'baslangic_tarihi' not in data or not data.get('baslangic_tarihi'):
            raise ValueError("Başlangıç tarihi gereklidir")

        tekrar = data.get('tekrar_modu') or IzinTekrarModu.RANGE
        if tekrar == IzinTekrarModu.WEEKLY:
            if data.get('gun') not in range(7):
                raise ValueError("Haftalık izin için gün (0-6) gereklidir")
        else:
            data['gun'] = None

        suresiz = bool(data.pop('_suresiz', False))
        if data.get('bitis_tarihi') is None and not suresiz:
            raise ValueError(
                "Bitiş tarihi gerekli. Dönem boyu izin için suresiz=true gönderin."
            )
        izin_tipi = data.get('izin_tipi', ExemptionType.PERIOD)
        if izin_tipi == ExemptionType.PERIOD and not data.get('periyot_kodu'):
            raise ValueError("Periyot izni için periyot kodu gereklidir")
        if data.get('bitis_tarihi') and data['baslangic_tarihi'] > data['bitis_tarihi']:
            raise ValueError("Bitiş tarihi başlangıçtan önce olamaz")

    def _check_conflict(self, data: dict, exclude_id=None) -> bool:
        """Aynı öğrenci / örtüşen aralık / aynı periyot çakışması."""
        from django.db.models import Q

        qs = OgrenciIzin.objects.filter(
            ogrenci_id=data['ogrenci_id'],
            aktif_mi=True,
        )
        if data.get('kurum_id'):
            qs = qs.filter(kurum_id=data['kurum_id'])
        if data.get('library_id'):
            qs = qs.filter(Q(library_id=data['library_id']) | Q(library__isnull=True))
        if exclude_id:
            qs = qs.exclude(id=exclude_id)

        izin_tipi = data.get('izin_tipi', ExemptionType.PERIOD)
        if izin_tipi == ExemptionType.FULL_DAY:
            qs = qs.filter(
                Q(izin_tipi=ExemptionType.FULL_DAY) | Q(periyot_kodu__isnull=False)
            )
        else:
            qs = qs.filter(
                Q(izin_tipi=ExemptionType.FULL_DAY) | Q(periyot_kodu=data.get('periyot_kodu'))
            )

        start = data['baslangic_tarihi']
        end = data.get('bitis_tarihi')
        qs = qs.filter(baslangic_tarihi__lte=end or date(9999, 12, 31))
        qs = qs.filter(Q(bitis_tarihi__isnull=True) | Q(bitis_tarihi__gte=start))

        tekrar = data.get('tekrar_modu') or IzinTekrarModu.RANGE
        gun = data.get('gun')
        if tekrar == IzinTekrarModu.WEEKLY and gun is not None:
            qs = qs.filter(
                Q(tekrar_modu=IzinTekrarModu.RANGE) | Q(gun=gun) | Q(gun__isnull=True)
            )
        return qs.exists()


class TemporarySeatingService:
    """Geçici Oturma iş mantığı"""

    @transaction.atomic
    def create_temporary(self, library_id, data: dict, user_id: int):
        library = LibraryRepository.get_by_id(library_id)
        if not library:
            raise ValueError("Kütüphane bulunamadı")

        # Max geçici koltuk kontrolü (kapasitenin %10'u, minimum 5)
        aktif_gecici = TemporarySeatingRepository.count_active(library_id)
        max_gecici = max(5, library.kapasite // 10)
        if aktif_gecici >= max_gecici:
            raise ValueError(
                f"Geçici oturma limiti doldu ({aktif_gecici}/{max_gecici})"
            )

        # Süre kontrolü
        baslangic = data.get('baslangic_zamani', timezone.now())
        bitis = data.get('beklenen_bitis_zamani')
        if bitis:
            sure_saat = (bitis - baslangic).total_seconds() / 3600
            if sure_saat > library.max_gecici_sure_saat:
                raise ValueError(
                    f"Maks süre {library.max_gecici_sure_saat} saat"
                )

        # Masa müsaitlik kontrolü
        seat = SeatRepository.get_by_id(data['seat_id'])
        if not seat:
            raise ValueError("Masa bulunamadı")
        if seat.durum != SeatStatus.AVAILABLE:
            raise ValueError("Masa müsait değil")

        data['library_id'] = library_id
        data['onaylayan_id'] = user_id
        if 'baslangic_zamani' not in data:
            data['baslangic_zamani'] = timezone.now()

        temp = TemporarySeatingRepository.create(data)

        # Masa durumunu güncelle (OCCUPIED değil, RESERVED olarak)
        SeatRepository.update(data['seat_id'], {'durum': SeatStatus.RESERVED})

        AuditLogRepository.create({
            'entity_type': 'TemporarySeating',
            'entity_id': temp.id,
            'action': AuditAction.CREATE,
            'performed_by': user_id,
            'description': f"Geçici oturma: Öğrenci #{data['ogrenci_id']} → Masa {seat.masa_no}"
        })
        return temp

    @transaction.atomic
    def end_temporary(self, seating_id, user_id: int):
        temp = TemporarySeatingRepository.get_by_id(seating_id)
        if not temp:
            raise ValueError("Geçici oturma bulunamadı")
        if temp.durum != TemporarySeatingStatus.ACTIVE:
            raise ValueError("Bu geçici oturma zaten sona ermiş")

        temp.durum = TemporarySeatingStatus.ENDED
        temp.gercek_bitis_zamani = timezone.now()
        temp.save()

        # Masa durumunu AVAILABLE yap
        SeatRepository.update(temp.seat_id, {'durum': SeatStatus.AVAILABLE})

        return temp

    def list_active(self, library_id) -> list:
        return list(TemporarySeatingRepository.get_aktif(library_id))

    def expire_overdue(self, library_id) -> int:
        """Süresi dolan geçici oturmaları sonlandır (kalıcı atamalı veya bakımdaki masalara dokunmaz)."""
        from apps.kutuphane.domain.models import Seat, SeatAssignment
        now = timezone.now()
        due_seat_ids = list(
            TemporarySeating.objects.filter(
                library_id=library_id,
                durum=TemporarySeatingStatus.ACTIVE,
                planlanan_bitis_zamani__lt=now,
            ).values_list('seat_id', flat=True)
        )
        if not due_seat_ids:
            return 0
        expired_count = TemporarySeatingRepository.expire_overdue(library_id)
        occupied_seat_ids = set(
            SeatAssignment.objects.filter(
                seat_id__in=due_seat_ids,
                durum=AssignmentStatus.ACTIVE,
            ).values_list('seat_id', flat=True)
        )
        for sid in due_seat_ids:
            if sid in occupied_seat_ids:
                continue
            Seat.objects.filter(pk=sid, durum=SeatStatus.RESERVED).update(durum=SeatStatus.AVAILABLE)
        return expired_count

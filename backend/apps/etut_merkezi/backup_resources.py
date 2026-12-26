"""Etüt Merkezi v2 — tüm modül tablolarını kapsayan yedekleme kaynakları."""

from apps.yedekleme.domain.models import ResourceType
from apps.yedekleme.registry import ResourceSpec

RESOURCES = [
    ResourceSpec(
        code='etut_merkezi.altyapi',
        name='Etüt Merkezi · Salon, Masa ve Dolaplar',
        resource_type=ResourceType.DATABASE_TABLE,
        description='Etüt salonları, masalar, dolaplar, atamalar ve geçici oturma kayıtları.',
        config={
            'tables': [
                'etut_salon',
                'etut_masa',
                'etut_dolap',
                'etut_masa_atama',
                'etut_dolap_atama',
                'etut_gecici_oturma',
            ],
        },
        is_default=False,
        priority=92,
    ),
    ResourceSpec(
        code='etut_merkezi.operasyon',
        name='Etüt Merkezi · Program, İzin ve Yoklama',
        resource_type=ResourceType.DATABASE_TABLE,
        description='Haftalık program, şablonlar, öğrenci izinleri, yoklama, bildirim ve denetim logları.',
        config={
            'tables': [
                'etut_program',
                'etut_program_sablon',
                'etut_izin',
                'etut_yoklama_oturum',
                'etut_yoklama_kayit',
                'etut_bildirim_log',
                'etut_denetim_log',
            ],
        },
        is_default=False,
        priority=93,
    ),
]

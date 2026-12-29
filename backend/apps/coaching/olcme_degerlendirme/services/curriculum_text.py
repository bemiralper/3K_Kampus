"""Müfredat metin yardımcıları (servis ve view katmanları tarafından paylaşılır)."""
from __future__ import annotations

import re

DUMP_TOPIC_NAME = 'Toplu Yükleme'
DUMP_TOPIC_CODE = 'TOPLU'


def topic_is_bulk_dump(topic) -> bool:
    if not topic:
        return False
    return (
        (topic.name or '').strip() == DUMP_TOPIC_NAME
        or (topic.code or '').strip().upper() == DUMP_TOPIC_CODE
    )


def outcome_prose(text: str) -> str:
    """Baştaki noktalı kodu atıp yalnız kazanım metnini döner."""
    stripped = (text or '').strip()
    match = re.match(r'^\s*\d+(?:\.\d+)+\.?\s*', stripped)
    return (stripped[match.end():] if match else stripped).strip()

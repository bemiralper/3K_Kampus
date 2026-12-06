"""Personel sözleşme belgesi PDF — sunucu HTML + Playwright (frontend çalışması gerekmez)."""
from __future__ import annotations

from apps.communication.application.html_to_pdf import render_html_to_pdf
from apps.personel.application.sozlesme_service import SozlesmeService
from apps.personel.application.contract_pdf_html import build_personel_sozlesme_html
from apps.personel.interfaces.sozlesme_serializers import serialize_sozlesme


def render_personel_sozlesme_pdf(sozlesme_id: int, kurum_id: int) -> bytes:
    """
    PDF indirme — backend HTML şablonu ile üretilir.
    Frontend (localhost:3000) çalışmasa da çalışır.
    """
    svc = SozlesmeService()
    sozlesme = svc.get(sozlesme_id)
    if not sozlesme or sozlesme.kurum_id != kurum_id:
        raise RuntimeError('Sözleşme bulunamadı.')

    payload = serialize_sozlesme(sozlesme)
    html_doc = build_personel_sozlesme_html(payload)
    return render_html_to_pdf(html_doc, landscape=False)

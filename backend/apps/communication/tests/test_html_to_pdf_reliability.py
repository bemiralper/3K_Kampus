"""html_to_pdf kilit zaman aşımı ve CLI yedek paritesi testleri."""
from __future__ import annotations

import threading
import time
from unittest.mock import patch

from django.test import SimpleTestCase

from apps.communication.application import html_to_pdf

SAMPLE_HTML = (
    '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Test</title></head>'
    '<body><h1>3K Kampüs PDF Sağlık Testi</h1>'
    '<p>Türkçe karakterler: ğ ş İ ı ö ü ç — 12.345,67 ₺</p>'
    '<p>' + ('Örnek içerik satırı. ' * 12) + '</p></body></html>'
)
FAKE_PDF = b'%PDF-1.4\n' + (b'x' * 3000)


class HtmlToPdfReliabilityTests(SimpleTestCase):
    def test_semaphore_exhaustion_fails_fast_without_deadlock(self):
        sem = threading.BoundedSemaphore(1)
        sem.acquire()
        started = time.monotonic()
        with patch.object(html_to_pdf, '_URL_RENDER_SLOTS', sem):
            with self.assertRaises(RuntimeError) as ctx:
                html_to_pdf._render_html_playwright_isolated(SAMPLE_HTML, timeout_ms=200)
        elapsed = time.monotonic() - started
        self.assertIn('kapasitesi dolu', str(ctx.exception))
        self.assertLess(elapsed, 1.5)

    def test_layout_options_skip_cli_fallback_on_playwright_error(self):
        for kwargs in (
            {'landscape': True},
            {'footer_template': '<div>Sayfa</div>'},
            {'css_page_size': True},
        ):
            with self.subTest(kwargs=kwargs):
                with (
                    patch.object(
                        html_to_pdf,
                        '_render_html_playwright_isolated',
                        side_effect=RuntimeError('Playwright down'),
                    ),
                    patch.object(html_to_pdf, '_render_html_chrome_cli') as cli_mock,
                ):
                    with self.assertRaises(RuntimeError):
                        html_to_pdf.render_html_to_pdf(SAMPLE_HTML, **kwargs)
                    cli_mock.assert_not_called()

    def test_plain_html_falls_back_to_cli_on_playwright_error(self):
        with (
            patch.object(
                html_to_pdf,
                '_render_html_playwright_isolated',
                side_effect=RuntimeError('Playwright down'),
            ),
            patch.object(
                html_to_pdf,
                '_render_html_chrome_cli',
                return_value=FAKE_PDF,
            ) as cli_mock,
        ):
            out = html_to_pdf.render_html_to_pdf(SAMPLE_HTML)
        self.assertEqual(out, FAKE_PDF)
        cli_mock.assert_called_once()

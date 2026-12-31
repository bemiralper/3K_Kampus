"""
HTML → vektörel PDF (Chromium headless print-to-pdf).
Tarayıcı yazdırma ile aynı motor; metin seçilebilir kalır.
"""
from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
import threading
from pathlib import Path

logger = logging.getLogger(__name__)

_MIN_PDF_BYTES = 2500
_URL_RENDER_SLOTS = threading.BoundedSemaphore(2)


def _extract_body_html(html: str) -> str:
    match = re.search(r'<body[^>]*>(.*?)</body>', html, re.DOTALL | re.IGNORECASE)
    return (match.group(1) if match else '').strip()


def _validate_html_for_pdf(html: str) -> None:
    if len(html.strip()) < 200:
        raise RuntimeError('Rapor HTML çok kısa.')
    body = _extract_body_html(html)
    if not body:
        raise RuntimeError('Rapor içeriği boş.')
    # Görünür metin yoksa boş PDF riski yüksek
    text_only = re.sub(r'<[^>]+>', ' ', body)
    if len(text_only.strip()) < 20:
        raise RuntimeError('Rapor içeriğinde yeterli metin yok.')


def _validate_pdf_bytes(data: bytes) -> None:
    if not data.startswith(b'%PDF'):
        raise RuntimeError('PDF oluşturulamadı (geçersiz dosya).')
    if len(data) < _MIN_PDF_BYTES:
        raise RuntimeError('PDF çıktısı çok küçük — içerik render edilemedi.')


def _find_chrome() -> str | None:
    candidates = [
        os.environ.get('CHROME_BIN', ''),
        os.environ.get('PUPPETEER_EXECUTABLE_PATH', ''),
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        'google-chrome',
        'google-chrome-stable',
        'chromium',
        'chromium-browser',
    ]
    for path in candidates:
        if not path:
            continue
        if os.path.isfile(path):
            return path
        found = shutil.which(path)
        if found:
            return found
    return None


def render_html_to_pdf(
    html: str,
    *,
    timeout: int = 90,
    landscape: bool = False,
    footer_template: str | None = None,
    css_page_size: bool = False,
) -> bytes:
    """Tam HTML belgesini PDF baytlarına çevirir.

    - Playwright çalışması zaman aşımlı yuva kilidi + izole süreç grubunda yürütülür;
      süre aşımında tüm Chromium alt süreçleri sonlandırılır.
    - landscape / footer_template / css_page_size istendiğinde Chrome CLI yedeğine
      sessizce düşülmez (yanlış yönelim veya altbilgisiz PDF riski önlenir).
    """
    _validate_html_for_pdf(html)
    timeout = max(1, int(timeout))
    requires_playwright = bool(landscape or footer_template or css_page_size)

    playwright_err: RuntimeError | None = None
    try:
        return _render_html_playwright_isolated(
            html,
            timeout_ms=timeout * 1000,
            landscape=landscape,
            footer_template=footer_template,
            css_page_size=css_page_size,
        )
    except RuntimeError as exc:
        playwright_err = exc
        if requires_playwright:
            logger.error(
                'Playwright HTML PDF failed with layout-sensitive options '
                '(landscape=%s, footer=%s, css_page_size=%s); skipping CLI fallback: %s',
                landscape,
                bool(footer_template),
                css_page_size,
                exc,
            )
            raise
        logger.warning('Playwright HTML PDF failed, trying Chrome CLI: %s', exc)

    try:
        return _render_html_chrome_cli(html, timeout=timeout)
    except RuntimeError:
        if playwright_err:
            raise playwright_err
        raise


def _render_html_playwright_isolated(
    html: str,
    *,
    timeout_ms: int = 90000,
    landscape: bool = False,
    footer_template: str | None = None,
    css_page_size: bool = False,
) -> bytes:
    """Playwright HTML render işlemini zaman aşımlı alt süreç grubunda çalıştırır."""
    import json
    import signal
    import sys

    started = time.monotonic()
    deadline = started + timeout_ms / 1000
    acquire_timeout = min(5.0, max(0.05, timeout_ms / 1000))
    if not _URL_RENDER_SLOTS.acquire(timeout=acquire_timeout):
        raise RuntimeError('PDF oluşturma kapasitesi dolu. Lütfen birkaç saniye sonra tekrar deneyin.')

    process = None
    try:
        script = (
            'import json,sys;'
            'from apps.communication.application.html_to_pdf import _render_html_playwright;'
            'args=json.load(sys.stdin);'
            'sys.stdout.buffer.write(_render_html_playwright(**args))'
        )
        env = {**os.environ, 'PYTHONPATH': os.pathsep.join(sys.path)}
        process = subprocess.Popen(
            [sys.executable, '-c', script],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            start_new_session=(os.name == 'posix'),
        )
        remaining_seconds = max(0.001, deadline - time.monotonic())
        payload = json.dumps({
            'html': html,
            'timeout_ms': max(1, int(remaining_seconds * 1000)),
            'landscape': landscape,
            'footer_template': footer_template,
            'css_page_size': css_page_size,
            '_holds_slot': True,
        }).encode('utf-8')
        try:
            output, diagnostics = process.communicate(payload, timeout=remaining_seconds)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError('PDF oluşturma zaman aşımına uğradı. Yeniden deneyebilirsiniz.') from exc

        if process.returncode:
            err_text = diagnostics.decode('utf-8', errors='replace').strip()
            last_line = err_text.splitlines()[-1][:300] if err_text else ''
            logger.error('Isolated Playwright HTML PDF failed (rc=%s): %s', process.returncode, last_line)
            raise RuntimeError(last_line or 'PDF oluşturulamadı.')

        _validate_pdf_bytes(output)
        return output
    finally:
        if process:
            if os.name == 'posix':
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            elif process.poll() is None:
                process.kill()
            process.communicate()
        _URL_RENDER_SLOTS.release()
        logger.info('html_pdf stage=total elapsed_ms=%d', (time.monotonic() - started) * 1000)


def _render_html_playwright(
    html: str,
    *,
    timeout_ms: int = 90000,
    landscape: bool = False,
    footer_template: str | None = None,
    css_page_size: bool = False,
    _holds_slot: bool = False,
) -> bytes:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise RuntimeError('Playwright yüklü değil.') from exc

    acquire_timeout = min(5.0, max(0.05, timeout_ms / 1000))
    if not _holds_slot and not _URL_RENDER_SLOTS.acquire(timeout=acquire_timeout):
        raise RuntimeError('PDF oluşturma kapasitesi dolu. Lütfen birkaç saniye sonra tekrar deneyin.')

    pdf_bytes: bytes
    try:
        with sync_playwright() as playwright:
            browser = _launch_playwright_browser(playwright)
            try:
                page = browser.new_page(viewport={'width': 1280, 'height': 1800})
                page.set_content(html, wait_until='load', timeout=timeout_ms)
                pdf_kwargs: dict = {
                    'format': 'A4',
                    'landscape': landscape,
                    'print_background': True,
                    'margin': {'top': '10mm', 'bottom': '16mm', 'left': '8mm', 'right': '8mm'},
                }
                if css_page_size:
                    pdf_kwargs['prefer_css_page_size'] = True
                    pdf_kwargs['margin'] = {'top': '0', 'bottom': '0', 'left': '0', 'right': '0'}
                if footer_template:
                    pdf_kwargs['display_header_footer'] = True
                    pdf_kwargs['footer_template'] = footer_template
                    pdf_kwargs['header_template'] = '<div></div>'
                pdf_bytes = page.pdf(**pdf_kwargs)
            finally:
                browser.close()
    finally:
        if not _holds_slot:
            _URL_RENDER_SLOTS.release()

    _validate_pdf_bytes(pdf_bytes)
    return pdf_bytes


def _render_html_chrome_cli(html: str, *, timeout: int = 90) -> bytes:
    chrome = _find_chrome()
    if not chrome:
        raise RuntimeError(
            'PDF oluşturmak için Chrome/Chromium bulunamadı. '
            'CHROME_BIN ortam değişkenini ayarlayın.'
        )

    with tempfile.TemporaryDirectory(prefix='odev-pdf-') as tmp:
        html_path = os.path.join(tmp, 'document.html')
        pdf_path = os.path.join(tmp, 'document.pdf')
        with open(html_path, 'w', encoding='utf-8') as fh:
            fh.write(html)

        file_url = Path(html_path).resolve().as_uri()
        cmd = [
            chrome,
            '--headless=new',
            '--disable-gpu',
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--run-all-compositor-stages-before-draw',
            '--virtual-time-budget=20000',
            '--font-render-hinting=none',
            '--window-size=1280,2400',
            f'--print-to-pdf={pdf_path}',
            '--no-pdf-header-footer',
            file_url,
        ]
        try:
            subprocess.run(
                cmd,
                check=True,
                timeout=timeout,
                capture_output=True,
            )
        except subprocess.CalledProcessError as exc:
            stderr = (exc.stderr or b'').decode('utf-8', errors='replace')[:500]
            logger.error('Chromium PDF failed: %s', stderr)
            raise RuntimeError('PDF oluşturulamadı.') from exc
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError('PDF oluşturma zaman aşımına uğradı.') from exc

        if not os.path.isfile(pdf_path):
            raise RuntimeError('PDF dosyası oluşturulamadı.')

        with open(pdf_path, 'rb') as fh:
            data = fh.read()
        _validate_pdf_bytes(data)
        return data


def _launch_playwright_browser(playwright):
    """Playwright Chromium — önce paketli, sonra sistem Chrome."""
    launch_errors: list[str] = []
    for kwargs in (
        {'headless': True},
        {'headless': True, 'channel': 'chrome'},
    ):
        try:
            return playwright.chromium.launch(**kwargs)
        except Exception as exc:
            launch_errors.append(str(exc))
            logger.warning('Playwright launch failed (%s): %s', kwargs, exc)

    chrome_path = _find_chrome()
    if chrome_path:
        try:
            return playwright.chromium.launch(
                headless=True,
                executable_path=chrome_path,
            )
        except Exception as exc:
            launch_errors.append(str(exc))
            logger.warning('Playwright launch with CHROME_BIN failed: %s', exc)

    hint = (
        'Playwright tarayıcısı bulunamadı. '
        'Komut satırında çalıştırın: python3 -m playwright install chromium'
    )
    raise RuntimeError(f'{hint}\n{" | ".join(launch_errors[:2])}')


def _render_url_to_pdf(
    url: str,
    *,
    wait_selector: str = '[data-pdf-ready="true"]',
    landscape: bool = False,
    timeout_ms: int = 90000,
) -> bytes:
    """Canlı URL'yi (React print route) headless Chromium ile PDF'e çevirir."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise RuntimeError(
            'Playwright yüklü değil. '
            'pip install playwright && python3 -m playwright install chromium'
        ) from exc

    pdf_bytes: bytes
    started = time.monotonic()
    deadline = started + timeout_ms / 1000

    def remaining():
        milliseconds = int((deadline - time.monotonic()) * 1000)
        if milliseconds <= 0:
            raise RuntimeError('PDF oluşturma toplam süre sınırını aştı.')
        return milliseconds

    if not _URL_RENDER_SLOTS.acquire(timeout=min(5, timeout_ms / 1000)):
        raise RuntimeError('PDF oluşturma kapasitesi dolu. Biraz sonra tekrar deneyin.')
    try:
        with sync_playwright() as playwright:
            browser = _launch_playwright_browser(playwright)
            logger.info('assignment_pdf stage=browser_started elapsed_ms=%d', (time.monotonic()-started)*1000)
            try:
                page = browser.new_page(viewport={'width': 1280, 'height': 1800})
                page.add_init_script("""
                    window.addEventListener('error', () => { window.__pdfRenderError = true; });
                    window.addEventListener('unhandledrejection', () => { window.__pdfRenderError = true; });
                """)
                response = page.goto(url, wait_until='domcontentloaded', timeout=remaining())
                logger.info('assignment_pdf stage=navigation elapsed_ms=%d', (time.monotonic()-started)*1000)
                if response and response.status >= 400:
                    raise RuntimeError('PDF yazdırma sayfası yüklenemedi.')
                page.wait_for_function(
                    "selector => window.__pdfRenderError || document.querySelector(selector) || document.querySelector('[data-pdf-error=\"true\"]')",
                    arg=wait_selector, timeout=remaining(),
                )
                if page.evaluate('() => Boolean(window.__pdfRenderError)') or page.locator('[data-pdf-error="true"]').count():
                    raise RuntimeError('PDF verileri yüklenemedi. Lütfen yeniden deneyin.')
                page.wait_for_function('() => document.fonts.status === "loaded"', timeout=remaining())
                page.wait_for_function('() => Array.from(document.images).every(image => image.complete)', timeout=remaining())
                logger.info('assignment_pdf stage=data_ready elapsed_ms=%d', (time.monotonic()-started)*1000)
                # Print medyası + büyük bloklarda avoid'u kaldır (1. sayfa boşluğu)
                page.emulate_media(media='print')
                if 'odev-kontrol' in url or 'odev-plan' in url:
                    page.add_style_tag(
                        content=(
                            '.ok-report-card,.ok-report-eval-panel,.ok-report-topic,'
                            '.ok-report-perf,.ok-report-perf-details,.ok-report-perf-rates,'
                            '.ok-report-perf-status{break-inside:auto!important;'
                            'page-break-inside:auto!important;}'
                            '.ok-report-stat-card,.ok-report-perf-header,'
                            '.ok-report-perf-score,.ok-report-perf-status-card,'
                            '.ok-report-perf-rate-row,.ok-report-dash-hero,'
                            '.ok-report-dash-metric,.ok-report-dash-panel,'
                            '.ok-report-dash-status-item,.ok-report-dash-test-row,'
                            '.ok-report-footer-block,'
                            'table tr{break-inside:avoid!important;'
                            'page-break-inside:avoid!important;}'
                            'body,html{height:auto!important;min-height:0!important;}'
                            '.ok-report-stat-grid{display:none!important;}'
                        )
                    )
                pdf_bytes = page.pdf(
                    format='A4',
                    landscape=landscape,
                    print_background=True,
                    margin={'top': '6mm', 'bottom': '6mm', 'left': '6mm', 'right': '6mm'},
                )
            finally:
                browser.close()
    except RuntimeError:
        raise
    except Exception as exc:
        logger.error('Playwright URL PDF failed type=%s', type(exc).__name__)
        msg = str(exc)
        if 'Executable doesn' in msg or "doesn't exist" in msg:
            raise RuntimeError(
                'Playwright tarayıcısı kurulu değil. '
                'Terminalde çalıştırın: python3 -m playwright install chromium'
            ) from exc
        if 'ERR_CONNECTION_REFUSED' in msg or 'Connection refused' in msg:
            raise RuntimeError(
                'PDF oluşturulamadı: frontend print sayfasına erişilemedi. '
                'Docker kullanıyorsanız backend ortamında '
                'PDF_RENDER_BASE_URL=http://frontend:3000 ayarlayın '
                '(FRONTEND_URL tarayıcı için localhost kalabilir). '
            ) from exc
        raise RuntimeError('PDF oluşturulamadı veya zaman aşımına uğradı.') from exc
    finally:
        _URL_RENDER_SLOTS.release()
        logger.info('assignment_pdf stage=finished elapsed_ms=%d', (time.monotonic()-started)*1000)

    _validate_pdf_bytes(pdf_bytes)
    return pdf_bytes


def render_url_to_pdf(url: str, *, wait_selector: str = '[data-pdf-ready="true"]', landscape: bool = False, timeout_ms: int = 90000) -> bytes:
    """Bound the *entire* Chromium lifecycle, including PDF and startup hangs.

    A subprocess group lets a timeout reap Chromium children as well as Python.
    Tokens travel over stdin, never command line arguments or diagnostic logs.
    """
    import json
    import signal
    import sys
    started = time.monotonic()
    deadline = started + timeout_ms / 1000
    if not _URL_RENDER_SLOTS.acquire(timeout=min(5, timeout_ms / 1000)):
        raise RuntimeError('PDF oluşturma kapasitesi dolu. Biraz sonra tekrar deneyin.')
    process = None
    try:
        script = ('import json,sys,logging; logging.basicConfig(level=logging.INFO,format="%(message)s"); '
                  'from apps.communication.application.html_to_pdf import _render_url_to_pdf; '
                  'args=json.load(sys.stdin); '
                  'sys.stdout.buffer.write(_render_url_to_pdf(**args))')
        env = {**os.environ, 'PYTHONPATH': os.pathsep.join(sys.path)}
        process = subprocess.Popen(
            [sys.executable, '-c', script], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
            start_new_session=(os.name == 'posix'),
        )
        remaining_seconds = max(0.001, deadline - time.monotonic())
        payload = json.dumps(dict(url=url, wait_selector=wait_selector, landscape=landscape, timeout_ms=max(1, int(remaining_seconds*1000)))).encode()
        try:
            output, diagnostics = process.communicate(payload, timeout=remaining_seconds)
            for line in diagnostics.decode('utf-8', errors='replace').splitlines():
                if re.fullmatch(r'assignment_pdf stage=(browser_started|navigation|data_ready|finished) elapsed_ms=\d+', line):
                    logger.info(line)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError('PDF oluşturma zaman aşımına uğradı. Yeniden deneyebilirsiniz.') from exc
        if process.returncode:
            raise RuntimeError('PDF verileri yüklenemedi veya belge oluşturulamadı.')
        _validate_pdf_bytes(output)
        return output
    finally:
        if process:
            if os.name == 'posix':
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            elif process.poll() is None:
                process.kill()
            process.communicate()
        _URL_RENDER_SLOTS.release()
        logger.info('assignment_pdf stage=total elapsed_ms=%d', (time.monotonic()-started)*1000)

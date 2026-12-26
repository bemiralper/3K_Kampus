"""Meta şablon yerel içerik doğrulama — #100 başlık kuralları."""
from django.test import SimpleTestCase

from apps.communication.application.meta_template_validation import (
    validate_header,
    validate_template_content,
)
from apps.communication.infrastructure.channels.whatsapp_cloud import WhatsAppCloudClient


class MetaTemplateHeaderValidationTest(SimpleTestCase):
    def test_rejects_newline_in_header(self):
        errors = validate_header({'type': 'TEXT', 'text': 'Merhaba\nveli'})
        self.assertTrue(any('yeni satır' in e.lower() for e in errors))

    def test_rejects_asterisk_and_formatting(self):
        errors = validate_header({'type': 'TEXT', 'text': '*Önemli* duyuru'})
        self.assertTrue(any('yıldız' in e.lower() or 'biçimlendirme' in e.lower() for e in errors))

    def test_rejects_emoji(self):
        errors = validate_header({'type': 'TEXT', 'text': 'Duyuru 🎉'})
        self.assertTrue(any('emoji' in e.lower() for e in errors))

    def test_accepts_plain_header(self):
        errors = validate_header({'type': 'TEXT', 'text': 'Önemli duyuru'})
        self.assertEqual(errors, [])

    def test_media_header_skips_text_rules(self):
        errors = validate_header({'type': 'DOCUMENT', 'example_handle': 'x'})
        self.assertEqual(errors, [])

    def test_full_content_includes_header_issue(self):
        issues = validate_template_content(
            body_named='Sayın velimiz, bilgilendirme metnidir.',
            header_json={'type': 'TEXT', 'text': 'Başlık*'},
        )
        self.assertTrue(any('Başlık' in i for i in issues))


class MetaTemplateBodyEdgeVariableTest(SimpleTestCase):
    """Başlık/alt bilgi varsa gövde tek başına değişken olabilir."""

    def test_lone_variable_body_blocked_without_header_and_footer(self):
        issues = validate_template_content(body_named='{{mesaj}}')
        self.assertTrue(any('başlayamaz' in i for i in issues))
        self.assertTrue(any('bitemez' in i for i in issues))

    def test_lone_variable_body_allowed_with_text_header_and_footer(self):
        issues = validate_template_content(
            body_named='{{mesaj}}',
            header_json={'type': 'TEXT', 'text': 'DUYURU'},
            footer_text='3K Kampüs / 3K keşif',
        )
        self.assertEqual(issues, [])

    def test_media_header_counts_as_leading_text(self):
        issues = validate_template_content(
            body_named='{{mesaj}} bilgilerinize sunulur.',
            header_json={'type': 'DOCUMENT', 'example_handle': 'x'},
        )
        self.assertEqual(issues, [])

    def test_header_made_only_of_variable_does_not_count(self):
        issues = validate_template_content(
            body_named='{{mesaj}} bilgilerinize sunulur.',
            header_json={'type': 'TEXT', 'text': '{{baslik}}'},
        )
        self.assertTrue(any('başlayamaz' in i for i in issues))


class MetaTemplateFooterVariableTest(SimpleTestCase):
    def test_footer_variable_allowed_with_static_text(self):
        issues = validate_template_content(
            body_named='Sayın velimiz, bilgilendirme metnidir.',
            footer_text='3K Kampüs — {{sube}}',
        )
        self.assertEqual(issues, [])

    def test_footer_made_only_of_variable_rejected(self):
        issues = validate_template_content(
            body_named='Sayın velimiz, bilgilendirme metnidir.',
            footer_text='{{sube}}',
        )
        self.assertTrue(any('Alt bilgi' in i for i in issues))


class MetaApiErrorHintTest(SimpleTestCase):
    def test_header_formatting_detail_gets_turkish_hint(self):
        formatted = WhatsAppCloudClient._format_api_error(
            {
                'error': {
                    'code': 100,
                    'message': 'Invalid parameter',
                    'error_data': {
                        'details': (
                            'Mesaj başlığında yeni satırlar, biçimlendirme karakterleri, '
                            'ifade simgeleri veya yıldız işaretleri bulunamaz.'
                        ),
                    },
                },
            },
            'fallback',
        )
        self.assertIn('Başlık metninde', formatted)
        self.assertIn('yıldız', formatted.lower())


class MetaTemplateButtonLimitsTest(SimpleTestCase):
    def test_allows_up_to_10_buttons_within_type_limits(self):
        from apps.communication.application.meta_template_validation import validate_buttons

        buttons = [
            *[{'type': 'QUICK_REPLY', 'text': f'Yanıt {i}'} for i in range(7)],
            {'type': 'URL', 'text': 'Site 1', 'url': 'https://example.com/1'},
            {'type': 'URL', 'text': 'Site 2', 'url': 'https://example.com/2'},
            {'type': 'PHONE_NUMBER', 'text': 'Ara', 'phone_number': '+905551112233'},
        ]
        self.assertEqual(validate_buttons(buttons), [])

    def test_rejects_more_than_10_buttons_or_type_caps(self):
        from apps.communication.application.meta_template_validation import validate_buttons

        too_many = [{'type': 'QUICK_REPLY', 'text': f'Q{i}'} for i in range(11)]
        self.assertTrue(any('10 buton' in e for e in validate_buttons(too_many)))

        three_urls = [
            {'type': 'URL', 'text': f'U{i}', 'url': f'https://example.com/{i}'}
            for i in range(3)
        ]
        self.assertTrue(any('bağlantı' in e.lower() for e in validate_buttons(three_urls)))

        two_phones = [
            {'type': 'PHONE_NUMBER', 'text': 'Ara 1', 'phone_number': '+905551112233'},
            {'type': 'PHONE_NUMBER', 'text': 'Ara 2', 'phone_number': '+905551112244'},
        ]
        self.assertTrue(any('telefon' in e.lower() for e in validate_buttons(two_phones)))

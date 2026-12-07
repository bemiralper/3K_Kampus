from io import StringIO

from django.core.management import call_command
from django.test import SimpleTestCase


class PaymentReminderNotAutomaticTests(SimpleTestCase):
    def test_command_without_send_does_not_queue(self):
        out = StringIO()
        call_command('send_payment_reminders', '--days-ahead=3', stdout=out)
        self.assertIn('otomatik gönderilmez', out.getvalue())

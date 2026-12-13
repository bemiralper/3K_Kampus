from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('academic', '0028_attendance_automation_schedule'),
    ]

    operations = [
        migrations.AddField(
            model_name='classperiodattendancerecord',
            name='exit_time',
            field=models.TimeField(
                blank=True,
                help_text='Periyot bitmeden ayrılan öğrencinin çıkış saati (kütüphanedeki cikis_saati gibi).',
                null=True,
            ),
        ),
    ]

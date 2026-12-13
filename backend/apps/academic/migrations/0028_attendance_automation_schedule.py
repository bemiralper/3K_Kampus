from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('academic', '0027_attendance_automation'),
    ]

    operations = [
        migrations.AddField(
            model_name='attendanceautomationsetting',
            name='schedule',
            field=models.JSONField(blank=True, default=dict),
        ),
    ]

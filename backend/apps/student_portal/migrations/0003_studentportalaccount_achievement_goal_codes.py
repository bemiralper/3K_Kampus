from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ('student_portal', '0002_studentmissioncompletion_studentfocussession_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='studentportalaccount',
            name='achievement_goal_codes',
            field=models.JSONField(blank=True, default=list),
        ),
    ]

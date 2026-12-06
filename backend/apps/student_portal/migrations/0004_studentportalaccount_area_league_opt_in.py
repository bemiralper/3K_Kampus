from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ('student_portal', '0003_studentportalaccount_achievement_goal_codes'),
    ]

    operations = [
        migrations.AddField(
            model_name='studentportalaccount',
            name='area_league_opt_in',
            field=models.BooleanField(blank=True, default=None, null=True),
        ),
    ]

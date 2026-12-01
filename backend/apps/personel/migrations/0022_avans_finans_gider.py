from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('personel', '0021_protect_payroll_history_and_link_expense'),
    ]

    operations = [
        migrations.AddField(
            model_name='avanskaydi',
            name='finans_gider',
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name='personel_avanslari',
                to='finans.giderkaydi',
                verbose_name='Finans Gider Kaydı',
            ),
        ),
    ]

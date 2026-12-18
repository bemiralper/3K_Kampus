# Generated manually for Sube.haftalik_tatil_gunu

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sube', '0004_sube_il_ilce'),
    ]

    operations = [
        migrations.AddField(
            model_name='sube',
            name='haftalik_tatil_gunu',
            field=models.PositiveSmallIntegerField(
                choices=[
                    (0, 'Pazartesi'),
                    (1, 'Salı'),
                    (2, 'Çarşamba'),
                    (3, 'Perşembe'),
                    (4, 'Cuma'),
                    (5, 'Cumartesi'),
                    (6, 'Pazar'),
                ],
                default=0,
                help_text='6/6 kampüs serisinde dinlenme günü olarak korunan gün (0=Pazartesi … 6=Pazar)',
                verbose_name='Haftalık Tatil Günü',
            ),
        ),
    ]

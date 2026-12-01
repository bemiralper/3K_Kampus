from django.db import migrations, models


def fill_account_holder_names(apps, schema_editor):
    Personel = apps.get_model('personel', 'Personel')
    for row in Personel.objects.all().iterator():
        Personel.objects.filter(pk=row.pk).update(
            iban_ad=row.ad or '',
            iban_soyad=row.soyad or '',
        )


class Migration(migrations.Migration):

    dependencies = [
        ('personel', '0023_avans_grup_id'),
    ]

    operations = [
        migrations.AddField(
            model_name='personel',
            name='iban',
            field=models.CharField(blank=True, default='', max_length=34, verbose_name='IBAN'),
        ),
        migrations.AddField(
            model_name='personel',
            name='iban_ad',
            field=models.CharField(blank=True, default='', max_length=100, verbose_name='Hesap sahibi adı'),
        ),
        migrations.AddField(
            model_name='personel',
            name='iban_soyad',
            field=models.CharField(blank=True, default='', max_length=100, verbose_name='Hesap sahibi soyadı'),
        ),
        migrations.RunPython(fill_account_holder_names, migrations.RunPython.noop),
    ]

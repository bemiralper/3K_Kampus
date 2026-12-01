import uuid

from django.db import migrations, models


def fill_existing_group_ids(apps, schema_editor):
    AvansKaydi = apps.get_model('personel', 'AvansKaydi')
    for pk in AvansKaydi.objects.values_list('pk', flat=True).iterator():
        AvansKaydi.objects.filter(pk=pk).update(grup_id=uuid.uuid4())


class Migration(migrations.Migration):

    dependencies = [
        ('personel', '0022_avans_finans_gider'),
    ]

    operations = [
        migrations.AddField(
            model_name='avanskaydi',
            name='grup_id',
            field=models.UUIDField(
                blank=True,
                db_index=True,
                editable=False,
                null=True,
                verbose_name='Avans Grup Kimliği',
            ),
        ),
        migrations.RunPython(fill_existing_group_ids, migrations.RunPython.noop),
        migrations.AlterField(
            model_name='avanskaydi',
            name='grup_id',
            field=models.UUIDField(
                db_index=True,
                default=uuid.uuid4,
                editable=False,
                help_text='Taksitli avans satırlarını ve tekrar eden istekleri aynı işlemde birleştirir.',
                verbose_name='Avans Grup Kimliği',
            ),
        ),
        migrations.AddConstraint(
            model_name='avanskaydi',
            constraint=models.UniqueConstraint(
                fields=('grup_id', 'mahsup_yil', 'mahsup_ay'),
                name='personel_avans_grup_ay_uniq',
            ),
        ),
    ]

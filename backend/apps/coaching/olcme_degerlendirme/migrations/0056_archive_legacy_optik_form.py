from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('olcme_degerlendirme', '0055_outcome_olcme_out_topic_act_idx_and_more'),
    ]

    operations = [
        migrations.AlterModelTable(
            name='optikform',
            table='olcme_degerlendirme_optikform_archive',
        ),
        migrations.AlterModelTable(
            name='optikformalani',
            table='olcme_degerlendirme_optikformalani_archive',
        ),
    ]

from django.db import migrations


def _create_tr_search_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('CREATE EXTENSION IF NOT EXISTS pg_trgm;')
    schema_editor.execute(
        "CREATE INDEX IF NOT EXISTS olcme_exam_name_tr_trgm_idx "
        "ON olcme_degerlendirme_exam USING gin "
        "(lower(TRANSLATE(name, 'İIıĞğÜüŞşÖöÇç', 'iiigguussoocc')) gin_trgm_ops);"
    )


def _drop_tr_search_index(apps, schema_editor):
    if schema_editor.connection.vendor != 'postgresql':
        return
    schema_editor.execute('DROP INDEX IF EXISTS olcme_exam_name_tr_trgm_idx;')


class Migration(migrations.Migration):

    dependencies = [
        ('olcme_degerlendirme', '0057_alter_optikform_options_alter_optikformalani_options'),
    ]

    operations = [
        migrations.RunPython(_create_tr_search_index, _drop_tr_search_index),
    ]

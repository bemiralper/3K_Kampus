from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    """Bordro denetim izi tablosu — yalnız ekleme; mevcut veriye dokunmaz."""

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('personel', '0025_remove_aylikhakedis_personel_ay_sozlesm_83007b_idx_and_more'),
    ]

    operations = [
        migrations.CreateModel(
            name='BordroIslemKaydi',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('yil', models.PositiveSmallIntegerField(verbose_name='Yıl')),
                ('ay', models.PositiveSmallIntegerField(verbose_name='Ay')),
                ('islem', models.CharField(choices=[
                    ('OLUSTURMA', 'Oluşturuldu'),
                    ('HESAPLAMA', 'Yeniden hesaplandı'),
                    ('DUZELTME', 'Elle düzeltildi'),
                    ('AVANS', 'Avans mahsubu güncellendi'),
                    ('OZEL_DERS', 'Özel ders aktarımı'),
                    ('ONAY', 'Onaylandı'),
                    ('ONAY_GERI_AL', 'Onay geri alındı'),
                    ('ODEME', 'Ödeme kaydedildi'),
                    ('ODEME_IPTAL', 'Ödeme iptal edildi'),
                    ('SILME', 'Silindi'),
                ], max_length=20, verbose_name='İşlem')),
                ('aciklama', models.CharField(blank=True, max_length=500, verbose_name='Açıklama')),
                ('degisiklikler', models.JSONField(blank=True, default=dict, verbose_name='Değişiklikler')),
                ('net_once', models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True, verbose_name='Önceki Net')),
                ('net_sonra', models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True, verbose_name='Sonraki Net')),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('hakedis', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='islem_kayitlari', to='personel.aylikhakedis', verbose_name='Bordro')),
                ('kullanici', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='bordro_islem_kayitlari', to=settings.AUTH_USER_MODEL, verbose_name='Kullanıcı')),
                ('sozlesme', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='bordro_islem_kayitlari', to='personel.personelsozlesme', verbose_name='Sözleşme')),
            ],
            options={
                'verbose_name': 'Bordro İşlem Kaydı',
                'verbose_name_plural': 'Bordro İşlem Kayıtları',
                'db_table': 'personel_bordro_islem_kaydi',
                'ordering': ['-created_at', '-id'],
                'indexes': [
                    models.Index(fields=['hakedis', 'created_at'], name='bordro_islem_hakedis_idx'),
                    models.Index(fields=['sozlesme', 'yil', 'ay'], name='bordro_islem_donem_idx'),
                ],
            },
        ),
    ]

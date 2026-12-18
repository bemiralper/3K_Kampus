from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('kurum', '0003_alter_kurum_app_logo_alter_kurum_favicon_and_more'),
        ('ogrenci', '0016_ogrenci_not_and_audit'),
        ('student_portal', '0004_studentportalaccount_area_league_opt_in'),
    ]

    operations = [
        migrations.CreateModel(
            name='StudentPushVapidConfig',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('singleton_key', models.CharField(default='default', max_length=32, unique=True)),
                ('public_key', models.CharField(max_length=255, verbose_name='VAPID Public Key (Base64URL)')),
                ('private_key_pem', models.TextField(verbose_name='VAPID Private Key (PEM)')),
                ('subject', models.CharField(default='mailto:bildirim@3kkampus.com', max_length=255, verbose_name='VAPID Subject')),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
            options={
                'verbose_name': 'Öğrenci Portalı Web Push VAPID Ayarı',
                'verbose_name_plural': 'Öğrenci Portalı Web Push VAPID Ayarları',
                'db_table': 'student_portal_push_vapid_config',
            },
        ),
        migrations.CreateModel(
            name='StudentPushSubscription',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('endpoint', models.TextField(verbose_name='Push Endpoint URL')),
                ('endpoint_hash', models.CharField(max_length=64, unique=True, verbose_name='Endpoint SHA-256')),
                ('p256dh', models.CharField(max_length=255, verbose_name='P-256 DH Public Key')),
                ('auth', models.CharField(max_length=128, verbose_name='Auth Secret')),
                ('device_label', models.CharField(blank=True, default='', max_length=120, verbose_name='Cihaz Adı')),
                ('user_agent', models.CharField(blank=True, default='', max_length=255, verbose_name='User-Agent')),
                ('is_active', models.BooleanField(default=True, verbose_name='Aktif')),
                ('failure_count', models.PositiveSmallIntegerField(default=0, verbose_name='Ardışık Hata Sayısı')),
                ('last_error', models.CharField(blank=True, default='', max_length=255, verbose_name='Son Hata')),
                ('last_pushed_at', models.DateTimeField(blank=True, null=True, verbose_name='Son Gönderim')),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('account', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='push_subscriptions', to='student_portal.studentportalaccount', verbose_name='Portal Hesabı')),
                ('kurum', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='student_push_subscriptions', to='kurum.kurum', verbose_name='Kurum')),
                ('student', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='portal_push_subscriptions', to='ogrenci.ogrenci', verbose_name='Öğrenci')),
            ],
            options={
                'verbose_name': 'Öğrenci Web Push Aboneliği',
                'verbose_name_plural': 'Öğrenci Web Push Abonelikleri',
                'db_table': 'student_portal_push_subscription',
                'ordering': ['-updated_at', '-id'],
            },
        ),
        migrations.AddIndex(
            model_name='studentpushsubscription',
            index=models.Index(fields=['student', 'is_active'], name='spps_student_active_idx'),
        ),
        migrations.AddIndex(
            model_name='studentpushsubscription',
            index=models.Index(fields=['account', 'is_active'], name='spps_account_active_idx'),
        ),
    ]

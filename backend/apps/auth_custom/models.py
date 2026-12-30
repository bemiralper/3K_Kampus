from django.conf import settings
from django.db import models


class UserAccountProfile(models.Model):
    """Kullanıcıya bağlı ek profil bilgileri (personel kaydı olmayan yöneticiler dahil)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='account_profile',
        verbose_name='Kullanıcı',
    )
    avatar = models.ImageField(
        'Profil Fotoğrafı',
        upload_to='users/avatars/',
        null=True,
        blank=True,
    )
    telefon = models.CharField('Telefon', max_length=20, blank=True, default='')
    cep_telefon = models.CharField('Cep Telefonu', max_length=20, blank=True, default='')
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)

    class Meta:
        db_table = 'auth_custom_user_profile'
        verbose_name = 'Kullanıcı Profil Ek Bilgisi'
        verbose_name_plural = 'Kullanıcı Profil Ek Bilgileri'

    def __str__(self):
        return f'{self.user.username} Profili'

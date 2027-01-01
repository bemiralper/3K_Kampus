"""
Personel Sözleşmeleri — Domain Modelleri

Varlıklar:
  1. PersonelSozlesme — Ana sözleşme kaydı (eğitim yılı bazlı)
  2. DersUcretTanim  — Sözleşmeye bağlı ders ücreti konfigürasyonu
  3. AylikHakedis    — Aylık puantaj / hakediş hesaplaması
"""
from django.db import models
from django.core.validators import MaxValueValidator, MinValueValidator
from decimal import Decimal, ROUND_HALF_UP
import uuid


# ═══════════════════════════════════════════════════════════════
#  ENUM / CHOICES
# ═══════════════════════════════════════════════════════════════

class SozlesmeTuru(models.TextChoices):
    TAM_ZAMANLI = 'TAM_ZAMANLI', 'Tam Zamanlı (Maaşlı)'
    DERS_UCRETLI = 'DERS_UCRETLI', 'Ders Ücretli'
    KARMA = 'KARMA', 'Karma (Maaş + Ders Ücreti)'


class SozlesmeDurumu(models.TextChoices):
    TASLAK = 'TASLAK', 'Taslak'
    AKTIF = 'AKTIF', 'Aktif'
    PASIF = 'PASIF', 'Pasif'
    FESHEDILDI = 'FESHEDILDI', 'Feshedildi'
    SURESI_DOLMU = 'SURESI_DOLMU', 'Süresi Doldu'
    # Geriye uyumluluk (migration öncesi kayıtlar)
    ASKIDA = 'ASKIDA', 'Askıda'
    SONA_ERDI = 'SONA_ERDI', 'Sona Erdi'


class DersUcretTipi(models.TextChoices):
    SAAT_BASI = 'SAAT_BASI', 'Saat Başı'
    DERS_BASI = 'DERS_BASI', 'Ders Başı'


class UcretTipi(models.TextChoices):
    SAAT_BASI = 'SAAT_BASI', 'Saat Başı'
    DERS_BASI = 'DERS_BASI', 'Ders Başı'
    AYLIK_PAKET = 'AYLIK_PAKET', 'Aylık Paket'


class HakedisDurumu(models.TextChoices):
    HESAPLANDI = 'HESAPLANDI', 'Hesaplandı'
    ONAYLANDI = 'ONAYLANDI', 'Onaylandı'
    ODENDI = 'ODENDI', 'Ödendi'
    IPTAL = 'IPTAL', 'İptal'


# ═══════════════════════════════════════════════════════════════
#  1) PERSONEL SÖZLEŞME
# ═══════════════════════════════════════════════════════════════

class PersonelSozlesme(models.Model):
    """
    Her personel için eğitim yılı bazlı sözleşme kaydı.

    İş kuralları:
    - Bir personelin aynı eğitim yılında aynı şubede en fazla 1 aktif sözleşmesi olabilir.
    - Farklı şubelerde (çoklu görevlendirme) ayrı sözleşme açılabilir.
    - Ders Ücretli türde brüt maaş 0 olabilir.
    - Karma türde hem brüt maaş hem ders ücreti tanımı olur.
    """

    # ─── İlişkiler ───
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='personel_sozlesmeleri',
        verbose_name='Kurum',
    )
    personel = models.ForeignKey(
        'personel.Personel',
        on_delete=models.CASCADE,
        related_name='sozlesmeler',
        verbose_name='Personel',
    )
    egitim_yili = models.ForeignKey(
        'egitim_yili.EgitimYili',
        on_delete=models.CASCADE,
        related_name='personel_sozlesmeleri',
        verbose_name='Eğitim Yılı',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='personel_sozlesmeleri',
        verbose_name='Şube',
    )
    gorevlendirme = models.ForeignKey(
        'personel.PersonelGorevlendirme',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='sozlesmeler',
        verbose_name='Görevlendirme',
    )

    # ─── Sözleşme Bilgileri ───
    sozlesme_no = models.CharField(
        'Sözleşme No',
        max_length=32,
        blank=True,
        db_index=True,
    )
    duzenlenme_tarihi = models.DateField(
        'Düzenlenme Tarihi',
        null=True,
        blank=True,
    )
    sozlesme_turu = models.CharField(
        'Sözleşme Türü',
        max_length=20,
        choices=SozlesmeTuru.choices,
        default=SozlesmeTuru.TAM_ZAMANLI,
    )
    durum = models.CharField(
        'Durum',
        max_length=20,
        choices=SozlesmeDurumu.choices,
        default=SozlesmeDurumu.TASLAK,
    )
    baslangic_tarihi = models.DateField('Sözleşme Başlangıcı')
    bitis_tarihi = models.DateField('Sözleşme Bitişi')

    # ─── Maaş Bilgileri ───
    brut_maas = models.DecimalField(
        'Brüt Maaş (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    net_maas = models.DecimalField(
        'Net Maaş (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    sgk_gun = models.PositiveSmallIntegerField(
        'SGK Gün Sayısı',
        default=30,
        help_text='Aylık SGK gün sayısı (0-30)',
    )

    # ─── Snapshot (PDF / yasal kayıt) ───
    personel_no_snapshot = models.CharField('Personel No', max_length=32, blank=True)
    brans_snapshot = models.CharField('Branş', max_length=200, blank=True)
    gorev_snapshot = models.CharField('Görev', max_length=200, blank=True)
    departman_snapshot = models.CharField('Departman', max_length=200, blank=True)

    # ─── Çalışma düzeni ───
    haftalik_calisma_gun_sayisi = models.DecimalField(
        'Haftalık Çalışma Gün Sayısı',
        max_digits=3,
        decimal_places=1,
        default=Decimal('5'),
        validators=[
            MinValueValidator(Decimal('0.5')),
            MaxValueValidator(Decimal('7')),
        ],
        help_text='Yarım gün için 0,5 adım (ör. 2,5).',
    )
    haftalik_izin_gunleri = models.JSONField(
        'Haftalık İzin Günleri',
        default=list,
        blank=True,
        help_text='1=Pazartesi … 7=Pazar',
    )
    ders_ucret_tipi = models.CharField(
        'Ders Ücret Tipi',
        max_length=20,
        choices=DersUcretTipi.choices,
        blank=True,
    )
    ders_birim_ucret = models.DecimalField(
        'Ders/Saat Birim Ücret (₺)',
        max_digits=10,
        decimal_places=2,
        default=Decimal('0.00'),
        validators=[MinValueValidator(Decimal('0.00'))],
    )

    # ─── Hesaplanmış özet (cache) ───
    toplam_calisma_suresi_ay = models.DecimalField(
        'Toplam Çalışma Süresi (Ay)',
        max_digits=8,
        decimal_places=2,
        default=Decimal('0.00'),
    )
    toplam_sozlesme_bedeli = models.DecimalField(
        'Toplam Sözleşme Bedeli (₺)',
        max_digits=14,
        decimal_places=2,
        default=Decimal('0.00'),
    )
    auto_save_rev = models.PositiveIntegerField('Auto Save Rev', default=0)

    # ─── Ders Ücreti Bayrağı ───
    ders_ucreti_aktif = models.BooleanField(
        'Ders Ücreti Aktif mi?',
        default=False,
        help_text='Sözleşmede ek ders ücreti var mı?',
    )

    # ─── Dosya Eki ───
    sozlesme_dosya = models.FileField(
        'Sözleşme Dosyası',
        upload_to='personel/sozlesmeler/%Y/',
        null=True, blank=True,
        help_text='Sözleşme PDF / taranmış belge',
    )

    # ─── Fesih Bilgileri ───
    fesih_tarihi = models.DateField(
        'Fesih Tarihi',
        null=True, blank=True,
        help_text='Sözleşmenin feshedildiği tarih',
    )
    fesih_sebebi = models.TextField(
        'Fesih Sebebi',
        blank=True,
        help_text='Fesih gerekçesi / açıklaması',
    )

    # ─── Notlar ───
    notlar = models.TextField('Notlar', blank=True)

    # ─── Zaman ───
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_sozlesme'
        verbose_name = 'Personel Sözleşme'
        verbose_name_plural = 'Personel Sözleşmeleri'
        ordering = ['-egitim_yili__baslangic_yil', 'personel__soyad']
        constraints = [
            models.UniqueConstraint(
                fields=['personel', 'egitim_yili', 'sube'],
                condition=models.Q(durum__in=['TASLAK', 'AKTIF', 'PASIF', 'ASKIDA']),
                name='unique_aktif_sozlesme_per_yil_sube',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'sozlesme_no'],
                condition=~models.Q(sozlesme_no=''),
                name='unique_sozlesme_no_per_kurum',
            ),
            models.CheckConstraint(
                condition=models.Q(bitis_tarihi__gte=models.F('baslangic_tarihi')),
                name='chk_sozlesme_tarih_sirasi',
            ),
            models.CheckConstraint(
                condition=models.Q(sgk_gun__lte=30),
                name='chk_sozlesme_sgk_gun_max',
            ),
            models.CheckConstraint(
                condition=models.Q(brut_maas__gte=0, net_maas__gte=0, ders_birim_ucret__gte=0),
                name='chk_sozlesme_maas_nonneg',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'egitim_yili', 'durum']),
            models.Index(fields=['personel', 'egitim_yili']),
        ]

    def __str__(self):
        return f"{self.personel.tam_ad} — {self.get_sozlesme_turu_display()} ({self.egitim_yili})"

    def save(self, *args, **kwargs):
        if not self.kurum_id:
            self.kurum_id = self.personel.kurum_id
        # Ders Ücretli türde brüt maaş kontrolü
        if self.sozlesme_turu == SozlesmeTuru.DERS_UCRETLI:
            self.ders_ucreti_aktif = True
        elif self.sozlesme_turu == SozlesmeTuru.KARMA:
            self.ders_ucreti_aktif = True
        super().save(*args, **kwargs)


# ═══════════════════════════════════════════════════════════════
#  2) ÜCRET DÖNEMİ (Dönemsel Ücretlendirme)
# ═══════════════════════════════════════════════════════════════

class UcretDonemi(models.Model):
    """
    Sözleşme içinde dönemsel maaş tanımı.
    Örn: İlk 3 ay 30.000₺, sonraki aylar 40.000₺
    Eğer sözleşmenin dönemleri varsa, o aya denk gelen dönemin maaşı kullanılır.
    Dönem yoksa sözleşmedeki sabit brut_maas/net_maas kullanılır.
    """

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.CASCADE,
        related_name='ucret_donemleri',
        verbose_name='Sözleşme',
    )

    baslangic_ay = models.PositiveSmallIntegerField(
        'Başlangıç Ayı',
        help_text='Sözleşmenin kaçıncı ayından itibaren (1-based). Ör: 1',
    )
    bitis_ay = models.PositiveSmallIntegerField(
        'Bitiş Ayı',
        help_text='Sözleşmenin kaçıncı ayına kadar (dahil). Ör: 3. 0=sonsuza kadar',
    )

    brut_maas = models.DecimalField(
        'Brüt Maaş (₺)',
        max_digits=12, decimal_places=2,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    net_maas = models.DecimalField(
        'Net Maaş (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        validators=[MinValueValidator(Decimal('0.00'))],
    )

    aciklama = models.CharField(
        'Açıklama',
        max_length=255,
        blank=True,
        help_text='Ör: Deneme süresi, Zam sonrası dönem vb.',
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_ucret_donemi'
        verbose_name = 'Ücret Dönemi'
        verbose_name_plural = 'Ücret Dönemleri'
        ordering = ['sozlesme', 'baslangic_ay']
        indexes = [
            models.Index(fields=['sozlesme', 'baslangic_ay']),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(baslangic_ay__gte=1)
                    & (models.Q(bitis_ay=0) | models.Q(bitis_ay__gte=models.F('baslangic_ay')))
                ),
                name='chk_ucret_donemi_ay_valid',
            ),
        ]

    def __str__(self):
        bitis = f"{self.bitis_ay}. ay" if self.bitis_ay else 'sonsuza kadar'
        return f"{self.baslangic_ay}. ay – {bitis}: {self.brut_maas}₺"


# ═══════════════════════════════════════════════════════════════
#  2b) AYLIK MAAŞ PLANI SATIRI
# ═══════════════════════════════════════════════════════════════

class MaasPlaniSatiri(models.Model):
    """Sözleşme maaş planı — ay bazlı satır."""

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.CASCADE,
        related_name='maas_plani',
        verbose_name='Sözleşme',
    )
    sira_no = models.PositiveSmallIntegerField('Ay Sırası', help_text='1, 2, 3 …')
    baslangic_tarihi = models.DateField('Başlangıç Tarihi')
    bitis_tarihi = models.DateField('Bitiş Tarihi')
    calisilan_gun = models.PositiveSmallIntegerField('Çalışılan Gün', default=0)
    maas = models.DecimalField(
        'Maaş (₺)',
        max_digits=12,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    aciklama = models.CharField('Açıklama', max_length=255, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_maas_plani_satiri'
        verbose_name = 'Maaş Planı Satırı'
        verbose_name_plural = 'Maaş Planı Satırları'
        ordering = ['sozlesme', 'sira_no']
        constraints = [
            models.UniqueConstraint(
                fields=['sozlesme', 'sira_no'],
                name='unique_maas_plani_sira',
            ),
            models.CheckConstraint(
                condition=models.Q(bitis_tarihi__gte=models.F('baslangic_tarihi')),
                name='chk_maas_plani_tarih_sirasi',
            ),
            models.CheckConstraint(
                condition=models.Q(maas__gte=0),
                name='chk_maas_plani_maas_nonneg',
            ),
        ]

    def __str__(self):
        return f"{self.sira_no}. ay — {self.maas}₺"


class SozlesmeMesaiSaati(models.Model):
    """Haftalık mesai saatleri — gün bazlı."""

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.CASCADE,
        related_name='mesai_saatleri',
        verbose_name='Sözleşme',
    )
    gun = models.PositiveSmallIntegerField(
        'Gün',
        help_text='1=Pazartesi … 7=Pazar',
    )
    baslangic = models.TimeField('Başlangıç', null=True, blank=True)
    bitis = models.TimeField('Bitiş', null=True, blank=True)
    mola_dakika = models.PositiveSmallIntegerField('Mola (dk)', default=0)
    aktif = models.BooleanField('Çalışma Günü', default=True)

    class Meta:
        db_table = 'personel_sozlesme_mesai'
        verbose_name = 'Mesai Saati'
        verbose_name_plural = 'Mesai Saatleri'
        ordering = ['sozlesme', 'gun']
        constraints = [
            models.UniqueConstraint(
                fields=['sozlesme', 'gun'],
                name='unique_sozlesme_mesai_gun',
            ),
            models.CheckConstraint(
                condition=models.Q(gun__gte=1, gun__lte=7),
                name='chk_sozlesme_mesai_gun_range',
            ),
        ]

    def __str__(self):
        return f"Gün {self.gun}: {self.baslangic}-{self.bitis}"


class SozlesmeMadde(models.Model):
    """Sözleşme ek maddeleri — sıralı metin."""

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.CASCADE,
        related_name='maddeler',
        verbose_name='Sözleşme',
    )
    sira = models.PositiveSmallIntegerField('Sıra')
    metin = models.TextField('Madde Metni')

    class Meta:
        db_table = 'personel_sozlesme_madde'
        verbose_name = 'Sözleşme Maddesi'
        verbose_name_plural = 'Sözleşme Maddeleri'
        ordering = ['sozlesme', 'sira']
        constraints = [
            models.UniqueConstraint(
                fields=['sozlesme', 'sira'],
                name='unique_sozlesme_madde_sira',
            ),
        ]

    def __str__(self):
        return f"{self.sira}. {self.metin[:40]}"


# ═══════════════════════════════════════════════════════════════
#  3) DERS ÜCRETİ TANIMI
# ═══════════════════════════════════════════════════════════════

class DersUcretTanim(models.Model):
    """
    Sözleşmeye bağlı ders ücreti konfigürasyonu.
    Birden fazla branş/ders için farklı ücret tanımlanabilir.
    """

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.CASCADE,
        related_name='ders_ucretleri',
        verbose_name='Sözleşme',
    )
    brans = models.ForeignKey(
        'egitim_tanimlari.Brans',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='ders_ucret_tanimlari',
        verbose_name='Branş / Ders',
    )

    ucret_tipi = models.CharField(
        'Ücret Tipi',
        max_length=20,
        choices=UcretTipi.choices,
        default=UcretTipi.SAAT_BASI,
    )
    birim_ucret = models.DecimalField(
        'Birim Ücret (₺)',
        max_digits=10, decimal_places=2,
        validators=[MinValueValidator(Decimal('0.01'))],
    )
    haftalik_saat = models.DecimalField(
        'Haftalık Planlanan Saat',
        max_digits=5, decimal_places=1,
        default=Decimal('0.0'),
    )
    min_saat = models.DecimalField(
        'Aylık Min Saat',
        max_digits=5, decimal_places=1,
        null=True, blank=True,
        help_text='Garanti edilen minimum aylık saat',
    )
    max_saat = models.DecimalField(
        'Aylık Max Saat',
        max_digits=5, decimal_places=1,
        null=True, blank=True,
    )
    notlar = models.CharField('Not', max_length=255, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_ders_ucret_tanim'
        verbose_name = 'Ders Ücreti Tanımı'
        verbose_name_plural = 'Ders Ücreti Tanımları'
        ordering = ['sozlesme', 'brans__ad']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(birim_ucret__gt=0),
                name='chk_ders_ucret_birim_pos',
            ),
        ]

    def __str__(self):
        brans_ad = self.brans.ad if self.brans else 'Genel'
        return f"{brans_ad} — {self.birim_ucret}₺/{self.get_ucret_tipi_display()}"


# ═══════════════════════════════════════════════════════════════
#  4) AYLIK HAKEDİŞ
# ═══════════════════════════════════════════════════════════════

class AylikHakedis(models.Model):
    """
    Her ay için hesaplanan personel hakediş / bordro kaydı.

    İş kuralları:
    - Bir sözleşme + ay kombinasyonu benzersiz olmalı.
    - Onaylanmış hakediş değiştirilemez (sadece iptal + yeni oluştur).
    - Ödendi olarak işaretlendiğinde ödeme tarihi zorunlu.
    """

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.PROTECT,
        related_name='hakedisler',
        verbose_name='Sözleşme',
    )
    finans_gider = models.OneToOneField(
        'finans.GiderKaydi', on_delete=models.PROTECT, null=True, blank=True,
        related_name='personel_bordrosu',
    )

    # ─── Dönem ───
    yil = models.PositiveSmallIntegerField('Yıl', help_text='Ör: 2026')
    ay = models.PositiveSmallIntegerField('Ay', help_text='1-12')

    # ─── Kalemler ───
    sabit_maas = models.DecimalField(
        'Aylık Maaş (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
    )
    toplam_ders_saati = models.DecimalField(
        'Toplam Ders Saati',
        max_digits=7, decimal_places=1,
        default=Decimal('0.0'),
    )
    ders_basi_ucret = models.DecimalField(
        'Ders Başı Birim Ücret (₺)',
        max_digits=10, decimal_places=2,
        default=Decimal('0.00'),
        help_text='Sözleşmeden otomatik gelir',
    )
    ders_ucreti_toplam = models.DecimalField(
        'Ders Ücreti Toplamı (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
    )
    prim = models.DecimalField(
        'Prim (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        help_text='Performans primi, hedef primi vb.',
    )
    fazla_mesai = models.DecimalField(
        'Fazla Mesai (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
    )
    ek_odeme = models.DecimalField(
        'Ek Ödemeler (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        help_text='İkramiye, yol yardımı vb.',
    )
    ozel_ders_hakedis_toplam = models.DecimalField(
        'Özel Ders Hakediş Toplamı (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        help_text='Onaylanmış birebir/özel ders hakedişlerinin bordroya aktarılan tutarı',
    )
    avans = models.DecimalField(
        'Avans / Ön Ödeme (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        help_text='Daha önce yapılan ön ödeme',
    )
    kesintiler = models.DecimalField(
        'Diğer Kesintiler (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
        help_text='SGK, vergi, ceza vb.',
    )

    # ─── Toplamlar ───
    brut_toplam = models.DecimalField(
        'Brüt Toplam (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
    )
    net_hakedis = models.DecimalField(
        'Net Hakediş (₺)',
        max_digits=12, decimal_places=2,
        default=Decimal('0.00'),
    )

    # ─── Durum ───
    durum = models.CharField(
        'Durum',
        max_length=20,
        choices=HakedisDurumu.choices,
        default=HakedisDurumu.HESAPLANDI,
    )
    odeme_tarihi = models.DateField(
        'Ödeme Tarihi',
        null=True, blank=True,
    )
    notlar = models.TextField('Notlar', blank=True)

    # ─── Zaman ───
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_aylik_hakedis'
        verbose_name = 'Aylık Hakediş'
        verbose_name_plural = 'Aylık Hakedişler'
        ordering = ['-yil', '-ay']
        constraints = [
            models.UniqueConstraint(
                fields=['sozlesme', 'yil', 'ay'],
                name='unique_hakedis_sozlesme_ay',
            ),
            models.CheckConstraint(
                condition=models.Q(ay__gte=1, ay__lte=12),
                name='chk_hakedis_ay_range',
            ),
        ]
        indexes = [
            models.Index(fields=['durum']),
        ]

    def __str__(self):
        return f"{self.sozlesme.personel.tam_ad} — {self.ay}/{self.yil} ({self.get_durum_display()})"

    def hesapla(self):
        """
        Brüt toplam ve net hakediş hesapla.
        ders_ucreti_toplam = ders_basi_ucret × toplam_ders_saati (otomatik)
        brüt = maaş + ders_ücreti + prim + fazla_mesai + ek_ödeme
        net  = brüt - avans - kesintiler
        """
        self.ders_ucreti_toplam = (self.ders_basi_ucret * self.toplam_ders_saati).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        self.brut_toplam = (
            self.sabit_maas
            + self.ders_ucreti_toplam
            + self.prim
            + self.fazla_mesai
            + self.ek_odeme
            + self.ozel_ders_hakedis_toplam
        )
        self.brut_toplam = self.brut_toplam.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        self.net_hakedis = (self.brut_toplam - self.avans - self.kesintiler).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        return self


# ═══════════════════════════════════════════════════════════════
#  4b) BORDRO İŞLEM GEÇMİŞİ (denetim izi)
# ═══════════════════════════════════════════════════════════════

class BordroIslemTuru(models.TextChoices):
    OLUSTURMA = 'OLUSTURMA', 'Oluşturuldu'
    HESAPLAMA = 'HESAPLAMA', 'Yeniden hesaplandı'
    DUZELTME = 'DUZELTME', 'Elle düzeltildi'
    AVANS = 'AVANS', 'Avans mahsubu güncellendi'
    OZEL_DERS = 'OZEL_DERS', 'Özel ders aktarımı'
    ONAY = 'ONAY', 'Onaylandı'
    ONAY_GERI_AL = 'ONAY_GERI_AL', 'Onay geri alındı'
    ODEME = 'ODEME', 'Ödeme kaydedildi'
    ODEME_IPTAL = 'ODEME_IPTAL', 'Ödeme iptal edildi'
    SILME = 'SILME', 'Silindi'


class BordroIslemKaydi(models.Model):
    """
    Bordro satırında yapılan her hesap, düzeltme ve durum değişikliğinin kaydı.

    - Yalnız eklenir; güncellenmez. Bordro silinse de kayıt kalır (hakedis=NULL,
      sözleşme + dönem bilgisi korunur).
    - `degisiklikler`: {alan: [eski, yeni]} — parasal değerler metin olarak saklanır.
    """

    hakedis = models.ForeignKey(
        AylikHakedis,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='islem_kayitlari',
        verbose_name='Bordro',
    )
    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='bordro_islem_kayitlari',
        verbose_name='Sözleşme',
    )
    yil = models.PositiveSmallIntegerField('Yıl')
    ay = models.PositiveSmallIntegerField('Ay')
    islem = models.CharField('İşlem', max_length=20, choices=BordroIslemTuru.choices)
    aciklama = models.CharField('Açıklama', max_length=500, blank=True)
    degisiklikler = models.JSONField('Değişiklikler', default=dict, blank=True)
    net_once = models.DecimalField('Önceki Net', max_digits=12, decimal_places=2, null=True, blank=True)
    net_sonra = models.DecimalField('Sonraki Net', max_digits=12, decimal_places=2, null=True, blank=True)
    kullanici = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='bordro_islem_kayitlari',
        verbose_name='Kullanıcı',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'personel_bordro_islem_kaydi'
        verbose_name = 'Bordro İşlem Kaydı'
        verbose_name_plural = 'Bordro İşlem Kayıtları'
        ordering = ['-created_at', '-id']
        indexes = [
            models.Index(fields=['hakedis', 'created_at'], name='bordro_islem_hakedis_idx'),
            models.Index(fields=['sozlesme', 'yil', 'ay'], name='bordro_islem_donem_idx'),
        ]

    def __str__(self):
        return f'{self.ay:02d}/{self.yil} — {self.get_islem_display()}'


# ═══════════════════════════════════════════════════════════════
#  5) AVANS KAYDI
# ═══════════════════════════════════════════════════════════════

class AvansKaydi(models.Model):
    """
    Personele yapılan avans/ön ödeme kayıtları.
    Bordrodaki 'avans' alanı bu kayıtlardan otomatik toplanır.
    """

    sozlesme = models.ForeignKey(
        PersonelSozlesme,
        on_delete=models.PROTECT,
        related_name='avans_kayitlari',
        verbose_name='Sözleşme',
    )
    finans_gider = models.ForeignKey(
        'finans.GiderKaydi',
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='personel_avanslari',
        verbose_name='Finans Gider Kaydı',
    )
    grup_id = models.UUIDField(
        default=uuid.uuid4,
        db_index=True,
        editable=False,
        verbose_name='Avans Grup Kimliği',
        help_text='Taksitli avans satırlarını ve tekrar eden istekleri aynı işlemde birleştirir.',
    )

    tarih = models.DateField('Avans Tarihi')
    tutar = models.DecimalField(
        'Tutar (₺)',
        max_digits=12, decimal_places=2,
        validators=[MinValueValidator(Decimal('0.01'))],
    )
    aciklama = models.CharField(
        'Açıklama',
        max_length=500,
        blank=True,
        help_text='Avansın nedeni / açıklaması',
    )

    # Hangi aya mahsup edileceği
    mahsup_yil = models.PositiveSmallIntegerField('Mahsup Yılı', help_text='Hangi yılın bordrosundan düşülecek')
    mahsup_ay = models.PositiveSmallIntegerField('Mahsup Ayı', help_text='Hangi ayın bordrosundan düşülecek (1-12)')

    olusturan = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='olusturulan_avanslar',
        verbose_name='Oluşturan',
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'personel_avans_kaydi'
        verbose_name = 'Avans Kaydı'
        verbose_name_plural = 'Avans Kayıtları'
        ordering = ['-tarih']
        indexes = [
            models.Index(fields=['sozlesme', 'mahsup_yil', 'mahsup_ay']),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['grup_id', 'mahsup_yil', 'mahsup_ay'],
                name='personel_avans_grup_ay_uniq',
            ),
            models.CheckConstraint(
                condition=models.Q(mahsup_ay__gte=1, mahsup_ay__lte=12),
                name='chk_avans_mahsup_ay_range',
            ),
            models.CheckConstraint(
                condition=models.Q(tutar__gt=0),
                name='chk_avans_tutar_pos',
            ),
        ]

    def __str__(self):
        return f"{self.sozlesme.personel.tam_ad} — {self.tarih} — {self.tutar}₺"

"""
Ogrenci Domain Models
Production-Grade SaaS Multi-Tenant Architecture
"""
from django.conf import settings
from django.db import models
from django.core.validators import RegexValidator


# Öğrenci ve OgrenciVeli için tek kaynak yakınlık/veli türü seçenekleri
VELI_TURU_CHOICES = [
    ('anne', 'Anne'),
    ('baba', 'Baba'),
    ('kiz_kardes', 'Kız Kardeş'),
    ('erkek_kardes', 'Erkek Kardeş'),
    ('dayi_amca', 'Dayı / Amca'),
    ('hala_teyze', 'Hala / Teyze'),
    ('egitim_masraf', 'Eğitim Masraflarını Karşılayan'),
    ('diger', 'Diğer'),
]


class Ogrenci(models.Model):
    """
    Student (Persistent Entity - Year Independent)
    
    KALICI VARLIK - Eğitim yılından bağımsız
    
    KURALLAR:
    - Öğrenci bir kez tanımlanır
    - Sınıf bilgisi BURADA OLMAZ
    - Eğitim yılı bilgisi BURADA OLMAZ
    - Yıllık ilişkiler OgrenciKayit tablosunda tutulur
    """
    
    # Tenant isolation
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='ogrenciler',
        verbose_name='Kurum'
    )
    sube = models.ForeignKey(
        'sube.Sube',
        on_delete=models.CASCADE,
        related_name='ogrenciler',
        verbose_name='Şube'
    )

    kisi = models.ForeignKey(
        'kimlik.Kisi',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='ogrenci_kayitlari_kisi',
        verbose_name='Merkezi Kişi',
    )
    
    # Kimlik bilgileri
    tc_kimlik_no = models.CharField(
        'TC Kimlik No',
        max_length=11,
        validators=[
            RegexValidator(
                regex=r'^\d{11}$',
                message='TC Kimlik No 11 haneli olmalıdır'
            )
        ],
        blank=True,
        null=True
    )
    
    ad = models.CharField('Ad', max_length=100)
    soyad = models.CharField('Soyad', max_length=100)
    dogum_tarihi = models.DateField('Doğum Tarihi', null=True, blank=True)
    
    CINSIYET_CHOICES = [
        ('E', 'Erkek'),
        ('K', 'Kadın'),
    ]
    cinsiyet = models.CharField(
        'Cinsiyet',
        max_length=1,
        choices=CINSIYET_CHOICES,
        null=True,
        blank=True
    )
    
    # Kayıt Türü
    KAYIT_TURU_CHOICES = [
        ('asil', 'Asil'),
        ('misafir', 'Misafir'),
        ('yaz_programi', 'Yaz Programı'),
    ]
    kayit_turu = models.CharField(
        'Kayıt Türü',
        max_length=50,
        default='asil',
        help_text='Kurum Yönetimi > Kayıt Tanımları lookup kodu',
    )
    
    # Profil Fotoğrafı
    profil_foto = models.ImageField(
        'Profil Fotoğrafı',
        upload_to='ogrenci/profil/',
        blank=True,
        null=True
    )
    
    # İletişim
    telefon = models.CharField('Telefon', max_length=20, blank=True)
    whatsapp_uygun = models.BooleanField(
        'WhatsApp uygun',
        default=True,
        db_index=True,
        help_text='Kapalıysa bu numaraya WhatsApp gönderilmez.',
    )
    email = models.EmailField('E-posta', blank=True)
    adres = models.TextField('Adres', blank=True)
    
    # Veli bilgileri (OgrenciVeli.VELI_TURU_CHOICES ile ortak tek sözlük)
    YAKINLIK_DERECESI_CHOICES = VELI_TURU_CHOICES
    veli_ad_soyad = models.CharField('Veli Ad Soyad', max_length=200, blank=True)
    veli_telefon = models.CharField('Veli Telefon', max_length=20, blank=True)
    veli_yakinlik = models.CharField('Yakınlık Derecesi', max_length=20, choices=YAKINLIK_DERECESI_CHOICES, blank=True)
    
    # Durum
    aktif_mi = models.BooleanField('Aktif', default=True)
    
    # Zaman damgaları
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci'
        verbose_name = 'Öğrenci'
        verbose_name_plural = 'Öğrenciler'
        ordering = ['soyad', 'ad']
        constraints = [
            # TC unique per kurum (bazı kurumlar TC kullanmayabilir)
            models.UniqueConstraint(
                fields=['kurum', 'tc_kimlik_no'],
                name='unique_kurum_tc',
                condition=models.Q(tc_kimlik_no__isnull=False)
            )
        ]
        indexes = [
            models.Index(fields=['kurum', 'sube', 'aktif_mi']),
            models.Index(fields=['tc_kimlik_no']),
            models.Index(fields=['ad', 'soyad']),
        ]
    
    def __str__(self):
        return f"{self.ad} {self.soyad}"
    
    @property
    def tam_ad(self):
        return f"{self.ad} {self.soyad}"


class OgrenciKayit(models.Model):
    """
    Student Enrollment (THE MOST CRITICAL TABLE)
    
    YILLIK İLİŞKİ - Öğrenci ile Sınıf/Eğitim Yılı arasındaki bağ
    
    KURALLAR:
    - Aynı öğrenci aynı eğitim yılında SADECE 1 KEZ kayıt olabilir
    - Tenant isolation: kurum + sube + egitim_yili
    - Bu tablo olmadan öğrenci hiçbir sınıfa ait değildir
    
    UNIQUE CONSTRAINT: (ogrenci_id, egitim_yili_id) ZORUNLU
    """
    
    # Öğrenci (KALICI)
    ogrenci = models.ForeignKey(
        'Ogrenci',
        on_delete=models.CASCADE,
        related_name='kayitlar',
        verbose_name='Öğrenci'
    )
    
    # Sınıf (YILLIK — manuel atama, boş bırakılabilir)
    sinif = models.ForeignKey(
        'sinif.Sinif',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='kayitlar',
        verbose_name='Sınıf'
    )

    # Sınıf seviyesi (sinif atanmamış olsa bile kayıt sırasında seçilen seviye)
    sinif_seviyesi = models.ForeignKey(
        'egitim_tanimlari.SinifSeviyesi',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='ogrenci_kayitlari',
        verbose_name='Sınıf Seviyesi',
    )

    # Alan (11/12/mezun kayıtlarında seçilen alan — sözleşme paket filtresi için)
    alan = models.ForeignKey(
        'egitim_tanimlari.Alan',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='ogrenci_kayitlari_alan',
        verbose_name='Alan',
    )
    
    # Eğitim Yılı (ZORUNLU - Tenant isolation için)
    egitim_yili = models.ForeignKey(
        'egitim_yili.EgitimYili',
        on_delete=models.CASCADE,
        related_name='ogrenci_kayitlari',
        verbose_name='Eğitim Yılı'
    )
    
    # Tenant isolation (denormalized for fast queries)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='ogrenci_kayitlari',
        verbose_name='Kurum'
    )
    sube = models.ForeignKey(
        'sube.Sube',
        on_delete=models.CASCADE,
        related_name='ogrenci_kayitlari',
        verbose_name='Şube'
    )
    
    # Kayıt bilgileri
    kayit_tarihi = models.DateField('Kayıt Tarihi', auto_now_add=True)
    
    # Ek kayıt bilgileri
    okul_no = models.CharField('Okul Numarası', max_length=20, blank=True)
    
    GIRIS_TURU_CHOICES = [
        ('yeni_kayit', 'Yeni Kayıt'),
        ('kayit_yenileme', 'Kayıt Yenileme'),
        ('zorunlu_kayit', 'Zorunlu Kayıt'),
        ('on_kayit', 'Ön Kayıt'),
        ('kayit_gorusmesi', 'Kayıt Görüşmesi'),
    ]
    giris_turu = models.CharField(
        'Giriş Türü',
        max_length=20,
        choices=GIRIS_TURU_CHOICES,
        default='yeni_kayit'
    )
    
    giris_tarihi = models.DateField('Giriş Tarihi', null=True, blank=True)
    school = models.ForeignKey(
        'okul.Okul',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='ogrenci_kayitlari',
        verbose_name='Okul',
        db_column='school_id',
    )
    geldigi_okul = models.CharField('Geldiği Okul', max_length=200, blank=True)
    referans = models.CharField('Referans Kişi/Kurum', max_length=200, blank=True)
    
    kaydi_alan = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='kaydettiği_ogrenciler',
        verbose_name='Kaydı Alan'
    )
    
    # Durum
    aktif_mi = models.BooleanField('Aktif', default=True)
    
    # Zaman damgaları
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci_kayit'
        verbose_name = 'Öğrenci Kaydı'
        verbose_name_plural = 'Öğrenci Kayıtları'
        ordering = ['-egitim_yili', 'ogrenci__soyad', 'ogrenci__ad']
        constraints = [
            # KRİTİK: Aynı öğrenci aynı yılda sadece 1 kez kayıt
            models.UniqueConstraint(
                fields=['ogrenci', 'egitim_yili'],
                name='unique_ogrenci_per_year'
            )
        ]
        indexes = [
            models.Index(fields=['kurum', 'sube', 'egitim_yili', 'aktif_mi']),
            models.Index(fields=['sinif', 'aktif_mi']),
            models.Index(fields=['sube', 'school'], name='ogrenci_kayit_sube_school_idx'),
        ]
    
    def __str__(self):
        sinif_ad = self.sinif.ad if self.sinif_id and self.sinif else 'Sınıfsız'
        return f"{self.ogrenci.tam_ad} - {sinif_ad} ({self.egitim_yili.yil_str})"
    
    def save(self, *args, **kwargs):
        # Denormalized tenant fields otomatik doldur
        if not self.kurum_id:
            self.kurum_id = self.ogrenci.kurum_id
        if not self.sube_id:
            self.sube_id = self.ogrenci.sube_id
        super().save(*args, **kwargs)


class OgrenciAdres(models.Model):
    """Öğrenci Adres Bilgileri"""
    
    ogrenci = models.ForeignKey(
        'Ogrenci',
        on_delete=models.CASCADE,
        related_name='adresler',
        verbose_name='Öğrenci'
    )
    
    ADRES_TURU_CHOICES = [
        ('ev', 'Ev'),
        ('is', 'İş'),
        ('diger', 'Diğer'),
    ]
    adres_turu = models.CharField(
        'Adres Türü',
        max_length=10,
        choices=ADRES_TURU_CHOICES,
        default='ev'
    )
    
    adres = models.TextField('Adres')
    il = models.CharField('İl', max_length=50, blank=True)
    ilce = models.CharField('İlçe', max_length=50, blank=True)
    posta_kodu = models.CharField('Posta Kodu', max_length=10, blank=True)
    
    varsayilan = models.BooleanField('Varsayılan', default=False)
    
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci_adres'
        verbose_name = 'Öğrenci Adresi'
        verbose_name_plural = 'Öğrenci Adresleri'
        ordering = ['-varsayilan', '-created_at']
    
    def __str__(self):
        return f"{self.ogrenci.tam_ad} - {self.get_adres_turu_display()}"


class OgrenciVeli(models.Model):
    """Öğrenci Veli Bilgileri"""
    
    ogrenci = models.ForeignKey(
        'Ogrenci',
        on_delete=models.CASCADE,
        related_name='veliler',
        verbose_name='Öğrenci'
    )

    kisi = models.ForeignKey(
        'kimlik.Kisi',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='veli_kayitlari',
        verbose_name='Merkezi Kişi',
    )
    
    VELI_TURU_CHOICES = VELI_TURU_CHOICES
    veli_turu = models.CharField(
        'Veli Türü',
        max_length=20,
        choices=VELI_TURU_CHOICES
    )
    
    tc_kimlik_no = models.CharField(
        'TC Kimlik No',
        max_length=11,
        blank=True,
        validators=[
            RegexValidator(
                regex=r'^\d{11}$',
                message='TC Kimlik No 11 haneli olmalıdır'
            )
        ]
    )
    
    ad = models.CharField('Ad', max_length=100)
    soyad = models.CharField('Soyad', max_length=100)
    telefon = models.CharField('Telefon', max_length=20, blank=True)
    telefonlar = models.JSONField(
        'Telefon Numaraları',
        default=list,
        blank=True,
        help_text='[{"numara":"05xx","etiket":"Cep","whatsapp_varsayilan":true}] — telefon alanı WhatsApp varsayılanıdır.',
    )
    email = models.EmailField('E-posta', blank=True)
    
    # SMS Bildirimleri (JSON array olarak saklanacak)
    sms_bildirimleri = models.JSONField(
        'SMS Bildirimleri',
        default=list,
        blank=True,
        help_text='Hangi konularda SMS alacak: devamsizlik, odeme, duyuru vs.'
    )
    sms_tercih_kayitli = models.BooleanField(
        'Bildirim tercihi kaydedildi',
        default=False,
        help_text='Formdan açıkça kaydedildiyse liste kelimesi kelimesine uygulanır. Eski kayıtlarda kapalıdır.',
    )
    
    egitim_seviyesi = models.CharField('Eğitim Seviyesi', max_length=100, blank=True)
    meslek = models.CharField('Meslek', max_length=100, blank=True)
    calistigi_kurum = models.CharField('Çalıştığı Kurum', max_length=200, blank=True)
    
    ogrenci_kendi_velisi = models.BooleanField('Öğrenci Kendi Velisi', default=False)
    varsayilan = models.BooleanField('Varsayılan', default=False)
    
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci_veli'
        verbose_name = 'Öğrenci Velisi'
        verbose_name_plural = 'Öğrenci Velileri'
        ordering = ['-varsayilan', 'veli_turu']
        constraints = [
            models.UniqueConstraint(
                fields=['ogrenci'],
                condition=models.Q(varsayilan=True),
                name='unique_varsayilan_veli_per_ogrenci',
            )
        ]
    
    def __str__(self):
        return f"{self.ad} {self.soyad} ({self.get_veli_turu_display()})"
    
    @property
    def tam_ad(self):
        return f"{self.ad} {self.soyad}"


class OgrenciEgitimPaketi(models.Model):
    """Öğrencinin kayıtlı olduğu eğitim paketleri"""
    
    ogrenci = models.ForeignKey(
        'Ogrenci',
        on_delete=models.CASCADE,
        related_name='egitim_paketleri_kayit',
        verbose_name='Öğrenci'
    )
    
    # Paket türü ve ID - GenericForeignKey benzeri ama daha basit
    PAKET_TURU_CHOICES = [
        ('grup_dersi', 'Grup Dersi'),
        ('ozel_ders', 'Özel Ders'),
        ('premium', 'Premium Paket'),
        ('yayin', 'Yayın Paketi'),
        ('deneme', 'Deneme'),
        ('davranis', 'Davranış'),
    ]
    paket_turu = models.CharField(
        'Paket Türü',
        max_length=20,
        choices=PAKET_TURU_CHOICES
    )
    paket_id = models.IntegerField('Paket ID')
    paket_adi = models.CharField('Paket Adı', max_length=200, blank=True)

    # Bir üst pakete (grup dersi / premium) ücretsiz dahil edilen paketler için işaret.
    # True ise sözleşmede tekrar faturalanmaz (ör. grup dersine dahil yayın paketi).
    dahil_mi = models.BooleanField(
        'Pakete Dahil',
        default=False,
        help_text='True ise ücretsiz — bir grup dersi/premium pakete dahildir'
    )
    kaynak_paket_turu = models.CharField(
        'Kaynak Paket Türü',
        max_length=20,
        blank=True,
        help_text='Dahil olduğu paket türü: grup_dersi, premium vb.'
    )
    kaynak_paket_id = models.IntegerField(
        'Kaynak Paket ID',
        null=True,
        blank=True,
        help_text='Dahil olduğu paketin DB ID\'si'
    )

    kayit_tarihi = models.DateField('Kayıt Tarihi', auto_now_add=True)
    baslangic_tarihi = models.DateField('Başlangıç Tarihi', null=True, blank=True)
    bitis_tarihi = models.DateField('Bitiş Tarihi', null=True, blank=True)
    
    aktif_mi = models.BooleanField('Aktif', default=True)
    
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci_egitim_paketi'
        verbose_name = 'Öğrenci Eğitim Paketi'
        verbose_name_plural = 'Öğrenci Eğitim Paketleri'
        ordering = ['-created_at']
    
    def __str__(self):
        return f"{self.ogrenci.tam_ad} - {self.paket_adi or self.get_paket_turu_display()}"


class OgrenciEkHizmet(models.Model):
    """
    Öğrencinin aldığı ek hizmetler — Kütüphane, Koçluk, Deneme vb.
    
    Grup dersine dahil ise: dahil_mi=True, fiyat=0
    Ayrı satın alındıysa: dahil_mi=False, fiyat=satış_fiyatı
    
    Bu tablo öğrencinin hangi hizmetlere erişimi olduğunu belirler:
    - Koçluk: Bu tabloda aktif koçluk kaydı olan öğrenci → koç atamasında listede görünür
    - Kütüphane: Bu tabloda aktif kütüphane kaydı olan öğrenci → kütüphane modülünde görünür
    - Deneme: Bu tabloda aktif deneme kaydı olan öğrenci → deneme sınavlarına erişebilir
    """
    
    ogrenci = models.ForeignKey(
        'Ogrenci',
        on_delete=models.CASCADE,
        related_name='ek_hizmetler',
        verbose_name='Öğrenci'
    )
    
    ek_hizmet = models.ForeignKey(
        'egitim_paketleri.EkHizmet',
        on_delete=models.PROTECT,
        related_name='ogrenci_kayitlari',
        verbose_name='Ek Hizmet'
    )
    
    # Fiyat bilgisi — satış anındaki fiyat sabitlenir
    fiyat = models.DecimalField(
        'Fiyat',
        max_digits=10,
        decimal_places=2,
        default=0,
        help_text='Satış anındaki fiyat. Dahil ise 0.'
    )
    
    # Pakete dahil mi?
    dahil_mi = models.BooleanField(
        'Pakete Dahil',
        default=False,
        help_text='True ise ücretsiz — eğitim paketine (grup dersi) dahildir'
    )
    
    # Hangi paketin dahilinde? (opsiyonel)
    kaynak_paket_turu = models.CharField(
        'Kaynak Paket Türü',
        max_length=20,
        blank=True,
        help_text='Dahil olduğu paket türü: grup_dersi, ozel_ders vb.'
    )
    kaynak_paket_id = models.IntegerField(
        'Kaynak Paket ID',
        null=True,
        blank=True,
        help_text='Dahil olduğu paketin DB ID\'si'
    )
    
    # Eğitim yılı — erişim kontrolü için
    egitim_yili = models.ForeignKey(
        'egitim_yili.EgitimYili',
        on_delete=models.PROTECT,
        related_name='ogrenci_ek_hizmetleri',
        verbose_name='Eğitim Yılı',
        null=True,
        blank=True
    )
    
    aktif_mi = models.BooleanField('Aktif', default=True)
    
    baslangic_tarihi = models.DateField('Başlangıç Tarihi', null=True, blank=True)
    bitis_tarihi = models.DateField('Bitiş Tarihi', null=True, blank=True)
    
    created_at = models.DateTimeField('Oluşturma Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Güncelleme Tarihi', auto_now=True)
    
    class Meta:
        db_table = 'ogrenci_ek_hizmet'
        verbose_name = 'Öğrenci Ek Hizmet'
        verbose_name_plural = 'Öğrenci Ek Hizmetleri'
        ordering = ['-created_at']
        constraints = [
            # Aynı öğrenci, aynı hizmet, aynı eğitim yılında tek aktif satır.
            # Farklı eğitim yılları ayrı satırdır; biri diğerinin yılını taşımaz.
            models.UniqueConstraint(
                fields=['ogrenci', 'ek_hizmet', 'egitim_yili'],
                condition=models.Q(aktif_mi=True),
                name='unique_ogrenci_ek_hizmet_yil_aktif',
            ),
            models.UniqueConstraint(
                fields=['ogrenci', 'ek_hizmet'],
                condition=models.Q(aktif_mi=True, egitim_yili__isnull=True),
                name='unique_ogrenci_ek_hizmet_yilsiz_aktif',
            ),
        ]
        indexes = [
            models.Index(fields=['ogrenci', 'aktif_mi']),
            models.Index(fields=['ek_hizmet', 'aktif_mi']),
            models.Index(fields=['egitim_yili', 'aktif_mi']),
        ]
    
    def __str__(self):
        durum = "Dahil" if self.dahil_mi else f"{self.fiyat} TL"
        return f"{self.ogrenci.tam_ad} — {self.ek_hizmet.ad} ({durum})"
    
    @property
    def hizmet_turu(self):
        """Ek hizmetin türünü döndürür — kolay erişim"""
        return self.ek_hizmet.hizmet_turu


class OgrenciNotKategori:
    FINANS = 'finans'
    EGITIM = 'egitim'
    KOCLUK = 'kocluk'
    VELI_ILETISIMI = 'veli_iletisimi'
    DEVAMSIZLIK = 'devamsizlik'
    SOZLESME = 'sozlesme'
    GENEL = 'genel'
    DIGER = 'diger'

    CHOICES = [
        (FINANS, 'Finans'),
        (EGITIM, 'Eğitim'),
        (KOCLUK, 'Koçluk'),
        (VELI_ILETISIMI, 'Veli İletişimi'),
        (DEVAMSIZLIK, 'Devamsızlık'),
        (SOZLESME, 'Sözleşme'),
        (GENEL, 'Genel'),
        (DIGER, 'Diğer'),
    ]

    LABELS = dict(CHOICES)
    CODES = frozenset(LABELS)


class OgrenciNot(models.Model):
    """Öğrenci kurumsal olay/not kaydı (manuel)."""

    ogrenci = models.ForeignKey(
        Ogrenci,
        on_delete=models.CASCADE,
        related_name='notlar',
        verbose_name='Öğrenci',
    )
    baslik = models.CharField('Başlık', max_length=255)
    icerik = models.TextField('İçerik')
    kategori = models.CharField(
        'Kategori',
        max_length=32,
        choices=OgrenciNotKategori.CHOICES,
        default=OgrenciNotKategori.GENEL,
        db_index=True,
    )
    not_zamani = models.DateTimeField(
        'Not Zamanı',
        help_text='Kullanıcı tarafından düzenlenebilir olay tarihi/saati',
        db_index=True,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ogrenci_notlari_created',
        verbose_name='Ekleyen',
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ogrenci_notlari_updated',
        verbose_name='Son Düzenleyen',
    )
    created_at = models.DateTimeField('Eklenme Tarihi', auto_now_add=True)
    updated_at = models.DateTimeField('Son Düzenleme Tarihi', auto_now=True)
    is_deleted = models.BooleanField('Silindi', default=False, db_index=True)
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ogrenci_notlari_deleted',
        verbose_name='Silen',
    )
    deleted_at = models.DateTimeField('Silinme Tarihi', null=True, blank=True)

    class Meta:
        db_table = 'ogrenci_not'
        verbose_name = 'Öğrenci Notu'
        verbose_name_plural = 'Öğrenci Notları'
        ordering = ['-not_zamani', '-id']
        indexes = [
            models.Index(fields=['ogrenci', 'is_deleted', '-not_zamani']),
            models.Index(fields=['ogrenci', 'kategori', 'is_deleted']),
        ]

    def __str__(self):
        return f"{self.baslik} ({self.get_kategori_display()})"


class OgrenciNotAuditAction:
    CREATED = 'created'
    UPDATED = 'updated'
    DELETED = 'deleted'

    CHOICES = [
        (CREATED, 'Oluşturuldu'),
        (UPDATED, 'Düzenlendi'),
        (DELETED, 'Silindi'),
    ]


class OgrenciNotAuditLog(models.Model):
    """Öğrenci notu işlem geçmişi."""

    not_kaydi = models.ForeignKey(
        OgrenciNot,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='audit_logs',
        verbose_name='Not',
    )
    note_id = models.IntegerField('Not ID', db_index=True)
    ogrenci = models.ForeignKey(
        Ogrenci,
        on_delete=models.CASCADE,
        related_name='not_audit_logs',
        verbose_name='Öğrenci',
    )
    baslik_snapshot = models.CharField('Başlık (anlık)', max_length=255, blank=True, default='')
    action = models.CharField('İşlem', max_length=20, choices=OgrenciNotAuditAction.CHOICES)
    performed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ogrenci_not_audit_logs',
        verbose_name='İşlemi Yapan',
    )
    performed_at = models.DateTimeField('İşlem Zamanı', auto_now_add=True, db_index=True)
    old_values = models.JSONField('Eski Değerler', null=True, blank=True)
    new_values = models.JSONField('Yeni Değerler', null=True, blank=True)
    description = models.CharField('Açıklama', max_length=500, blank=True, default='')

    class Meta:
        db_table = 'ogrenci_not_audit_log'
        verbose_name = 'Öğrenci Not Audit'
        verbose_name_plural = 'Öğrenci Not Audit Logları'
        ordering = ['-performed_at', '-id']
        indexes = [
            models.Index(fields=['note_id', '-performed_at']),
            models.Index(fields=['ogrenci', '-performed_at']),
        ]

    def __str__(self):
        return f"{self.action} — {self.baslik_snapshot or self.note_id}"


"""
Ogrenci Service Layer
DDD Pattern - Application
"""
from datetime import date
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from apps.ogrenci.application.veli_telefon import normalize_tr_phone_digits
from apps.ogrenci.infrastructure.repositories import OgrenciRepository, OgrenciKayitRepository
from apps.ogrenci.domain.models import Ogrenci, OgrenciAdres, OgrenciKayit


def format_ogrenci_adres_text(adres, ilce='', il=''):
    """GET yanıtındaki birleşik adres metnini üretir (sokak, ilçe, il)."""
    return ', '.join(filter(None, [adres or '', ilce or '', il or '']))


def sync_default_ogrenci_adres(ogrenci, adres_text):
    """
    Detay düzenleme formu tek bir `adres` alanı gönderir; GET ise OgrenciAdres
    satırını tercih eder. PUT yalnızca Ogrenci.adres yazınca yenilemede eski
    değer döner. Varsayılan (veya son) OgrenciAdres satırını senkronla.
    """
    text = (adres_text or '').strip()
    default = (
        OgrenciAdres.objects.filter(ogrenci=ogrenci, varsayilan=True).first()
        or OgrenciAdres.objects.filter(ogrenci=ogrenci).order_by('-id').first()
    )

    if not default:
        if text:
            OgrenciAdres.objects.create(
                ogrenci=ogrenci,
                adres=text,
                adres_turu='ev',
                varsayilan=True,
            )
        return

    suffix_parts = [part for part in (default.ilce, default.il) if part]
    if suffix_parts:
        suffix = ', ' + ', '.join(suffix_parts)
        if text.endswith(suffix):
            default.adres = text[: -len(suffix)].strip(' ,')
            default.save(update_fields=['adres', 'updated_at'])
            return

    default.adres = text
    default.il = ''
    default.ilce = ''
    default.posta_kodu = ''
    default.save(update_fields=['adres', 'il', 'ilce', 'posta_kodu', 'updated_at'])


def sync_structured_ogrenci_adres(ogrenci, payload: dict) -> str:
    """
    Yapılandırılmış adres alanlarını (adres_turu, il, ilce, posta_kodu, adres)
    il/ilçe/posta kodunu sessizce silmeden varsayılan OgrenciAdres satırına yazar
    ve Ogrenci.adres özet metnini senkronlar.
    """
    valid_types = {code for code, _ in OgrenciAdres.ADRES_TURU_CHOICES}
    adres_turu = str(payload.get('adres_turu') or 'ev').strip().lower()
    if adres_turu not in valid_types:
        adres_turu = 'ev'

    acik_adres = str(payload.get('adres') or '').strip()
    il = str(payload.get('il') or '').strip()
    ilce = str(payload.get('ilce') or '').strip()
    posta_kodu = ''.join(ch for ch in str(payload.get('posta_kodu') or '') if ch.isdigit())[:5]

    default = (
        OgrenciAdres.objects.filter(ogrenci=ogrenci, varsayilan=True).first()
        or OgrenciAdres.objects.filter(ogrenci=ogrenci).order_by('-id').first()
    )

    has_any = any([acik_adres, il, ilce, posta_kodu])
    if not default:
        if has_any:
            OgrenciAdres.objects.create(
                ogrenci=ogrenci,
                adres_turu=adres_turu,
                adres=acik_adres,
                il=il,
                ilce=ilce,
                posta_kodu=posta_kodu,
                varsayilan=True,
            )
    else:
        default.adres_turu = adres_turu
        default.adres = acik_adres
        default.il = il
        default.ilce = ilce
        default.posta_kodu = posta_kodu
        default.varsayilan = True
        default.save(update_fields=['adres_turu', 'adres', 'il', 'ilce', 'posta_kodu', 'varsayilan', 'updated_at'])

    summary = format_ogrenci_adres_text(acik_adres, ilce, il)
    ogrenci.adres = summary
    ogrenci.save(update_fields=['adres', 'updated_at'])
    return summary


class OgrenciService:
    """Service for Ogrenci operations"""
    
    def __init__(self):
        self.repository = OgrenciRepository()
    
    def get_all(self, kurum_id=None, sube_id=None, aktif_only=True):
        """Tüm öğrencileri getir"""
        return self.repository.get_all(kurum_id, sube_id, aktif_only)
    
    def get_by_id(self, pk):
        """ID'ye göre öğrenci getir"""
        return self.repository.get_by_id(pk)
    
    def search(self, query, kurum_id=None, sube_id=None):
        """Öğrenci ara"""
        return self.repository.search(query, kurum_id, sube_id)
    
    def create(self, data):
        """Yeni öğrenci oluştur"""
        errors = self._validate(data)
        if errors:
            return None, errors
        
        # TC kontrolü
        if data.get('tc_kimlik_no'):
            existing = self.repository.get_by_tc(data['tc_kimlik_no'], data['kurum_id'])
            if existing:
                return None, {'tc_kimlik_no': 'Bu TC Kimlik No ile kayıtlı öğrenci var'}
        
        try:
            ogrenci = self.repository.create(data)
            return ogrenci, None
        except Exception as e:
            return None, {'error': str(e)}
    
    def update(self, pk, data, *, egitim_yili_id=None):
        """Öğrenci güncelle"""
        errors = self._validate(data, is_update=True)
        if errors:
            return None, errors
        
        # Mevcut öğrenciyi al
        ogrenci = self.repository.get_by_id(pk)
        if not ogrenci:
            return None, {'error': 'Öğrenci bulunamadı'}
        
        # TC kontrolü (başka öğrencide kullanılıyor mu?)
        if data.get('tc_kimlik_no'):
            existing = self.repository.get_by_tc(data['tc_kimlik_no'], ogrenci.kurum_id)
            if existing and existing.id != pk:
                return None, {'tc_kimlik_no': 'Bu TC Kimlik No başka bir öğrenciye ait'}
        
        try:
            ogrenci = self.repository.update(pk, data, egitim_yili_id=egitim_yili_id)
            return ogrenci, None
        except Exception as e:
            return None, {'error': str(e)}
    
    def delete(self, pk):
        """Öğrenci pasife al"""
        try:
            success = self.repository.delete(pk)
            return success, None
        except Exception as e:
            return False, {'error': str(e)}
    
    def get_count(self, kurum_id=None, sube_id=None, aktif_only=True):
        """Öğrenci sayısı"""
        return self.repository.get_count(kurum_id, sube_id, aktif_only)
    
    def _validate(self, data, is_update=False):
        """Validasyon"""
        errors = {}
        
        if not is_update:
            if not data.get('kurum_id'):
                errors['kurum_id'] = 'Kurum zorunludur'
            if not data.get('sube_id'):
                errors['sube_id'] = 'Şube zorunludur'
        
        if not str(data.get('ad') or '').strip():
            errors['ad'] = 'Ad zorunludur'
        if not str(data.get('soyad') or '').strip():
            errors['soyad'] = 'Soyad zorunludur'
        
        # TC validasyonu
        tc = data.get('tc_kimlik_no')
        if tc:
            if len(tc) != 11 or not tc.isdigit():
                errors['tc_kimlik_no'] = 'TC Kimlik No 11 haneli olmalıdır'

        # E-posta validasyonu
        email = (data.get('email') or '').strip()
        if email:
            try:
                validate_email(email)
            except ValidationError:
                errors['email'] = 'Geçerli bir e-posta adresi giriniz'

        # Telefon validasyonu
        telefon = (data.get('telefon') or '').strip()
        if telefon and len(normalize_tr_phone_digits(telefon)) != 10:
            errors['telefon'] = 'Telefon numarası 10 haneli olmalıdır'

        return errors if errors else None


class OgrenciKayitService:
    """Service for OgrenciKayit operations"""
    
    def __init__(self):
        self.repository = OgrenciKayitRepository()
    
    def get_all(self, kurum_id=None, sube_id=None, egitim_yili_id=None, sinif_id=None, aktif_only=True):
        """Tüm kayıtları getir"""
        return self.repository.get_all(kurum_id, sube_id, egitim_yili_id, sinif_id, aktif_only)
    
    def get_by_id(self, pk):
        """ID'ye göre kayıt getir"""
        return self.repository.get_by_id(pk)
    
    def create(self, data):
        """Yeni kayıt oluştur"""
        errors = self._validate(data)
        if errors:
            return None, errors
        
        # Aynı yılda kayıt kontrolü
        existing = self.repository.get_by_ogrenci_and_yil(
            data['ogrenci_id'], 
            data['egitim_yili_id']
        )
        if existing:
            return None, {'error': 'Bu öğrenci bu eğitim yılında zaten kayıtlı'}
        
        try:
            kayit = self.repository.create(data)
            return kayit, None
        except Exception as e:
            return None, {'error': str(e)}
    
    def update(self, pk, data):
        """Kayıt güncelle"""
        try:
            kayit = self.repository.update(pk, data)
            return kayit, None
        except Exception as e:
            return None, {'error': str(e)}
    
    def delete(self, pk):
        """Kayıt sil"""
        try:
            success = self.repository.delete(pk)
            return success, None
        except Exception as e:
            return False, {'error': str(e)}
    
    def get_students_by_sinif(self, sinif_id, egitim_yili_id):
        """Sınıftaki öğrencileri getir"""
        return self.repository.get_students_by_sinif(sinif_id, egitim_yili_id)
    
    def _validate(self, data):
        """Validasyon"""
        errors = {}
        
        if not data.get('ogrenci_id'):
            errors['ogrenci_id'] = 'Öğrenci zorunludur'
        if not data.get('sinif_id'):
            errors['sinif_id'] = 'Sınıf zorunludur'
        if not data.get('egitim_yili_id'):
            errors['egitim_yili_id'] = 'Eğitim yılı zorunludur'
        
        return errors if errors else None

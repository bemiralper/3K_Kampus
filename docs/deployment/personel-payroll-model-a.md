# Personel bordro Model A yayın ve mutabakatı

Model A, bordro ve avans ödemelerini finans modülünün gider/ödeme/bakiye
zincirinden geçirir. Maaş ve avans yalnız banka veya nakit kasa hesabından
ödenebilir.

## Yayın sırası

1. PostgreSQL yedeği alın.
2. Kod ve additive personel migration'ları yayımlanır.
3. `PERSONEL_BORDRO_FINANS_MODELA_ENABLED=0` ile sağlık kontrolü yapılır.
4. Salt okunur bütünlük raporu alınır:

   ```bash
   python manage.py audit_payroll_integrity \
     --kurum-id KURUM_ID \
     --backup-json /var/backups/lms/payroll-audit.json
   ```

5. `odendi_finanssiz`, `gelecek_odeme_tarihi`,
   `gecersiz_odeme_hesabi`, `korunan_donem_disi` ve `negatif_net`
   satırları gerçek banka/kasa belgeleriyle mutabık hale getirilir.
6. Hesap dağılımı yetkili tarafından onaylandıktan sonra tarihî kayıtlar
   idempotent mutabakat komutuyla işlenir.
7. Son audit temiz olduğunda ortam değişkeni
   `PERSONEL_BORDRO_FINANS_MODELA_ENABLED=1` yapılır ve servis yeniden
   başlatılır.

## Değişmez kurallar

- POS hesabı maaş ve avans çıkışında seçilebilir; yöntem POS olmalıdır. Sanal POS bu listede yer almaz.
- Banka hesabı yalnız Havale/EFT, kasa yalnız Nakit yöntemiyle kullanılır.
- Gelecek tarihli ödeme tamamlanmış sayılamaz.
- Negatif net bordro onaylanamaz veya ödenemez.
- Finanssız kapatma yalnız `finans.manage`, gerekçe ve audit kaydıyla
  istisnai olarak yapılabilir.
- Ödenmiş dönem dışı bordrolar otomatik silinmez.

## Geri dönüş

- Yeni ödemeleri durdurmak için feature flag `0` yapılır.
- Bağlı bordro ödemeleri yalnız personel `odeme-iptal` akışından terslenir;
  finans ekranından doğrudan silinmez.
- Tarihî mutabakat öncesindeki JSON manifesti ve oluşturulan
  `finans_gider_id` değerleri saklanır.
- Additive IBAN kolonları veri içeriyorsa migration geriye alınmaz; kod
  eski sürüme dönebilirken kolonlar yerinde bırakılır.

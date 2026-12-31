# 06 — İş Kuralları, Yaşam Döngüsü, Yetki Matrisi ve Gizlilik

## Temel İş Kuralları ve Kaynak Karşılaştırması

| Kural | Kaynak | Uygulama | Uyum |
| --- | --- | --- | --- |
| Aynı personel + eğitim yılı + şubede en fazla 1 aktif/taslak/pasif sözleşme | Model `UniqueConstraint`, `api_sozlesme_list_create` | `TASLAK`, `AKTIF`, `PASIF`, `ASKIDA` | Uyumlu |
| Yeni sözleşme yalnız `TASLAK` oluşturulur | `SozlesmeService.create`, `api_sozlesme_list_create` | `durum != TASLAK` → 400 | Uyumlu |
| Kilitli (`ONAYLANDI`/`ODENDI`) bordro geçmişi varsa maaş/başlangıç/tür/ders ücreti değişemez | `SozlesmeService._validate_locked_history` | IBAN kaydı yankı maaşı yok sayılır | Uyumlu (editörde `F-09` düzeltilmeli) |
| Model A ödeme hesap/yöntem eşleşmesi | `personel-payroll-model-a.md`, `payroll_finance_service.py` | Kasa→Nakit, Banka→Havale/EFT, POS→POS | **Çelişki (`F-07`):** `audit_payroll_integrity.py` POS'u reddediyor |
| `UcretDonemi.bitis_ay == 0` sonsuza kadar anlamı | Model docstring, `HakedisRepository._get_donemsel_maas` | `bitis_ay == 0` destekleniyor | **Çelişki (`F-08`):** `parse_sozlesme_body` `bitis_ay < baslangic_ay` diyerek `0` değerini reddediyor |
| Negatif net bordro onaylanamaz / ödenemez | `HakedisService.onayla`, `payroll_finance_service.py` | 400 döner | Uyumlu |
| Gelecek tarihli ödeme/fesih yapılamaz | `SozlesmeService.durum_degistir`, `payroll_finance_service.py` | `timezone.localdate()` kontrolü | Uyumlu |
| Bekleyen özel ders hakedişi varsa bordro onaylanamaz | `HakedisService.onayla` | `TASLAK`/`INCELEME`/`ONAYLANDI` bloklar | Uyumlu |
| Ödenmiş bordro doğrudan onay geri alınamaz; önce ödeme iptali gerekir | `HakedisService.onay_geri_al` | 400 döner | Uyumlu |
| Bordro veya avans geçmişi olan sözleşme silinemez | `SozlesmeService.delete` | 400 döner | Uyumlu |

## Kayıt Yaşam Döngüleri

### Sözleşme (`PersonelSozlesme`)
- `TASLAK` → `AKTIF` | `FESHEDILDI`
- `AKTIF` → `PASIF` | `SURESI_DOLMU` | `FESHEDILDI`
- `PASIF` → `AKTIF` | `FESHEDILDI`
- `ASKIDA` (eski uyumluluk) → `AKTIF` | `FESHEDILDI`
- `SURESI_DOLMU` / `SONA_ERDI` / `FESHEDILDI` → terminal (geçiş yok)

### Aylık Hakediş (`AylikHakedis`)
- `HESAPLANDI` → `ONAYLANDI` | (silme) | (düzenleme)
- `ONAYLANDI` → `HESAPLANDI` (`onay-geri-al`, finans kaydı yoksa) | `ODENDI` (`odendi`)
- `ODENDI` → `ONAYLANDI` (`odeme-iptal`, bağlı finans ödemelerini tersler ve gideri iptal eder)

## Yetki ve Kapsam Matrisi

| İşlem | İzin | Kapsam | Durum |
| --- | --- | --- | --- |
| Tüm `/personel/api/sozlesmeler/**` (print-data hariç) | `personel.manage` | `kurum_id` + `sube_id` fail-closed (`shared/sube_context.py`) | Doğrulandı |
| Finans bakiyesinden maaş/avans ödemesi & iptali | `personel.manage` + `finans.write` | Kurum + şube | Doğrulandı |
| Finanssız istisna kapatma (`skip_finans=true`) | `personel.manage` + `finans.manage` | En az 3 karakter gerekçe + `FinansAuditService.log` | Doğrulandı |
| `GET /{id}/print-data/` | Geçerli HMAC print token (300 sn) | `entity_id` + `doc_type` + `kurum_id` | Doğrulandı |
| Oturumsuz `GET /admin/personel/sozlesmeler` | Yok | Chrome DevTools ile `/` yönlendirmesi doğrulandı | Doğrulandı |

## Kişisel Veri ve Gizlilik

- `personel_tc` ve `personel_iban` yalnız `personel.manage` yetkili uçlarda ve kısa ömürlü print-token'lı belge verisinde dönüyor; liste özeti (`serialize_sozlesme_list_item`) TC ve IBAN döndürmüyor.
- Rapor ve `05-veritabani.md` içinde hiçbir gerçek personel adı, TC veya IBAN yazılmamıştır.

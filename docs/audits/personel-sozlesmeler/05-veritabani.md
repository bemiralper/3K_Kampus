# 05 — Veritabanı, Şema Bütünlüğü ve Sorgu Maliyeti

## Ortam ve Migration Durumu

- PostgreSQL `17.10` (`lms_db`, `TIMEZONE=UTC`; Django `TIME_ZONE=Europe/Istanbul`).
- `makemigrations --check --dry-run personel`: **No changes detected in app 'personel'**.
- Tüm 24 personel migration'ı (`0001`..`0024`) uygulanmış.

## Tablo Sayımları (Canlı Geliştirme DB — Salt Okunur)

| Model | Tablo | Satır |
| --- | --- | :---: |
| `Personel` | `personel` | 53 |
| `PersonelGorevlendirme` | `personel_gorevlendirme` | 59 |
| `PersonelSozlesme` | `personel_sozlesme` | 39 (37 AKTIF, 1 FESHEDILDI, 1 SURESI_DOLMU) |
| `UcretDonemi` | `personel_ucret_donemi` | 0 |
| `MaasPlaniSatiri` | `personel_maas_plani_satiri` | 272 |
| `SozlesmeMesaiSaati` | `personel_sozlesme_mesai` | 217 |
| `SozlesmeMadde` | `personel_sozlesme_madde` | 16 |
| `DersUcretTanim` | `personel_ders_ucret_tanim` | 0 |
| `AylikHakedis` | `personel_aylik_hakedis` | 139 (100 ODENDI, 39 HESAPLANDI) |
| `AvansKaydi` | `personel_avans_kaydi` | 16 |

Sözleşme türü dağılımı: `TAM_ZAMANLI`: 16, `KARMA`: 13, `DERS_UCRETLI`: 10.

## Bütünlük Denetimi (`audit_payroll_integrity` — Salt Okunur, Maskeli)

| Kontrol | Adet | Değerlendirme |
| --- | :---: | --- |
| `guvenli_silinebilir` | 0 | Temiz |
| `korunan_donem_disi` | 11 | Tarihsel `ODENDI` kayıtları — otomatik silinmez (kural gereği korundu, dokunulmadı) |
| `avans_farki` | 1 | Bordro #31 (`10/2026`, `ODENDI`, bordro 0.00 / avans kaydı 5000.00) — operatör mutabakatı gerekir |
| `kilitli_maas_farki` | 6 | Ödenmiş 6 bordroda `sabit_maas` ile güncel `maas_plani` farklı — operatör incelemesi gerekir |
| `gelecek_odeme_tarihi` | 0 | Temiz |
| `odendi_finanssiz` | 23 | Tarihsel finans bağlantısız `ODENDI` bordro — `reconcile_historical_payroll` kapsamı |
| `negatif_net` | 0 | Temiz |
| `gecersiz_odeme_hesabi` | 48 | **Yanlış pozitif (`F-07`)**: tüm örnekler `pos` hesabı + `pos` yöntemi |
| `gelecek_avans_tarihi` | 0 | Temiz |
| `expired_still_aktif` / `invalid_dates` / `wrong_kurum` / `aktif_with_inactive_person` / `null_sube` / `dup_sozlesme_no` / `empty_sozlesme_no` / `negative_maas` / `cached_total_mismatch` | 0 | Temiz |

## Sorgu Maliyeti ve EXPLAIN ANALYZE

| İşlem | Satır | SQL Sayısı | Süre | Not |
| --- | :---: | :---: | :---: | --- |
| `SozlesmeService.list(..., summary=True)` | 30 | 1 | 3.0 ms | `GroupAggregate` (actual 0.243 ms), `Exists` + `Min`/`Max`/`Count` |
| `SozlesmeService.stats` | — | 3 | 0.0 ms | N+1 yok |
| `HakedisService.list` (`2026-12` açık) | 29 | 1 | 1.0 ms | N+1 yok |
| `HakedisService.list` (`2026-09/10/11` ödendi) | 22–28 | 3 | 1–6 ms | `load_odeme_hesaplari` toplu yüklüyor, N+1 yok |
| `SozlesmeDetail` (`serialize_sozlesme`) | 1 | 6 | 5.0 ms | `prefetch_related` aktif |

## Şema / İndeks Artıkları (MOD 2'de Değiştirilmedi — Onay Gerekli)

- **Yedek indeksler:**
  - `personel_aylik_hakedis`: `personel_ay_sozlesm_83007b_idx` + `unique_hakedis_sozlesme_ay` + `personel_aylik_hakedis_sozlesme_id_049c416e`
  - `personel_maas_plani_satiri`: `personel_ma_sozlesm_230107_idx` + `unique_maas_plani_sira` + `personel_maas_plani_satiri_sozlesme_id_4618e1d1`
  - `personel_ucret_donemi`, `personel_sozlesme_mesai`, `personel_sozlesme_madde` (aynı `sozlesme_id` ön eki)
- **Eksik DB `CHECK` kısıtları:** `bitis_tarihi >= baslangic_tarihi`, `sgk_gun <= 30`, `brut_maas >= 0`, `net_maas >= 0`, `ay BETWEEN 1 AND 12`, `tutar > 0`, `(kurum_id, sozlesme_no)` tekilliği.
- Not: `unique_aktif_sozlesme_per_yil_sube` kısmi tekil indeksi `sube_id IS NULL` değerlerini PostgreSQL varsayılanında ayrı sayar (`NULLS NOT DISTINCT` kullanılmamış).

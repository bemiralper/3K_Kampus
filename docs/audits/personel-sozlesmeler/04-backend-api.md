# 04 — Backend ve API Sözleşme Denetimi

## Teknoloji Yığını ve Çalışma Ortamı

- Django `5.2.20` (not: `AGENTS.md` içinde "Django 4.2" yazıyor — dokümantasyon güncel değil)
- DRF `3.17.2`, psycopg `3.3.11`, ReportLab, Playwright `1.66.1`, gunicorn `27.0.1`
- `DJANGO_ENV=development`, `TIME_ZONE=Europe/Istanbul`, `PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True`, `CACHE_BACKEND=LocMemCache`, `CELERY_BROKER_URL` boş, `WHATSAPP_ACCESS_TOKEN` boş.
- Uyarı: `RuntimeWarning: Accessing the database during app initialization is discouraged` (uygulama açılışında görünüyor; kapsam dışı başlangıç modülünden).

## Çağrı Zinciri ve İş Kuralı Sahibi

1. Route: `backend/apps/personel/interfaces/sozlesme_urls.py` (31 path)
2. Guard: `@require_module_permission("personel", manage_only=True)` + `mandatory_personel_context` / `_aktif_sube_ctx` / `_guard_contract` / `_reject_if_other_sube`
   - İstisna: `api_sozlesme_print_data` oturum yerine HMAC-SHA256 print token (TTL `300s`, `hmac.compare_digest`) doğrular (`apps/odeme_takip/application/print_token.py`).
3. Parse / Serialize: `sozlesme_serializers.py` (`parse_sozlesme_body`, `serialize_sozlesme`, `serialize_sozlesme_list_item`)
4. Service: `SozlesmeService`, `HakedisService`, `AvansService`, `payroll_finance_service.py`, `payroll_expense_service.py`
5. Repository: `SozlesmeRepository`, `HakedisRepository`, `AvansRepository`
6. Models: `PersonelSozlesme`, `UcretDonemi`, `MaasPlaniSatiri`, `SozlesmeMesaiSaati`, `SozlesmeMadde`, `DersUcretTanim`, `AylikHakedis`, `AvansKaydi`

## Tespit Edilen Backend / API Sorunları

1. **`F-02` (P1) — `SozlesmeRepository.update` stale `prefetch_related` cache:**
   `sozlesme = self.get_by_id(pk)` → `prefetch_related('maas_plani')`. `_sync_nested()` içindeki `sozlesme.maas_plani.all().delete()` + `MaasPlaniSatiri.objects.create(...)` işlemleri `_prefetched_objects_cache`'i temizlemez (Django 5.2 belgeleriyle doğrulandı). Ardından `_recompute_totals(sozlesme)` eski `maas_plani` satırlarıyla `toplam_sozlesme_bedeli`, `toplam_calisma_suresi_ay` ve `net_maas` alanlarını yeniden hesaplayıp DB'ye yazar.
2. **`F-03` (P1) — `api_bordro_pdf_toplu` 14 sütunluk tabloda 13 hücreli `TOPLAM` satırı:**
   `sozlesme_views.py:2068-2091`: Başlık ve veri satırları 14 hücre; `TOPLAM` satırı 13 hücre (1 boş hücre eksik). `toplam_brut` Kesinti sütununa, `toplam_net` Brüt sütununa kayıyor. `ALIGN` indeksleri de 1 sütun kaymış. Ayrıca ABD sayı biçimi (`1,234.56`) ve ham `Content-Disposition` başlığı kullanılıyor.
3. **`F-07` (P1) — `audit_payroll_integrity.py` POS desteği eksik:**
   `expected_method` yalnız `kasa -> nakit`, `banka -> havale_eft` içeriyor; `'pos': 'pos'` eksik. Model A POS ödemelerini desteklediği halde (`docs/deployment/personel-payroll-model-a.md`) komut canlı geliştirme DB'sinde 48 geçerli POS ödemesini hatalı işaretledi.
4. **`F-08` (P2) — Girdi doğrulama, `bitis_ay=0` ve `_ctx` tutarsızlığı:**
   - Korumasız `int(...)` dönüşümleri (`api_hakedis_stats`, `api_hakedis_toplu_olustur`, `api_hakedis_list_create` POST, `api_rapor_yillik` `yil`, `api_avans_list_create` GET, `api_avans_detail` PUT, `api_bordro_pdf_toplu`).
   - `_guard_contract(request, body.get('sozlesme_id'))` sayısal olmayan `sozlesme_id` değerinde `ValueError` → 500.
   - Sözlük olmayan JSON (`[]`, `null`, `"x"`) → `AttributeError` → 500.
   - `parse_sozlesme_body`: `int(body.get('sgk_gun', 30))` `null`/string için 500; `bitis_ay == 0` ("sonsuza kadar") reddediliyor; `partial=True` ve `baslangic_tarihi`/`bitis_tarihi` yokken `maas_plani` tarih sınırları kontrol edilmiyor.
   - `_ctx(request)` ile `_aktif_sube_ctx(request)` birlikte kullanılıyor (`api_hakedis_toplu_olustur`, `api_hakedis_stats`, `api_rapor_yillik`, `api_avans_list_create`, `api_bordro_pdf_toplu`); `ctx['kurum_id']` ve `ctx['egitim_yili_id']` tek kaynak olmalı.
5. **`F-16` (P3) — Hata sızıntısı ve büyük dosya:**
   - `api_sozlesme_list_create` POST, `api_sozlesme_detail` PUT, `api_sozlesme_taslak`, `api_hakedis_list_create` POST, `api_avans_list_create` POST, `api_bordro_pdf_toplu` beklenmeyen istisnalarda ham `str(e)` döndürüyor.
   - `api_finans_odeme_secenekleri` GET isteği, `MasrafTuru` boşsa `ensure_masraf_turleri()` çağırıp yazma yapıyor (idempotent seed yan etkisi; belgelendi).
   - `sozlesme_views.py` 2.443 satır, `payroll_finance_service.py` 1.263 satır.

## Transaction, Eş Zamanlılık ve İşlem Sonrası Tutarlılık

- Kilit sırası standardı uygulanıyor: `PersonelSozlesme` → `AylikHakedis` → `BirebirHakedis` (`bordro_bridge.py`, `sozlesme_repository.py`).
- Toplu onay, toplu onay geri alma ve toplu Model A ödeme `@transaction.atomic` içinde hepsi-ya-da-hiçbiri olarak çalışıyor; deadlock önlemek için ID sırasıyla kilitleniyor.
- `AvansKaydi.grup_id` idempotency ve `(grup_id, mahsup_yil, mahsup_ay)` tekil kısıtı mevcut.
- `generate_sozlesme_no` eş zamanlı oluşturmada yarış koşulu riski taşıyor (unique constraint yok; MOD 3/şema önerisi).
- `POST /hakedis/toplu-odendi/` ve `POST /avans/` dış API veya Celery kuyruğu tetiklemiyor; rollback sonrası artık görev riski yok.

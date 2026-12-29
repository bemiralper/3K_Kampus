# 11 — Ürün, Mimari ve Teknik Borç Önerileri (Onay Durumları)

## Uygulanan ve Doğrulanan Maddeler (28.12.2026)
1. **Şube ve Finans Görünürlük Politikası (`"diğer şubeler görmemeli."`)** — **Uygulandı & Doğrulandı**
   - `TcCheckView` ve `VeliTcCheckView` aktif `sube_id` ile sınırlandırıldı (`test_tc_check_and_veli_tc_check_isolated_to_sube` OK).
   - `ogrenci_api` (`ek_hizmetler.fiyat`, `egitim_kalemleri.sozlesme_id/sozlesme_no`) ve `ogrenci_akademik_api` (`sozlesme_id/sozlesme_no/durum`) `finans` modül yetkisi olmayan kullanıcılara gizlendi (`test_non_finans_user_cannot_see_contract_metadata_or_price` OK).
2. **`gunu_birlik` Yıllık `OgrenciKayit` Politikası** — **Dokümantasyon Hizalandı**
   - Öğrenciler tekrar denemeye geldiklerinde yeniden girilmemesi için `OgrenciKayit` altında `kayit_turu='gunu_birlik'` ile tutulması korundu; `gunu_birlik.py` docstring'i ve `assert_no_yearly_enrollment` notu gerçek davranışa göre güncellendi.
   - *Alternatif fikir:* Yıllık `OgrenciKayit` üzerinde ileride yalnızca "kayıtlı olduğu dönemler" izleniyorsa `aktif_yilda_kayitli` ayrımı korunup raporlarda `kayit_turu='gunu_birlik'` otomatik filtrelenebilir; mevcut yapı ek tablo gerektirmeden iyi çalışıyor.
3. **`OgrenciKayit` Yedek İndeks Temizliği (`"olur yapalım."`)** — **Uygulandı & Doğrulandı**
   - `ogrenci.0019` migration'ı ile `ogrenci_kay_ogrenci_b610e1_idx` ve `ogrenci_kayit_school_idx` kaldırıldı, `lms_db`'ye uygulandı.
4. **`OgrenciVeli` Varsayılan Kısıtı & `veli_turu` Enum Hizalaması (`"ok"`)** — **Uygulandı & Doğrulandı**
   - `ogrenci.0019` ile `unique_varsayilan_veli_per_ogrenci` kısmi unique kısıtı eklendi.
   - `VELI_TURU_CHOICES` tek ortak sabitte birleştirildi (`veli_contact.py` eski değerleri güvenle eşler; `test_unique_varsayilan_veli_db_constraint_and_legacy_mapping` OK).
5. **`DraftEnrollment.ogrenci_no` Uzunluk Hizalaması (`"tamam"`)** — **Zaten Tamamlandı**
   - `STUDENT_NO_VALIDATOR` `^\d{3,5}$` olarak DB `max_length=5` ile hizalandı.
6. **Legacy `apps/ogrenci/urls.py` ve Şablon Görünümleri (`"mantıklı olan neyse yapalım"`)** — **Uygulandı & Doğrulandı**
   - Aktif kullanım olmadığı doğrulandı; `apps/ogrenci/urls.py` silindi ve `ogrenci_listesi`, `ogrenci_detay`, `ogrenci_duzenle`, `ogrenci_delete` ölü görünümleri + kullanılmayan import'lar kaldırıldı.
7. **`ogrenci-list.css` Modülerliği (`"düzeltelim"`)** — **Uygulandı & Doğrulandı**
   - Kayıpsız (byte-for-byte eşit) şekilde `frontend/app/ogrenciler/styles/01–06-*.css` dosyalarına ayrıldı; `ogrenci-list.css` sıralı `@import` manifestine dönüştürüldü (`ogrenciler-audit.spec.ts` 9/9 OK).
8. **`GunuBirlikView` Sunucu Taraflı Sayfalama (`"yapalım"`)** — **Uygulandı & Doğrulandı**
   - `list_misafirler_page` ve `GunuBirlikView.get` geriye uyumlu `page`/`page_size`/`total_count`/`total_pages` desteği kazandı; `misafir/page.tsx` Önceki/Sonraki kontrollerine bağlandı (`test_gunu_birlik_server_side_pagination` OK).
9. **Ortak Bileşen Dönüşümü (`AuraSelect`, `"onaylıyorum"`)** — **Uygulandı & Doğrulandı**
   - `SinavStep.tsx`, `UcretStep.tsx`, `OgrenciKocAtama.tsx` ve `OgrenciIzinBelgesiModal.tsx` ham `<select>` yerine `AuraSelect` kullanıyor (`tsc --noEmit` OK).
10. **Eşzamanlı `generate_student_number` Sayacı (`"yapalım"`)** — **Uygulandı & Doğrulandı**
    - `StudentNumberSequence` modeli + `ogrenci_kayit.0006` migration'ı (`lms_db`'ye uygulandı) + `select_for_update()` atomik artış (`test_student_number_sequence_increments_atomically` OK).

11. **Toplu Dışa Aktarma Yetkisi (`ogrenci.export`)** — **Uygulandı & Doğrulandı**
    - `backend/apps/roller/seed.py` içine `ogrenci.export` izni eklendi ve `kurum_yoneticisi`, `sube_yoneticisi`, `muhasebe` (`super_admin` otomatik tüm aktif yetkiler) rollerine atandı; `setup_roles` yerel geliştirme DB'sinde çalıştırıldı.
    - `shared/permissions.py` (`require_ogrenci_export_api`) ile `ogrenci_list_export_api` korundu; `sekreter`, `koc`, `ogretmen`, `egitim_yoneticisi`, `okuyucu` için `403`, yetkili roller ve özel `ogrenci.export` rolü için `200` doğrulandı.
    - `frontend/app/roles/role.permissions.ts` (`ModulePermissions.OGRENCI.EXPORT`) ve `frontend/app/ogrenciler/page.tsx` içinde `Dışa aktar` / `Seçilileri aktar` butonları ve `OgrenciExportModal` yetkiye bağlandı (`ogrenciler-audit.spec.ts` **10/10 OK**).
    - *Not:* `Sınıf Listesi` (`OgrenciSinifRosterExportButton`) ayrı `/siniflar/api/roster-export/` ucunu (`apps/sinif`) kullanıyor; oraya aynı kapının eklenmesi ayrı kapsam olarak onay bekler.

## Karar / Aksiyon Bekleyenler
12. **Django 4.2.30 & Django 5.2 LTS / Celery Workers**
    - `requirements.txt` içindeki `Django==4.2.9` son 4.2 LTS yaması olan **`Django==4.2.30`** sürümüne yükseltildi; çalışan Docker image'ının güncellenmesi için `docker compose -f docker-compose.dev.yml build backend && docker compose -f docker-compose.dev.yml up -d backend` gerekir.
    - **Önemli:** Django 4.2 LTS **7 Nisan 2026**'da resmi destek sonuna (EOL) ulaştı; bir sonraki adımda **Django 5.2 LTS** geçişi ayrı bir proje olarak planlanmalıdır.
    - **Celery + Redis:** `docker-compose.dev.yml` içinde `workers` profili hazır; `.env.docker` içinde `CELERY_BROKER_URL` ve `CELERY_RESULT_BACKEND` henüz tanımlı değil. İsterseniz `.env.docker` ekleyip `docker compose -f docker-compose.dev.yml --profile workers up -d` ile etkinleştirebilirsiniz.

# 02 — Modül Envanteri ve Çağrı Zinciri

## Kapsam Doğrulaması

- Menü girişi: `frontend/components/layout/adminNavItems.tsx:170` → `{ label: "Sözleşmeler", href: "/admin/personel/sozlesmeler" }`
- Ayar hub bağlantıları: `frontend/app/personel/ayarlar/AyarlarClient.tsx:38,45,52` → `/admin/personel/sozlesmeler`, `/puantaj`, `/odeme-onay`
- Backend kökü: `backend/config/urls.py:47` → `path('personel/api/sozlesmeler/', include('apps.personel.interfaces.sozlesme_urls'))`
- İlişkili diğer modül bağlantıları (salt okunur incelendi, müdahale edilmedi):
  - `backend/apps/ozel_ders/services/bordro_bridge.py` (`apply_approved_to_bordro`, `unapply_from_open_bordro`, `list_for_bordro`)
  - `backend/apps/academic/management/commands/e2e_teacher_availability.py`
  - `frontend/components/akademik/ozel-ders-yonetimi/HakedisInspector.tsx` & `HakedisTakibiClient.tsx`
  - `frontend/components/akademik/program-kurulumu/TeacherOffHoursDrawer.tsx` & `StepProgramIzgara.tsx`

## Ekranlar ve Rotalar (9 rota)

| # | Rota | Bileşen / Sayfa | İşlev |
| --- | --- | --- | --- |
| 1 | `/admin/personel/sozlesmeler` | `SozlesmelerClient.tsx` (`sozlesmeler.module.css`) | Sözleşme listesi, özet KPI, arama/filtre/sıralama, sayfalama, PDF önizle/indir, aktifleştir/pasife al/feshet/sil |
| 2 | `/admin/personel/sozlesmeler/yeni` | `yeni/page.tsx` → `SozlesmeEditorClient.tsx` (`mode="create"`) | 7 sekmeli yeni sözleşme editörü, canlı özet, IBAN, maaş planı, ders ücreti, mesai, maddeler, taslak/aktifleştir |
| 3 | `/admin/personel/sozlesmeler/[id]` | `[id]/page.tsx` → `SozlesmeDetayClient.tsx` | Salt okunur sözleşme detayı, KPI, plan uyarıları, mesai, ders ücretleri, PDF önizle/indir, ödeme geçmişi linki |
| 4 | `/admin/personel/sozlesmeler/[id]/duzenle` | `[id]/duzenle/page.tsx` → `SozlesmeEditorClient.tsx` (`mode="edit"`) | Mevcut sözleşme düzenleme, taslak otomatik kayıt (`useSozlesmeForm`), kilitli bordro koruması, PDF önizle/indir |
| 5 | `/admin/personel/sozlesmeler/puantaj` | `puantaj/page.tsx` → `PuantajClient.tsx` (`bordro.module.css`) | Aylık maaş bordrosu listesi/kartları, toplu oluştur, düzenle (`EditSheet`), onayla/geri al, öde (`BordroOdemeModal`), ödeme iptal, avans çekmecesi (`AvansDrawer`), özel ders detay modalı, IBAN Excel, toplu PDF |
| 6 | `/admin/personel/sozlesmeler/odeme-onay` | `odeme-onay/page.tsx` → `OdemeOnayClient.tsx` (`odeme-onay.module.css`) | Dönem bazlı ödeme onayı & banka çıkışı, tekli/toplu onay/geri al/ödeme kaydet/iptal, IBAN QR/kopya, IBAN Excel |
| 7 | `/admin/personel/sozlesmeler/rapor` | `rapor/page.tsx` → `RaporClient.tsx` (`rapor.module.css`) | Eğitim yılı yıllık/dönem/seçili aylar maliyet raporu, Recharts grafikleri, aylık döküm tablosu |
| 8 | `/admin/personel/sozlesmeler/personel-detay/[personelId]` | `personel-detay/[personelId]/page.tsx` → `PersonelDetayClient.tsx` | Personel ödeme geçmişi (bordro/avans sekmeleri, dönem/durum filtresi, özet/detay PDF, tekil bordro PDF önizleme) |
| 9 | `/print/personel/sozlesme/[id]` | `print/personel/sozlesme/[id]/page.tsx` → `PersonelSozlesmeBelgesi.tsx` | HMAC print-token korumalı yazdırma/QR görünümü |

## Ortak Bileşen ve Hook'lar

- `components/BordroOdemeModal.tsx` (`PaymentLinesEditor`, `validatePaymentLines`, `BordroOdemeModal`)
- `components/BordroIbanLine.tsx` & `components/tr-iban.ts`
- `components/SozlesmePdfPreview.tsx`
- `hooks/useSozlesmeForm.ts`, `hooks/useSozlesmeHesap.ts`, `hooks/useMaasPlaniChainFill.ts`
- `lib/contractCalc.ts`, `lib/bordro-navigation.ts`
- `services/api.ts`, `types.ts`
- Ortak UI: `AppDatePicker`, `PortalSelect`, `PersonelConfirmModal`, `PageLoadingCard`

## İşlem Akış Matrisi

| Akış ID | Ekran ve işlem | Rol | İstemci | Metot ve rota | Sunucu giriş noktası | Kural ve servis | Okunan/yazılan tablolar | Yan etki | Test ve kanıt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AK-01 | Sözleşme listesi | `personel.manage` | `SozlesmelerClient.tsx` `fetchSozlesmeler` | `GET /personel/api/sozlesmeler/?gorunum=liste` | `sozlesme_views.api_sozlesme_list_create` | `SozlesmeService.list` → `SozlesmeRepository.get_all` | `personel_sozlesme`, `personel`, `egitim_yili`, `personel_maas_plani_satiri`, `personel_ders_ucret_tanim` | Yok | `sozlesmeler-liste.spec.ts` PASS, 1 SQL (3ms) |
| AK-02 | Sözleşme özet KPI | `personel.manage` | `SozlesmelerClient.tsx` `fetchSozlesmeStats` | `GET /personel/api/sozlesmeler/stats/` | `api_sozlesme_stats` | `SozlesmeService.stats` | `personel_sozlesme`, `personel_maas_plani_satiri` | Yok | 3 SQL (0ms) |
| AK-03 | Yardımcı veriler (şube personel/branş) | `personel.manage` | `SozlesmeEditorClient.tsx` `fetchHelperData` | `GET /personel/api/sozlesmeler/helper-data/` | `api_sozlesme_helper_data` | `personel_queryset_for_gorev_sube` | `personel`, `personel_gorevlendirme`, `personel_sozlesme`, `brans` | Yok | `test_sozlesme_sube_helper.py` (fixture FAIL) |
| AK-04 | Canlı özet hesap | `personel.manage` | `useSozlesmeHesap.ts` `previewHesap` | `POST /personel/api/sozlesmeler/preview-hesap/` | `api_sozlesme_preview_hesap` | `calc_ozet_metrikleri` | Yok (bellek içi) | Yok | **F-04:** sonsuz döngü (2,2 sn = 4 POST) |
| AK-05 | Yeni sözleşme (Taslak) | `personel.manage` | `SozlesmeEditorClient.tsx` `createSozlesme` | `POST /personel/api/sozlesmeler/` | `api_sozlesme_list_create` | `parse_sozlesme_body` → `SozlesmeService.create` | `personel_sozlesme`, alt tablolar, `personel` (IBAN) | IBAN senkronu | `sozlesmeler-liste.spec.ts` PASS |
| AK-06 | Sözleşme güncelleme / Taslak otomatik kayıt | `personel.manage` | `SozlesmeEditorClient.tsx` / `useSozlesmeForm.ts` | `PUT /{id}/`, `PUT /{id}/taslak/` | `api_sozlesme_detail`, `api_sozlesme_taslak` | `SozlesmeService.update` (`auto_save_rev`, kilitli bordro kontrolü) | `personel_sozlesme`, alt tablolar, `personel_aylik_hakedis`, `personel` | Açık bordro uzlaştırması (`reconcile_open_payrolls`) | **F-02:** stale prefetch cache |
| AK-07 | Durum geçişi / Kontrollü fesih | `personel.manage` | `SozlesmelerClient.tsx` `ContractActionDialog` | `GET /{id}/fesih-etkisi/`, `POST /{id}/durum/` | `api_sozlesme_fesih_etkisi`, `api_sozlesme_durum` | `SozlesmeService.durum_degistir`, `feshet_kontrollu` | `personel_sozlesme`, `personel_gorevlendirme`, `personel`, `personel_aylik_hakedis` | İsteğe bağlı görevlendirme kapatma / personel pasifleştirme | `test_termination_flow.py` PASS |
| AK-08 | Sözleşme silme | `personel.manage` | `SozlesmelerClient.tsx` | `DELETE /{id}/` | `api_sozlesme_detail` | `SozlesmeService.delete` | `personel_sozlesme`, `personel_aylik_hakedis`, `personel_avans_kaydi` | Geçmiş varsa red | `test_audit_regressions.py` PASS |
| AK-09 | Sözleşme PDF / Print token | `personel.manage` / token | `SozlesmePdfPreview.tsx` / `PersonelSozlesmeBelgesi.tsx` | `GET /{id}/pdf/`, `POST /{id}/print-token/`, `GET /{id}/print-data/` | `api_sozlesme_pdf`, `api_sozlesme_print_token`, `api_sozlesme_print_data` | `render_personel_sozlesme_pdf`, `validate_print_token` | `personel_sozlesme` + alt tablolar | Playwright headless PDF | **F-01:** `GUN_ADLARI[m.gun-1]` |
| AK-10 | Bordro listesi / KPI / toplu oluştur | `personel.manage` | `PuantajClient.tsx` | `GET /hakedis/`, `GET /hakedis/stats/`, `POST /hakedis/toplu-olustur/` | `api_hakedis_list_create`, `api_hakedis_stats`, `api_hakedis_toplu_olustur` | `HakedisService` → `HakedisRepository.prepare_month` | `personel_aylik_hakedis`, `personel_sozlesme`, `personel_avans_kaydi`, `finans_gider_odeme` | Yok / yeni taslak bordro | 3 SQL (1–6 ms) |
| AK-11 | Bordro düzenle / sil | `personel.manage` | `PuantajClient.tsx` `EditSheet` | `PUT /hakedis/{id}/`, `DELETE /hakedis/{id}/` | `api_hakedis_detail` | `HakedisService.update`, `delete` | `personel_aylik_hakedis` | Onaylı/ödenmiş kilitli | `test_contract_payroll_integrity.py` PASS |
| AK-12 | Bordro onay / onay geri al (tekli & toplu) | `personel.manage` | `PuantajClient.tsx`, `OdemeOnayClient.tsx` | `POST /hakedis/{id}/onayla/`, `/onay-geri-al/`, `/toplu-onayla/`, `/toplu-onay-geri-al/` | `api_hakedis_onayla*`, `api_hakedis_toplu_onay*` | `HakedisService.onayla`, `onay_geri_al` | `personel_aylik_hakedis`, `ozel_ders` (`BirebirDersOturumu`) | Özel ders hakedişi bekliyorsa onay reddi | `test_contract_payroll_integrity.py` PASS |
| AK-13 | Bordro ödeme / ödeme iptal (Model A) | `personel.manage` + `finans.write`/`manage` | `BordroOdemeModal.tsx` | `POST /hakedis/{id}/odendi/`, `/toplu-odendi/`, `/odeme-iptal/` | `api_hakedis_odendi`, `api_hakedis_toplu_odendi`, `api_hakedis_odeme_iptal` | `payroll_finance_service.pay_hakedis*`, `cancel_hakedis_payment` | `personel_aylik_hakedis`, `finans_gider_kaydi`, `finans_gider_odeme`, `finans_cari_hesap`, `finans_islem_masrafi`, `finans_islem_log` | Finans çıkışı ve denetim kaydı | `test_payroll_finance_payment.py` PASS |
| AK-14 | Avans ekle / listele / sil / iptal | `personel.manage` + `finans.write` | `PuantajClient.tsx` `AvansDrawer` | `GET/POST /avans/`, `GET/PUT/DELETE /avans/{id}/`, `POST /avans/{id}/iptal/` | `api_avans_*` | `AvansService`, `create_avans_plan_with_finance`, `cancel_avans_group` | `personel_avans_kaydi`, `personel_aylik_hakedis`, `finans_gider_kaydi`, `finans_gider_odeme` | Finans çıkışı & açık bordro avans senkronu | `test_payroll_finance_payment.py` PASS |
| AK-15 | Özel ders bordro aktarımı geri al | `personel.manage` | `PuantajClient.tsx` | `POST /hakedis/{id}/ozel-ders-geri-al/` | `api_hakedis_ozel_ders_geri_al` | `bordro_bridge.unapply_from_open_bordro` | `personel_aylik_hakedis`, `ozel_ders_birebirhakedis` | `BORDOYA_ISLENDI → ONAYLANDI` | Kilit sırası uyumlu |
| AK-16 | Bordro PDF tekil / toplu | `personel.manage` | `services/api.ts` | `GET /hakedis/{id}/pdf/`, `GET /hakedis/pdf-toplu/` | `api_bordro_pdf_tekil`, `api_bordro_pdf_toplu` | ReportLab | `personel_aylik_hakedis`, `finans_gider_odeme` | PDF üretimi | **F-03:** 13/14 hücre hatası |
| AK-17 | Personel ödeme geçmişi & PDF | `personel.manage` | `PersonelDetayClient.tsx` | `GET /personel/{id}/odeme-gecmisi/`, `/pdf/` | `api_personel_odeme_gecmisi*` | `_load_personel_odeme_gecmisi` | `personel`, `personel_sozlesme`, `personel_aylik_hakedis`, `personel_avans_kaydi` | PDF üretimi | **F-06:** E2E 3/3 FAIL |
| AK-18 | Maliyet raporu | `personel.manage` | `RaporClient.tsx` | `GET /rapor/yillik/` | `api_rapor_yillik` | `rapor_donem.resolve_rapor_aylari` | `personel_aylik_hakedis`, `egitim_yili` | Yok | `test_rapor_donem.py` PASS |
| AK-19 | Finans seçenekleri / eski gider aktarımı | `personel.manage` (+ `finans.write`) | `BordroOdemeModal.tsx`, `PuantajClient.tsx` | `GET /finans/odeme-secenekleri/`, `GET /finans/gider-kategorileri/`, `POST /finans/gider-kaydet/` | `api_finans_odeme_secenekleri`, `api_gider_kategorileri`, `api_maas_gider_kaydet` | `export_payroll_expenses` (Model A açıkken kapalı) | `finans_gider_kategorisi`, `finans_mali_hesap`, `finans_odeme_yontemi`, `finans_masraf_turu` | Eksikse `ensure_masraf_turleri` | `test_payroll_export_concurrency.py` PASS |

## Arayüzden Çağrılmayan Yönetim Komutları

- `audit_payroll_integrity` — bütünlük denetimi (`--apply` + `--backup-json` destekli). **F-07:** `'pos': 'pos'` eksik.
- `expire_personel_contracts` — bitişi geçen `AKTIF` sözleşmeleri `SURESI_DOLMU` yapar (cron/deploy betiklerinde zamanlanmamış).
- `reconcile_historical_payroll` — geçmiş finanssız bordro/avans mutabakatı.

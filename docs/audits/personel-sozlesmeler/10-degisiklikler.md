# 10 — Değişiklik Kaydı (MOD 2)

> Tüm değişiklikler küçük, geri alınabilir ve MOD 2 izin sınırları içindedir. Yeni sayfa, sekme, menü, buton, tablo, sütun, şema migration'ı, paket veya yeni iş kuralı eklenmemiştir.

## Değiştirilen Dosyalar

### Backend

| Dosya | Bulgu | Değişiklik Özeti | Geri Dönüş |
| --- | :---: | --- | --- |
| `backend/apps/personel/infrastructure/sozlesme_repository.py` | F-02 | `_recompute_totals()` prefetched `sozlesme.maas_plani.all()` yerine doğrudan `MaasPlaniSatiri.objects.filter(sozlesme=sozlesme).order_by('sira_no')` sorgular. | `git checkout -- <dosya>` |
| `backend/apps/personel/interfaces/sozlesme_views.py` | F-03, F-08, F-16 | `_parse_json_dict`, `_parse_int` yardımcıları, `logger` eklendi; `_guard_contract` korumaları; `api_hakedis_toplu_olustur`, `api_hakedis_stats`, `api_rapor_yillik`, `api_avans_list_create`, `api_bordro_pdf_toplu` içinde `_ctx` yerine `ctx['kurum_id']` / `ctx['egitim_yili_id']` tutarlılığı; geçersiz `yil`/`ay`/`sozlesme_id` için `400`; beklenmeyen `str(e)` mesajları loglanıp genel Türkçe mesajla değiştirildi; `api_bordro_pdf_toplu` **14 hücreli TOPLAM satırı**, `ALIGN` düzeltmesi, Türkçe ondalık biçimi ve `content_disposition_header(True, filename)`. | `git checkout -- <dosya>` |
| `backend/apps/personel/interfaces/sozlesme_serializers.py` | F-08 | `_int()`, dict olmayan JSON koruması, güvenli `sgk_gun` / `auto_save_rev` çözümleme, `UcretDonemi.bitis_ay == 0` ("sonsuza kadar") desteği. | `git checkout -- <dosya>` |
| `backend/apps/personel/management/commands/audit_payroll_integrity.py` | F-07 | `expected_method` eşlemesine `'pos': 'pos'` eklendi (`lms_db` üzerinde 48 yanlış pozitif sıfırlandı). | `git checkout -- <dosya>` |
| `backend/apps/personel/application/contract_calc_service.py` | F-13 | `is_ogretmen_sozlesmesi` içindeki yinelenen `'ogretmen'` girdisi kaldırıldı (ölü tekrar temizliği). | `git checkout -- <dosya>` |
| `backend/apps/personel/tests/test_sozlesme_sube_helper.py` | F-06 | Test kullanıcısı `Personel` ve iki şube `PersonelGorevlendirme` kaydına bağlandı (`sube_access` üretim kuralı gevşetilmedi). | `git checkout -- <dosya>` |
| `backend/apps/personel/tests/test_personel_iban.py` | F-06 | Test kullanıcısı `Personel` + `PersonelGorevlendirme` kaydına bağlandı. | `git checkout -- <dosya>` |
| `backend/apps/personel/tests/test_export.py` | F-06 | Test kullanıcısı `Personel` + `PersonelGorevlendirme` kaydına bağlandı. | `git checkout -- <dosya>` |
| `backend/apps/personel/tests/test_audit_regressions.py` | F-06 | `setUp()` içinde `self.user`'a bağlı mevcut `Personel` kullanılarak `personel_user_id_key` çakışması giderildi; güvenlik iddiaları korundu. | `git checkout -- <dosya>` |
| `backend/apps/personel/tests/test_sozlesme_audit_regressions.py` *(yeni)* | F-02, F-03, F-07, F-08 | 4 kalıcı regresyon testi eklendi. | `rm <dosya>` |

### Frontend

| Dosya | Bulgu | Değişiklik Özeti | Geri Dönüş |
| --- | :---: | --- | --- |
| `frontend/app/admin/personel/sozlesmeler/components/PersonelSozlesmeBelgesi.tsx` | F-01 | `GUN_ADLARI[m.gun - 1]` → `GUN_ADLARI[m.gun] || "—"` (Pazartesi–Pazar gün kayması giderildi). | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/hooks/useSozlesmeHesap.ts` | F-04 | `payloadKey = JSON.stringify(...)` + `AbortController` ile kararlı bağımlılık; 400 ms sonsuz `POST /preview-hesap/` döngüsü durduruldu. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/hooks/useSozlesmeForm.ts` | F-12 | `markClean(snapshot, nextState: "idle" | "saved" = "saved")` eklendi. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/services/api.ts` | F-12 | `previewHesap` ve `fetchYillikRapor` için `AbortSignal`; `fetchPdf` içinde `.toLowerCase()` content-type kontrolü ve `AbortError` yönetimi. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/sozlesme-editor.css` | F-05, F-10 | `<= 1100px` yatay sekme çubuğu, `<= 720px` saran başlık / `min-width: 0` / mesai satırı kırılımı; `se-save-state`, `se-info-banner`, `se-warn-banner`, `se-iban-card`, `se-ders-card`, `se-day-pill`; eksiksiz `html[data-admin-theme="dark"]` kuralları. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/components/SozlesmeEditorClient.tsx` | F-09, F-11, F-12 | İlk yüklemede `markClean(loaded, 'idle')`; `MaasPlaniGrid` `onChange` içinde `isEdit ? form.net_maas : contractNetMaas(...)`; istemci tarih sırası kontrolü (`baslangic_tarihi > bitis_tarihi`); tüm form/tablo/mesai/madde girdilerine `id`/`htmlFor` veya `aria-label`; koyu tema sınıf bağlantıları; `aria-pressed` izin günleri. | `git checkout -- <dosya>` |
| `frontend/components/ui/PortalSelect.tsx` | F-11 | İsteğe bağlı `id?: string` prop'u eklendi ve tetikleyici `<button>` öğesine iletildi. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/components/BordroOdemeModal.tsx` | F-11, F-12 | `PaymentLinesEditor` içine `amountLabel = 'Maaş'` prop'u; `useId()` tabanlı `id`/`htmlFor` ve masraf/toplu alanlara `aria-label`; tek satırda `5/4/3` kolon oranı (çoklu satırda `4/4/3/1`) ile kesilme giderildi; butonlarda `min-h-[28px] border-0 bg-transparent`. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/puantaj/PuantajClient.tsx` | F-11, F-12 | `activeKurum?.id` bağımlılığı, arama boşluk normalizasyonu, `tfoot` kesinti `styles.neg`, `AvansDrawer`: `id="avans-kategori"`, `id="avans-tarih"`, `fetchFinansOdemeSecenekleri(signal)` abort, `tutarSayi <= 0` temizliği, `fmtTarih(a.tarih)`, `amountLabel="Avans"`, `subeId={activeSube?.id}`. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/rapor/RaporClient.tsx` | F-11, F-12 | `activeKurum` guard + `activeKurum?.id` bağımlılığı, `AbortController` ile `fetchYillikRapor` iptali, `role="tab"` + `aria-selected`, `donemler` için `role="group"` + `aria-pressed`. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/personel-detay/[personelId]/PersonelDetayClient.tsx` | F-12 | `personel.ad?.[0] ?? ''` / `personel.soyad?.[0] ?? ''` koruması; `PdfPreview` hata ekranına `"Tekrar dene"` butonu. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/sozlesmeler.module.css` | F-10 | Koyu tema AntD arama/buton/sayfalama ve çift kenarlık düzeltmesi. | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/puantaj/bordro.module.css` | F-10 | Koyu tema (`Aralık 2026`, KPI, kart, tablo, çekmece, modal, `paymentSummary`). | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/odeme-onay/odeme-onay.module.css` | F-10 | Koyu tema (isim linkleri, arama, çift kenarlık, rozetler, `breakdown`, alt toplam). | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/rapor/rapor.module.css` | F-10 | Koyu tema (filtreler, kartlar, tablo, KPI, rozetler). | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/components/sozlesme-detay.module.css` | F-10 | Koyu tema (metrikler, paneller, satır ayraçları, not/başlık). | `git checkout -- <dosya>` |
| `frontend/app/admin/personel/sozlesmeler/personel-detay/[personelId]/payment-history.module.css` | F-10 | Koyu tema (metrikler, sekme anahtarı, filtreler, satırlar, detay kartları). | `git checkout -- <dosya>` |
| `frontend/e2e/personel-odeme-gecmisi.spec.ts` | F-06 | `selectOption('ODENDI')` yerine `PortalSelect` combobox + option tıklama akışına güncellendi. | `git checkout -- <dosya>` |

## Ek Tur (Kullanıcı Onayı Sonrası — `F-13`, `F-15`, `F-16`)

| Dosya | Bulgu | Değişiklik Özeti |
| --- | :---: | --- |
| `backend/apps/personel/domain/sozlesme_models.py` | F-15 | 2 birebir yedek `Meta.indexes` kaldırıldı; 12 `CheckConstraint`/`UniqueConstraint` eklendi. |
| `backend/apps/personel/migrations/0025_remove_aylikhakedis_personel_ay_sozlesm_83007b_idx_and_more.py` *(yeni)* | F-15 | Doğrulanmış sıfır ihlal sonrası `lms_db` ve test DB'ye uygulandı. |
| `backend/apps/personel/application/contract_calc_service.py` | F-16 | `generate_sozlesme_no` sayısal maksimum taramasına geçirildi (`9999 → 10000`). |
| `backend/apps/personel/infrastructure/sozlesme_repository.py` | F-16 | `create()` `@transaction.atomic` + `Kurum.objects.select_for_update()` ile sözleşme no yarış koşulu kapatıldı. |
| `backend/apps/personel/application/sozlesme_service.py` | F-08, F-16 | `_validate_date_bounds` eklendi (ters tarih ve ters `maas_plani` satır tarihlerini reddeder). |
| `backend/apps/personel/tests/test_sozlesme_audit_regressions.py` | F-15, F-16 | `test_f15_db_constraints_reject_invalid_values` ve `test_f16_generate_sozlesme_no_numeric_and_partial_plan_date_validation` eklendi. |
| `frontend/app/admin/personel/sozlesmeler/components/SozlesmeEditorClient.tsx` | F-13 | Tüm ham `<input type="date">` → `AppDatePicker`, tüm ham `<select>` → `PortalSelect` (`searchable` Personel/Branş), tüm emoji ikonlar → `lucide-react`. |
| `frontend/app/admin/personel/sozlesmeler/SozlesmelerClient.tsx` & `sozlesmeler.module.css` | F-13 | Süresi geçmiş `AKTIF` sözleşmeler için kırmızı `"Süresi geçti"` etiketi. |
| `frontend/app/admin/personel/sozlesmeler/lib/bordro-navigation.ts` | F-13 | `readBordroDonemi` içinde `year < 2000` koruması. |
| `frontend/app/admin/personel/sozlesmeler/components/BordroIbanLine.tsx` & `BordroIbanLine.module.css` *(yeni)* | F-10, F-13 | Koyu temaya uyumlu `IBAN` rozet butonu. |
| `frontend/app/admin/personel/sozlesmeler/components/PersonelSozlesmeBelgesi.tsx` | F-16 | `contract_pdf_html.py` ile uyum (`AYLIK_PAKET`, `du.notlar`, `"Saat tanımlı değil"`). |
| `frontend/app/admin/personel/sozlesmeler/puantaj/PuantajClient.tsx` | F-13 | `activeEgitimYili?.id` eslint uyarısı açıklamalı şekilde bastırıldı. |
| `frontend/e2e/sozlesmeler-liste.spec.ts` | F-13 | `/yeni` testinde `PortalSelect` combobox + option seçimine güncellendi. |
| `AGENTS.md` | F-16 | Django `5.2`, `apps/personel` `161+` test ve `expire_personel_contracts` / `audit_payroll_integrity` cron tablosu eklendi. |

## İkinci Ek Tur (Yeniden Tasarım + `F-16` Büyük Refaktör)

| Dosya | Kapsam | Değişiklik Özeti |
| --- | :---: | --- |
| `frontend/app/admin/personel/sozlesmeler/SozlesmelerClient.tsx` & `sozlesmeler.module.css` | Redesign | Aura Soft Glass **Editorial Split Command Ledger**: kutusuz entegre masthead + canlı bağlam rozeti + yüzen alt gezinme (mobilde 3 sütunlu segmente bar) + `+ Yeni Sözleşme` CTA; 70/30 asimetrik komuta şeridi (tıklanabilir durum şeridi + orantılı sözleşme türü dağılım çubuğu / net plan toplamı + ortalama + yenileme risk rozetleri); `UŞ`/`İÇ` Türkçe baş harf monogramları; `Sözleşme Dönemi` içinde 5px zaman çizelgesi ilerleme çubuğu (normal / ≤30 gün sarı / süresi geçti kırmızı); masaüstü hızlı işlemler (`PDF önizle`, `Düzenle`) + `⋯` menü; shimmer iskelet yükleyici; container-query `320px–2560px` (`LIST 390px CLIPPED ELEMENTS: []`) ve eksiksiz açık/koyu tema. |
| `backend/apps/personel/interfaces/sozlesme_api/{__init__,common,contracts,payroll,advances_reports,exports_finance}.py` *(yeni)* | F-16 | ~2507 satırlık `sozlesme_views.py` 5 etki alanı modülüne (`common`: 228, `contracts`: 565, `payroll`: 538, `advances_reports`: 418, `exports_finance`: 784 satır) bölündü; `sozlesme_views.py` (85 satır) geriye dönük uyumlu barrel facade olarak bırakıldı. |
| `backend/apps/personel/interfaces/sozlesme_api/contracts.py` & `sozlesme_urls.py` | F-16 | Token korumalı (`X-Print-Token` / `?token=`) `GET /personel/api/sozlesmeler/<int:pk>/print-html/` eklendi (`contract_pdf_html.py` tek kanonik kaynak, `Content-Security-Policy: default-src 'none'; ...`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`). |
| `backend/apps/personel/tests/test_sozlesme_audit_regressions.py` | F-16 | `test_f16_print_html_matches_pdf_template_and_requires_token` eklendi (403 geçersiz token, 200 HTML, CSP, XSS kaçışı). |
| `frontend/app/admin/personel/sozlesmeler/components/PersonelSozlesmeBelgesi.tsx` | F-16 | ~580 satırlık çift HTML şablonu kaldırılıp 127 satırlık ince kanonik görüntüleyiciye indirildi (`print-html/` → `<iframe srcDoc={html} sandbox="allow-modals allow-same-origin" />`, script izolasyonu, `Yazdır` ve yeniden dene desteği). |
| `frontend/app/admin/personel/sozlesmeler/puantaj/bordro-utils.ts` *(77 satır)*, `components/AvansDrawer.tsx` *(425 satır)*, `components/EditHakedisModal.tsx` *(116 satır)* *(yeni)* & `PuantajClient.tsx` *(1562 → 991 satır)* | F-16 | `PuantajClient.tsx` modüler parçalara ayrıldı; `fmtKurus` import'u tamamlandı (`tsc` 0 hata, görsel eşleşme doğrulandı). |

## Bilerek Değiştirilmeyenler

- Canlı geliştirme veritabanı (`lms_db`) tarihsel finans/bordro satırlarına (`F-14`: #31 avans farkı, 11 dönem dışı `ODENDI`, 6 kilitli maaş farkı, 23 finanssız `ODENDI`) kullanıcı/finans onayı olmadan dokunulmadı.
- Üretim `shared/sube_access.py` güvenlik kuralları gevşetilmedi.
- `qrcode` / `segno` gibi yeni paketler kurulmadı (onaysız bağımlılık eklenmedi).

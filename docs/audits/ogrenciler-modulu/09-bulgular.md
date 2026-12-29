# 09 — Tüm Bulgular Kayıt Defteri (Güncel MOD 2 Durumu)

| ID | Tür | Öncelik | Kategori | Ekran / Dosya / Sembol | Durum | Yeniden Test |
|---|---|---|---|---|---|---|
| F-SEC-01 | Hata | **P0** | Yetkilendirme | `apps/ogrenci_kayit/application/services.py:get_active_context`, `gunu_birlik_views.py:_context` | **Düzeltildi & Doğrulandı** | `test_get_active_context_blocks_cross_tenant_headers_and_bad_int` OK |
| F-SEC-04 | Hata | **P0** | Modül İş Kuralları | `apps/ogrenci_kayit/interfaces/views.py:DirectRegistrationView` | **Düzeltildi & Doğrulandı** | `test_walk_in_cross_branch_does_not_move_active_asil_student` OK |
| F-SEC-02 | Risk/Hata | P1 | Yetkilendirme | `shared/context.py:get_secili_kurum_id`, `get_secili_sube_id` | Açık (çapraz modül onay bekliyor) | İlgili uçlarda (`WizardMetadataView`, `KimlikResolveView`) yerel kapı eklendi |
| F-SEC-03 | Hata | P1 | Gizlilik | `apps/ogrenci_kayit/interfaces/views.py:WizardMetadataView` | **Düzeltildi & Doğrulandı** | `test_wizard_metadata_filters_by_kurum_without_sube` OK (`GET` seed yazımı notu `11-oneriler.md`) |
| F-SEC-05 | Hata | P1 | Yetkilendirme | `apps/kimlik/interfaces/views.py` | **Düzeltildi & Doğrulandı** | `test_kimlik_resolve_invalid_exclude_id_and_cross_tenant` + `KimlikApiTests` OK |
| F-SEC-06 | Hata | P1 | Yetkilendirme | `shared/permissions.py:_user_can_manage_student_photo` | **Düzeltildi & Doğrulandı** | `test_meta_wa_reviewer_cannot_manage_student_photo` + `test_profil_foto_coach_scope` OK |
| F-SEC-07 | Risk/Hata | P2 | Raporlama / Gizlilik | `shared/export/csv_export_service.py:_csv_cell` | **Düzeltildi & Doğrulandı** | `test_csv_export_neutralizes_formula_injection` OK |
| F-SEC-08 | Hata | P1 | Gizlilik | `apps/ogrenci_kayit/application/gunu_birlik.py:classify_rows` | **Düzeltildi & Doğrulandı** | `test_classify_rows_does_not_leak_other_branch_student_pii` OK |
| F-DATA-01 | Hata | P1 | Veri Bütünlüğü | `apps/ogrenci/backup_resources.py` | **Düzeltildi & Doğrulandı** | `test_backup_resources_include_notes_and_audit` OK |
| F-BE-01 | Hata | P1 | Veri Bütünlüğü | `apps/ogrenci_kayit/application/services.py:generate_student_number` | **Düzeltildi & Doğrulandı** | `test_generate_student_number_scoped_to_kurum_and_max_len_5` OK |
| F-BE-02 | Hata | P1 | Formlar | `apps/ogrenci_kayit/application/deneme_ucret.py:parse_deneme_ucreti` | **Düzeltildi & Doğrulandı** | `test_parse_deneme_ucreti_rejects_decimal_dot_preserves_thousands` OK |
| F-BE-03 | Hata | P1 | Backend / Hata | `list_helpers.py`, `ogrenci/views.py`, `WizardPackageView`, `WizardDraftViewSet`, `GunuBirlikDurumPermission` | **Düzeltildi & Doğrulandı** | `test_parse_list_params_invalid_ints_do_not_500`, `test_non_dict_json_body_returns_400` OK |
| F-BE-04 | Hata | P1 | İşlevsellik | `apps/ogrenci/interfaces/views.py:ogrenci_adresler_api`, `ogrenci_adres_detail_api` | **Düzeltildi & Doğrulandı** | `test_adres_post_and_put_empty_posta_kodu_do_not_crash` OK |
| F-BE-05 | Hata | P1 | Backend | `apps/ogrenci/domain/models.py:OgrenciKayit.__str__` | **Düzeltildi & Doğrulandı** | `test_ogrenci_kayit_str_handles_null_sinif` OK |
| F-BE-06 | Hata | P1 | Modül İş Kuralları | `apps/ogrenci_kayit/application/services.py:submit_draft` | **Düzeltildi** (`sinif_seviyesi`, `alan`, `KisiService`, savepoint) | Tüm `apps/ogrenci_kayit` testleri OK |
| F-BE-07 | Hata | P1 | Backend / API | `apps/ogrenci/interfaces/views.py:ogrenci_veliler_api`, `ogrenci_veli_detail_api`, `_veli_api_dict` | **Düzeltildi & Doğrulandı** | `test_veli_post_atomic_on_conflict_and_put_bool_and_get_readonly` OK |
| F-BE-08 | Hata | P1 | Backend | `DirectRegistrationView`, `submit_draft`, `_attach_dahil_denemeler` | **Düzeltildi** (iç savepoint + `DNM_` çakışma koruması) | Tüm backend suite OK |
| F-BE-09 | Hata | P2 | Formlar / Metin | `apps/ogrenci_kayit/interfaces/serializers.py` | **Düzeltildi & Doğrulandı** | `test_draft_student_no_validator_max_5` OK (`_tr_title_case` uygulandı) |
| F-BE-10 | Hata | P2 | Arama / Backend | `apps/ogrenci/application/not_service.py` | **Düzeltildi & Doğrulandı** | `test_contract_notes_turkish_folding` OK + atomic audit |
| F-BE-11 | Hata | P2 | Kod / Backend | `ogrenci/views.py:699`, `ogrenci_profil_foto_api`, `giris_belgesi.py`, `GunuBirlikExcelView` | **Kısmen Düzeltildi** (çıplak `except:`, save-before-delete foto, `sube_id` filtresi, Excel `.xlsx`/5MB/5000 limit tamam; `GunuBirlikView` sayfalama `11-oneriler.md`) | Backend suite OK |
| F-BE-12 | Risk/Hata | P2 | Veri Bütünlüğü | `apps/ogrenci/services/lifecycle.py` | **Düzeltildi** (`.order_by('pk')` deadlock önlemi) | `test_pasife_alma`, `test_lifecycle_edges` OK |
| F-BE-13 | Hata | P2 | Arama | `list_helpers.py:apply_smart_search`, `gunu_birlik.py:_phone_search_q` | Açık (veli/boşluklu telefon normalize) | — |
| F-BE-14 | Hata | P2 | Backend | `apps/ogrenci/application/services.py`, `veli_telefon.py` | **Düzeltildi & Doğrulandı** | `test_whitespace_name_and_non_string_telefon_handled` OK |
| F-PERF-01 | Hata | P2 | Performans | `apps/ogrenci/interfaces/views.py:ogrenci_list_api` | **Düzeltildi & Doğrulandı** | `test_sube_isolation`, `test_student_api_security` OK |
| F-PERF-02 | Hata | P2 | Performans | `apps/ogrenci/interfaces/views.py:ogrenci_akademik_api` | **Düzeltildi & Doğrulandı** | `test_akademik_api_no_n_plus_one` OK |
| F-PERF-03 | Risk/Hata | P2 | Güncellik | `apps/ogrenci/interfaces/list_helpers.py:build_catalog_id_index` | Açık (kurum bazlı cache anahtarı) | — |
| F-FE-01 | Hata | **P1** | İşlevsellik / API | `frontend/app/ogrenciler/misafir/page.tsx` | **Düzeltildi & Doğrulandı** | `ogrenciler-audit.spec.ts` Excel testi OK |
| F-FE-02 | Hata | **P1** | Yetkilendirme | `frontend/app/ogrenciler/misafir/page.tsx` | **Düzeltildi** (fail-closed `!user`, `is_staff` kaldırıldı) | `tsc --noEmit` OK |
| F-FE-03 | Hata | **P1** | Formlar | `frontend/app/ogrenciler/yeni-kayit/steps/UcretStep.tsx` | **Düzeltildi** (`parseWholeTl` + inline `role="alert"`) | `tsc --noEmit` OK |
| F-FE-04 | Hata | P2 | UX / Liste | `frontend/app/ogrenciler/page.tsx` | **Düzeltildi** (`seq` koruması, `hasActiveFilters` `all`, `lastPushedSearchRef`, TR initials) | `ogrenciler-audit.spec.ts` 7 viewport OK |
| F-FE-05 | Hata | P2 | İşlevsellik | `PortalHesabiTab.tsx` | **Düzeltildi & Doğrulandı** (`try/catch`, kapatma butonu, `credentials` reset, `role="alert"`) | `ogrenciler-audit.spec.ts` OK |
| F-FE-06 | Hata | P2 | UX / Frontend | `OgrenciDetayClient`, `IletisimTab`, `FinansTab`, `NotlarTab`, `VeliTab` | **Kısmen Düzeltildi** (`role="alert"`, `whatsapp_uygun`, UTC-safe `formatDate`, `NotlarTab` modal kapama, TR initials; drawer race/tab refetch açık) | `ogrenciler-audit.spec.ts` OK |
| F-FE-07 | Hata | P2 | Formlar / UX | `OgrenciKayitClient.tsx`, `PaketStep.tsx` | Açık (klavyesiz step `div`, `fetchPackages` race, `disabled` prop) | — |
| F-FE-08 | Hata | P2 | Metinler ve Türkçe | `OgrenciBelgesiModal`, `OgrenciIzinBelgesiModal`, `utils/index.ts`, liste/detay/misafir | **Düzeltildi** (`.toLocaleUpperCase('tr-TR')`, izin ≥1 gün, `calculateAge`) | `tsc --noEmit` OK |
| F-FE-09 | Hata | P2 | Raporlama | `OgrenciSinifRosterExportButton.tsx` | **Kısmen Düzeltildi** (`apiGet` bağlam başlıkları eklendi; çoklu seviye `scope: "all"` açık) | `tsc --noEmit` OK |
| F-FE-10 | Hata | P2 | Frontend | `ogrenciListPdfExport.ts` | **Düzeltildi** (reddedilen font promise temizlenir) | `tsc --noEmit` OK |
| F-A11Y-01 | Hata | P2 | Erişilebilirlik | `ConfirmModal.tsx` | **Düzeltildi** (`alertdialog`, odak taşıma/tuzağı/dönüşü) | `tsc --noEmit` OK |
| F-A11Y-02 | Hata | P2 | Erişilebilirlik | `ProfilFotoUpload.tsx` | **Düzeltildi** (`role="dialog"`, `aria-modal`, Escape, `aria-label`, `blob` hatası, `role="alert"`) | `tsc --noEmit` OK |
| F-A11Y-03 | Hata | P2 | Erişilebilirlik | `ogrenciler/page.tsx`, lightbox, drawerlar, `KisiBulunduModal` | Açık (odak tuzağı iyileştirmesi) | — |
| F-A11Y-04 | Hata | P3 | Erişilebilirlik | `SinavTab.tsx` | **Düzeltildi** (`sr-only` `<th>` etiketleri, `aria-hidden`) | `tsc --noEmit` OK |
| F-DARK-01 | Hata | P2 | Görsel / Tasarım | `OgrenciKocAtama.tsx`, ham `<select>` alanları | **Kısmen Düzeltildi** (`OgrenciKocAtama` koyu tema CSS var + `role="alert"`; `AuraSelect` dönüşümleri `11-oneriler.md`) | `tsc --noEmit` OK |
| F-DARK-02 | Risk | P3 | Görsel | `OgrenciKimlikEkPanel.tsx` | Açık (Tailwind koyu tema doğrulaması) | — |
| F-RULE-01 | Belirsiz | P3 | Terminoloji / Kural | `gunu_birlik.py` vs `DirectRegistrationView` | Karar bekliyor (`11-oneriler.md`) | — |
| F-TEST-01 | Hata | P2 | Test Kapsamı | 4 backend test + 2 yeni regression + yeni E2E + 2 eski E2E | **Kısmen Düzeltildi** (tüm 221 backend & 9 yeni E2E OK; 2 eski Aura-öncesi E2E açık) | OK |

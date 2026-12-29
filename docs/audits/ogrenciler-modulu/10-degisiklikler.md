# 10 — Değişiklikler ve Geri Dönüş Planı

## Değiştirilen Dosyalar (MOD 2 — Minimal ve Geri Alınabilir)

### Backend
- `backend/apps/ogrenci_kayit/application/services.py`: `get_active_context` yetki/güvenli `int` doğrulaması, `generate_student_number` kurum bazlı ve ≤5 hane, `submit_draft` `sinif_seviyesi`/`alan`/`KisiService`/savepoint, `_attach_dahil_denemeler` `DNM_` çakışma koruması.
- `backend/apps/ogrenci_kayit/application/deneme_ucret.py`: `parse_deneme_ucreti` Türkçe binlik koruyup (`1.500`) ondalık noktayı (`100.5`, `100.50`) reddeder.
- `backend/apps/ogrenci_kayit/application/gunu_birlik.py`: `classify_rows` şube kontrolü PII atamasının önüne alındı.
- `backend/apps/ogrenci_kayit/application/giris_belgesi.py`: `load_giris_context` `sube_id` filtresi eklendi.
- `backend/apps/ogrenci_kayit/interfaces/serializers.py`: `STUDENT_NO_VALIDATOR` `^\d{3,5}$` ve Türkçe `_tr_title_case`.
- `backend/apps/ogrenci_kayit/interfaces/gunu_birlik_views.py`: `_context` 400/403 ayrımı, Excel `.xlsx`/5MB/5000 satır sınırı.
- `backend/apps/ogrenci_kayit/interfaces/views.py`: `WizardMetadataView` `kurum_id`/erişim filtresi, `DirectRegistrationView` çapraz şube `sube_id`/`Kisi` koruma + `Alan` filtresi + savepoint + `DNM_` çakışma koruması, `WizardPackageView`/`WizardDraftViewSet` güvenli `int`, `WizardNextStudentNumberView` `kurum_id`.
- `backend/apps/ogrenci_kayit/permissions.py`: `GunuBirlikDurumPermission` non-dict koruması.
- `backend/apps/kimlik/interfaces/views.py`: Modül yetki + `user_can_access_kurum` + güvenli `exclude_kisi_id`.
- `backend/shared/permissions.py`: `_user_can_manage_student_photo` `meta_wa_reviewer` ve `is_staff`/`bool(role_code)` sıkılaştırması.
- `backend/shared/export/csv_export_service.py`: CSV formül enjeksiyonu (`=`, `+`, `-`, `@`, `\t`, `\r`) kaçışı.
- `backend/apps/ogrenci/backup_resources.py`: `OgrenciNot` ve `OgrenciNotAuditLog` eklendi.
- `backend/apps/ogrenci/domain/models.py`: `OgrenciKayit.__str__` null-safe `sinif`.
- `backend/apps/ogrenci/application/veli_telefon.py`: `_clean_numara` string dönüşümü.
- `backend/apps/ogrenci/application/services.py`: `ad`/`soyad` strip doğrulaması.
- `backend/apps/ogrenci/application/not_service.py`: atomic audit + Türkçe `_tr_fold` sözleşme notu araması.
- `backend/apps/ogrenci/services/lifecycle.py`: `select_for_update().order_by('pk')`.
- `backend/apps/ogrenci/interfaces/list_helpers.py`: `parse_list_params` güvenli `int`.
- `backend/apps/ogrenci/interfaces/views.py`: `_veli_api_dict` (`kisi_id`, GET yazımı kaldırıldı), `get_current_context` güvenli `int`, `ogrenci_list_api` tek queryset, `ogrenci_akademik_api` N+1 giderildi, çıplak `except:` kaldırıldı, non-dict JSON `400`, veli POST atomic + PUT `_parse_bool` + genel hata mesajı, adres `posta_kodu=''` + tür/boşluk doğrulama, foto save-before-delete.

### Frontend
- `frontend/app/ogrenciler/misafir/page.tsx`: Excel sözleşme (`sinif_seviyesi`, `message`, hesaplanan `Toplam`), file input reset, fail-closed yetki (`!user`), TR baş harf.
- `frontend/app/ogrenciler/yeni-kayit/steps/UcretStep.tsx`: `parseWholeTl` + inline `role="alert"`.
- `frontend/app/ogrenciler/page.tsx`: `listRequestSeqRef`, `hasActiveFilters` (`all`), `lastPushedSearchRef` reset, TR baş harf.
- `frontend/app/ogrenciler/components/OgrenciBelgesiModal.tsx` & `OgrenciIzinBelgesiModal.tsx`: `.toLocaleUpperCase('tr-TR')`, izin belgesi ≥1 gün satırı.
- `frontend/app/ogrenciler/components/OgrenciSinifRosterExportButton.tsx`: `apiGet` ile bağlam başlıkları.
- `frontend/app/ogrenciler/lib/ogrenciListPdfExport.ts`: reddedilen `fontPromise` temizliği.
- `frontend/app/ogrenciler/[id]/utils/index.ts`: TR `getInitials`, geçersiz takvim tarihini reddeden `calculateAge`.
- `frontend/app/ogrenciler/[id]/components/ConfirmModal.tsx`: `role="alertdialog"`, focus trap/return.
- `frontend/app/ogrenciler/[id]/components/OgrenciDetayClient.tsx`: `whatsapp_uygun` prop, `role="alert"`.
- `frontend/app/ogrenciler/[id]/components/OgrenciKocAtama.tsx`: CSS tokenlarıyla koyu tema uyumu, `role="alert"`/`"status"`.
- `frontend/app/ogrenciler/[id]/components/ProfilFotoUpload.tsx`: `role="dialog"`, `aria-modal`, Escape, `aria-label`, `blob` hatası, `role="alert"`.
- `frontend/app/ogrenciler/[id]/components/tabs/{PortalHesabiTab,FinansTab,IletisimTab,VeliTab,NotlarTab,SinavTab}.tsx`: `try/catch` & credential kapatma/sıfırlama, UTC-safe tarih, `whatsapp_uygun`, TR baş harf, silme hatasında modal kapama, `sr-only` `<th>` ve `aria-hidden`.

### Testler (Eklenen / Güncellenen)
- Eklendi: `backend/apps/ogrenci/tests/test_audit_regressions.py`
- Eklendi: `backend/apps/ogrenci_kayit/tests/test_audit_regressions.py`
- Eklendi: `frontend/e2e/ogrenciler-audit.spec.ts`
- Güncellendi (stale `Personel` fixture): `test_ogrenci_adres_update.py`, `test_ogrenci_notlar.py`, `test_student_api_security.py`, `apps/kimlik/tests/test_kimlik.py` (+ negatif 403 testi).

### Korunan Önceden Mevcut Kullanıcı Değişiklikleri
- `test_ogrenci_api_permissions.py`, `ogrenci-list.css`, `yeni-kayit-aura.css`, `VeliStep.tsx` ve diğer modül dosyaları korunmuştur (`ProfilFotoUpload.tsx` ve `SinavTab.tsx` üzerinde yalnızca hedefli a11y/hata satırlarına dokunuldu).
- **Ölü kod / migration:** `apps/ogrenci/urls.py` ve 4 ölü şablon görünümü kaldırıldı; `ogrenci.0019` (yedek indeks temizliği, `VELI_TURU_CHOICES`, `unique_varsayilan_veli_per_ogrenci`) ve `ogrenci_kayit.0006` (`StudentNumberSequence`) migration'ları oluşturuldu ve `lms_db`'ye uygulandı.
- **Ek MOD 3 / Onaylı Geliştirmeler (28.12.2026):** `TcCheckView`/`VeliTcCheckView` şube izolasyonu, `ogrenci_api`/`ogrenci_akademik_api` `finans` alan kapısı, `gunu_birlik` docstring + `GunuBirlikView` sunucu taraflı sayfalama (`page`/`page_size`), `SinavStep`/`UcretStep`/`OgrenciKocAtama`/`OgrenciIzinBelgesiModal` → `AuraSelect`, `ogrenci-list.css` kayıpsız 6 dosyaya (`styles/01–06-*.css`) bölünmesi, `requirements.txt` → `Django==4.2.30`, **`ogrenci.export` yetkisi** (`apps/roller/seed.py`, `shared/permissions.py` `require_ogrenci_export_api`, `apps/ogrenci/interfaces/views.py`, `frontend/app/roles/role.permissions.ts`, `frontend/app/ogrenciler/page.tsx`).

## Geri Dönüş (Rollback)
- Her değişiklik yerel git farkı olarak izlenebilir; gerektiğinde dosya bazında `git checkout -- <dosya>` ile (önceden var olan kullanıcı değişikliklerine dikkat edilerek `git diff` kontrolüyle) geri alınabilir.
- Yeni eklenen 3 test dosyası gerekirse doğrudan kaldırılabilir.

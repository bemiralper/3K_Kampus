# 02 — Modül Envanteri ve Akış Eşleştirmesi

**Modül:** Öğrenciler  
**Menü Kaynağı:** `frontend/components/layout/adminNavItems.tsx` (`id: "ogrenci"`, etiket `"Öğrenciler"`, `requiredPermissions: ["ogrenci.read", "ogrenci.write", "ogrenci.manage"]`)  
**Alt Menü Öğeleri:** `Öğrenci Listesi` → `/ogrenciler`, `Tek Deneme Kayıt` → `/ogrenciler/misafir`

## Ekranlar ve Rotalar

| ID | Rota | Dosya | Rol / Yetki | Açıklama |
|---|---|---|---|---|
| EKR-01 | `/ogrenciler` | `frontend/app/ogrenciler/page.tsx` | `ogrenci.read` (+ yazma/pasif için `write`/`manage`) | Ana öğrenci listesi, arama, gelişmiş filtre çekmecesi, sütun seçimi, sıralama, sayfalama, toplu seçim, dışa aktarma (CSV/XLSX/PDF/JSON), belge menüsü, pasife alma |
| EKR-02 | `/ogrenciler/yeni-kayit` | `frontend/app/ogrenciler/yeni-kayit/page.tsx`, `OgrenciKayitClient.tsx` | `ogrenci.write` / `ogrenci.manage` | 4 adımlı kayıt sihirbazı (Kimlik/Adres, Eğitim/Kurumsal, Veli, Paket) + `LiveSummaryPanel` + `KisiBulunduModal` |
| EKR-03 | `/ogrenciler/[id]` | `frontend/app/ogrenciler/[id]/page.tsx`, `OgrenciDetayClient.tsx` | `ogrenci.read` (sekme bazlı ek yetkiler) | Öğrenci 360 detay: `OgrenciProfilKart`, `ProfilFotoUpload`, `OgrenciKocAtama`, `OgrenciBilgiDrawer`, sekmeler: `VeliTab`, `Akademik` (`SinavTab`, ödevler, genel bakış), `FinansTab`, `IletisimTab`, `NotlarTab`, `PortalHesabiTab` |
| EKR-04 | `/ogrenciler/[id]/duzenle` | `frontend/app/ogrenciler/[id]/duzenle/page.tsx` | `ogrenci.read` | `/ogrenciler/[id]?edit=1` yönlendirmesi (5 satırlık redirect) |
| EKR-05 | `/ogrenciler/misafir` | `frontend/app/ogrenciler/misafir/page.tsx` | `ogrenci.read` (+ işlem bazlı yazma/pasif) | Tek deneme (günü birlik) öğrenci listesi, sınava kayıt, oturum değiştirme/iptal, giriş belgesi PDF/WhatsApp, Excel toplu kayıt modalı |
| EKR-06 | `/ogrenciler/misafir/yeni` | `frontend/app/ogrenciler/misafir/yeni/page.tsx` | `ogrenci.write` / `ogrenci.manage` | Tek deneme kayıt sihirbazı (`SinavStep`, `UcretStep` + ortak adımlar) |

## Paylaşılan Bileşenler ve Destek Dosyaları
- `frontend/app/ogrenciler/layout.tsx`, `error.tsx`, `loading.tsx`, `ogrenci-list.css` (125 KB)
- `frontend/app/ogrenciler/lib/ogrenci-list-utils.ts`, `ogrenciListPdfExport.ts`
- `frontend/app/ogrenciler/hooks/useOgrenciListColumns.ts`
- `frontend/app/ogrenciler/components/`: `OgrenciListToolbar.tsx`, `OgrenciListResults.tsx`, `OgrenciExportModal.tsx`, `OgrenciQuickInfoModal.tsx`, `OgrenciFilterDrawer.tsx`, `FilterSearchableList.tsx`, `OgrenciBelgeMenu.tsx`, `OgrenciBelgesiModal.tsx`, `OgrenciIzinBelgesiModal.tsx`, `OgrenciSinifRosterExportButton.tsx`, `ResmiYaziMeta.tsx`
- `frontend/app/ogrenciler/[id]/components/`: `OgrenciDetayClient.tsx`, `OgrenciProfilKart.tsx`, `OgrenciBilgiDrawer.tsx`, `OgrenciKocAtama.tsx`, `ProfilFotoUpload.tsx`, `ConfirmModal.tsx`, `AuraSelect.tsx`
- `frontend/app/ogrenciler/[id]/components/tabs/`: `VeliTab.tsx`, `SinavTab.tsx`, `FinansTab.tsx`, `IletisimTab.tsx`, `NotlarTab.tsx`, `PortalHesabiTab.tsx`
- `frontend/app/ogrenciler/yeni-kayit/`: `OgrenciKayitClient.tsx`, `utils.ts`, `hooks/useStudentPackageSelection.ts`, `steps/{KimlikStep,AdresStep,KurumsalStep,VeliStep,PaketStep,SinavStep,UcretStep}.tsx`, `components/LiveSummaryPanel.tsx`
- `frontend/components/ogrenci/`: `OgrenciPathProvider.tsx`, `VeliTelefonEditor.tsx`
- `frontend/components/kimlik/`: `KisiBulunduModal.tsx`, `OgrenciKimlikEkPanel.tsx`

## Backend Uygulamaları ve Giriş Noktaları
- `backend/apps/ogrenci/` (`/ogrenciler/api/` → `api_urls.py`; eski `urls.py` `config/urls.py`'de **kayıtlı değil** — pasif legacy görünüm)
- `backend/apps/ogrenci_kayit/` (`/api/ogrenci-kayit/` → `urls.py`)
- Yönetim komutları (arayüz dışı):
  - `backend/apps/ogrenci/management/commands/audit_ogrenci_erisim.py`
  - `backend/apps/ogrenci/management/commands/restore_ogrenci_erisim.py`
- Yedekleme tanımı: `backend/apps/ogrenci/backup_resources.py` (`ogrenci.kayitlar`, `ogrenci.files`)

## Uçtan Uca Akış Tablosu

| Akış ID | Ekran ve İşlem | Rol | İstemci | Metot ve Rota | Sunucu Giriş Noktası | Kural ve Servis | Okunan/Yazılan Tablolar | Yan Etki | Test ve Kanıt |
|---|---|---|---|---|---|---|---|---|---|
| AK-01 | Liste yükleme, arama, filtre, sıralama, sayfalama | `ogrenci.read` | `ogrenciler/page.tsx` | `GET /ogrenciler/api/list/` | `apps/ogrenci/interfaces/views.py:ogrenci_list_api` | `mandatory_ogrenci_context`, `list_helpers.build_kayit_queryset`, `apply_smart_search`, `TurkishIContains` | `ogrenci`, `ogrenci_kayit`, `ogrenci_veli`, `sinif`, `sozlesme`, `ogrenci_ek_hizmet` | Yok (salt okunur) | `test_sube_isolation`, `test_turkish_search`, `test_student_api_security` |
| AK-02 | Liste dışa aktarma (CSV/XLSX/JSON) | `ogrenci.read` | `OgrenciExportModal.tsx` | `GET /ogrenciler/api/export/` | `ogrenci_list_export_api` | `build_csv_response`, `build_excel_response`, `build_excel_grouped_response` | `ogrenci_kayit`, `ogrenci`, `ogrenci_veli`, `sozlesme` | İndirilen dosya (5000 satır limit) | `test_export_group_sort` |
| AK-03 | Liste PDF ve Sınıf Yoklama/Roster PDF | `ogrenci.read` | `OgrenciExportModal.tsx`, `OgrenciSinifRosterExportButton.tsx` | İstemci jsPDF + `GET /api/siniflar/api/aktif-donem/` | `ogrenciListPdfExport.ts` | `exportOgrenciListPdf`, `exportGroupedOgrenciListPdf` | İstemci tarafı; aktif dönem API | PDF dosyası | Kod inceleme (`F-FE-09`) |
| AK-04 | Öğrenci detay görüntüleme ve güncelleme | `ogrenci.read` / `write` | `OgrenciDetayClient.tsx`, `OgrenciBilgiDrawer.tsx` | `GET/PUT /ogrenciler/api/<pk>/` | `ogrenci_api` | `OgrenciService`, `_ogrenci_sube_gate`, `_sync_term_placement_from_kayit`, `KisiService.sync_from_profile` | `ogrenci`, `ogrenci_kayit`, `ogrenci_adres`, `sinif`, `kimlik_kisi` | Dönem sınıf yerleşimi senkronu | `test_ogrenci_adres_update`, `test_lifecycle_connections` |
| AK-05 | Öğrenci pasife alma | `ogrenci.write` / `manage` | `ogrenciler/page.tsx` | `DELETE /ogrenciler/api/<pk>/delete/` | `ogrenci_delete_api` | `lifecycle.deactivate_student` | `ogrenci`, `ogrenci_kayit`, etüt masa/dolap, özel ders, koç | Bağlı kaynakların serbest bırakılması | `test_pasife_alma`, `test_lifecycle_edges` |
| AK-06 | Profil fotoğrafı yükleme/silme | `ogrenci.write` veya koç/öğretmen kapsamı | `ProfilFotoUpload.tsx` | `POST/DELETE /ogrenciler/api/<pk>/profil-foto/` | `ogrenci_profil_foto_api` | `require_ogrenci_foto_api`, Pillow doğrulama | `ogrenci` + medya dosyası | Dosya yazma/silme | `test_profil_foto_coach_scope`, `test_student_api_security` |
| AK-07 | Veli CRUD | `ogrenci.read` / `write` | `VeliTab.tsx` | `GET/POST /ogrenciler/api/<pk>/veliler/`, `GET/PUT/DELETE .../veliler/<veli_id>/` | `ogrenci_veliler_api`, `ogrenci_veli_detail_api` | `_validate_veli_payload`, `apply_telefonlar`, `KisiService.link_veli` | `ogrenci_veli`, `kimlik_kisi` | `varsayilan` güncellemesi; **GET sırasında DB yazımı** | `test_student_api_security`, `test_veli_contact` |
| AK-08 | Adres CRUD | `ogrenci.read` / `write` | `OgrenciBilgiDrawer.tsx` | `GET/POST /ogrenciler/api/<pk>/adresler/`, `GET/PUT/DELETE .../adresler/<id>/` | `ogrenci_adresler_api`, `ogrenci_adres_detail_api` | Doğrudan ORM | `ogrenci_adres` | `posta_kodu=None` bug'ı (`F-BE-04`) | Kod inceleme |
| AK-09 | Öğrenci notları CRUD ve denetim izi | `ogrenci.notes` / `read` | `NotlarTab.tsx` | `GET/POST /ogrenciler/api/<pk>/notlar/`, `PUT/DELETE .../<not_id>/`, `GET .../audit/` | `ogrenci_notlar_api` | `not_service.{create,update,soft_delete}_note`, `list_merged_notes` | `ogrenci_not`, `ogrenci_not_audit_log`, `sozlesme` | Audit kaydı | `test_ogrenci_notlar` |
| AK-10 | Akademik geçmiş ve finans özeti | `ogrenci.read` (+ `finans.read`) | `OgrenciDetayClient.tsx`, `FinansTab.tsx` | `GET .../akademik/`, `GET .../finans-ozet/` | `ogrenci_akademik_api`, `ogrenci_finans_ozet_api` | `resolve_kalem_filter_turu`, `Sozlesme`/`Taksit`/`Tahsilat` | `ogrenci_kayit`, `sozlesme`, `taksit`, `tahsilat`, `ogrenci_ek_hizmet` | Yok | `test_student_api_security` |
| AK-11 | Öğrenci portal hesabı yönetimi | `ogrenci.write` / `manage` | `PortalHesabiTab.tsx` | `GET/POST /ogrenciler/api/<pk>/portal-account/` | `apps/student_portal/views.py:staff_student_portal_account_api` | Portal hesap servisi | `auth_user`, `system_user_role`, `ogrenci` | Kullanıcı/parola üretimi | `test_student_api_security` (CSRF) |
| AK-12 | Doğrudan kayıt (sihirbaz / tek deneme) | `ogrenci.write` | `OgrenciKayitClient.tsx` | `POST /api/ogrenci-kayit/register/` | `DirectRegistrationView` | `assert_identity_for_new_record`, `KisiService`, `ensure_program_from_enrollment`, `record_deneme_ucreti` | `ogrenci`, `ogrenci_kayit`, `ogrenci_adres`, `ogrenci_veli`, `ogrenci_egitim_paketi`, `ogrenci_ek_hizmet`, `kimlik_kisi`, `sozlesme`/`gelir` | Sınav katılımı, sözleşme/gelir, özel ders programı | `test_register_validation_and_security`, `test_gunu_birlik` |
| AK-13 | Sihirbaz metadata, paketler, TC/Veli TC kontrolü, öğrenci no | `ogrenci.read` / `write` | `OgrenciKayitClient.tsx`, `KimlikStep`, `VeliStep` | `GET /metadata/`, `/packages/`, `/tc-check/`, `/veli-tc-check/`, `/next-student-number/` | `WizardMetadataView`, `WizardPackageView`, `TcCheckView`, `VeliTcCheckView`, `WizardNextStudentNumberView` | `get_active_context`, `get_secili_kurum_id`, `generate_student_number` | `sinif_seviyesi`, `alan`, `sinif`, `ogrenci`, `ogrenci_veli`, `wizard_draft` | `GET /metadata/` içinde seed DB yazımı! | `test_register_validation_and_security` |
| AK-14 | Taslak sihirbaz (`drafts`) | `ogrenci.write` | Sihirbaz API | `GET/POST/PATCH/DELETE /api/ogrenci-kayit/drafts/...`, `POST .../submit/` | `WizardDraftViewSet` | `submit_draft`, `DraftEnrollmentSerializer` | `wizard_draft`, `draft_*`, `ogrenci*` | Kayıt oluşturma | `test_register_validation_and_security` |
| AK-15 | Tek deneme listesi, sınav işlemi, Excel toplu içe aktarma | `ogrenci.read` / `write` | `misafir/page.tsx` | `GET/POST /api/ogrenci-kayit/gunu-birlik/`, `POST .../sinav/`, `GET .../excel/` | `GunuBirlikView`, `GunuBirlikSinavIslemView`, `GunuBirlikExcelView` | `gunu_birlik.classify_rows`, `apply_rows`, `void_deneme_ucreti` | `ogrenci`, `ogrenci_kayit`, `exam_participant`, `sozlesme`/`gelir` | Sınav koltuk ataması, ücret iptali | `test_gunu_birlik`, `deneme-ogrencileri.spec.ts` |
| AK-16 | Sınav giriş belgesi PDF / WhatsApp | `ogrenci.read` / `write` | `misafir/page.tsx` | `GET .../giris-belgesi/`, `POST .../giris-belgesi/whatsapp/` | `GunuBirlikGirisBelgesiView`, `GunuBirlikGirisBelgesiWhatsappView` | `giris_belgesi.load_giris_context` | `ogrenci`, `exam_participant` | İletişim kuyruğuna ekleme (canlıda gönderilmedi) | `test_gunu_birlik` |
| AK-17 | Kimlik çözümleme ve çakışma raporu | `IsAuthenticated` (entegrasyon) | `KimlikStep`, `VeliStep`, `KisiBulunduModal` | `GET /api/kimlik/resolve/`, `/api/kimlik/conflicts/` | `apps/kimlik/interfaces/views.py` | `get_secili_kurum_id`, `KisiService` | `kimlik_kisi`, `ogrenci`, `ogrenci_veli`, `personel` | Yok | Kod inceleme (`F-SEC-05`) |

## Doğrudan Entegrasyonlar (Salt Okunur Denetlenen)
- `apps.kimlik`, `apps.student_portal`, `apps.odeme_takip` / `apps.finans`, `apps.coaching` / `olcme_degerlendirme`, `apps.communication`, `apps.sinif`, `apps.academic`, `apps.egitim_paketleri`, `apps.egitim_tanimlari`, `apps.okul`, `apps.kutuphane`, `apps.ozel_ders`, `apps.yedekleme`.
- Not: `apps.ogrenci/urls.py` eski sunucu-render şablon rotalarını içerir ancak `backend/config/urls.py` içine bağlı değildir; `grep` ile aktif kullanım kanıtlanmadı (yalnızca pasif legacy dosya olarak `11-oneriler.md`'ye kaydedildi, MOD 2'de silinmedi).

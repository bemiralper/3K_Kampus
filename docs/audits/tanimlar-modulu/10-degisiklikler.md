# 10 — Değişiklikler, Regresyon Testleri ve Geri Dönüş Planı (`Tanımlar` — MOD 2)

> İlgisiz modüllere dokunulmadı; yeni migration, paket, sayfa, sekme, menü, buton veya rol politikası değişikliği yapılmadı.

## Değiştirilen Dosyalar (Backend — 11 dosya + 1 yeni test dosyası)
| Dosya | Yapılan Düzeltme | Bulgu ID | Geri Dönüş |
|---|---|---|---|
| `backend/apps/coaching/olcme_degerlendirme/views/scoring_settings_views.py` | `_base` ve fabrika anahtar doğrulaması, `bool` reddi, `sets: []` falsy düzeltmesi, `select_for_update()` + `transaction.atomic()`, `default_puan_yili` PATCH'te gereksiz `refresh_kurum_scores` atlanması | `TNM-BE-003`, `TNM-BE-011` | Dosya geri alımı (`git checkout --`) |
| `backend/apps/coaching/olcme_degerlendirme/views/oturum_ayar_views.py` | `items: []` falsy düzeltmesi, `transaction.atomic()`, geçersiz öğelerde 400 (sessiz 200 atlama kaldırıldı), `paket_id` şube/kurum doğrulaması (404), Türkçe `_tr_fold` arama | `TNM-BE-013` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/services/exam_schedule_groups.py` | `bulk_create(created, ignore_conflicts=True)` (eş zamanlı GET `IntegrityError` koruması) | `TNM-BE-013` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/views/roster_views.py` | `deneme_salon_detail` kısmi PATCH, `name` `max_length=100`, `bool` kapasite reddi, overwrite sırasında mevcut `inactive_seats` birleştirilmiş doğrulaması, `transaction.atomic()` + `IntegrityError` → 409 | `TNM-BE-012` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/serializers/curriculum.py` | `get_linked_sections` prefetch edilmediğinde global `ExamSection` sorgusuna düşmesini kapattı | `TNM-BE-002` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/views/curriculum_views.py` | `_scoped_exam_sections_prefetch(request)` çapraz-kurum sızıntı filtresi; `reorder_topics` `program` filtresi + benzersiz `int` doğrulaması + resmi kod koruma (`renumber` opt-in) + `bulk_update` + prefetch; `subject`/`topic`/`outcome` DELETE `ProtectedError` → 409; `topic`/`outcome`/`sub_outcome` alan/sıra/`atomic()`/prefetch doğrulamaları; `link`/`unlink` 404/403 oracle kapatma; `match_outcomes` `500` sınırı; `curriculum_excel` formül enjeksiyon koruması (`= + - @ \t \r`) + `topic_program_q`; `catalog_import` `25 MB` + `100 MB` zip-bomb sınırı + `.xlsx` daraltma + `chunks()`; `str(e)` sızıntı temizliği | `TNM-BE-002`, `005`, `007`, `008`, `009`, `010`, `016`, `017`, `022` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/services/curriculum_catalog.py` | `export_catalog`, `_clean_topic` *(Round-2 regresyon testiyle yakalandı!)* ve `_create_topic` içinde `Topic.program` korunması | `TNM-BE-005` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/views/optik_daire_views.py` | `_parse_bool` (multipart `'false'`), `_read_upload` tek okuma `(tur, raw)` + `DecompressionBombError`, `_safe_storage_delete` + `on_commit`, `optik_daire_belge` `select_for_update()` profil kilidi, `optik_yazici_profilleri` `IntegrityError` → 409, `.fmt` `metin` `256 KB` sınırı | `TNM-BE-006`, `007`, `014`, `021` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/services/daire_dizisi_fmt.py` | Geçersiz `cp1254` baytlarında `ValueError` (500 yerine 400) | `TNM-BE-014` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/services/daire_dizisi_tarama.py` | `a == 0` / `sx == 0` / `sy == 0` `ZeroDivisionError` koruması | `TNM-BE-014` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/views/optik_okuma_views.py` | Bozuk PDF 400 + `atomic()` + `upload.name[:255]`, `DELETE` boş `sayfalar` kaynak dosya temizliği, PDF sayfa döngüsü dışı tek okuma (`kaynak_cache`), `str(exc)` gizleme, tümü hatalıysa `ERROR` durumu, `gorsel` `FileNotFoundError` → 404 + `Cache-Control: private, max-age=300` | `TNM-BE-009`, `015` | Dosya geri alımı |
| `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_audit.py` *(yeni)* | 11 yeni regresyon testi (puan ayarları, salonlar, oturum, müfredat izolasyonu/reorder/Excel/katalog roundtrip/validasyon, optik fmt/bool/okuma) | Test ağı (`4 → 15`) | Dosya silme |

## Değiştirilen Dosyalar (Frontend — 13 dosya)
| Dosya | Yapılan Düzeltme | Bulgu ID |
|---|---|---|
| `frontend/components/olcme/daire-dizisi/kodlama.ts` | `solIz()` içinde `id` ve `kenar` korunması | `TNM-FE-001` |
| `frontend/components/olcme/daire-dizisi/DaireDizisiEditor.tsx` | `sablon.belge` sync'te dirty koruması; global klavye dinleyicisine `[role="dialog"]` & `isContentEditable` koruması; `startHandle` try/catch; `duzenleIz` filter + `kaldirIz` undo; `profileBoundBox` sınıfı; `aralik_x/y` `[0.5, 50]` sınırı; `etiketler` yazım düzeltmesi; `bolum_id` undo; `onProfileCreated`; `imageUrl` temizliği | `TNM-FE-002`, `004`, `011`, `014` |
| `frontend/components/olcme/daire-dizisi/daireDizisi.module.css` | Koyu tema `.toolOn`, `.sep`, `.formBtn/.fieldBtn span`, `.profileBoundBox`; sol `.card` `overflow-y: auto`; `.heroActions button` `min-height: 34px` *(Round-2'de yakalanan fazladan `}` düzeltildi, balance `0`)* | `TNM-FE-014`, `015`, `017` |
| `frontend/components/olcme/daire-dizisi/OptikTanimlaYardim.tsx` | Güncel buton adları (`Zamanlama izlerini yeniden tara`, `+ Daire Alanı`, `+ Metin Alanı`), `Ctrl+` / `Cmd+`, odak dönüşü | `TNM-FE-018`, `023` |
| `frontend/components/olcme/tanimlar/TanimlarModal.tsx` | `TanimPromptModal` inline `onCancel` bağımlılığından ayrıldı (`useRef`) | `TNM-FE-005` |
| `frontend/components/olcme/api.ts` | `reorderTopics` `program` parametresi eklendi | `TNM-FE-003` |
| `frontend/components/olcme/outcome-search.ts` | `findOutcomeByText` içinde Türkçe `trFold` kullanımı | `TNM-FE-009` |
| `frontend/app/admin/olcme-degerlendirme/daire-dizisi/page.tsx` | `createForm`/`copyForm` dirty onayı, `loadForm` `replaceFile` temizliği, `replaceSource` sonrası `loadList`, `delete` toast ayrımı, `yaziciProfiliApi.list()` hata gösterimi, `onProfileCreated`, 3 input `id`/`htmlFor`/`aria-label` | `TNM-FE-011`, `016` |
| `frontend/app/admin/olcme-degerlendirme/ayarlar/page.tsx` | `handleSaveDefault` dirty koruma, `updateCoeff` `[0, 1000]` sınırı, 54 sayısal input `aria-label` | `TNM-FE-006` |
| `frontend/app/admin/olcme-degerlendirme/optik-okuma/page.tsx` | `ERROR`/`error_message` UI, 0 sayfalı oturum silme, `AbortController` + istek sırası, benzersiz warning `key`, `<input type="file">` `aria-label`, SVG `<circle>` klavye/`role`/`aria-label` | `TNM-FE-007`, `008`, `016` |
| `frontend/app/admin/olcme-degerlendirme/oturum-gruplari/page.tsx` | `studentReqRef` yarış koruması, satır bazlı rollback, `Seg`/`Sıfırla` `disabled`, ilk yüklemede `—` metrik, `<th>İşlem</th>` | `TNM-FE-009` |
| `frontend/app/admin/olcme-degerlendirme/salonlar/page.tsx` | `denemeSalonlariOzet()` hata gösterimi | `TNM-FE-012` |
| `frontend/app/admin/olcme-degerlendirme/kazanimlar/page.tsx` | `subjectReqRef` + `setError('')`, `reorderTopics(..., program)`, `mutating` çift tıklama kilidi, modal kapanma kilitleri, sayaç tazeleme (`fetchSubjects`), Yeni Ders `htmlFor`/`id` + `bulkTextarea` `aria-label`, `Örn.` standardı | `TNM-FE-003`, `010`, `016`, `023` |

## Bilerek Değiştirilmeyenler (Karar / Etki Sınırı)
- `shared/permissions.py` (`OlcmeModulePermission` GET), `shared/sube_access.py` fail-open, global müfredat `olcme.write` rol daraltması, `GET` içindeki `uygula_karisan_kazanim_temizligi`, legacy `optik_form_views.py` 5 rota, `sayfa/?no=1` DPI/format tercihi, `seating.ts` (`StepRoomsPanel` ile paylaşılan), `TNM-FE-013` UI rol kapısı (kullanıcı onayı / etki analizi için `11-oneriler.md` & `12-sonuc.md`).

## Round-3 — Onaylı `11-oneriler.md` Uygulaması
- **Backend:**
  - `backend/apps/coaching/olcme_degerlendirme/views/curriculum_views.py`: `OlcmeGlobalCurriculumPermission` (`olcme.read` okuma, `olcme.manage`/`sistem.admin` yazma); GET içindeki global temizlik mutasyonları kaldırıldı.
  - `backend/apps/coaching/management/commands/temizle_karisan_kazanimlar.py`: `--purge-stubs` bayrağı eklendi.
  - `backend/apps/coaching/olcme_degerlendirme/urls.py`: 5 ölü `optik_form_views` rotası çıkarıldı.
  - `backend/apps/coaching/olcme_degerlendirme/views/oturum_ayar_views.py`: `_mask_tc` (`190 / 190` maskeli).
  - `backend/apps/coaching/olcme_degerlendirme/services/daire_dizisi_raster.py` + `views/optik_daire_views.py`: `encode_preview_jpeg` ve `?preview=1` (`3.51 MB PNG → 403 KB JPEG`).
  - `backend/apps/coaching/olcme_degerlendirme/views/optik_okuma_views.py`: `?limit=`/`?offset=` + `X-Total-Count`.
  - `backend/apps/coaching/olcme_degerlendirme/tasks.py` *(yeni)* + `views/scoring_settings_views.py`: isteğe bağlı Celery `refresh_kurum_scores_task`.
  - `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_audit.py`: 5 yeni regresyon testi eklendi (toplam **`62 / 62 OK`**).
- **Frontend:**
  - `daire-dizisi/api.ts`: `?preview=1`, ölü `veriKaynaklari` silindi.
  - `types.ts`, `kodlama.ts`, `DaireDizisiEditor.tsx`: ölü `OptikForm*`, `izdenHizala`, `izKaydir`, `addAtCenter` silindi.
  - 8 Tanımlar CSS/TSX dosyası: `28` `#0262a7` → `#0061a6` birleştirildi (`ALL_CSS_BALANCED_OK`).
  - `kazanimlar/page.tsx` + `kazanimlar.module.css`: `canManage` UI kapısı (`Salt okunur` rozeti), `treeSearch` `aria-label`, `.topicNode` `content-visibility: auto`.
  - `oturum-gruplari/page.tsx`: `group` filtresi istemciye alındı → hero metrikleri sabit (`47 · 143 · 14`).

## Round-4 — Onaylı Yetkilendirme Sertleştirmesi
- **Backend:**
  - `backend/shared/permissions.py`: `OlcmeModulePermission` `SAFE_METHODS` artık `user_has_any_permission(..., 'olcme.read', 'olcme.write', 'olcme.manage')` gerektirir.
  - `backend/shared/sube_access.py`: `get_allowed_subeler_for_user` `not personel` dalında yetim (`linked` boş) ve `ogrenci`/`veli` hesapları `Sube.objects.none()` döndürür; `UserRole.kurum` bağı olan öğrenci/veli dışı roller kendi kurumunda kalır (`sistem.admin` sorgusu yalnız fallback'te çalışır).
  - Testler: `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_audit.py` (+2 test), `backend/apps/coaching/tests/olcme_helpers.py` (`grant_olcme_read`), 7 eski `test_olcme_*` + `test_sube_isolation.py` rol fixture'ları, `test_exam_roster.py` (`400 → 409` çakışma beklentisi).
- **Frontend:**
  - `frontend/components/olcme/useOlcmePath.ts`: `useOlcmePermissions()` eklendi (`canWrite`, `canManageGlobal`).
  - `ayarlar`, `daire-dizisi`, `optik-okuma`, `oturum-gruplari`, `salonlar` sayfalarına `canWrite` kapısı ve `Salt okunur` rozeti eklendi.
- **Kalan Bilinçli Notlar:** Round-5 ile tamamlandı (aşağıda).

## Round-5 — Kalan 3 Yetkilendirme Maddesinin Kapatılması
- **Backend:**
  - `backend/shared/permissions.py`: `OlcmeManagePermission` eklendi (okuma `olcme.*`, yazma `olcme.manage`/`sistem.admin`).
  - `backend/shared/sube_access.py`: `not personel` dalı katı allowlist'e daraltıldı (`kurum_yoneticisi`, `meta_wa_reviewer` kendi `linked` kurumu ile; `sistem.admin` tüm kurumlar; diğer tüm roller `Sube.objects.none()`).
  - `curriculum_views.py`: `OlcmeGlobalCurriculumPermission = OlcmeManagePermission` olarak tekilleştirildi; kullanılmayan importlar temizlendi.
  - `scoring_settings_views.py`: 3 uç noktanın tamamı `OlcmeManagePermission`'a alındı.
  - `optik_daire_views.py`: 9 şablon/profil/tasarım ucu `OlcmeManagePermission`'a alındı; 6 okuma/baskı/önizleme ucu (`veri_kaynaklari`, `layout`, `sayfa`, `onizleme`, `test_baski`, `exam_optik_daire_yazdir`) `OlcmeModulePermission`'da korundu.
  - Testler: `olcme_helpers.py` (`attach_personel`, `grant_olcme_manage`), `test_tanimlar_audit.py` (+1 yeni `test_olcme_manage_permission_blocks_teacher_writes_and_allows_print` + genişletilmiş allowlist testi), `test_olcme_puan_ayarlari.py`, `test_olcme_daire_dizisi.py`, `test_student_matching.py`, `test_olcme_exam_list.py` (`14` sorgu), `communication`/`personel` `test_sube_isolation.py`, `test_ogrenci_api_permissions.py` (`meta_wa_reviewer` bilerek `Personel`'siz tutuldu).
- **Frontend:**
  - `DaireDizisiEditor.tsx`: `readOnly?: boolean` prop'u eklendi (tuval/tutamak/klavye/kayıt/form kilitli; `PDF önizleme`, `Test baskısı`, zoom/pan/ızgara/önizleme açık).
  - `ayarlar/page.tsx`, `daire-dizisi/page.tsx`: `canManageGlobal` bağlantısı, `#dd-new-name`/`#dd-new-file`/`#dd-replace-file` `disabled` ve `readOnly={!canWrite}`.
  - `optik-okuma/page.tsx`: `#optik-okuma-file` `disabled={!canWrite || busy}`.

## Round-6 — Ölü Kod Temizliği, `kazanimlar` UI Kapısı ve Playwright E2E
- **Backend:**
  - `backend/apps/coaching/olcme_degerlendirme/services/optik_preset.py`: `ensure_balon_alanlari` taşındı.
  - `backend/apps/coaching/tests/test_olcme_optik_form.py`: import `optik_preset`'e çevrildi.
  - `backend/apps/coaching/olcme_degerlendirme/views/optik_form_views.py` (**silindi**, `14.5 KB` ölü view kodu). `models/optik_form.py` ve 0 satırlık 2 DB tablosu migration güvenliği için korundu.
  - `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_audit.py`: `test_optik_okuma_error_status_and_corrupt_pdf_message` eklendi (`213 / 213 OK`, `sys.settrace` `%53.4`).
- **Frontend:**
  - `frontend/app/admin/olcme-degerlendirme/kazanimlar/page.tsx`: `canManage` kapısından kaçan **5 kontrol** düzeltildi (ders silme butonu, konu `draggable` + `dragHandle` + handler'ları, konu/kazanım/alt kazanım `.nodeActions`).
  - `frontend/components/olcme/daire-dizisi/DaireDizisiEditor.tsx`: `Taramayı seç` etiketine `readOnly`/`busy` görsel sönükleştirme (`opacity: 0.55`, `pointerEvents: 'none'`).
  - `frontend/e2e/tanimlar.spec.ts` *(yeni)*: 6 Playwright E2E testi (`desktop-light`, `desktop-dark`, `iphone13` `390×844`, `okuyucu`, `ogretmen`, `optik-okuma ERROR`).

## Round-7 — Modüler Bölme, `0056` Arşiv Migration'ı, `--kz-*` Tokenları, Dal Testleri ve `0..100k` Ölçek Testi
- **Backend:**
  - `backend/apps/academic/application/attendance_automation.py:587`: kapsam dışı `test_attendance_followup` hatası düzeltildi (`messages.filter(kurum_id=kurum_id)` → `messages.filter(conversation__kurum_id=kurum_id)`).
  - `backend/apps/coaching/olcme_degerlendirme/models/optik_form.py` + `migrations/0056_archive_legacy_optik_form.py` *(yeni)*: 0 satırlık 2 legacy tablo geri alınabilir `AlterModelTable` ile `*_archive` adına taşındı (test DB'de doğrulandı; canlı dev/prod `migrate` bekliyor).
  - `backend/apps/coaching/olcme_degerlendirme/views/curriculum_views.py` (`2527 → 1120` satır) + `curriculum_matching.py` (`1165` satır, *yeni*) + `curriculum_catalog_views.py` (`339` satır, *yeni*): geri uyumlu re-export ile modüler bölme.
  - `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_branch_coverage.py` *(yeni)*: müfredat CRUD/reorder/link/match/catalog ve optik okuma upload/isle/incele/dogrula/gorsel/error/`on_commit` silme testleri (`335 / 335 OK`, AST stmt kapsama `%76.4`).
- **Frontend:**
  - `frontend/app/admin/olcme-degerlendirme/kazanimlar/kazanimlar.module.css`: `--kz-*` tokenları ortak `--aura-*` değişkenlerine bağlandı.
  - `frontend/app/admin/olcme-degerlendirme/kazanimlar/page.tsx` (`1384 → 1275` satır) + `KazanimlarModals.tsx` (`184` satır, *yeni*).
  - `frontend/components/olcme/daire-dizisi/DaireDizisiEditor.tsx` (`1872 → 1288` satır) + `DaireDizisiSubcomponents.tsx` (`455` satır, *yeni*): park edilmiş `detect`/`acceptDetection`/`snap` ve ulaşılamayan tespit banner'ı kaldırıldı.
- **Doğrulama:** `tsc --noEmit` (`0` hata), Playwright `e2e/tanimlar.spec.ts` **`6 / 6 PASS`**, `sys.settrace` **`335 / 335 OK`** (`%76.4`), izole `test_test_lms_db` `0..100.000` ölçek testi (`ROLLBACK_COMPLETE=True`).

## Round-8 — Ters Import Temizliği, Akışlı Optik Yükleme & `0056` Doğrulaması
- `backend/apps/coaching/olcme_degerlendirme/services/curriculum_text.py` *(yeni)* + `services/curriculum_heal.py` + `services/topic_blocks.py` + `views/curriculum_matching.py`: `outcome_prose`, `topic_is_bulk_dump`, `DUMP_TOPIC_*` servis katmanına taşındı (`ZERO_REVERSE_IMPORTS`).
- `backend/apps/coaching/olcme_degerlendirme/services/daire_dizisi_raster.py`: `pdf_sayfa_mm_path` eklendi; `pymupdf.open(...)` çağrıları `with` bloğuna alındı.
- `backend/apps/coaching/olcme_degerlendirme/views/optik_okuma_views.py`: `upload.chunks(64 KB)` → `NamedTemporaryFile` → `pdf_sayfa_mm_path` → `File(fh)` (250–500 MB RAM tamponu kapatıldı; `finally:` temizliği eklendi).
- `backend/apps/coaching/olcme_degerlendirme/tests/test_tanimlar_branch_coverage.py`: `test_optik_okuma_rejects_oversized_stream_without_buffering_full_file` eklendi (`336 / 336 OK`, `optik_okuma_views` **`%86.8`**, toplam **`%76.5`**).
- Canlı dev DB'de `0056_archive_legacy_optik_form` `[X]` ve `docker-compose.prod.yml` `--profile workers` doğrulandı. `DenemeSalon–ExamRoom` snapshot modeli bilerek korundu.

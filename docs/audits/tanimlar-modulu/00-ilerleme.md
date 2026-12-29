# 00 — İlerleme ve Devam Kaydı (`Tanımlar` — MOD 2)

- **Hedef Modül:** Ölçme & Sınav → **Tanımlar** (`frontend/components/layout/adminNavItems.tsx:246-258`, `TanimlarTabs.tsx`)
  - Aktif rotalar (Admin + Muhasebe + Koç sarmalayıcıları):
    1. `/admin/olcme-degerlendirme/kazanimlar` (Konu & Kazanımlar)
    2. `/admin/olcme-degerlendirme/ayarlar` (Puan Katsayıları)
    3. `/admin/olcme-degerlendirme/oturum-gruplari` (Oturum Grupları) *(Koç portalında da açık)*
    4. `/admin/olcme-degerlendirme/salonlar` (Sınav Salonları) *(Koç portalında da açık)*
    5. `/admin/olcme-degerlendirme/daire-dizisi` (Optik Formlar)
    6. `/admin/olcme-degerlendirme/optik-okuma` (Optik Okuma)
    7. `/admin/olcme-degerlendirme/optik-formlar` (`redirect` → `/daire-dizisi`)
  - Kapsam dışı bırakılan aynı adlı modüller: `Eğitim Tanımları` (`/egitim-tanimlari`), `Personel Tanımları` (`/personel`), `Finansman Tanımları` (`/finans/gelir-gider-v2/tanimlar`), gizli `Akademik → Tanımlar` (`/akademik-planlama/tanimlar`).
- **Çalışma Modu:** `MOD 2` (önce başlangıç denetimi + puanlama; ardından yalnız izinli mevcut hata/performans/a11y/koyu tema/ölü kod düzeltmeleri + regresyon testleri + ikinci doğrulama).
- **Onaylanan Geliştirmeler:** Yok.
- **Ortam & Sürüm:**
  - Repo HEAD: `40e38cde` (mevcut kirli çalışma ağacı korundu, ilgisiz kullanıcı değişikliklerine dokunulmadı)
  - Docker `lms-dev`: `backend` (Python `3.12.16`, Django `4.2.9`, `TIME_ZONE=Europe/Istanbul`, `USE_TZ=True`, `DEBUG=True`), `db` (PostgreSQL `17.10`, `PG_TIMEZONE=UTC`, `db:5432/lms_db`), `frontend` (Next.js `14.2.5`, React `18.3.1`, TypeScript `5.4.5`, Node `v24.12.0`)
  - Cache: `LocMemCache` · Celery: `CELERY_BROKER_SET=False` · `DEMO_ALLOWED=False`
  - Migration durumu: `olcme_degerlendirme` → `0055` `[X]` (`makemigrations --check --dry-run`: değişiklik yok)
- **Rapor Dizini:** `docs/audits/tanimlar-modulu/`

## Aşama Durumu
- [x] Aşama 1 — Güvenli başlangıç, araç/eklenti keşfi ve envanter (`01-araclar.md`, `02-envanter.md`)
- [x] Aşama 2–13 — Backend, Frontend, Veritabanı, Sentry ve Canlı Tarayıcı QA salt-okunur başlangıç incelemesi (`04..08`)
- [x] Aşama 14 — Başlangıç raporu ve puanlar sabitlendi (`03-baslangic.md`, `09-bulgular.md`)
- [x] Aşama 15 — MOD 2 izin sınırlarında doğrulanmış hata/performans/a11y düzeltmeleri ve regresyon testleri
- [x] Aşama 16 — Bağımsız ikinci denetim ve canlı doğrulama (`19/19` test, `tsc`/`eslint` OK, Round-2 QA PASS)
- [x] Aşama 17 — Nihai teslim raporları (`10-degisiklikler.md`, `11-oneriler.md`, `12-sonuc.md`)

## Öncelikli Açık Kontrol / Düzeltme Kuyruğu (Başlangıç)
- **Batch 1 (Veri Bütünlüğü, Güvenlik & API P0/P1):**
  - `TNM-FE-001` (P0): `kodlama.ts` `solIz()` `id` & `kenar` alanlarını koru
  - `TNM-FE-002` (P0): `DaireDizisiEditor.tsx` `sablon.belge` referans değişiminde dirty state sıfırlanmasın
  - `TNM-FE-003` / `TNM-BE-008` (P0/P1): `reorder_topics` `program` filtresi, benzersiz `int` doğrulaması, MEB/Maarif resmi kod bozma koruması, prefetch, hata mesajı sanitizasyonu
  - `TNM-FE-004` (P0): `DaireDizisiEditor.tsx` global klavye dinleyicisi bağımlılık + `[role="dialog"]` koruması
  - `TNM-BE-003` (P0): `scoring_settings_views.py` `_base`/gerekli anahtar doğrulama, `bool` reddi, `transaction.atomic()`, `default_puan_yili` PATCH'te gereksiz `refresh_kurum_scores` atlanması, falsy `sets: []` düzeltmesi
  - `TNM-BE-002` (P0): `curriculum_views.py` `linked_sections` çapraz-kurum sızıntısının `kurum_id`/`sube_id` ile filtrelenmesi
  - `TNM-BE-009` (P1): `bulk_import`/`bulk_text_import`/`reorder_topics`/`optik_okuma_isle` ham `str(e)`/`str(exc)` sızıntısının temizlenmesi
  - `TNM-BE-006` (P1): `optik_daire_belge` ortak `OptikYaziciProfili` yarış koşulu (`select_for_update`)
  - `TNM-BE-007` (P1): `catalog_import` dosya boyut limiti, `.fmt` `metin` boyut sınırı, çift okuma temizliği, `DecompressionBombError`/PDF hata yakalama
  - `TNM-BE-010` (P1): `match_outcomes` N+1 / karesel sorgu ve `texts` üst sınırı düzeltmesi
- **Batch 2 (API İş Mantığı & Orta Seviye Hatalar P2):**
  - `TNM-BE-012` (P2): `deneme_salonlari`/`deneme_salon_detail` kısmi PATCH, `max_length=100`, `IntegrityError`, mevcut pasif sıra kontrolü
  - `TNM-BE-013` (P2): `oturum_ayarlari` falsy `items: []`, `paket_id` şube/kurum doğrulaması, `ignore_conflicts=True`, Türkçe arama (`tr_fold`), sorgu optimizasyonu
  - `TNM-BE-015` (P2): `optik_okuma` `ERROR` durumu, PDF döngü dışı tek okuma, boş `sayfalar` dosya temizliği, `upload.name[:255]`, `Cache-Control`
  - `TNM-BE-016` (P2): `curriculum_excel` formül enjeksiyon koruması (`= + - @ \t \r`) ve `topic_program_q`
  - `TNM-BE-017` (P2): `topic_list`/`outcome_list`/`sub_outcome_*` doğrulama + `transaction.atomic()` + `prefetch_related`
  - `TNM-BE-021` (P2): `optik_daire_views` multipart `bool('false')` düzeltmesi
  - `TNM-BE-022` (P2): `link_subject_to_section`/`unlink_subject_from_section` 404/403 oracle ve `int` doğrulaması
- **Batch 3 (Frontend Hataları, A11y, Koyu Tema & Yarış Durumları P1–P2):**
  - `TNM-FE-005` (P1): `TanimPromptModal` parent re-render'da input sıfırlama düzeltmesi
  - `TNM-FE-006` (P1): `ayarlar` `handleSaveDefault` dirty koruması + `selectYear` mesajı + `54` katsayı input `aria-label`
  - `TNM-FE-007` / `TNM-FE-008` (P1): `optik-okuma` `ERROR`/`error_message` UI, 0 sayfalı oturum silme, `AbortController`, benzersiz `key`, `<input type="file">` `aria-label`
  - `TNM-FE-009` (P1): `oturum-gruplari` `AbortController`, satır bazlı rollback, loading'de `0` yerine `—`, `<th scope="col">` erişilebilir ad, `stats` filtrelenmemiş kaynaktan
  - `TNM-FE-010` (P1): `kazanimlar` `setError('')`, `mutating` çift tıklama kilidi, modal kapanma kilidi, `fetchSubjects` sayaç tazeleme, form/arama sıfırlama, klavye/form label erişilebilirliği
  - `TNM-FE-011` (P1/P2): `daire-dizisi` `createForm`/`copyForm`/`changePage` dirty kontrolü, `replaceFile` sıfırlama, `replaceSource` liste yenileme, yeni profil listeye ekleme, `aralik_x/y > 0`, `Yardım` butonu yüksekliği (`>= 28px`), 2 input `aria-label`, koyu tema `.toolOn`/`.sep`/inline yeşil kutu düzeltmesi, sol panel kaydırma
  - `TNM-FE-012` (P1): `salonlar` `NewSalonCard` dirty guard, `seating.ts` sessiz kırpma uyarısı
  - `TNM-FE-013` (P1): Tüm 6 Tanımlar sayfasında `olcme.write`/`olcme.manage` UI yetki kapısı (salt okunur kullanıcılar için devre dışı/gizli yazma kontrolleri)
- **Batch 4 (Regresyon Testleri & Kullanıcı Kararı Bekleyenler):**
  - `OlcmeModulePermission` GET kilitleme & `get_allowed_subeler_for_user` fail-closed (etkilediği diğer modüller doğrulandıktan sonra ayrı karar/minimal düzeltme), `curriculum/*` global yazma yetkisinin `olcme.manage`/`sistem.admin`'e daraltılması, `optik_form_views.py` eski 5 rotanın kaldırılması, `catalog_export`/`import` şema/`program` davranışı, `uygula_karisan_kazanim_temizligi` yönetim komutuna taşınması — etki analiziyle `11-oneriler.md` ve `12-sonuc.md` içinde karar/onay notu olarak ayrıldı (kapsamı güvenli olanlar testle düzeltilecek).

## Engeller ve Kısıtlar
- Gerçek cihaz matrisi (iOS Safari, Android Chrome, fiziksel iPad, gerçek tarayıcı `%67–%400` zoom) erişilebilir değil; yalnız Playwright Chromium emülasyonu çalıştırıldı.
- `coderabbit_coderabbit` MCP eklentisi oturum açılmadığı için kullanılamadı (yeniden giriş gerekiyor).
- Canlı geliştirme DB'si (`db:5432/lms_db`) üzerinde yazma/yük testi yapılmadı; tüm yazma ve regresyon testleri izole `DJANGO_ENV=test` DB'sinde koşturulacak.

# 11 — Ürün ve Teknik İyileştirme Önerileri (Tamamlandı)

> Başlangıçta onay bekleyen `ONR-01` .. `ONR-04` önerilerinin **tamamı** kullanıcı onayıyla MOD 3 kapsamında uygulanmış ve doğrulanmıştır.

| Öneri ID | Alan | Yapılan Uygulama | Kanıt / Kabul Ölçütü | Durum |
|---|---|---|---|---|
| **ONR-01** | `0057` Optik Form Migration Senkronu | `0057_alter_optikform_options_alter_optikformalani_options` uygulandı | `makemigrations olcme_degerlendirme --check --dry-run`: `No changes detected` (çıkış `0`) | **Tamamlandı** |
| **ONR-02** | PostgreSQL Türkçe & Aksan-Bağımsız Arama İndeksi | `0058_exam_tr_search_index` (`pg_trgm` + `olcme_exam_name_tr_trgm_idx` GIN) ve `_PgTrFold` ORM filtresi | `'igdir'`, `'ıgdır'`, `'İZMİR'`, `'Deneme İğdır'` aramaları `test_turkish_accent_folding_search_onr02` ile doğrulandı | **Tamamlandı** |
| **ONR-03** | Kilitli Sınavda Katılım/DAT Politikası | `locked_exam_error` `roster_views`, `result_views`, `dual_dat_views`, `omr_views` ve frontend aşamalarına bağlandı | `test_locked_exam_blocks_participant_and_result_mutations_onr03` + Playwright Test 2 | **Tamamlandı** |
| **ONR-04** | `/yeni/page.tsx` Ortak `UnsavedChangesModal` | `window.confirm` kaldırılıp `UnsavedChangesModal` entegre edildi | `olcme-liste-detay-audit.spec.ts` (`nativeDialogSeen === false`, `'Kaydetmeden Ayrıl'` modalı görünür) | **Tamamlandı** |

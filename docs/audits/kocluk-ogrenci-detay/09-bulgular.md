# 09 — Bulgu Takip Defteri (Nihai Durum)

| ID | Öncelik | Tür | Özet | Durum | İkinci Denetim Kanıtı |
|---|---|---|---|---|---|
| `KOD-01` | P1 | Performans / N+1 | `student_detail` `resource_book__publisher` N+1 | **Düzeltildi ve Doğrulandı** | `test_student_detail_avoids_resource_publisher_n_plus_one` + `probe_backend_queries.py` (`47 -> 25`, 0 tekil `resource_publisher`) |
| `KOD-02` | P1 | Gizlilik / Ölçek | `Kimlik & Kütüphane` tek öğrenci filtresi | **Düzeltildi ve Doğrulandı** | `test_single_student_filter_returns_only_target_student` + `student360-v3-regressions` (`ogrenci_id=1`) |
| `KOD-03` | P2 | Performans / N+1 | `student_exam_results` `egitim_yili` + `StudentStoredScore` N+1 | **Düzeltildi ve Doğrulandı** | `test_student_exam_results_warm_cache_avoids_per_exam_egitim_yili_and_score_queries` + `probe_backend_queries.py` (`270 -> 35` sıcak sorgu) |
| `KOD-04` | P2 | Frontend / Tarih | UTC tarih varsayılanı ve UTC gece yarısı kaymaları | **Düzeltildi ve Doğrulandı** | `todayIsoLocal`, `isoToLocalDate`, `APP_TIMEZONE` (`tsc` + `next build` yeşil) |
| `KOD-05` | P2 | UX / A11y | `Derin Analiz` & `Görüşme Detayı` `Escape` + dialog/button/label eksikleri | **Düzeltildi ve Doğrulandı** | `audit_drawers.mjs` (`deepOpenAfterEsc=false`, `gorusmeFormAxe=[]`) + Playwright `Escape` testleri |
| `KOD-06` | P2 | UX / Dark Tema | `GorusmeDetailDrawer` `KutuphaneConfirmModal` + dark tema desteği | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` (browser confirm dialog `false`) + `check_leftovers.mjs` (`gddContrastCount=0`) |
| `KOD-07` | P2 | A11y / Hata | `StudentAcademicV3` `nested-interactive`, `catch` & `role="status"` toast | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` (`Axe 0`, `getByRole('status')` toast) |
| `KOD-08` | P2 | A11y / Kontrast | `StudentProfileV3` + `ExamAnalyticsWorkspace` + `GorusmeDetailDrawer` kontrast | **Düzeltildi ve Doğrulandı** | `audit_drawers.mjs` (`deepAxe=[]`) + `check_leftovers.mjs` (`gddContrastCount=0`) + `student360-v3-regressions` (`Axe 0`) |
| `KOD-09` | P2 | A11y / Mobil | `<24×24px` hedefler | **Düzeltildi ve Doğrulandı** | `audit_student360_ui.mjs` (modül içi 0 küçük hedef) |
| `KOD-10` | P2 | Responsive | `1008px` yatay tablo taşması | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` (`320..2560` tüm hedefler `scrollW <= innerW`) |
| `KOD-11` | P2 | Frontend / Güncellik | `StudentCommV3` kısmi red, `RiskBildir` `reloadKey`, `StudentPortalChatPanel` hata | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` (`partial failure alert`) + `tsc` + `next build` |
| `KOD-12` | P2 | A11y | `menuitem` / `tablist` ARIA + `ProfilFotoUpload` etiketleri | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` (`getByRole('menuitem')`) + `audit_student360_ui` (`label 0`) |
| `KOD-13` | P2 | Frontend | Dinamik puan yılı fallback'i | **Düzeltildi ve Doğrulandı** | `StudentExamsV3.tsx` + `tsc` + `next build` |
| `KOD-14` | P3 | Test | V2 `e2e/exam-analytics.spec.ts` V3 `Derin Analiz` çekmecesine uyarlandı + `PortalSelect` `<dialog>` Top-Layer + `Escape` çakışması giderildi (`ONR-01`) | **Düzeltildi ve Doğrulandı** | `npx playwright test e2e/exam-analytics.spec.ts` **`12 / 12` geçti** |
| `KOD-15` | P3 | Kod Temizliği | 13 kullanılmayan V1/V2 Student360 kalıntısı | **Düzeltildi ve Doğrulandı** | `rm` sonrası `npx tsc --noEmit` & `npm run build` (`exit 0`) |
| `ONR-02` | P2/P3 | A11y / Kabuk | `CoachSidebar`, `CoachTopbar`, `CoachStudentAvatar` açık/koyu kontrast (`--coach-muted`, `--coach-primary-gradient`, `.coach-sidebar-mini-note`, `.uad-trigger-role`, `.coach-phone-link`) ve `>=24px` hedefler | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` full-shell Light/Dark **`Axe = 0` ihlal** |
| `ONR-03` | P2 | Performans | `CoachStudentProfileView` + `build_coach_student_profile` SQL tekilleştirmesi (`53 -> 27` toplam / **`49 -> 23` app sorgusu**) | **Düzeltildi ve Doğrulandı** | `test_profile_sql_query_budget_and_parity` (`<= 25`) geçti |
| `ONR-04` | P3 | Veritabanı / Migration | `olcme_degerlendirme` bekleyen Meta migration (`0057_alter_optikform_options_alter_optikformalani_options.py`) | **Düzeltildi ve Doğrulandı** | `makemigrations --check --dry-run` `exit 0` |
| `ONR-05` | P2 | UX / Mobil / A11y | `ParentExamReportStudio` etiketler (`aria-label`), `tabIndex` kaydırılabilir önizleme bölgesi, kontrastlar, `>=24px` hedefler ve `320px+` duyarlı düzen | **Düzeltildi ve Doğrulandı** | `student360-v3-regressions` `320..1440px` `scrollW <= innerW` & Light/Dark **`Axe = 0`** |

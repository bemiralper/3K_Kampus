# 10 — Değişiklik Günlüğü, Eklenen/Kaldırılan Yapılar ve Geri Dönüş

MOD 2 kapsamında yalnızca doğrulanmış hatalar, N+1 sorgu sorunları, gizlilik/veri minimizasyonu açığı, erişilebilirlik/responsive kusurları ve kullanılmayan ölü dosyalar üzerinde küçük, geri alınabilir değişiklikler yapıldı. Hiçbir yeni özellik, sekme, menü, buton veya migration eklenmedi.

## 1. Dosya Bazında Değişiklikler

### Backend
1. **`backend/apps/student_resources/views.py`** (`KOD-01` / Sentry `3K-KAMPUS-BACKEND-2Z`)
   - `get_queryset()` ve `student_detail()` içinde `select_related('resource_book__publisher')`, ayrıca `active_lists_qs` prefetch zincirinde `items__resource_book__publisher` ve `items__assignment__resource_book__publisher` eklendi.
2. **`backend/apps/student_resources/tests/test_coach_student_list_scope.py`** (`KOD-01`)
   - `test_student_detail_avoids_resource_publisher_n_plus_one` regresyon testi eklendi.
3. **`backend/apps/kutuphane/views.py`** (`KOD-02`)
   - `api_student_resource_overview(request)` içine opsiyonel `ogrenci_id` / `student_id` tek öğrenci filtresi ve geçersiz değerler için `400` doğrulaması eklendi (`target_student_id` verildiğinde 500 öğrencilik tarama atlanır).
4. **`backend/apps/kutuphane/tests/test_student_resource_filters.py`** (`KOD-02`)
   - `test_single_student_filter_returns_only_target_student` regresyon testi eklendi.
5. **`backend/apps/coaching/olcme_degerlendirme/services/stored_scores.py`** & **`views/student_exam_views.py`** (`KOD-03`)
   - `scoped_answers`: `.select_related('session__exam', 'session__exam__egitim_yili', 'student')`.
   - `blocks_for_answers`: opsiyonel `prefetched_rows` parametresi ile sıcak önbellekte toplu okuma desteği.
   - `student_exam_results`: döngü öncesi tek seferde `get_kurum_default_year` ve `StudentStoredScore` ön-yüklemesi.
6. **`backend/apps/coaching/tests/test_coach_exam_workspace.py`** (`KOD-03`)
   - `test_student_exam_results_warm_cache_avoids_per_exam_egitim_yili_and_score_queries` regresyon testi eklendi.

### Frontend
7. **`frontend/lib/kutuphane-api.ts`** & **`frontend/components/coach/student360-v3/StudentIdentityDrawerV3.tsx`** (`KOD-02`, `KOD-04`)
   - `fetchStudentResources` `ogrenci_id` parametresini destekler; `StudentIdentityDrawerV3` `fetchStudentResources({ ogrenci_id: student.id })` çağırır; `fmtDate` UTC kayması düzeltildi.
8. **`frontend/components/coaching/meetings/GorusmeFormDrawer.tsx`** (`KOD-04`, `KOD-05`)
   - `EMPTY_FORM.gorusme_tarihi` için `todayIsoLocal()` kullanımı; aksiyon ve hatırlatma `<input type="date">` alanlarına `aria-label` eklendi.
9. **`frontend/components/odev/statusTokens.ts`** (`KOD-04`)
   - `isOverdue` ve `isDueToday` fonksiyonları `isoToLocalDate` ile UTC kaymasına karşı düzeltildi.
10. **`frontend/components/coach/student360-v3/StudentProfileV3.tsx`** (`KOD-04`, `KOD-11`, `KOD-12`)
    - `fmtDate` TR/yerel güvenli hale getirildi; `moreMenu` için `aria-haspopup="menu"` ve `role="menuitem"`; `tablist` için `id`/`aria-controls`/`aria-labelledby` ve `ArrowLeft`/`ArrowRight`/`Home`/`End` klavye desteği; `RiskBildirDrawer.onSuccess` sonrası `reloadKey` artışı eklendi.
11. **`frontend/components/coach/student360-v3/StudentOverviewV3.tsx`** (`KOD-04`)
    - Tarih ayrıştırma (`parseDateSafe`) ve TR saat dilimi tutarlılığı sağlandı.
12. **`frontend/components/coach/student360-v3/StudentAcademicV3.tsx`** (`KOD-04`, `KOD-07`)
    - `nested-interactive` ihlali düzeltildi (kapsayıcı `<div>` içinde kardeş `<button className={s.hwRowBtn}>` ve `<button>Ata</button>`); `handleAssignDraft` hata yakalama + unmount zamanlayıcı temizliği; `toast` üzerine `role="status" aria-live="polite"`; `fmtDate` düzeltildi.
13. **`frontend/components/coach/student360-v3/StudentExamsV3.tsx`** (`KOD-05`, `KOD-13`)
    - `Derin Sınav Analizi` çekmecesine `Escape` kapatma dinleyicisi eklendi; puan ayarı fallback yılı dinamik hale getirildi.
14. **`frontend/components/coach/student360-v3/StudentCommV3.tsx`** & **`student360/StudentPortalChatPanel.tsx`** (`KOD-11`)
    - `Promise.allSettled` kısmi hata uyarısı (`partialError`) ve portal sohbeti okuma hata bildirimi eklendi.
15. **`frontend/components/coaching/meetings/GorusmeDetailDrawer.tsx`** (`KOD-04`, `KOD-05`, `KOD-06`, `KOD-08`, `KOD-09`)
    - `role="dialog"`, `aria-modal="true"`, `aria-label`, `Escape` dinleyicisi, `KutuphaneConfirmModal` ile silme onayı (`window.confirm` kaldırıldı), buton/input erişilebilir adları, `24×24px` aksiyon hedefleri, WCAG AA kontrast sınıfları ve `html[data-coach-theme="dark"]` koyu tema desteği eklendi.
16. **`frontend/app/ogrenciler/[id]/components/ProfilFotoUpload.tsx`** (`KOD-12`)
    - Gizli `<input type="file">` öğelerine `aria-label` eklendi.
17. **`frontend/components/coach/student360-v3/StudentProfileV3.module.css`**, **`frontend/components/coach/student360/ExamAnalyticsWorkspace.module.css`**, **`frontend/app/coach/coach.css`** (`KOD-07`, `KOD-08`, `KOD-09`, `KOD-10`)
    - Açık/koyu tema kontrast tokenları `>= 4.5:1` seviyesine yükseltildi; `.stack`/`.section`/`.tableCard` üzerine `min-width: 0; max-width: 100%;` eklendi; `.railLink`, `.examLink`, `.coach-phone-link` minimum `24px` yüksekliğe getirildi; `.hwRowBtn` stili tanımlandı.
18. **`frontend/e2e/student360-v3-regressions.spec.ts`**
    - Yeni V3 regresyon + Axe WCAG AA + responsive Playwright E2E paketi eklendi.

## 2. Kaldırılan Ölü Kod Dosyaları (13 Dosya — `KOD-15`)
Repo genelinde sıfır importu doğrulanmış eski V1/V2 Student360 kalıntıları silindi:
- `frontend/components/coach/student360/{BilgiTab,KutuphaneTab,OdevlerTab,ProgramTab,WorkspaceHeader,WorkspaceNav,WorkspaceContextRail,WorkspaceOverview,StudentAchievementsStrip}.tsx`
- `frontend/components/coach/student360/index.ts`
- `frontend/components/coach/student360/ExamCoachWorkspace.module.css`
- `frontend/app/coach/ogrenciler/[id]/student360-redesign.css` & `student360-polish.css`

## 3. Onaylı MOD 3 Değişiklikleri (`ONR-01` .. `ONR-05`)

### Backend (`ONR-03`, `ONR-04`)
1. **`backend/apps/coaching/api/coach_student_views.py`** (`CoachStudentProfileView.get`):
   - `visible_coach_student_queryset().select_related('kurum', 'sube').prefetch_related(Prefetch('veliler', ...))` ile öğrenci + görünürlük + veli tek okumada toplandı; `kurum`/`sube` bağlamı `mandatory_coaching_context` ile eşleşiyorsa yinelemeli kontrol atlandı; `open_assignments` ile erişim ve `primary_assignment` birleştirildi.
2. **`backend/apps/coaching/services/coach_student_service.py`** (`build_coach_student_profile` ve yardımcıları):
   - Tek `Ogrenci`, prefetched `veliler` (`_veli_contact_from_student`), `primary_assignment.student = student` (`RiskEngine` yinelemesi kaldırıldı), `GorusmeKaydi` birleşik istatistik/aggregate, tek `ManualAssignment` okuması ile sayaç + `_resolve_hedef`, `current_program` geçişi, tek `OgrenciEgitimPaketi` okuması ile `_student_alan` + `_student_packages` tekilleştirildi (`53 -> 27` toplam / `49 -> 23` app sorgusu).
3. **`backend/apps/coaching/services/coach_access.py`** (`user_can_access_student`):
   - Tek öğrenci kontrolü (`CoachStudentAssignment.exists()` + `visibility_verified` parametresi) eklendi.
4. **`backend/apps/coaching/services/eligibility.py`** & **`coach_student_visibility.py`**:
   - `_kocluk_ek_hizmet_queryset()` alt sorgu olarak kullanılarak ek `ek_hizmet` sorgusu kaldırıldı.
5. **`backend/apps/coaching/tests/test_coach_student_api.py`**:
   - `test_profile_sql_query_budget_and_parity` (`<= 25` app sorgusu + alan paritesi) eklendi.
6. **`backend/apps/coaching/olcme_degerlendirme/migrations/0057_alter_optikform_options_alter_optikformalani_options.py`** (`ONR-04`):
   - Bekleyen Meta sıralama migration'ı üretildi ve test DB üzerinde doğrulandı.

### Frontend (`ONR-01`, `ONR-02`, `ONR-05`)
7. **`frontend/app/coach/coach-theme.css`**, **`coach-aura.css`**, **`coach.css`**, **`frontend/components/profile/user-account-dropdown.css`** (`ONR-02`):
   - Açık tema `--coach-muted: #526277`, koyu tema `--coach-primary-gradient: #0262a7`, `.coach-nav-section-title` opacity kaldırılması, `.coach-sidebar-mini-note` (`#047857`), `.uad-trigger-role` (`#475569`), `.coach-phone-link` (`var(--coach-primary)`) ve `min-height: 24px` (`coach-sidebar-mini-head`, `coach-sidebar-mini-link`, `coach-topbar-crumb-root`) uygulandı.
8. **`frontend/components/coach/student360/ParentExamReportStudio.tsx`** & **`.module.css`** (`ONR-05`):
   - Başlık/not/WhatsApp metin/yeni sekme kontrollerine `aria-label`, kaydırılabilir önizleme alanına `tabIndex={0}` + `role="region"`, `.switch` üzerine `:focus-visible` halkası, açık/koyu WCAG AA kontrastları, `>=24px` düğme hedefleri ve `320..1020px` mobil yerleşim + otomatik fit ölçek (`min 0.3`) eklendi.
9. **`frontend/components/ui/PortalSelect.tsx`**, **`StudentExamsV3.tsx`**, **`StudentDetailModal.tsx`** (`ONR-01` bulguları):
   - `<dialog showModal()>` içindeki `PortalSelect` menüsü Top-Layer içine (`closest('dialog') ?? document.body`) taşındı; `Derin Sınav Analizi` `Escape` dinleyicisi açık alt `<dialog open>` / `[role="listbox"]` varken erken kapanmayacak şekilde korundu; `StudentDetailModal` içinde `(detail.section_details || []).filter(...)` null güvenliği eklendi.
10. **`frontend/e2e/exam-analytics.spec.ts`** & **`frontend/e2e/student360-v3-regressions.spec.ts`**:
    - `exam-analytics.spec.ts` V3 akışına uyarlandı (`12/12`); `student360-v3-regressions.spec.ts` içine `ONR-02` tam kabuk Light/Dark Axe (`0`) ve `ONR-05` `ParentExamReportStudio` `320..1440px` + Light/Dark Axe (`0`) regresyonları eklendi.

## 4. Geri Dönüş Planı
Kod değişiklikleri dosya düzeyinde `git checkout -- <dosya>` ile geri alınabilir. `ONR-04` kapsamında eklenen `0057_alter_optikform_options_alter_optikformalani_options.py` uygulandıktan sonra geri alınması gerekirse `python manage.py migrate olcme_degerlendirme 0056` komutu kullanılmalıdır.

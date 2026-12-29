# 06 — Kurallar, Yetkiler ve Gizlilik

## 1. Backend RBAC & Tenant Doğrulaması (23 Uç × 6 Rol)
Tüm testler `test_test_lms_olcme_audit` üzerinde `backend_audit.py` ile yürütüldü:

| İşlem | `anon` | `no_perm` | `olcme.read` | `olcme.write` | `other_sube` | `superuser` |
|---|---|---|---|---|---|---|
| Sınav Listesi / Özet (`GET`) | 401 | 403 | 200 | 200 | 200 (kendi şubesi) | 200 |
| Sınav Detay (`GET`) | 401 | 403 | 200 | 200 | 403 (`sube1` kaydı) | 200 |
| Sınav Oluştur / Kopyala / Kilitle / Güncelle / Sil | 401 | 403 | 403 | 200/201/400 | 403 | 200/201/400 |
| Bölüm Ekle / Cevap Anahtarı Güncelle / Katılımcı Ekle | 401 | 403 | 403 | 200/400 | 403 | 200/400 |
| Toplu Eşleştirme (`rematch-all`) | 401 | 403 | 403 | 200 | 200 (kendi şubesi) | 200 |
| Analiz (`summary`, `students`) / Karne PDF (`GET`) | 401 | 403 | 200 | 200 | 403 | 200 |
| Yayın / Karne WhatsApp Gönder (`POST`) | 401 | 403 | 403 | 200 | 403 | 200 |
| Şablon Oluştur (`mapping-templates/create/`) | 401 | 403 | 403 | 201 | 201 | 201 |
| **Global (`kurum=None`) Şablon Sil (`OLC-01`)** | 401 | 403 | 403 | 204 | **204 (HATA — Kurum 2 sildi)** | 204 |

## 2. Frontend RBAC & Tenant Senkronizasyonu (`OLC-04`, `OLC-05`)
- `useOlcmePermissions()` yalnız kardeş ayar sayfalarında (`salonlar`, `oturum-gruplari`, `ayarlar`, `daire-dizisi`, `optik-okuma`) kullanılıyor.
- **Sınav Listesi** ve **Sınav Detay** (`[examId]` ve alt aşamaları) `useOlcmePermissions()` ve `useKurum()` kullanmıyor:
  - `olcme.read` kullanıcısında `Yeni sınav`, `Toplu eşleştir`, `Kilitle`, `Kopyala`, `Düzenle` aktif görünüyor; tıklanınca backend `403` veriyor.
  - Üst çubukta kurum/şube/eğitim yılı değiştiğinde `OlcmeListPage` ve `ExamWorkspace` eski sınav verisiyle kalıyor.

## 3. Yaşam Döngüsü ve Kilit Kuralları (`OLC-02`)
- Sınav durumu (`DRAFT` → `ANSWER_KEY_READY` → `RESULTS_UPLOADED` → `COMPLETED`) `status_sync.py` + `update_status` ile yönetilir.
- `Exam.is_locked = True` olduğunda beklenen davranış (model help text + UI): bölüm yapısı, puanlama, sınav türü, durum ve cevap anahtarı değişmez.
- **Mevcut Açık (`OLC-02`):** `update_status`, `add_section`, `update_section`, `remove_section`, `reorder_sections`, `apply_template`, `ensure_sub_sections`, `set_optional_philosophy`, `link_subjects`, `ExamUpdateSerializer.include_optional_philosophy`, `AnswerKeyViewSet` ve `perform_destroy` kilit kontrolünü atlıyor.

## 4. Gizlilik ve Dışa Aktarma Güvenliği (`OLC-07`)
- Backend CSV çıktıları (`export_session_results`, `exam_analysis_rankings?format=csv`) ve Analiz CSV'leri (`AnalysisClasses`, `AnalysisQuestions`) `=CMD()` enjeksiyonuna karşı `'` öneki ekliyor.
- Frontend `rosterExport.ts:300` (`csvEscape`) `=`, `+`, `-`, `@`, `\t`, `\r` öneklerini temizlemiyor (`OLC-07`).

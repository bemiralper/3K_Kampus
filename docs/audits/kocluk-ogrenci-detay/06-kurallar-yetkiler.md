# 06 — Modül Kuralları, Yetkilendirme ve Gizlilik Matrisi

## 1. Doğrulanan Yetki ve Kapsam Kuralları

| Akış / Kaynak | Anonim | Farklı Koç (Atanmamış Öğrenci) | Atanmış Koç (Aynı Şube) | Farklı Şube Koç / Personel | Süper Admin / Kurum Admin |
|---|---|---|---|---|---|
| Profil & Özet (`/profile/`) | `401`/`403` | `403` (`user_can_access_student`) | `200` | `403` | `200` |
| Risk Bildirimi (`/risk-report/`) | `401`/`403` | `403` | `200` (`CoachingEvent` + ops. taslak) | `403` | `200` (birincil koç varsa) |
| Ödev Listesi (`/student_assignments/`) | `401`/`403` | `403` | `200` | `403` | `200` |
| Kaynak Detay (`/student_detail/`) | `401`/`403` | `403` | `200` | `404` / `403` | `200` |
| Haftalık Program (`/programs/`) | `401`/`403` | `403` (`list` & `create` & `retrieve`) | `200` | `403` / `404` | `200` |
| Sınavlar / Derin Analiz (`/student-exams/`) | `401`/`403` | `403` (`student_exam_scope`) | `200` | `403` | `200` |
| Görüşmeler (`/gorusmeler/`) | `401`/`403` | Koç yalnız kendi/atanmış öğrenciyi görür | `200` (önceki koçların aynı öğrenci geçmişi dahil) | Şube filtresi | `200` |
| Öğrenci Portal Sohbeti (`/coach-threads/<id>/`) | `401` | `403` | `200` / `201` | `403` | `200` |
| Kütüphane Genel Görünüm (`/ogrenci-kaynaklar/`) | `401` | Şube geneli operasyonel erişim (`coach_scope.py`) | `200` (**500 kayıt birden dönüyor — `KOD-02`**) | Şube filtresi | `200` |

## 2. Gizlilik ve Veri Minimizasyonu Bulguları

- Koç portalı ilkesi gereği sözleşme, ödeme planı, taksit ve ek hizmet/paket bilgileri `build_coach_student_identity` ve `StudentProfileV3` arayüzünden ayrıştırılmış ve gösterilmemektedir (`StudentIdentityDrawerV3` yorumunda belgelendiği üzere).
- **KOD-02 (Veri Minimizasyonu):** `StudentIdentityDrawerV3.tsx`, tek bir öğrencinin masa/dolap bilgisini almak için şubedeki en fazla 500 öğrencinin adını, fotoğraf URL'sini ve masa/dolap bilgisini indirmektedir. Tek öğrenci parametresi (`ogrenci_id`) eklenerek yalnız hedeflenen öğrenci verisi çekilmelidir.
- **Yaşam Döngüsü:** `is_student_visible_in_coach_portal` + `release_hidden_coach_assignments` pasif/iptal öğrencilerin koç atamalarını kapatır ve `profile/` / `risk-report/` çağrılarında `404` döndürür (`apps.coaching.tests.test_coach_portal_visibility` doğrulandı).

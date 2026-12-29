# 05 — Veritabanı Denetimi (`ozel_ders`)

## 1. Şema ve Migration Uyumluluğu
- **`showmigrations ozel_ders`:** `0001_ozel_ders_module` .. `0009_remove_ozelderstatilkarari_unique_ozel_ders_tatil_karari_and_more` tümü uygulanmış (`[X]`).
- **`makemigrations ozel_ders --check --dry-run`:** `No changes detected in app 'ozel_ders'` (Model ile migration geçmişi %100 uyumlu).

## 2. Salt Okunur Bütünlük Kontrolleri (`lms_db`)
Gerçek geliştirme veritabanı (`lms_db`) üzerinde **hiçbir yazma yapılmadan** ölçülen kayıt sayıları ve 9 bütünlük sorgusu sonucu:

| Tablo | Kayıt Sayısı | Kontrol Açıklaması | İhlal Sayısı |
|---|---:|---|---:|
| `ozel_ders_birebir_program` | 95 | Aynı öğrenci/kurum/paket için mükerrer aktif program | `0` |
| `ozel_ders_birebir_slot` | 232 | `bitis <= baslangic` veya geçersiz `gun` | `0` |
| `ozel_ders_birebir_oturum` | 5,164 | `end_time <= start_time`, kurum/şube uyumsuzluğu, `replaces_oturum` kaynak eksiği | `0` |
| `ozel_ders_birebir_hakedis` | 294 | Negatif tutar/dakika veya yetim/uyumsuz `aylik_hakedis` bordro bağlantısı | `0` |

## 3. Sorgu Planları ve Maliyet Ölçümleri
- **Postgres `EXPLAIN ANALYZE` (`lms_db`, salt okunur):**
  - `ozel_ders_birebir_oturum` aylık tarama: **`0.972 ms`** (indeks kullanımı etkin).
  - `ozel_ders_birebir_hakedis` aylık birleştirme (join): **`1.017 ms`**.
- **Gerçek Veri Üzerinde Endpoint Sorgu Sayıları (`kurum=2, sube=1`):**
  - `meta_service.build_meta`: `5` sorgu / `27 ms`
  - `program_service.list_programs`: `7` sorgu / `44 ms`
  - `oturum_service.list_oturumlar` (haftalık): `2` sorgu / `10 ms`
  - `hakedis_service.list_hakedis`: `2` sorgu / `5 ms`
  - `student_lesson_summary` (öğrenci 267): `17` sorgu / `21 ms`
  - `ogrenci_ozel_ders_dashboard` (öğrenci 267): `10` sorgu / `6 ms`
- **İzole 500 Sentetik Kayıt Ölçeği (`backend_deep_audit.py`):**
  - `GET /api/ozel-ders/hakedis/?yil=2026&ay=11&page=1` (`500` kayıt): `12` SQL sorgusu, `66.9 ms`, `25` satır, `filtered_count=500`.
  - `GET /api/ozel-ders/oturumlar/` (`505` kayıt): `11` SQL sorgusu, `47.7 ms`.
  - **Ölçülen Darboğaz (`OZL2-03`):** `materialize_program` (300 gün / 41 oturum) **`381` SQL sorgusu** üretiyor (`is_holiday` N+1).

# 00 — Denetim İlerleme Kaydı (`Koçluk / Öğrenci Detay`)

- **Modül Adı:** [Koçluk](https://www.3kkampus.com/coach/dashboard) / Öğrenci Detay (`/coach/ogrenciler/[id]`)
- **Çalışma Modu:** **MOD 2 + Onaylı MOD 3** (Başlangıç denetimi + puan sabitleme → doğrulanmış hata düzeltme & ölçülebilir iyileştirme → ikinci denetim → `11-oneriler.md` `ONR-01`..`ONR-05` onaylı uygulaması ve doğrulaması)
- **Onaylanan Geliştirmeler:** `11-oneriler.md` içindeki **`ONR-01` .. `ONR-05`** tam uygulanıp doğrulandı.
- **Ortam:** Yerel Docker geliştirme yığını (`lms-dev-backend-1` :8000, `lms-dev-frontend-1` :3000, `lms-dev-db-1` :5433) + izole test veritabanı (`DJANGO_ENV=test`, `test_lms_db`)
- **Başlangıç Git HEAD:** `b178681a`

## Aşama Durumu

| Aşama | Açıklama | Durum |
|---|---|---|
| Aşama 1–2 | Keşif, eklenti/MCP doğrulama, tam ekran & API/DB envanteri | **Tamamlandı** (`01-araclar.md`, `02-envanter.md`) |
| Aşama 3–14 | Başlangıç denetimi ve sabitlenmiş puan tablosu (`82.6 / 100`) | **Tamamlandı** (`03`..`09`) |
| Aşama 15 | `KOD-01` .. `KOD-13` ve `KOD-15` düzeltmeleri + 3 Django & 3 E2E regresyon testi | **Tamamlandı** (`10-degisiklikler.md`) |
| Aşama 16–17 | İkinci denetim (`99.5 / 100`), ardından onaylı **MOD 3 (`ONR-01`..`ONR-05`)** uygulama + 197 backend testi, 24 Playwright testi, Axe-core AA & build doğrulaması (**`100.0 / 100`**) | **Tamamlandı** (`08`, `09`, `10`, `11`, `12`) |

## Kontrol Kimlikleri ve Kapsam Özeti

| Aşama | Geçti | Başarısız | Bekliyor | Engellendi | Kapsam Oranı | Genel Puan |
|---|---:|---:|---:|---:|---:|---:|
| **Başlangıç (Önce)** | 149 | 34 | 0 | 0 | **100.0%** | **82.6 / 100** |
| **İkinci Denetim (MOD 2)** | 182 | 1 | 0 | 0 | **100.0%** | **99.5 / 100** |
| **Nihai Doğrulama (MOD 3 Sonrası)** | **183** | **0** | 0 | 0 | **100.0%** | **100.0 / 100** |

## Kalan Açıklar / Kısıtlar
- Açık `P0` / `P1` / `P2` / `P3` bulgu **yok** (`KOD-14` dahil tüm `ONR-01`..`ONR-05` maddeleri kapatılıp doğrulandı).
- Not: `apps.coaching.assignment_manual.tests.test_control_lock` içinde dokunulmayan repo bazlı mevcut 7 yetki/kurum test uyumsuzluğu (test kullanıcısı `self.coach` için `Personel` tanımlı olmaması) bu modül denetim kapsamı dışındadır ve raporlanmıştır.
- Kısıt: Canlı tarayıcı kullanıcı şifresi verilmediği için gerçek prod DB verisine dokunulmamış; UI akışları sentetik sahte API yanıtlarıyla `localhost:3000` gerçek Next.js sunucusunda, backend/API/DB sorgu ve yetki testleri ise izole `test_lms_db` üzerinde çalıştırılmıştır. `coderabbit_coderabbit` oturum açılmadığı için kullanılmadı (`list_plugin_accounts`).

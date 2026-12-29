# 00 — Denetim İlerleme Kaydı (`Akademik operasyon / Özel Dersler`)

- **Modül Adı:** Akademik operasyon / Özel Dersler
- **Çalışma Modu:** **MOD 2** (Başlangıç denetimi + puan sabitleme -> doğrulanmış hata düzeltme & ölçülebilir iyileştirme -> regresyon testleri -> ikinci denetim)
- **Onaylanan Geliştirmeler:** Yok (`ONAYLANAN GELİŞTİRMELER = Yok`; yeni özellik, tablo, sütun, buton, kart veya şema değişikliği yapılmadı)
- **Ortam:** Yerel Docker geliştirme yığını (`lms-dev-backend-1`, `lms-dev-frontend-1`, `lms-dev-db-1`) + izole test veritabanı (`test_lms_ozel_ders_audit` -> Postgres `test_test_lms_ozel_ders_audit`)
- **Başlangıç Git HEAD:** `b178681a`

## Aşama Durumu

| Aşama | Açıklama | Durum |
|---|---|---|
| Aşama 1–2 | Keşif, araç/MCP doğrulama, tam ekran & endpoint envanteri | **Tamamlandı** (`01-araclar.md`, `02-envanter.md`) |
| Aşama 3–14 | Başlangıç denetimi ve sabitlenmiş puan tablosu (`83.3 / 100`) | **Tamamlandı** (`03`..`08`) |
| Aşama 15 | `OZL2-01` .. `OZL2-17` bulgularının düzeltilmesi ve regresyon testlerinin eklenmesi | **Tamamlandı** (`09`..`10`) |
| Aşama 16–17 | İkinci denetim, tüm test/build/Playwright/sorgu ölçümlerinin yeniden koşulması ve sonuç raporu | **Tamamlandı** (`08`, `11`, `12`) |

## Kontrol Kimlikleri ve Kapsam Özeti

| Aşama | Geçti | Başarısız | Bekliyor | Engellendi | Kapsam Oranı | Genel Puan |
|---|---:|---:|---:|---:|---:|---:|
| **Başlangıç (Önce)** | 156 | 34 | 0 | 0 | **100.0%** | **83.3 / 100** |
| **İkinci Denetim (Sonra)** | 190 | 0 | 0 | 0 | **100.0%** | **100.0 / 100** |

## Açık Kalanlar / Engeller
- Açık `P0` / `P1` / `P2` / `P3` modül bulgusu **yok** (`17 / 17` düzeltildi ve doğrulandı).
- Kısıt Notu: Canlı tarayıcı giriş şifresi sağlanmadığı için UI doğrulaması Playwright üzerinde API sözleşmesiyle eşleşen route mock'larıyla yapılmıştır; backend/DB/RBAC doğrulaması ise gerçek Django ORM + HTTP istemcisi ile yürütülmüştür. CodeRabbit eklentisi oturum açılmadığı için devre dışıdır (`list_plugin_accounts`). `apps.takvim.tests.test_sube_isolation` içinde modül dışı 3 önceden başarısız test gözlenmiştir (`11-oneriler.md`).

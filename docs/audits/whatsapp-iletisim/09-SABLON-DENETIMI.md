# 09 — Şablon ve Çapraz Modül Entegrasyon Denetimi

## 1. Seeded Meta Şablon Envanteri (82 Taslak) ve Politika Uyumu
| Seed Dosyası | Adet | Mevcut Kategori | Kapsam | Başlık | Önerilen Kategori / Risk |
|---|---:|---|---|---|---|
| `academic_schedule_template_seed.py` | 3 | `UTILITY` | `SYSTEM` | `DOCUMENT` | **UTILITY** — Düşük risk |
| **`campaign_duyuru_template_seed.py`** | **27** | **`UTILITY`** | `CAMPAIGN` | `TEXT`/`IMAGE`/`DOCUMENT` | **MARKETING (YÜKSEK RİSK!)** — Serbest/açık uçlu `{{mesaj}}` şablonları Meta tarafından Marketing'e (`$0.0109`) çevrilebilir veya reddedilebilir |
| `finance_template_seed.py` | 9 | `UTILITY` | `SYSTEM` | `NONE`/`DOCUMENT` | **UTILITY** — Düşük risk |
| `kayit_sozlesme_template_seed.py` | 1 | `UTILITY` | `SYSTEM` | `NONE` | **UTILITY** — Düşük risk |
| `kutuphane_yoklama_template_seed.py` | 5 | `UTILITY` | `SYSTEM` | `NONE` | **UTILITY** — Düşük risk |
| `ozel_ders_template_seed.py` | 12 | `UTILITY` | `SYSTEM` | `TEXT`/`DOCUMENT` | **UTILITY** — Düşük risk |
| `personal_chat_template_seed.py` | 8 | `UTILITY` | `PERSONAL` | `NONE` + Quick Reply | **UTILITY** — Düşük-Orta risk |
| `sinav_template_seed.py` | 11 | `UTILITY` | `SYSTEM` | `TEXT`/`DOCUMENT` | **UTILITY** — Düşük risk |
| `sinif_yoklama_template_seed.py` | 4 | `UTILITY` | `SYSTEM` | `TEXT` | **UTILITY** — Düşük risk (varsayılan metinde bozuk markdown `*“Gelmedi” *`) |
| `study_program_template_seed.py` | 2 | `UTILITY` | `SYSTEM` | `DOCUMENT` | **UTILITY** — Düşük risk |

- **Canlı DB'deki `WhatsAppMetaTemplate` (120 satır):** `UTILITY APPROVED`: 103, `MARKETING APPROVED`: 14 (`dogum_gunu`, `hogeldin_mesaji_ogrenci`, `odeme_plan_veli`, `tahsilat_makbuzu_veli`, `toplu_duyuru`, `toplu_duyuru_gorsel`, `veli_toplu_duyuru` — her iki hatta 2'şer), `UTILITY DRAFT`: 3 (`yoklama_gec_ogrenci`, `yoklama_gelmedi_ogrenci`, `yoklama_gelmedi_veli`).
- **Dikkat:** `toplu_duyuru_pdf` canlıda **`UTILITY`** onaylı olsa da serbest metinli duyurular için yeniden sınıflandırma riski taşır.

## 2. Şablon Teknik Doğrulama Eksikleri (`meta_template_validation.py`)
- Değişken sırası sürekliliği (`{{1}}`, `{{3}}`) ve mükerrer token kontrolü yok.
- `UTILITY` şablonlarda promosyonel kelime kontrolü yok.
- Değişken/sabit metin oranı kontrolü yok (`duyuru.genel` varsayılan gövdesi yalnızca `'{{mesaj}}'`).
- `validate_buttons`: 25 karakter sınırı (`meta_template_mapper.py` sessiz kırpıyor), URL biçimi ve buton sayısı sınırları kontrol edilmiyor.
- `footer_text` içindeki `{{var}}` gönderim anında `SAMPLE_VALUES` ile donduruluyor (`'Demo Kurum'`).
- **Sessiz fallback hatası (P0):** `meta_tpl is None` durumunda `template_component_builder.py` `\r/\n/\t` ve 4+ boşluğu temizlemeden ve `None` değerini `''` yaparak gönderiyor.
- **Mükerrer / Eski Adlar:** `kutuphane_yoklama_template_seed.py` ile `kutuphane/application/attendance_template_seed.py` aynı LMS şablonlarını çift oluşturuyor. Legacy yazım hataları: `szleme_belgesi_*`, `kutuphane_yoklama_veli_cks`, `hogeldin_mesaji_ogrenci`.

## 3. Çapraz Modül Entegrasyon Matrisi
| Modül | Tetikleyici | Alıcı | Hat | Olay / Şablon | Tekilleştirme & Risk |
|---|---|---|---|---|---|
| Öğrenci Sözleşme / Hoşgeldin | Sözleşme `AKTIF` (`on_commit`) | Yönetici / Öğrenci | Muhasebe | `ogrenci.kayit_sozlesme` / `hosgeldin` | `already_sent()` `FAILED` sonrası retry kilitliyor! |
| Doğum Günü | Cron 00:01 | Aktif öğrenci | Koçluk | `ogrenci.dogum_gunu` | `BirthdayWishLog` (yıllık unique); Marketing riski |
| Koçluk Görüşme | Kayıt oluşturma | İlk veli (sırasız) + öğrenci | Koçluk | `gorusme.hatirlatma` | `-varsayilan` sırası yok; `already_sent()` kilidi |
| Çalışma Programı | Manuel PDF | Seçili veli/öğrenci | Koçluk | `koc.calisma_programi` | Dedupe yok |
| Ödev Plan / Kontrol | Manuel PDF | Seçili veli/öğrenci | Koçluk | `odev.{plan,rapor}` | `odev.atama` ölü kod |
| Ders Programı | Manuel PDF | Veli/Öğrenci/Öğretmen | Koçluk | `akademik.*_programi` | Manuel |
| Sınıf Yoklaması | Manuel / günlük özet | Veli/Öğrenci | Koçluk | `sinif.yoklama.*` | `ClassAttendanceNotificationLog` |
| Kütüphane / Etüt Yoklaması | Manuel / toplu | Veli (`devamsizlik`) | Koçluk | `yoklama.*` | `AttendanceNotificationLog` |
| Devamsızlık Takvimi | Manuel PDF | Veli/Öğrenci | Koçluk | `devamsizlik.takvim` | **Yanlış opt-in (`duyuru`)!** |
| Özel Ders | Durum/Telafi/PDF | Veli/Öğrenci | Koçluk | `ozel_ders.*` | `BirebirOturumBildirimLog` hatada bile yazılıyor! |
| Sınav / Ölçme | Manuel / Yayın | Veli/Öğrenci | Koçluk | `sinav.*` | `sinav.sonuc` ölü kod |
| Muhasebe / Ödeme & Gecikme | Manuel / PDF | Veli | Muhasebe | `odeme.*` | **PDF'ler yanlış opt-in (`genel → duyuru`)!** |
| Gün Sonu Raporu | Cron 5 dk / manuel | Seçili personel | Muhasebe | `finans.gun_sonu` | `%100 fail` durumunda bile `mark_sent()` çağrılıyor! |
| Toplu Duyuru / Kampanya | Manuel / cron | Veli/Öğrenci/Personel | Seçili hat | `duyuru_*` vb. | `client_token` unique; aynı telefon tekilleştirmesi çok çocuklu velide yalnızca ilk çocuğun alanlarını tutar |
| Takvim | Etkinlik hook | İlk veli | Koçluk | `takvim.etkinlik` | `-varsayilan` sırası yok |
| Görev | Atama/Hatırlatma | Personel | Uygulama içi | `AppNotification` | WhatsApp kullanmıyor |

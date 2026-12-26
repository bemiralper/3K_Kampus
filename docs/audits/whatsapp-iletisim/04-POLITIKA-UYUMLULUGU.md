# 04 — Meta Politika, 24 Saat Kuralı ve KVKK / İYS Uyumluluğu

## 1. Kritik Politika Bulguları
| Konu | Mevcut Durum | Meta / Yasal Kural | Risk | Karar |
|---|---|---|---|---|
| **Graph API `v21.0`** | `whatsapp_cloud.py:23` sabit | `21 Ocak 2027` sona erme (~26 gün) | **P1** | Merkezi `WHATSAPP_GRAPH_API_VERSION` ayarı + yükseltme hazırlığı |
| **Gelen STOP / Opt-out** | `inbound_processor.py` içinde **hiç yok** | Meta politikası anında çıkış gerektirir | **P0** | Politika uyumsuzluğu olarak raporlandı (yeni şema/özellik yasak olduğundan tam KVKK/İYS kayıt tablosu `15-GELISTIRME-ONERILERI.md`'de) |
| **Kuyrukta izin/aktiflik yeniden kontrolü** | `outbound_processor.py` `veli_allows_outbound` ve `aktif_mi` kontrol etmiyor | İzin iptal edildiyse kuyrukta bekleyen mesaj gitmemeli | **P0** | Mevcut kurallarla **düzeltilecek** |
| **27 açık uçlu `{{mesaj}}` kampanya şablonu** | `campaign_duyuru_template_seed.py:218` tümünü `UTILITY` olarak seed ediyor | Belirsiz/serbest `{{mesaj}}` içerikleri Meta tarafından `MARKETING`'e çevrilir/reddedilir (`131049`: canlıda 121 hata!) | **P0** | Şablon değiştirilmeyecek (kural); raporda risk & maliyet farkı (`$0.0009 → $0.0109`) belgelendi |
| **Fiyat tahmini** | `cost_estimator.py` tek sabit `$0.0009` | Türkiye Ekim 2026: Marketing `$0.0109`, Utility/Auth `$0.0009`, Service `$0.0009` (1.000 ücretsiz/ay sonrası) | **P0** | Kategori bazlı doğru tahmin düzeltilecek |
| **Numara değişimi / devir** | `phone_change_sync.py:42-69` `last_customer_message_at` koruyor | Devredilen numara eski 24s penceresini miras almamalı | **P1** | Numara değişiminde `last_customer_message_at=None` düzeltilecek |
| **Ödeme / Sözleşme PDF opt-in kategorisi** | `odeme.{plan,makbuz,sozlesme}` → `genel` → `duyuru` | Hizmetin ifası niteliğindeki taksit/makbuz/sözleşme İYS ticari duyuru iznine bağlanmamalı | **P1** | Hukuki not düşüldü; mevcut eşleme riskli (`notification_events.py:451,476,501`) |
| **Öğrenci / Personel izni** | `Ogrenci` yalnızca `whatsapp_uygun`; `Personel` için izin alanı yok | Proaktif mesaj için açık izin (KVKK/Meta) | **P1** | Mevcut `aktif_mi` kontrolü düzeltilecek; izin tablosu öneri olarak raporlandı |

## 2. 24 Saatlik Müşteri Hizmetleri Penceresi Denetimi
- **Zaman dilimi:** `USE_TZ=True`, `TIME_ZONE='Europe/Istanbul'`; gelen mesajlar UTC olarak saklanıp `timezone.now()` (UTC) ile karşılaştırılıyor → **Uyumlu**.
- **Sınır testi:** `expires_at > timezone.now()` (`session_window.py:173`) → `23:59:59` AÇIK, `24:00:00` KAPALI, `24:00:01` KAPALI → **Uyumlu**.
- **30 dk koç SLA'sından bağımsızlık:** 24s `last_customer_message_at` kullanır; 30 dk SLA (`sla_service.py`) `first_unanswered_at` kullanır → **Bağımsız / Uyumlu**.
- **Giden şablon etkisi:** `last_customer_message_at` alanını güncellemez → **Uyumlu**.
- **Reaksiyon etkisi:** Erken döndüğü için 24s pencereyi yenilemez → **Uyumlu**.
- **Eksikler (Düzeltilecek):**
  1. `session_window.py:242-243`: `channel_config_id=None` olduğunda hat filtresi kalkıyor (Muhasebe gelen mesajı Koçluk penceresini açabilir!).
  2. `outbound_processor.py:397`: `_closed_window_fallback()` çözümlenen hesap yerine `conversation.channel_config_id` kullanıyor.
  3. `inbound_processor.py:561`: Bilinmeyen/desteklenmeyen gelen mesaj türleri `MessageType.TEXT` sayılıp 24s pencereyi açıyor.

## 3. KVKK (6698) & 6563 ETK / İYS Ayrımı *(Hukuki Değerlendirme Gerekli)*
- **Hizmetin ifası (İYS onayı kural olarak aranmaz, promosyon içermemeli):** Devamsızlık, kütüphane yoklaması, ders/etüt/sınav programı, sınav sonucu/karne, ödev planı/raporu, ödeme/taksit hatırlatması, makbuz, sözleşme.
- **Ticari ileti (Önceden onay + İYS + kolay ret zorunlu):** Erken kayıt, kampanya, indirim, bursluluk duyuruları ve aday veli tanıtımları.
- **Gri alan (Hukuk danışmanı görüşü önerilir):** Doğum günü kutlamaları (`ogrenci.dogum_gunu`), hoş geldin mesajları (`ogrenci.hosgeldin`), serbest metinli `toplu_duyuru` kampanyaları.
- **Mevcut KVKK gizlilik açığı:** Kimlik doğrulamasız `/media/` + S3 `public-read`, `RawWebhookEvent.payload` maskesiz PII ve `RecipientSearchView`'ın koçlara tüm şube TC/telefon açması (`10-YETKI-VE-GIZLILIK.md`).

# 11 — Performans, PDF Altyapısı ve Maliyet Analizi

## 1. WhatsApp Maliyet Analizi (Türkiye +90, Ekim 2026 Resmî Liste Fiyatları)
| Kategori | Resmî Liste (USD / teslim) | Mevcut `cost_estimator.py` | Fark / Sapma |
|---|---:|---:|---|
| **Marketing** | **`$0.0109`** | `$0.0009` | **12,1× eksik tahmin!** (`+$0.0100`/mesaj) |
| **Utility** | `$0.0009` | `$0.0009` | Uyumlu (Meta Utility tutarsa) |
| **Authentication** | `$0.0009` | `$0.0009` | Uyumlu |
| **Service** (24s içi serbest) | `$0.0009` *(numara başına ilk 1.000/ay ücretsiz)* | `$0.0009` *(ücretsiz kota yok)* | İlk 1.000 mesaj/ay için fazla tahmin |

*Not: Canlı veritabanındaki 41.122 giden mesajın 1.938'i başarısızdır (Meta teslim edilmeyen mesajı ücretlendirmez). Ayrıca 27 açık uçlu `{{mesaj}}` kampanya şablonu Marketing'e kayarsa her 1.000 teslimatta `$0.90` yerine **`$10.90`** maliyet oluşur.*

### Gerçek Meta Paneli Fatura Verisi (`1 Ağu 2026 – 26 Ara 2026`)
| Kategori | Teslim Edilen | Ücretli | Yaklaşık Tutar | Gerçek Birim Maliyet |
|---|---:|---:|---:|---:|
| **Pazarlama (Marketing)** | 4.256 | 4.256 | **`$46,39`** | **`$0.010900`** *(birebir doğrulandı!)* |
| **Bilgilendirme (Utility)** | 40.070 | 40.025 | **`$36,02`** | **`$0.000900`** *(birebir doğrulandı!)* |
| **Hizmet (Service)** | 763 | 0 *(ücretsiz kota içi)* | `$0,00` | `$0,00` |
| **Toplam** | **45.089** | **44.281** | **`$82,41`** | — |

- **Kritik Maliyet Bulgusu:** Pazarlama mesajları toplam hacmin yalnızca **`%9,4`'ü** olmasına rağmen **toplam maliyetin `%56,3`'ünü (`$46,39 / $82,41`)** oluşturmuştur. Eski `cost_estimator.py` (`$0.0009` sabit) bu kalemi **`$3,83`** olarak **12,1 kat eksik** tahmin edecekti.
- **Meta Paneli Hata Özeti:** `Spam hız sınırına ulaşıldı`: **`705`**, `Teslim edilemeyen mesajlar`: **`360`**. (Şablon okunma ortalaması: veli `%87–%89`, öğrenci `%80–%82`; sektör ortalaması `%85`.)

## 2. PDF / Chromium & Medya Performansı
- **ReportLab (`pdf_render_service.py:47-91`):** Türkçe karakterler (`ğ, Ğ, ş, Ş, ı, İ`) `Helvetica` fontunda bozuluyor (`TTFont` kaydı eksik).
- **Playwright Chromium (`html_to_pdf.py:101-138`):** Her PDF için yeni tarayıcı açılıp kapatılıyor (`finally` içinde kapanıyor — zombi sızıntısı yok); ancak `wait_until='networkidle'` dış ağ gecikmesinde 90 sn kilitleyebilir ve `render_html_to_pdf` üzerinde **eşzamanlılık semaphore'u yok** (`render_url_to_pdf`'te `BoundedSemaphore(2)` var).
- **Çift Disk Yazımı:** `integration_hooks.py` PDF'i bir kez yazıyor, `communication_service.py` tekrar belleğe okuyup `YYYY/MM/` altına ikinci kopyayı kaydediyor (ilk kopya 30 gün sahipsiz kalıyor).
- **Meta Medya Limit & TTL:** `AttachmentService` tek `16 MB` sınırı uyguluyor (Meta: **Görsel 5 MB, Video/Ses 16 MB, Doküman 100 MB**); `provider_media_uploaded_at` yok (30g/7g TTL takipsiz); `birthday_media_service.py` `.webp` kabul ediyor (Meta görsel mesajında yalnızca `jpeg/png`).

## 3. Ölçek & Sorgu Darboğazları (100k–1M Mesaj)
- **N+1:** `account_resolver.py:529,567`, `serializers/config.py:96-106`, `queue_monitor_service.py:42-56`, `inbound_processor.py:265-282` (`replay_recent_status_webhooks` tüm kurumları tarıyor).
- **Arama:** `body__icontains` GIN `pg_trgm` indeksi olmadan 100k–1M mesajda tam tablo taraması yapar.
- **Arşivleme:** `archive_campaign_deliveries.py:130` `limit=1_000_000` ile tüm satırları tek JSON'a bellekte topluyor.
- **Canlı API Yükü:** `campaigns.py:368-378` ve `chat_context.py:114` `GET` isteklerinde yazma yapıyor; SSE her 8 saniyede 11 join + prefetch'li sorgu koşturuyor.
- **Frontend:** `BulkSendStudio`, `CampaignExplorer`, `KuyrukClient`, `IletisimPanelClient` gizli sekmede polling yapıyor.
- *Not: Canlı sisteme yük testi uygulanmamıştır.*

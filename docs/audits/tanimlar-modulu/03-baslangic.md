# 03 — Başlangıç Raporu ve Puan Tablosu (Değişiklik Öncesi Sabitlenmiş)

> [!IMPORTANT]
> Bu puanlar **hiçbir uygulama kodu değiştirilmeden önce** salt-okunur kod denetimi, PostgreSQL/API ölçümleri, Sentry kayıtları ve 7 rota × 6 görünüm canlı tarayıcı QA'sı ile sabitlenmiştir.
>
> **Puanlama kuralı:** `Kategori puanı = 100 × geçen benzersiz kontrol / sonuçlanan uygulanabilir kontrol`.
> **Kapsam kuralı:** `Kapsam = 100 × (geçti + başarısız) / (bekliyor + engellendi + geçti + başarısız)`. Ölçülemeyen veya uygulanmayan kategorilere tahmini puan verilmemiştir.

## Başlangıç Puan Tablosu

| Kategori | Önce | Sonra | Kapsam (Önce) | Başlıca Bulgu ID / Gerekçe |
|---|---|---|---|---|
| İsimlendirme ve terminoloji | 67 | — | %100 (6/6) | `TNM-FE-023`: `Optik Formlar` vs `daire-dizisi`, `Alt Kazanım` vs `Maarif açıklaması`, `Ör:/Örn:/Örn.` |
| Metinler ve içerikler | 75 | — | %100 (8/8) | `TNM-FE-024`: `OptikTanimlaYardim` eski buton adları & Mac kısayolları; sabit `2026`/`130` metinleri |
| Görsel tasarım | 88 | — | %100 (8/8) | `TNM-FE-021`: `#0262a7` vs `#0061A6` sapması, `kazanimlar` 0px üst boşluk |
| Modernlik | 85 | — | %100 (6/6) | Modern Aura arayüzü; `kazanimlar` ve `daire-dizisi` kısmen farklı kontrol dili |
| Tasarım sistemi | 71 | — | %100 (7/7) | `TNM-FE-021`: `kazanimlar` ayrı `--kz-*` token/modal/toast, `daire-dizisi` karışık buton yükseklikleri |
| Kullanıcı deneyimi (UX) | 67 | — | %100 (9/9) | `TNM-FE-002/005/006/011`: kaydedilmemiş değişiklik kaybı, `oturum-gruplari` yüklerken `0` sayısı |
| Navigasyon | 90 | — | %100 (10/10) | `TanimlarTabs` + sidebar + `optik-formlar` redirect temiz; yalnız `kazanimlar` ders/program değişiminde arama sıfırlamıyor |
| Butonlar ve ikonlar | 75 | — | %100 (8/8) | `TNM-FE-010/017`: `Yardım` 19 px, `kazanimlar` hover-only `.nodeActions`, çift tıklama koruması eksik |
| Filtreleme ve arama | 78 | — | %100 (9/9) | `TNM-BE-013`, `TNM-FE-009/010`: backend `casefold()` Türkçe uyumsuzluğu, `oturum-gruplari` filtreli hero sayısı |
| Formlar | 63 | — | %100 (8/8) | `TNM-FE-005/006/011/012`: `TanimPromptModal` sıfırlama, `ayarlar` 0'a zorlama, `aralik_x/y`, `NewSalonCard` guard yok |
| Tablolar ve listeler | 83 | — | %100 (6/6) | `TNM-FE-009/012`, `TNM-BE-027`: `oturum-gruplari` sayfalama istemcide (`q=28`), `optik-okuma` `[:20]` sınırı |
| Modal ve pencereler | 67 | — | %100 (6/6) | `TNM-FE-004/005/018`: klavye kısayolları modal arkasında çalışıyor, focus trap yok, `bulkLoading`'de kapanıyor |
| Responsive tasarım | 90 | — | %100 (10/10) | 7/7 rota `320–1440 px` (iPhone 13 `390×844` dahil) `docScrollOverflow: 0`; `TNM-FE-015` kısa ekranda sol panel kesiliyor |
| Mobil kullanım | 88 | — | %100 (8/8) | `kazanimlar` `← Dersler` çalışıyor; küçük dokunma hedefleri (`19px` Yardım, `14px` handle, `26px` ikonlar) |
| Tablet kullanımı | 83 | — | %100 (6/6) | `768×1024` / `1024×768` taşma yok; hover-only `.nodeActions` (>900px) dokunmatik tabletlerde gizli |
| Erişilebilirlik (WCAG 2.2 AA) | 56 | — | %75 (9/12) | `ayarlar` 54 etiketsiz input, `daire-dizisi` 2 etiketsiz input + 19px buton, `optik-okuma` file input + SVG `<circle>`, `kazanimlar` klavye/label eksik |
| İşlevsellik | 67 | — | %100 (12/12) | `TNM-FE-001/002/003/007/008`, `TNM-BE-012/013/015` doğrulanmış hatalar |
| Modül iş kuralları | 63 | — | %100 (8/8) | `TNM-BE-003/004/005/008/016`: `_base` doğrulaması, `reorder_topics` kod bozma, GET mutasyonu, Excel `program` |
| Frontend kalitesi | 67 | — | %100 (9/9) | `tsc`/ESLint temiz ama `AbortController` eksikleri, blob leak, race condition, 1805 satırlık bileşen |
| Backend kalitesi | 58 | — | %100 (12/12) | `str(e)` sızıntısı, `atomic()` eksikleri, `bool('false')`, GET yan etkileri, unbounded reads |
| API kalitesi | 64 | — | %100 (11/11) | `reorder_topics`, `deneme_salon_detail` kısmi PATCH, falsy `[]`, 404/403 oracle, 5 ölü legacy endpoint |
| Veritabanı mimarisi | 86 | — | %100 (7/7) | Migration `0055` uyumlu, indeksler mevcut; `optikform` ölü tablo, `DenemeSalon` isimle eşleşiyor (FK yok) |
| Veri bütünlüğü | 56 | — | %100 (9/9) | `TNM-BE-003/005/006/008/017`: `_base` eksikliği, `ProtectedError` 500, ortak yazıcı profili mutasyonu, `catalog_import` `program` kaybı |
| Veri güncelliği | 67 | — | %100 (6/6) | `kazanimlar` sidebar sayaçları bayat, `daire-dizisi` profil listesi/kaynak yenileme bayat |
| Yetkilendirme | 33 | — | %100 (6/6) | `TNM-BE-001/002`, `TNM-FE-013`: GET herkes açık, `get_allowed_subeler_for_user` fail-open, global müfredat yazma |
| Veri gizliliği | 50 | — | %100 (6/6) | `TNM-BE-001/002`: çapraz kurum `linked_sections`, maskelenmemiş `tc_kimlik_no`, taranmış optik görsel erişimi |
| Performans | 63 | — | %100 (8/8) | `sayfa/?no=1` 3.51 MB PNG (`FRONTEND-7`), `ogrenciler/` `q=28`, `match_outcomes` karesel N+1, `refresh_kurum_scores` senkron |
| Ölçeklenebilirlik | 60 | — | %83 (5/6) | `oturum-ayarlari/ogrenciler/` bellekte filtreliyor, 250 MB RAM okuma, `kazanimlar` ~2966 DOM düğümü |
| Kod temizliği | 71 | — | %100 (7/7) | 5 ölü endpoint, `addAtCenter`/`detect`/`izdenHizala`/`veriKaynaklari`, `OptikForm*` tipleri, çift `.dark` CSS |
| Mimari kalite | 67 | — | %100 (6/6) | Ters katman import'u (`curriculum_heal → views`), 1805/2325 satırlık dev dosyalar, 2 ayrı ikon seti |
| Sürdürülebilirlik | 67 | — | %100 (6/6) | Tekrarlanan `api()`/`trUpper`, büyük dosyalar, zayıf test ağı |
| Modüller arası entegrasyon | 75 | — | %100 (4/4) | `mobile_identity` `PROTECT` FK ele alınmıyor; `ExamSection`/`AnswerKey`/`Roster`/`OMR` bağlantıları net |
| Bildirimler ve uyarılar | 71 | — | %100 (7/7) | `optik-okuma` `ERROR` mesajı gizli, sessiz `.catch`, `kazanimlar` takılı `error`, toast tutarsızlığı |
| WhatsApp entegrasyonu | Kapsam Dışı | — | — | Tanımlar alt modülünde doğrudan WhatsApp/SMS gönderimi yok |
| Otomasyonlar | Kapsam Dışı | — | — | Tanımlar alt modülünde Celery/Redis görevi, zamanlayıcı veya sinyal yok |
| Hata yönetimi | 56 | — | %100 (9/9) | Ham `str(e)` sızıntıları, `DecompressionBombError`/`UnicodeDecodeError`/PDF hataları 500, sessiz yutmalar |
| Raporlama ve analiz | 67 | — | %60 (3/5) | Excel formül enjeksiyonu + `program` filtresi eksik; ürün raporu kapsam dışı |
| Test kapsamı | 20 | — | %100 (5/5) | Yalnız `4` mevcut test (`test_answer_key_and_perf.py`); Tanımlar CRUD/RBAC/izolasyon testi **0** |
| Kullanıma hazırlık | 40 | — | %100 (5/5) | **Açık P0 hataları mevcut** (yetki/sızıntı, `_base` DoS, `solIz()`, dirty state kaybı, `reorder_topics`) — canlıya hazır değil |
| **GENEL PUAN (37 puanlanan kategori)** | **67.4 / 100** | — | **97%** | Kritik P0 açık → **Canlı kullanıma hazır DEĞİL** |

*Hesaplama notu:* 39 kategoriden 2'si (`WhatsApp`, `Otomasyonlar`) uygulanmadığı için kapsam dışı bırakıldı. Kalan 37 kategorinin eşit ağırlıklı aritmetik ortalaması başlangıçta **`67.4 / 100`** (`2494 / 37`) olarak hesaplandı. (Aynı kök neden yalnız tek ana kategoride ağırlıklandırılmıştır.)

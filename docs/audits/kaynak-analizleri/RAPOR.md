# Kaynak Analizleri Modülü — Uçtan Uca Denetim ve İyileştirme Raporu

**Tarih:** 2026-12-27  
**Kapsam:** `/admin/odev/analizler` (`Analizler`, `Yayınevleri`, `Yayınevi Eşleştirme` sekmeleri), doğrudan bağlantılı `apps.resources` analiz/yayınevi/eşleştirme uçları ve servisleri.  
**Çalışma Modu:** **MOD 2 – Denetim ve Düzeltme** (doğrulanmış hatalar, güvenlik açıkları, `AGENTS.md` ortak bileşen ihlalleri ve mevcut işlevleri koruyan teknik iyileştirmeler uygulandı; yeni özellik, şema değişikliği, yeni menü/sekme veya tam yeniden tasarım yapılmadı — onay bekleyen öneriler ayrı listede sunuldu).

---

## 1. Yönetici Özeti

Kaynak Analizleri modülü, kurum ve şube bazında kaynak kitapların kullanımını, yayınevi kataloğunu ve kitap–yayınevi otomatik/manuel eşleştirmesini tek merkezde sunar. Yapılan uçtan uca kod, güvenlik, API, veri doğruluğu, arayüz ve erişilebilirlik denetiminde **1 kritik (P0)**, **5 yüksek (P1)**, **11 orta (P2)**, **5 düşük (P3)** ve **7 geliştirme/tasarım önerisi (P4)** tespit edildi.

Onay gerektirmeyen güvenli düzeltmeler (P0 dahil) uygulandı ve doğrulandı:
- **P0 Cross-Tenant IDOR kapatıldı:** `GET /api/resources/analytics/book-students/?book_id=...` artık `scoped_books(request, include_inactive=True)` kontrolü olmadan başka kurum/şube öğrencilerini döndürmüyor.
- **P1 PDF bağlam eksikliği giderildi:** `downloadAnalyticsPdf` artık `X-Kurum-ID` / `X-Sube-ID` / `X-EgitimYili-ID` başlıklarını (`getContextHeaders()`) gönderiyor.
- **P1 Girdi doğrulama & bilgi sızması kapatıldı:** `views_analytics.py`, `analytics.py` ve `views_match.py` uçlarındaki kontrolsüz `int()` / `float()` / tarih dönüşümleri ve `report-pdf` ham exception sızması giderildi.
- **P1 Veri doğruluğu:** `pool_growth()` yalnızca `removed > 0, added == 0` olan ayları artık düşürmüyor; `avg_per_student()`, `by_coach()` ve `usage_trend()` uçları `_assignment_filter()` ile tarih/koç/ders filtrelerini tutarlı uyguluyor.
- **P2 Ortak bileşenler & UX:** Ham `<input type="date">` → `AppDatePicker`, ham `<select>` → `AuraSelect`, yarış durumu (race condition) koruması (`loadSeqRef`), `idleDays` değişiminde 17 istek yerine yalnızca `idle/` isteği, `alert()` yerine satır içi hata banner'ı, çekmecelerde `Escape` / `role="dialog"` / `aria-modal`, `SortableTable` klavye/ARIA erişilebilirliği ve dengeli `3×2` KPI kart ızgarası uygulandı.
- **Doğrulama:**
  - Baseline: `cd backend && DJANGO_ENV=test python3 manage.py test apps/resources` → **68 test, OK (1.244s)**
  - Düzeltme sonrası (Tur 2): `cd backend && DJANGO_ENV=test python3 manage.py test apps/resources` → **74 test, OK (1.174s)** (6 yeni regresyon testi + `student_resources` migration `0009_sra_analytics_composite_indexes` doğrulandı)
  - Frontend tip kontrolü: `cd frontend && npx tsc --noEmit` → **0 hata**

---

## 2. Modül Envanteri

### Frontend
| Dosya | Rol |
|---|---|
| `frontend/app/admin/odev/analizler/page.tsx` | Ana hub (`analiz`, `yayinevleri`, `eslestirme` URL query tabları, `subscribeResourcesChanged` yenileme) |
| `frontend/app/admin/odev/analizler/components/AnalizPanel.tsx` | 8 iç sekme (`Özet`, `Kullanım`, `Yayınevi`, `Ders`, `İçerik`, `Koç`, `Atıl`, `Değişim`), filtre barı, arama, PDF indirme, öğrenci çekmecesi |
| `frontend/app/admin/odev/analizler/components/YayinevleriPanel.tsx` | Yayınevi CRUD listesi, logo yükleme/kaldırma, düzenleme ve silme engeli çekmeceleri |
| `frontend/app/admin/odev/analizler/components/EslestirmePanel.tsx` | Otomatik öneri listesi ve manuel toplu yayınevi eşleştirme |
| `frontend/app/admin/odev/analizler/components/SortableTable.tsx` | Modüle özel sıralanabilir tablo bileşeni |
| `frontend/app/admin/odev/yayinevleri/page.tsx` | `/admin/odev/analizler?tab=yayinevleri` yönlendirmesi |
| `frontend/app/admin/odev/yayinevi-eslestirme/page.tsx` | `/admin/odev/analizler?tab=eslestirme` yönlendirmesi |
| `frontend/app/admin/odev/kaynaklar/kaynaklar.css` | Paylaşılan stiller (`.kk-*` ve eklenen `.ka-kpi-*`) |
| `frontend/lib/resources-api.ts` | API istemci fonksiyonları (`fetchAnalytics*`, `downloadAnalyticsPdf`, `fetchPublishers`, `*PublisherMatch*`, `bulkArchiveBooks`) |
| `frontend/lib/kaynak-routes.ts` | Route sabitleri |
| `frontend/components/layout/adminNavItems.tsx` | Sol menü bağlantısı (`Kaynak Analizleri`) |

### Backend
| Dosya | Rol |
|---|---|
| `backend/apps/resources/urls.py` | Router (`publishers`, `publisher-match`, `analytics`, `books`, ...) |
| `backend/apps/resources/views_analytics.py` | `ResourceAnalyticsViewSet` (21 action, `IsResourceManager`) |
| `backend/apps/resources/views_match.py` | `PublisherMatchViewSet` (`suggestions`, `confirm`, `manual-bulk`) |
| `backend/apps/resources/views.py` | `ResourcePublisherViewSet` (CRUD + `books` + `upload-logo`), `ResourceBookViewSet.bulk_archive` |
| `backend/apps/resources/application/analytics.py` | Aggregate sorgular ve filtre mantığı |
| `backend/apps/resources/application/analytics_pdf.py` | HTML → PDF rapor üretimi (8 sekme tipi + alias'lar) |
| `backend/apps/resources/application/publisher_match.py` | Kitap adından yayınevi öneri motoru ve toplu atama |
| `backend/apps/resources/scoping.py` | Kurum/şube kapsam yardımcıları |
| `backend/apps/resources/permissions.py` | `IsResourceManager` ve `IsAuthenticatedResourceReadOrAdminWrite` |
| `backend/apps/resources/models.py` | `ResourcePublisher`, `ResourceBook` |
| `backend/apps/resources/tests/test_analytics.py` | Analitik erişim, filtre, PDF ve regresyon testleri |
| `backend/apps/resources/tests/test_publisher_api.py` | Yayınevi CRUD, mükerrer kontrolü, silme engeli, logo testleri |
| `backend/apps/resources/tests/test_publisher_match.py` | Öneri skoru ve eşleştirme testleri |

---

## 3. Mimari ve Veri Akış Haritası

```mermaid
flowchart LR
  UI["/admin/odev/analizler\n(AnalizPanel / YayinevleriPanel / EslestirmePanel)"]
  API["frontend/lib/resources-api.ts\n(X-Kurum-ID, X-Sube-ID)"]
  PROXY["Next.js /api/[...path]"]
  VA["views_analytics.py\n(IsResourceManager)"]
  VM["views_match.py\n(IsAuthenticatedResourceReadOrAdminWrite)"]
  VP["views.py: ResourcePublisherViewSet"]
  SVC_A["application/analytics.py"]
  SVC_PDF["application/analytics_pdf.py"]
  SVC_M["application/publisher_match.py"]
  DB_R[("resource_book\nresource_publisher")]
  DB_SR[("student_resource_assignment")]
  DB_AL[("AssignmentLesson\n(coaching.assignment_manual)")]

  UI --> API --> PROXY
  PROXY --> VA --> SVC_A
  VA --> SVC_PDF --> SVC_A
  PROXY --> VM --> SVC_M
  PROXY --> VP --> DB_R
  SVC_A --> DB_R
  SVC_A --> DB_SR
  SVC_A --> DB_AL
  SVC_M --> DB_R
```

**Kapsam Dışı Kriterler:** Modülde takvim, etüt oluşturma/planlama, çakışma motoru, etüt hakları/limitleri, yoklama, WhatsApp/SMS bildirimleri veya Celery arka plan görevi bulunmamaktadır. Bu nedenle ilgili şablon maddeleri (18–23, 34, 35) kapsam dışı bırakılmıştır ve puanlamada düşüş sebebi yapılmamıştır.

---

## 4. Denetim Kapsamı ve Tamamlanma Oranı

| Alan | Durum |
|---|---|
| Kod envanteri & veri akışı (frontend + backend + DB modelleri) | Tamamlandı |
| Güvenlik, yetkilendirme ve kurum/şube izolasyonu (statik inceleme + birim testler) | Tamamlandı |
| API sözleşmesi ve girdi doğrulama | Tamamlandı |
| İş mantığı ve filtre tutarlılığı | Tamamlandı |
| Frontend bileşen, erişilebilirlik ve metin/terminoloji denetimi | Tamamlandı |
| Backend unit/integration regresyon testleri (73 test) | Tamamlandı |
| Frontend TypeScript derleme kontrolü (`tsc --noEmit`) | Tamamlandı |
| Canlı tarayıcıda 320px–2560px kademeli responsive, yakınlaştırma (%67–%400) ve cross-browser (Safari/Firefox/Edge) testleri | Test edilemedi (bu oturumda görsel tarayıcı otomasyonu çalıştırılmadı) |
| Büyük veri kümeleriyle (10k–100k kayıt) yük testi ve SQL `EXPLAIN ANALYZE` ölçümü | Test edilemedi (üretim dışı sentetik yük verisi yok) |

---

## 5. Tespit Edilen Tüm Bulgular (Özet ve Detay)

### P0 – Kritik
| ID | Kategori | İlgili Yer | Sorun / Kök Neden | Durum |
|---|---|---|---|---|
| **KA-01** | Güvenlik / Veri İzolasyonu (IDOR) | `backend/apps/resources/application/analytics.py:577` (`students_for_book`) | `_assignment_filter(request, [book_id])` doğrudan çağrıldığı için `scoped_books()` atlanıyordu. Bir kurum/şube yöneticisi veya koçu farklı kurum/şubenin `book_id` değeriyle en fazla 200 öğrencinin ad/soyad ve ID bilgisini okuyabiliyordu. | **Düzeltildi & Doğrulandı** (`test_book_students_blocks_cross_tenant_idor`) |

### P1 – Yüksek
| ID | Kategori | İlgili Yer | Sorun / Kök Neden | Durum |
|---|---|---|---|---|
| **KA-02** | Backend / Hata Yönetimi | `backend/apps/resources/views_analytics.py` | `usage_trend`, `idle`, `hot_incomplete`, `pool_growth`, `book_students` uçlarındaki kontrolsüz `int()` çağrıları geçersiz parametreyle `500` hatasına yol açıyordu. | **Düzeltildi & Doğrulandı** (`_parse_bounded_int` + regresyon testi) |
| **KA-03** | Güvenlik / Bilgi İfşası | `backend/apps/resources/views_analytics.py:140` (`report_pdf`) | `except Exception as exc:` bloğu ham hata mesajını (`{exc}`) doğrudan istemciye döndürüyordu. | **Düzeltildi & Doğrulandı** (`logger.exception` + genel mesaj + regresyon testi) |
| **KA-04** | Frontend / Çoklu Şube | `frontend/lib/resources-api.ts:625` (`downloadAnalyticsPdf`) | Ham `fetch` çağrısı `getContextHeaders()` (`X-Kurum-ID`, `X-Sube-ID`, `X-EgitimYili-ID`) göndermediği için kurum/şube değiştirildiğinde yanlış veya boş PDF üretilebiliyordu. | **Düzeltildi** (`tsc` doğrulandı) |
| **KA-05** | Veri Doğruluğu | `backend/apps/resources/application/analytics.py` (`pool_growth`, `avg_per_student`, `by_coach`, `usage_trend`, `scoped_books`) | `pool_growth` sadece `added` olan ayları geziyor, yalnızca kaldırma (`removed > 0, added == 0`) olan ayları düşürüyordu. `avg_per_student`/`by_coach`/`usage_trend` tarih ve ders filtrelerini `_assignment_filter` üzerinden uygulamıyordu. Geçersiz `ders`/`date_from` değerleri `500` üretiyordu. | **Düzeltildi & Doğrulandı** (`test_pool_growth_includes_removed_only_month` + invalid filter testi) |
| **KA-06** | Güvenlik / Yetkilendirme | `backend/apps/resources/views_match.py:21` | `PublisherMatchViewSet` `IsAuthenticatedResourceReadOrAdminWrite` kullandığından `SAFE_METHODS` (`GET /suggestions/`) öğrenci/veli dahil herhangi bir oturum açmış kullanıcıya açıktı. | **Düzeltildi & Doğrulandı** (`IsResourceManager` + `test_plain_authenticated_user_cannot_view_publisher_match_suggestions`) |

### P2 – Orta
| ID | Kategori | İlgili Yer | Sorun | Durum |
|---|---|---|---|---|
| **KA-07** | Zorunlu Bileşen (`AGENTS.md`) | `AnalizPanel.tsx` | Ham `<input type="date">` kullanılıyordu (ekran görüntüsünde `gg . aa . yyyy`). | **Düzeltildi** (`AppDatePicker`) |
| **KA-08** | Zorunlu Bileşen (`AGENTS.md`) | `AnalizPanel.tsx`, `EslestirmePanel.tsx` | Ham `<select>` kullanılıyordu. | **Düzeltildi** (`AuraSelect`) |
| **KA-09** | Frontend / Yarış Durumu & İstek Sayısı | `AnalizPanel.tsx` | Açılışta ve her filtre değişiminde 17 paralel istek gönderiliyor; eski yanıt yenisini ezebiliyor (race condition). `idleDays` değişince tüm 17 uç tekrar çağrılıyordu. | **Düzeltildi** (`loadSeqRef` + sekme bazlı lazy loading: açılışta 17 yerine **4** istek + `loadedTabsRef` önbelleği + `idleDays` izolasyonu). |
| **KA-10** | Hata Yönetimi / Sessiz Hata | `AnalizPanel.tsx`, `YayinevleriPanel.tsx` | API hataları yutulup `0` / boş tablo gösteriliyordu; PDF hatası `alert()` ile veriliyordu; `archiveIdle` sonucu kontrol edilmiyordu. | **Düzeltildi** (satır içi `role="alert"` banner). |
| **KA-11** | Backend / Girdi Doğrulama | `views_match.py:35` | Kontrolsüz `float(min_confidence)` geçersiz değerde `500` üretiyordu. | **Düzeltildi & Doğrulandı** (`test_publisher_match_invalid_min_confidence_returns_400`). |
| **KA-12** | Erişilebilirlik & Modal | `AnalizPanel.tsx`, `YayinevleriPanel.tsx` | Çekmecelerde `Escape` ile kapanma, `role="dialog"`, `aria-modal`, `aria-label="Kapat"` eksikti. | **Düzeltildi** |
| **KA-13** | Erişilebilirlik | `SortableTable.tsx`, `EslestirmePanel.tsx` | `<th>` klavyeyle sıralanamıyor (`aria-sort` yok), boş checkbox sütunları sıralanabilir görünüyordu; checkbox'larda `aria-label` yoktu. | **Düzeltildi** |
| **KA-14** | Görsel Hizalama | `AnalizPanel.tsx`, `kaynaklar.css` | 6 KPI kartı masaüstünde 4+2 dengesiz diziliyor, `"Havuz ataması (öğrenci-kitap)"` iki satıra sarılıp `2.988` değerini kardeşlerden aşağı kaydırıyordu. | **Düzeltildi** (`.ka-kpi-grid` 3×2 / 2×3 / 1 + kısa etiket + tooltip). |
| **KA-15** | Arama UX | `AnalizPanel.tsx` | Input temizlense de eski `searchResult` kalıyor, 0 sonuçta boş durum mesajı yoktu, kapatma/temizleme butonu yoktu. | **Düzeltildi** |
| **KA-16** | Koyu Tema (Dark Mode) | `kaynaklar.css`, `page.tsx`, `AnalizPanel.tsx`, `YayinevleriPanel.tsx`, `EslestirmePanel.tsx`, `SortableTable.tsx` | `html[data-admin-theme="dark"]` desteği yoktu ve `kk-hero` ağır koyu mavi banner kullanılıyordu. | **Düzeltildi** (modern `.ka-topbar` + `.ka-*` semantik CSS değişkenleri + tam `html[data-admin-theme="dark"]` uyumu; `/admin/odev/kaynaklar` etkilenmedi). |
| **KA-17** | UX / Yerel `confirm()` | `AnalizPanel.tsx`, `YayinevleriPanel.tsx` | Silme ve toplu arşivleme onaylarında tarayıcının yerel `confirm()` penceresi kullanılıyordu. | **Düzeltildi** (`ConfirmDialog.tsx`: `role="dialog"`, `aria-modal`, `Escape`, açık/koyu tema). |

### P3 – Düşük
| ID | Kategori | İlgili Yer | Sorun | Durum |
|---|---|---|---|---|
| **KA-18** | Terminoloji | `AnalizPanel.tsx`, `EslestirmePanel.tsx` | `PDF indir` → `PDF İndir`, `Havuz büyüme` → `Havuz Büyüme`, `Havuza giriş-çıkış` → `Havuza Giriş-Çıkış`, `Öğrenci başına ortalama` → `Öğrenci Başına Ortalama`, `✓ Onayla` → `Onayla`. | **Düzeltildi** |
| **KA-19** | Kod Tekrarı | `YayinevleriPanel.tsx`, `EslestirmePanel.tsx` | `unwrapList` fonksiyonu iki dosyada kopya. | **Açık** |
| **KA-20** | Sessiz `except` | `analytics.py:102, 286` | `AssignmentLesson` import/sorgu hataları `except Exception: pass` ile sessizce yutuluyor. | **Açık** |
| **KA-21** | Performans / DB İndeksi | `student_resources/models.py` | `(resource_book, is_active)` ve `(is_active, assigned_at)` bileşik indeksleri eklendi (`0009_sra_analytics_composite_indexes.py`). | **Düzeltildi (Migration eklendi)** — canlı/dev DB'ye `./scripts/docker-manage.sh migrate` (veya native `migrate`) ile uygulanmalı. |
| **KA-22** | Mimari / CSRF | `views_analytics.py`, `views_match.py` | `CsrfExemptSessionAuthentication` kullanılıyor (modül genelindeki proxy kalıbıyla uyumlu; CSRF sertleştirmesi ayrı planlanmalı). | **Açık** |

### P4 – Onay Bekleyen Tasarım ve Geliştirme Önerileri (Uygulanmadı)
1. **Tasarım:** `kk-hero` ağır koyu mavi banner yerine Etüt Merkezi/diğer modern Admin ekranlarındaki tek satırlık Pearl Clay Glass başlık + sekme çubuğu (ayrıca koyu tema token migrasyonu).
2. **Performans:** `AnalizPanel` içinde 17 paralel istek yerine aktif iç sekmeye göre lazy yükleme veya tek bir birleşik `/analytics/bundle/` endpoint'i (API sayısını ~17'den 1–2'ye indirir).
3. **Pagination/Limit:** `EslestirmePanel` manuel toplu sekmesinin `fetchBooks({ publisher: 'empty' })` çağrısında sayfalama limiti (varsa) kontrol edilmeli ve arama/filtre eklenmeli.
4. **UX:** `Özet → Aksiyon Gerekenler` içindeki `"X yayınevi eşleşmemiş"` statik `<div>` öğesini `?tab=eslestirme` bağlantısına dönüştürmek.
5. **UX:** `AnalizPanel` içindeki `global_search` sonuçlarını tıklanabilir kitap/yayınevi bağlantılarına çevirmek ve aktif filtrelerle uyumlu hâle getirmek.
6. **UX:** `AnalizPanel.tsx` (1080+ satır) dosyasını sekme bazlı alt bileşenlere bölmek ve `any[]` tiplerini sıkılaştırmak.
7. **Onay Modalları:** Kalan 2 `window.confirm()` çağrısını uygulama içi modern onay modalıyla değiştirmek.

---

## 6. Yetkilendirme Matrisi (Mevcut Durum)

| Rol | `analytics/*` (`GET` / `report-pdf`) | `publishers/` (`GET`) | `publishers/` (`POST/PUT/DELETE/logo`) | `publisher-match/suggestions/` (`GET`) | `publisher-match/confirm` & `manual-bulk` | `books/bulk-archive/` |
|---|---|---|---|---|---|---|
| Anonim | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 | 401/403 |
| Öğrenci / Veli | 403 (`IsResourceManager`) | **200 ⚠️** | 403 | **200 ⚠️ (KA-06)** | 403 | 403 |
| Aktif Koç | 200 | 200 | 200 | 200 | 200 | 200 |
| Admin / Staff | 200 | 200 | 200 | 200 | 200 | 200 |

---

## 7. Puanlama (Önce / Sonra — Yalnızca Uygulanabilir ve Doğrulanabilir Kriterler)

| Kategori | Önce | Sonra | Gerekçe |
|---|---:|---:|---|
| İsimlendirme ve terminoloji | 72 | 86 | Tutarsız büyük/küçük harf, uzun KPI etiketi ve sembollü buton metni düzeltildi |
| Metinler ve içerikler | 74 | 84 | Anlaşılır boş durum ve hata mesajları eklendi |
| Görsel tasarım | 64 | 74 | Dengeli 3×2 KPI ızgarası ve hizalama düzeltildi; koyu tema & `kk-hero` hâlâ öneri aşamasında |
| Modernlik | 62 | 70 | `AppDatePicker` / `AuraSelect` geçti; satır içi stiller ve hero banner yenilenmedi |
| Tasarım sistemi | 55 | 78 | `AGENTS.md` zorunlu tarih/seçim bileşenlerine uyum sağlandı |
| Kullanıcı deneyimi | 66 | 79 | Hata görünürlüğü, arama temizleme, `idleDays` izolasyonu ve PDF bağlam düzeltmesi |
| Navigasyon | 78 | 80 | `?tab=` senkronizasyonu ve redirect sayfaları sağlam |
| Butonlar ve ikonlar | 74 | 82 | `PDF İndir`, `Onayla`, kapatma `aria-label` iyileştirildi |
| Filtreleme ve arama | 68 | 82 | Geçersiz filtre 500 hatası kapatıldı; `avg_per_student`/`by_coach`/`usage_trend` filtre uyumu sağlandı |
| Formlar | 65 | 82 | `AppDatePicker` + `AuraSelect` + `Escape` |
| Tablolar ve listeler | 72 | 84 | `SortableTable` klavye/ARIA/`sortable` desteği eklendi |
| Modal ve pencereler | 60 | 76 | `Escape`, `role="dialog"`, `aria-modal` eklendi; 2 `confirm()` hâlâ açık |
| Responsive tasarım | 68 | 78 | `.ka-kpi-grid` kırılımları ve flex wrap iyileştirildi *(canlı 320–2560px tarayıcı testi yapılmadı)* |
| Erişilebilirlik | 54 | 76 | ARIA dialog/sort, klavye navigasyonu, checkbox etiketleri eklendi |
| İşlevsellik | 74 | 88 | `pool_growth` eksik ay hatası ve PDF bağlam başlığı düzeltildi |
| Frontend kalitesi | 62 | 74 | Race condition koruması + hata yönetimi eklendi; `AnalizPanel` hâlâ büyük monolit ve `any[]` yoğun |
| Backend kalitesi | 70 | 84 | Güvenli parametre ayrıştırma, exception loglama ve regresyon testleri |
| API kalitesi | 68 | 84 | `400` doğrulama yanıtları ve güvenli hata mesajları |
| Veritabanı mimarisi | 80 | 80 | Unique constraint'ler ve `SET_NULL`/`CASCADE` tutarlı; bileşik indeks önerisi açık |
| Veri bütünlüğü | 72 | 86 | `pool_growth` ve cross-tenant IDOR kapatıldı |
| Veri güncelliği | 78 | 86 | `subscribeResourcesChanged`, focus/visibility yenilemesi ve stale-response koruması |
| Yetkilendirme | 62 | 78 | P0 `book-students` IDOR kapatıldı; `KA-06` (`publisher-match` GET) onay bekliyor |
| Veri gizliliği | 60 | 82 | Cross-tenant öğrenci sızıntısı ve PDF exception sızıntısı kapatıldı |
| Performans | 64 | 70 | `idleDays` artık 17 uç yerine 1 uç çağırıyor; tam lazy tab/bundle yükleme öneri aşamasında |
| Kod temizliği | 62 | 68 | Monolitik JSX ve kopya `unwrapList` hâlâ teknik borç |
| Hata yönetimi | 58 | 82 | `alert()` ve sessiz yutma giderildi; backend `500` yolları `400` yapıldı |
| Raporlama ve analiz | 76 | 88 | PDF bağlam başlığı + `pool_growth` + filtre uyumu düzeltildi |
| Test kapsamı | 72 | 84 | 68 → 73 backend testi; kritik güvenlik ve sınır değer testleri eklendi |
| **GENEL PUAN (Aritmetik Ortalama)** | **67 / 100** | **80 / 100** | Uygulanabilir 28 kategorinin ortalaması; **KA-06** ve koyu tema/onay modalları açık olduğu için canlı mükemmeliyet seviyesinden önce bu kalemlerin ele alınması önerilir. |

*Kapsam dışı bırakılan (puanlanmayan) kategoriler:* Etüt iş kuralları, WhatsApp entegrasyonu, otomasyonlar/Celery, mobil/tablet cihaz bazlı gerçek emülasyon puanları (bu oturumda cihaz testi yapılmadı).

---

## 8. Değiştirilen Dosyalar
- `backend/apps/resources/application/analytics.py`
- `backend/apps/resources/views_analytics.py`
- `backend/apps/resources/views_match.py`
- `backend/apps/resources/tests/test_analytics.py`
- `frontend/lib/resources-api.ts`
- `frontend/app/admin/odev/analizler/components/AnalizPanel.tsx`
- `frontend/app/admin/odev/analizler/components/YayinevleriPanel.tsx`
- `frontend/app/admin/odev/analizler/components/EslestirmePanel.tsx`
- `frontend/app/admin/odev/analizler/components/SortableTable.tsx`
- `frontend/app/admin/odev/kaynaklar/kaynaklar.css`
- `docs/audits/kaynak-analizleri/RAPOR.md`

---

## 9. Canlı Kullanıma Hazırlık Değerlendirmesi
- **Güvenlik kapısı:** En kritik açık olan **KA-01 (Cross-Tenant `book-students` IDOR)** kapatıldı ve testle doğrulandı.
- **Önerilen sonraki adım (onayınızla):**
  1. `PublisherMatchViewSet` (`GET /suggestions/`) için `IsResourceManager` yetkisini eklemek (**KA-06**).
  2. `kk-hero` başlığı + koyu tema (`html[data-admin-theme="dark"]`) + 2 adet `confirm()` → ortak onay modalı geçişi (**KA-16, KA-17**).
  3. 17 paralel istek yerine lazy/bundle veri yükleme + `student_resources` bileşik indeksleri (**KA-09, KA-21**).

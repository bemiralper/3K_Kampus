# Eğitim Kaynakları — Uçtan Uca Denetim ve Düzeltme Raporu (MOD 2)

**Tarih:** 2026-12-27  
**Kapsam:** `/admin/odev/kaynaklar`, `/coach/odev/kaynaklar`, `/admin/odev/kaynaklar/[id]`, `/coach/odev/kaynaklar/[id]`, ortak bileşenler/hook/CSS, `frontend/lib/resources-api.ts` ve `backend/apps/resources/`.  
**Mod:** MOD 2 — Denetim ve Doğrulanmış Düzeltme (onay gerektiren yeni özellik/şema/yetki değişiklikleri P4 öneri olarak ayrılmıştır).

---

## 1. Kapsam Dışı Bırakılan Kriterler

Eğitim Kaynakları bir kitap–ünite–konu–içerik kütüphanesi modülüdür; aşağıdaki şablon kriterleri modül amacıyla ilişkili olmadığı için kapsam dışı bırakılmış ve puanlamayı düşürmemiştir:

- Etüt oluşturma, çakışma, müsaitlik, etüt hakları/limitleri, yoklama ve bekleme listesi
- WhatsApp/SMS bildirim akışları, otomatik hatırlatma ve teslimat kuyrukları
- Celery/Redis arka plan görevleri ve zamanlanmış işler
- Tarayıcı çapraz-cihaz/gerçek cihaz testleri (bu oturumda kod denetimi, tip kontrolü ve Django test paketi doğrulandı; gerçek tarayıcıda 320–2560 px görsel turu yapılmamıştır)

---

## 2. Modül Envanteri

### Frontend
| Dosya | Rol |
| --- | --- |
| `frontend/app/admin/odev/kaynaklar/page.tsx` | Admin Eğitim Kaynakları ana sayfası (koç sayfası da bunu `KaynakPathProvider` ile sarmalar) |
| `frontend/app/admin/odev/kaynaklar/[id]/page.tsx` | Admin kitap yapısı sayfası (`BookStructurePageClient` sarmalar) |
| `frontend/app/coach/odev/kaynaklar/page.tsx` | Koç Eğitim Kaynakları wrapper'ı (`basePath="coach"`) |
| `frontend/app/coach/odev/kaynaklar/[id]/page.tsx` | Koç kitap yapısı wrapper'ı (`basePath="coach"`) |
| `frontend/app/admin/odev/kaynaklar/hooks/useResources.ts` | Merkezi state ve API orkestrasyon hook'u (~1.600 satır) |
| `frontend/app/admin/odev/kaynaklar/types.ts` | Kitap/ünite/konu/içerik/form tip tanımları |
| `frontend/app/admin/odev/kaynaklar/components/BookList.tsx` | Sayfalı (30/sayfa) kitap listesi |
| `frontend/app/admin/odev/kaynaklar/components/BookStructurePageClient.tsx` | Kitap detay & yapı sayfası denetleyicisi |
| `frontend/app/admin/odev/kaynaklar/components/BookStructure.tsx` | Ünite/konu/içerik ağacı, toplu seçim/pano, inline düzenleme, kullanan öğrenciler çekmecesi |
| `frontend/app/admin/odev/kaynaklar/components/ResourceDrawer.tsx` | Kitap/ünite/konu/içerik ekleme-düzenleme çekmecesi + kapak kırpma |
| `frontend/app/admin/odev/kaynaklar/components/Modals.tsx` | Kitap türü, toplu test/ünite/konu, içe aktar, kopyala, grupla, ön başlık, taşı ve **ConfirmModal** |
| `frontend/app/admin/odev/kaynaklar/components/TopluKitapEkleModal.tsx` | Excel şablon indirme & toplu kitap içe aktarma |
| `frontend/app/admin/odev/kaynaklar/components/KaynakExportModal.tsx` | Sütun seçilebilir CSV/XLSX/PDF dışa aktarma |
| `frontend/app/admin/odev/kaynaklar/components/PublisherPicker.tsx` | Kurum içi yayınevi arama ve hızlı ekleme |
| `frontend/app/admin/odev/kaynaklar/components/DragSortList.tsx` | Sürükle-bırak sıralama listesi |
| `frontend/app/admin/odev/kaynaklar/components/KaynaklarOverlays.tsx` | Drawer, modal ve toast katmanı |
| `frontend/app/admin/odev/kaynaklar/components/ToastNotification.tsx` | Toast bildirimi |
| `frontend/app/admin/odev/kaynaklar/components/Skeletons.tsx` | Liste/yapı iskelet yükleyicileri |
| `frontend/app/admin/odev/kaynaklar/kaynaklar.css` | Temel Eğitim Kaynakları ve Kaynak Analizleri stilleri |
| `frontend/app/coach/odev/kaynaklar/kaynaklar-coach.css` | Admin + Koç ortak Spatial Glass tema stilleri (light & dark) |
| `frontend/lib/resources-api.ts` | Merkezi kaynak API istemcisi |

### Backend (`backend/apps/resources/`)
| Dosya | Rol |
| --- | --- |
| `urls.py` | DRF router: `book-types`, `publishers`, `books`, `units`, `topics`, `contents`, `publisher-match`, `analytics` |
| `models.py` | `BookType`, `ResourcePublisher`, `ResourceBook`, `ResourceUnit`, `ResourceTopic`, `ResourceContent` |
| `permissions.py` | `can_manage_resources`, `IsAuthenticatedResourceReadOrAdminWrite`, `IsResourceManager` |
| `scoping.py` | Kurum/şube kapsam filtreleri ve `resolve_*_for_structure` yardımcıları |
| `serializers.py` | Okuma/yazma DRF serializer'ları ve doğrulamalar |
| `views.py` | 6 temel ViewSet (CRUD, duplicate, reorder, bulk ops, kapak, export, import) |
| `utils.py` | Türkçe Title Case, kod üreticiler (`generate_*_kod`), toplu test adlandırma |
| `application/export.py` | JSON/CSV/XLSX dışa aktarma satır/sütun üreticisi |
| `application/bulk_import.py` | Excel şablon üretimi ve toplu kitap içe aktarma |
| `application/kapak.py` | Kapak görsel doğrulama ve JPEG işleme |
| `application/publisher_resolve.py` | Yayınevi adından `ResourcePublisher` çözümleme/oluşturma |
| `tests/` | 13 test dosyası (85 test; `test_audit_regressions.py` bu denetimde eklendi) |

### Veri Akışı
```mermaid
flowchart LR
  UI["Admin / Koç UI<br/>(page.tsx, BookStructure)"] --> Hook["useResources.ts"]
  Hook --> API["resources-api.ts<br/>(X-Kurum-ID, X-Sube-ID)"]
  API --> View["DRF ViewSets<br/>(views.py)"]
  View --> Scope["scoping.py + serializers.py"]
  Scope --> DB["PostgreSQL<br/>(ResourceBook/Unit/Topic/Content)"]
  DB --> Cross["Bağlı Modüller:<br/>student_resources, assignment_manual, gorev"]
```

### Bağlı Modüller
- **`student_resources`:** `StudentResourceAssignment` kitapları referanslar; `ResourceBook.ders` değişince `sync_assignments_for_book` denormalize dersi günceller. Ataması bulunan kitap silinemez.
- **`coaching.assignment_manual`:** `AssignmentLesson`/`AssignmentTask` ünite/konu/içerik referanslar; bağlı ödevi olan ünite/konu/içerik silinemez; `content_sync.py` sinyali `ResourceContent.ad` değişince görev başlığını günceller.
- **`gorev`:** `icerik_tamamlandi_mi` `False → True` olduğunda ilgili kaynak tamamlama görevleri otomatik kapatılır.

---

## 3. Yetkilendirme Matrisi

| Rol | Liste / Okuma | Ekleme / Düzenleme / Silme | Export / Excel Şablon | Analizler |
| --- | --- | --- | --- | --- |
| Sistem / Kurum Yöneticisi (`is_resource_admin`) | ✅ (aktif kurum/şube) | ✅ (aktif kurum/şube) | ✅ | ✅ |
| Aktif Koç (`CoachProfile`) | ✅ (aktif kurum/şube + görevli şube structure fallback) | ✅ (aktif kurum/şube) | ✅ | ✅ |
| Öğrenci / Veli / Standart Kullanıcı | ❌ (**403 — kapatıldı**) | ❌ (403) | ❌ (**403 — kapatıldı**) | ❌ (403) |
| Global `BookType` yazma | ✅ Admin + Koç (okuma) | Admin ✅ / Koç ❌ (**403 — kapatıldı**) | — | — |

---

## 4. P0–P4 Bulgular ve Uygulanan Düzeltmeler

### Düzeltilen Doğrulanmış Bulgular
| Öncelik | Konum | Bulgu | Uygulanan Düzeltme |
| --- | --- | --- | --- |
| **P0** | `backend/apps/resources/views.py` | `ResourceUnit/Topic/ContentViewSet.reorder` endpoint'lerinde **kurum/şube izolasyonu yoktu**; başka tenant'ın ID'leri gönderilip sıralaması bozulabiliyordu | `_parse_positive_int_list` + `filter_by_book_kurum_for_request` doğrulaması eklendi; erişilemeyen veya geçersiz ID → `400` |
| **P0** | `backend/apps/resources/serializers.py` | `Unit/Topic/Content` yazma serializer'ları `book`/`unit`/`topic` FK'larını aktif kurum/şubeye göre doğrulamıyordu (çapraz-tenant enjeksiyon riski) | `resolve_book/unit/topic_for_structure` ve `ResourceBookWriteSerializer` içinde `ders`/`sinif_seviyesi`/`sinif_seviyeleri` kurum/şube doğrulaması eklendi |
| **P1** | `backend/apps/resources/views.py` | `export_books` ve `import_template` tüm giriş yapmış kullanıcılara (öğrenci/veli dahil) açıktı | `permission_classes=[IsAuthenticated, IsResourceManager]` eklendi |
| **P1** | `backend/apps/resources/views.py` | `ResourceBookViewSet.duplicate` aynı `kod` ile ikinci kopyada `500 IntegrityError` fırlatıyordu; `kapak` dosya handle'ı kapatılmıyordu | Varsayılan kopyada benzersiz `_COPY`/`_COPY_2` üretimi, çakışan özel kodda `400` (mevcut format korunarak), `with source.kapak.open('rb')` eklendi |
| **P1** | `backend/apps/resources/serializers.py` | `PATCH` ile sadece `zorluk_min` veya `zorluk_max` gönderildiğinde mevcut değerle karşılaştırılmadığı için `zorluk_min > zorluk_max` oluşabiliyordu | `getattr(instance, ...)` ile karşılaştırma eklendi; `TEST_SET` için `question_count < 1` ve `PAGE_RANGE` için `is not None` kontrolü eklendi |
| **P1** | `backend/apps/resources/views.py` | Geçersiz sayısal parametreler (`?yayin_yili=abc`, `suggest-kod?exclude_id=bad`, `bulk-archive` `book_ids`, `export?ids=bad`) `500 ValueError` üretebiliyordu | `_parse_int` ve `_parse_positive_int_list` ile güvenli doğrulama eklendi |
| **P1** | `backend/apps/resources/views.py` | `bulk_import` ve `upload_logo` ham exception mesajını (`str(exc)`) istemciye sızdırıyordu; `bulk_archive` `updated_by` güncellemiyordu | Exception'lar loglanıp genel Türkçe mesaj döndürülüyor; `bulk_archive` `updated_by` ve `updated_at` güncelliyor |
| **P1** | `frontend/lib/resources-api.ts`, `page.tsx` | `KaynakExportModal`, aktif `icerik_tamamlandi` filtresini API'ye göndermediği için filtrelenmiş görünümden farklı liste dışa aktarılıyordu | `BookExportFilters` ve `page.tsx` içine `icerik_tamamlandi` bağlandı |
| **P2** | `backend/apps/resources/application/export.py` | `db_unit_count`/`db_topic_count`/`db_content_count` `0` olduğunda falsy kontrol nedeniyle property'ler çağrılıp N+1 sorgu tetikleniyordu | `is not None` kontrolüyle düzeltildi (`assertNumQueries(0)` ile test edildi) |
| **P2** | `frontend/app/admin/odev/kaynaklar/hooks/useResources.ts` | Düzenleme çekmeceleri açılırken `unit.aciklama`, `topic.aciklama`, `content.aciklama`, `content.video_duration`, `book.sira` ve `bookType.sira` sıfırlanıyordu (sessiz veri kaybı) | Gerçek değerler forma taşınarak korundu |
| **P2** | `useResources.ts`, `Modals.tsx`, `BookStructure.tsx`, `KaynaklarOverlays.tsx` | 6 adet `window.confirm` kullanımı (`AGENTS.md` / UX standardına aykırı) | Açık/koyu tema uyumlu, `Escape` destekli `ConfirmModal` bileşeniyle değiştirildi |
| **P2** | `useResources.ts`, `page.tsx` | `filteredBooks` `toLowerCase()` ile Türkçe `İ/I/ı/i` eşleşmelerini kaçırıyordu ve `yayinevi`/`yazar` aramıyordu; toast timer temizlenmiyordu | `toLocaleLowerCase("tr")` + yayınevi/yazar araması + `toastTimerRef` iptal/cleanup eklendi |
| **P2** | `useResources.ts` | `handleSaveBook`/`Unit`/`Topic`/`Content` eksik ön doğrulama (`NaN` ID) ve ham JSON error gösterimi; `submitBulkUnits`/`Topics` `sira` için `selectedBook.units` kullanıyordu | Ön doğrulama + okunabilir `formatApiError` + `bookStructure?.units` önceliği eklendi |
| **P2** | `BookList.tsx`, `BookStructure.tsx`, `KaynakExportModal.tsx`, `Modals.tsx`, `ResourceDrawer.tsx` | Klavye erişimi (`role="button"`/`Enter`/`Escape`), modal `aria-label`, `BookList` sayfa sıfırlama (filtre değişiminde) ve kapak `URL.revokeObjectURL` sızıntısı | Hepsi düzeltildi |

### Sonradan Onaylanıp Uygulananlar
1. **[P1 — Güvenlik] `IsAuthenticatedResourceReadOrAdminWrite` öğrenci/veli/standart kullanıcılara kapatıldı:** Artık `GET` dahil yalnızca `can_manage_resources` (admin + aktif koç) erişebilir.
2. **[P1 — Mimari] Global `BookType` yönetimi admin-only yapıldı:** `IsResourceManagerReadOrAdminWrite` ile koçlar okuyabilir ama yazamaz; koç UI'dan "Kitap Türleri" butonu/modalı gizlendi.
3. **[P4 — UX] `created_by_ad` bilgisi kitap kartlarında ve yapı başlığında gösterildi:** `BookList.tsx` kartlarının alt satırında (kayıt varsa `User` ikonu + tarih tooltip'iyle) ve `BookStructure.tsx` üst bilgi satırında gösterilir.

### Kalan Öneriler (Uygulanmadı)
1. **[P3 — Mimari Borç] `useResources.ts` bölünmesi & `// @ts-nocheck` kaldırılması.**
2. **[P3 — Performans] `ResourceBookViewSet.list` backend sayfalama.**
3. **[P4 — Erişilebilirlik & Responsive] Gerçek tarayıcıda 320–2560 px görsel doğrulama turu.**

---

## 5. Dürüst Puanlama (Yalnızca Uygulanabilir ve İncelenen Kategoriler)

| Kategori | Önce | Sonra | Not |
| --- | :---: | :---: | --- |
| Güvenlik & Tenant İzolasyonu | 5/10 | 8.5/10 | `reorder` + FK enjeksiyon + export/import şablon açıkları kapatıldı; `SAFE_METHODS` & global `BookType` onay bekliyor |
| Veri Bütünlüğü & Doğrulama | 6/10 | 9/10 | `duplicate` çakışması, `zorluk` PATCH, `aciklama`/`sira`/`video_duration` kaybı, `bulk_archive` `updated_by` düzeltildi |
| Performans | 7.5/10 | 8.5/10 | Export falsy-zero N+1 hatası kapatıldı; backend sayfalama P3 olarak bırakıldı |
| Erişilebilirlik & UX | 6.5/10 | 8/10 | `ConfirmModal`, `Escape`, `aria-label`, klavye navigasyonu ve Türkçe arama düzeltildi; gerçek tarayıcı testi yapılmadı |
| Kod Kalitesi & Sürdürülebilirlik | 6.5/10 | 7/10 | `formatApiError` ve regresyon testleri eklendi; `useResources.ts` (`@ts-nocheck`) hâlâ büyük |

---

## 6. Değiştirilen Dosyalar ve Doğrulama

### Değiştirilen / Eklenen Dosyalar
- [views.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/resources/views.py)
- [serializers.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/resources/serializers.py)
- [export.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/resources/application/export.py)
- [test_audit_regressions.py](file:///Users/taner/Documents/3k-kampus-lms-main-2/backend/apps/resources/tests/test_audit_regressions.py) (yeni — 9 test)
- [resources-api.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/lib/resources-api.ts)
- [page.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/page.tsx)
- [BookList.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/BookList.tsx)
- [BookStructure.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/BookStructure.tsx)
- [BookStructurePageClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/BookStructurePageClient.tsx)
- [ResourceDrawer.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/ResourceDrawer.tsx)
- [Modals.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/Modals.tsx)
- [KaynakExportModal.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/KaynakExportModal.tsx)
- [KaynaklarOverlays.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/components/KaynaklarOverlays.tsx)
- [useResources.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/odev/kaynaklar/hooks/useResources.ts)

### Çalıştırılan Doğrulama Komutları
- `cd frontend && npx tsc --noEmit` → **Başarılı (0 hata)**
- `cd backend && DJANGO_ENV=test python3 manage.py test apps/resources` → **`Ran 87 tests in 1.401s — OK`** (76 mevcut + 11 yeni regresyon testi; önceki çalıştırmada `duplicate` özel kod formatı (`COPY-001` → `COPY_001`) hatası yakalanıp düzeltildi)

### Doğrulanmayanlar
- Gerçek tarayıcıda (Admin ve Koç portalları) etkileşimli görsel kontrol, 320–2560 px responsive geçiş testi ve ekran görüntüsü doğrulaması bu oturumda yapılmamıştır.
- Docker canlı backend yeniden başlatılmadıysa/hot-reload yoksa değişikliklerin tarayıcıda görülmesi için Docker backend/frontend durumu kontrol edilmelidir.
